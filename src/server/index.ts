import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { AntigravityClient } from './agyClient.js';
import { copyTextToClipboard } from './clipboard.js';
import { SettingsStore } from './settings.js';
import { formatConversationTranscript, saveTranscriptToFile } from './transcript.js';
import type { ExportSettings } from './types.js';

const APP_URI = 'ui://agy-history/app.html';

function parseDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) return val;
    }
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-history');
}

function loadUiHtml(): string {
  const overridePath = process.env.AGY_HISTORY_UI_HTML;
  if (overridePath && fs.existsSync(overridePath)) {
    return fs.readFileSync(overridePath, 'utf-8');
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(currentDir, 'index.html'),
    path.join(currentDir, 'ui.html'),
    path.join(currentDir, '..', 'dist', 'index.html'),
    path.join(currentDir, '..', 'dist', 'ui.html'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, 'utf-8');
    }
  }
  return `<!doctype html><html><body><h3>AGY History Manager UI bundle not found.</h3></body></html>`;
}

function mergeSettings(base: ExportSettings, patch?: Record<string, unknown>): ExportSettings {
  if (!patch) return { ...base };
  const merged: ExportSettings = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) {
      if (k === 'prefixPromptSlots' && Array.isArray(v)) {
        merged.prefixPromptSlots = [
          typeof v[0] === 'string' ? v[0] : base.prefixPromptSlots[0],
          typeof v[1] === 'string' ? v[1] : base.prefixPromptSlots[1],
          typeof v[2] === 'string' ? v[2] : base.prefixPromptSlots[2],
        ];
      } else if (k === 'activePrefixSlot' && typeof v === 'number') {
        merged.activePrefixSlot = v === 1 || v === 2 ? v : 0;
      } else {
        (merged as unknown as Record<string, unknown>)[k] = v;
      }
    }
  }
  return merged;
}

const dataDir = parseDataDir();
const settingsStore = new SettingsStore(dataDir);
const agyClient = new AntigravityClient();

const server = new McpServer({
  name: 'agy-history',
  version: '1.0.0',
});

// Register the MCP App HTML resource
server.registerResource(
  'agy-history-ui',
  APP_URI,
  {
    title: 'AGY History Manager UI',
    description: 'Interactive conversation history manager across Antigravity projects',
    mimeType: 'text/html;profile=mcp-app',
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: loadUiHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }),
);

const exportSettingsPatchSchema = {
  outputMode: z.enum(['text', 'file']).optional(),
  saveDirectory: z.string().optional(),
  fileFormat: z.enum(['markdown', 'txt', 'json']).optional(),
  copyFilePathWhenFileMode: z.boolean().optional(),
  fileModePrefixPlacement: z.enum(['file_only', 'clipboard_only', 'both']).optional(),
  includeToolCalls: z.boolean().optional(),
  includeToolResults: z.boolean().optional(),
  includeThinking: z.boolean().optional(),
  includeMetadata: z.boolean().optional(),
  includeTimestamps: z.boolean().optional(),
  prefixPrompt: z.string().optional(),
  prefixPromptSlots: z.array(z.string()).optional(),
  activePrefixSlot: z.number().int().min(0).max(2).optional(),
  filenamePattern: z.enum(['date-title', 'title-id', 'id']).optional(),
};

// 1. Primary UI entrypoint tool
server.registerTool(
  'open_history_manager',
  {
    title: 'History Manager',
    description:
      'Open the interactive AGY History Manager UI to browse conversations across all projects (including archived), archive/unarchive/delete sessions, and copy or export full transcripts for other AI agents.',
    inputSchema: {
      projectId: z.string().optional().describe('Optional project ID to pre-select'),
      filter: z.enum(['all', 'active', 'archived']).optional().describe('Optional initial status filter'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'History Manager', hideFloatingComposer: true },
          { type: 'global', title: 'History Manager' },
        ],
      },
    },
  },
  async ({ projectId, filter }) => {
    const data = await agyClient.listAll(true);
    const archivedCount = data.conversations.filter((c) => c.archived).length;
    const summaryText = `AGY History Manager opened. Found ${data.conversations.length} conversations across ${data.projects.length} projects (${archivedCount} archived).`;
    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: {
        initialProjectId: projectId || 'all',
        initialFilter: filter || 'all',
        totalConversations: data.conversations.length,
        archivedCount,
        projectCount: data.projects.length,
      },
    };
  },
);

// 2. Model-accessible tools
server.registerTool(
  'list_conversations',
  {
    title: 'List Conversations',
    description: 'List Antigravity conversations grouped by project, including archived conversations.',
    inputSchema: {
      projectId: z.string().optional().describe('Filter by project ID'),
      includeArchived: z.boolean().optional().default(true).describe('Include archived conversations'),
      onlyArchived: z.boolean().optional().default(false).describe('Only return archived conversations'),
    },
  },
  async ({ projectId, includeArchived, onlyArchived }) => {
    const data = await agyClient.listAll(includeArchived ?? true);
    let list = data.conversations;
    if (projectId && projectId !== 'all') {
      list = list.filter((c) => c.projectId === projectId);
    }
    if (onlyArchived) {
      list = list.filter((c) => c.archived);
    }
    const lines = list.map(
      (c) =>
        `- [${c.archived ? 'ARCHIVED' : 'ACTIVE'}] ${c.title} | Project: ${c.projectName} | ID: ${c.id} | Updated: ${c.updateTime}`,
    );
    return {
      content: [
        {
          type: 'text',
          text:
            lines.length > 0
              ? `Found ${lines.length} conversations:\n${lines.join('\n')}`
              : 'No conversations matched the filter.',
        },
      ],
      structuredContent: {
        apiConnected: data.apiConnected,
        apiError: data.apiError,
        projects: data.projects,
        conversations: list,
      },
    };
  },
);

server.registerTool(
  'archive_conversation',
  {
    title: 'Archive or Unarchive Conversations',
    description: 'Archive or unarchive one or more Antigravity conversations by ID.',
    inputSchema: {
      conversationIds: z.array(z.string()).min(1).describe('Conversation IDs to update'),
      archived: z.boolean().describe('true to archive, false to unarchive'),
    },
  },
  async ({ conversationIds, archived }) => {
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of conversationIds) {
      try {
        await agyClient.updateConversation(id, { archived });
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    const okCount = results.filter((r) => r.ok).length;
    return {
      content: [
        {
          type: 'text',
          text: `${archived ? 'Archived' : 'Unarchived'} ${okCount}/${conversationIds.length} conversation(s).`,
        },
      ],
      structuredContent: { results },
    };
  },
);

server.registerTool(
  'delete_conversation',
  {
    title: 'Delete Conversations',
    description: 'Permanently delete one or more Antigravity conversations by ID.',
    inputSchema: {
      conversationIds: z.array(z.string()).min(1).describe('Conversation IDs to permanently delete'),
    },
  },
  async ({ conversationIds }) => {
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of conversationIds) {
      try {
        await agyClient.deleteConversation(id);
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    const okCount = results.filter((r) => r.ok).length;
    return {
      content: [{ type: 'text', text: `Deleted ${okCount}/${conversationIds.length} conversation(s).` }],
      structuredContent: { results },
    };
  },
);

server.registerTool(
  'get_export_settings',
  {
    title: 'Get Export Settings',
    description: 'Get the current saved conversation copy/export settings.',
    inputSchema: {},
  },
  async () => {
    const settings = settingsStore.get();
    return {
      content: [{ type: 'text', text: JSON.stringify(settings, null, 2) }],
      structuredContent: { settings },
    };
  },
);

server.registerTool(
  'update_export_settings',
  {
    title: 'Update Export Settings',
    description: 'Update and persist conversation copy/export settings.',
    inputSchema: exportSettingsPatchSchema,
  },
  async (patch) => {
    const settings = settingsStore.update(patch as Partial<ExportSettings>);
    return {
      content: [{ type: 'text', text: `Updated settings:\n${JSON.stringify(settings, null, 2)}` }],
      structuredContent: { settings },
    };
  },
);

server.registerTool(
  'export_conversation',
  {
    title: 'Export or Copy Conversation',
    description:
      'Format a conversation transcript using saved (or overridden) settings, copying to clipboard and/or saving to disk.',
    inputSchema: {
      conversationId: z.string().describe('Conversation ID to export'),
      ...exportSettingsPatchSchema,
    },
  },
  async ({ conversationId, ...overrides }) => {
    const conv = await agyClient.getConversation(conversationId);
    if (!conv) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Conversation not found: ${conversationId}` }],
      };
    }
    const base = settingsStore.get();
    const effective = mergeSettings(base, overrides);
    const formatted = formatConversationTranscript(conv, effective);

    let savedFilePath: string | undefined;
    let copiedToClipboard = false;
    let clipboardError: string | undefined;

    if (effective.outputMode === 'file') {
      savedFilePath = saveTranscriptToFile(conv, formatted.content, effective);
      if (effective.copyFilePathWhenFileMode && savedFilePath) {
        const includePrefixInClipboard =
          effective.fileModePrefixPlacement === 'clipboard_only' ||
          effective.fileModePrefixPlacement === 'both';
        const refText =
          includePrefixInClipboard && effective.prefixPrompt.trim()
            ? `${effective.prefixPrompt.trim()}\n\n对话历史文件路径: ${savedFilePath}`
            : savedFilePath;
        const clip = await copyTextToClipboard(refText);
        copiedToClipboard = clip.ok;
        clipboardError = clip.error;
      }
    } else {
      const clip = await copyTextToClipboard(formatted.content);
      copiedToClipboard = clip.ok;
      clipboardError = clip.error;
    }

    const summary = [
      `Exported "${conv.title}" (${formatted.stats.charCount} chars, ~${formatted.stats.estimatedTokens} tokens).`,
      savedFilePath ? `Saved file: ${savedFilePath}` : '',
      copiedToClipboard ? 'Copied to system clipboard.' : clipboardError ? `Clipboard error: ${clipboardError}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: {
        ok: true,
        conversationId,
        savedFilePath,
        copiedToClipboard,
        clipboardError,
        stats: formatted.stats,
      },
    };
  },
);

// 3. App-only tools (hidden from model, called by the MCP App UI)
const APP_ONLY_META = { ui: { visibility: ['app'] } };

server.registerTool(
  'app_get_dashboard',
  {
    title: 'App Get Dashboard',
    description: 'Load projects, conversations, settings, and status for the History Manager UI.',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const data = await agyClient.listAll(true);
    const settings = settingsStore.get();
    const activeConv = data.conversations.find((c) => c.isCurrent) || data.conversations[0] || null;
    const currentConversationId = activeConv?.id || agyClient.currentConversationId || null;
    const currentProjectId = agyClient.currentProjectId || activeConv?.projectId || null;
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: {
        apiConnected: data.apiConnected,
        apiError: data.apiError,
        currentProjectId,
        currentConversationId,
        projects: data.projects,
        conversations: data.conversations,
        settings,
      },
    };
  },
);

server.registerTool(
  'app_get_active_conversation',
  {
    title: 'App Get Active Conversation',
    description: 'Detect the currently viewed Antigravity conversation in real time.',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const activeId = agyClient.currentConversationId;
    if (!activeId) {
      return {
        content: [{ type: 'text', text: 'OK' }],
        structuredContent: { activeConversation: null },
      };
    }
    const conv = await agyClient.getConversation(activeId);
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: { activeConversation: conv },
    };
  },
);

server.registerTool(
  'app_export_active_conversation',
  {
    title: 'App Export Active Conversation',
    description: 'Detect the currently viewed conversation in real time and export it immediately.',
    inputSchema: {
      settingsOverride: z.object(exportSettingsPatchSchema).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ settingsOverride }) => {
    const activeId = agyClient.currentConversationId;
    if (!activeId) {
      return {
        isError: true,
        content: [{ type: 'text', text: '未能检测到当前正在查看的对话' }],
      };
    }
    const conv = await agyClient.getConversation(activeId);
    if (!conv) {
      return {
        isError: true,
        content: [{ type: 'text', text: `未找到当前会话: ${activeId}` }],
      };
    }
    const effective = mergeSettings(settingsStore.get(), settingsOverride);
    const formatted = formatConversationTranscript(conv, effective);

    let savedFilePath: string | undefined;
    let copiedToClipboard = false;
    let clipboardError: string | undefined;
    let clipboardPayload = formatted.content;

    if (effective.outputMode === 'file') {
      savedFilePath = saveTranscriptToFile(conv, formatted.content, effective);
      if (effective.copyFilePathWhenFileMode && savedFilePath) {
        const includePrefixInClipboard =
          effective.fileModePrefixPlacement === 'clipboard_only' ||
          effective.fileModePrefixPlacement === 'both';
        clipboardPayload =
          includePrefixInClipboard && effective.prefixPrompt.trim()
            ? `${effective.prefixPrompt.trim()}\n\n对话历史文件路径: ${savedFilePath}`
            : savedFilePath;
        const clip = await copyTextToClipboard(clipboardPayload);
        copiedToClipboard = clip.ok;
        clipboardError = clip.error;
      }
    } else {
      const clip = await copyTextToClipboard(formatted.content);
      copiedToClipboard = clip.ok;
      clipboardError = clip.error;
    }

    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: {
        ok: true,
        conversationId: conv.id,
        title: conv.title,
        projectName: conv.projectName,
        outputMode: effective.outputMode,
        fileModePrefixPlacement: effective.fileModePrefixPlacement,
        savedFilePath: savedFilePath || null,
        copiedToClipboard,
        clipboardError: clipboardError || null,
        stats: formatted.stats,
        fallbackCopyText: clipboardPayload.length <= 200_000 ? clipboardPayload : null,
      },
    };
  },
);

server.registerTool(
  'app_update_conversations',
  {
    title: 'App Update Conversations',
    description: 'Archive, unarchive, rename, pin, or star conversations from the UI.',
    inputSchema: {
      conversationIds: z.array(z.string()).min(1),
      annotations: z.object({
        title: z.string().optional(),
        archived: z.boolean().optional(),
        pinned: z.boolean().optional(),
        starred: z.boolean().optional(),
      }),
    },
    _meta: APP_ONLY_META,
  },
  async ({ conversationIds, annotations }) => {
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of conversationIds) {
      try {
        await agyClient.updateConversation(id, annotations);
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: {
        ok: results.every((r) => r.ok),
        results,
      },
    };
  },
);

server.registerTool(
  'app_delete_conversations',
  {
    title: 'App Delete Conversations',
    description: 'Delete one or more conversations from the UI.',
    inputSchema: {
      conversationIds: z.array(z.string()).min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ conversationIds }) => {
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of conversationIds) {
      try {
        await agyClient.deleteConversation(id);
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: {
        ok: results.every((r) => r.ok),
        results,
      },
    };
  },
);

server.registerTool(
  'app_preview_transcript',
  {
    title: 'App Preview Transcript',
    description: 'Preview formatted transcript and stats for a conversation.',
    inputSchema: {
      conversationId: z.string(),
      settingsOverride: z.object(exportSettingsPatchSchema).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ conversationId, settingsOverride }) => {
    const conv = await agyClient.getConversation(conversationId);
    if (!conv) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Conversation not found' }],
      };
    }
    const effective = mergeSettings(settingsStore.get(), settingsOverride);
    const formatted = formatConversationTranscript(conv, effective);
    const MAX_PREVIEW_CHARS = 120_000;
    const truncatedPreview =
      formatted.content.length > MAX_PREVIEW_CHARS
        ? `${formatted.content.slice(0, MAX_PREVIEW_CHARS)}\n\n... [预览已截断，完整导出包含全部 ${formatted.content.length} 字符]`
        : formatted.content;

    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: {
        conversationId: conv.id,
        title: conv.title,
        projectName: conv.projectName,
        preview: truncatedPreview,
        isPreviewTruncated: formatted.content.length > MAX_PREVIEW_CHARS,
        stats: formatted.stats,
      },
    };
  },
);

server.registerTool(
  'app_export_conversation',
  {
    title: 'App Export Conversation',
    description: 'Execute copy/save export of a conversation transcript.',
    inputSchema: {
      conversationId: z.string(),
      settingsOverride: z.object(exportSettingsPatchSchema).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ conversationId, settingsOverride }) => {
    const conv = await agyClient.getConversation(conversationId);
    if (!conv) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Conversation not found' }],
      };
    }
    const effective = mergeSettings(settingsStore.get(), settingsOverride);
    const formatted = formatConversationTranscript(conv, effective);

    let savedFilePath: string | undefined;
    let copiedToClipboard = false;
    let clipboardError: string | undefined;
    let clipboardPayload = formatted.content;

    if (effective.outputMode === 'file') {
      savedFilePath = saveTranscriptToFile(conv, formatted.content, effective);
      if (effective.copyFilePathWhenFileMode && savedFilePath) {
        const includePrefixInClipboard =
          effective.fileModePrefixPlacement === 'clipboard_only' ||
          effective.fileModePrefixPlacement === 'both';
        clipboardPayload =
          includePrefixInClipboard && effective.prefixPrompt.trim()
            ? `${effective.prefixPrompt.trim()}\n\n对话历史文件路径: ${savedFilePath}`
            : savedFilePath;
        const clip = await copyTextToClipboard(clipboardPayload);
        copiedToClipboard = clip.ok;
        clipboardError = clip.error;
      }
    } else {
      const clip = await copyTextToClipboard(formatted.content);
      copiedToClipboard = clip.ok;
      clipboardError = clip.error;
    }

    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: {
        ok: true,
        outputMode: effective.outputMode,
        fileModePrefixPlacement: effective.fileModePrefixPlacement,
        savedFilePath: savedFilePath || null,
        copiedToClipboard,
        clipboardError: clipboardError || null,
        stats: formatted.stats,
        // Return clipboardPayload only if reasonably small so iframe can also fallback-copy if needed
        fallbackCopyText: clipboardPayload.length <= 200_000 ? clipboardPayload : null,
      },
    };
  },
);

server.registerTool(
  'app_save_settings',
  {
    title: 'App Save Settings',
    description: 'Persist export settings from the UI.',
    inputSchema: {
      settings: z.object(exportSettingsPatchSchema),
      reset: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ settings, reset }) => {
    const updated = reset ? settingsStore.reset() : settingsStore.update(settings as Partial<ExportSettings>);
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: { settings: updated },
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[agy-history] Fatal server error:', err);
  process.exit(1);
});
