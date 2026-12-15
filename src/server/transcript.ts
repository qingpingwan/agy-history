import fs from 'node:fs';
import path from 'node:path';
import { getTranscriptFileInfo } from './agyClient.js';
import { expandHomePath } from './settings.js';
import type { ConversationItem, ExportSettings, FormattedTranscriptResult, TranscriptStats } from './types.js';

interface RawTranscriptStep {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  model?: string;
  content?: string;
  thinking?: string;
  tool_calls?: Array<{
    name?: string;
    args?: Record<string, unknown> | string;
  }>;
}

interface ParsedTurn {
  role: 'user' | 'assistant' | 'tool_result';
  timestamp?: string;
  model?: string;
  text?: string;
  thinking?: string;
  toolCalls?: Array<{ name: string; args: unknown }>;
  toolName?: string;
}

function cleanUserInput(raw: string): string {
  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (reqMatch && reqMatch[1]) {
    return reqMatch[1].trim();
  }
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim();
}

function formatToolArgs(args: unknown): string {
  if (args === undefined || args === null) return '{}';
  if (typeof args === 'string') return args;
  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return String(args);
  }
}

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n... [已截断 ${omitted} 字符]`;
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
  }
  const nonCjk = text.length - cjk;
  return Math.ceil(cjk * 1.5 + nonCjk / 4);
}

export function formatConversationTranscript(
  conv: ConversationItem,
  settings: ExportSettings,
): FormattedTranscriptResult {
  const info = getTranscriptFileInfo(conv.id);
  const stats: TranscriptStats = {
    totalSteps: 0,
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    thinkingBlocks: 0,
    charCount: 0,
    estimatedTokens: 0,
    sourceFile: info.sourceFile,
  };

  if (!info.exists || !info.fullPath) {
    const emptyMsg = '(未找到该会话的本地 transcript 日志文件)';
    return {
      conversationId: conv.id,
      title: conv.title,
      projectName: conv.projectName,
      content: emptyMsg,
      stats,
    };
  }

  const rawLines = fs.readFileSync(info.fullPath, 'utf-8').split(/\r?\n/);
  const steps: RawTranscriptStep[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      steps.push(JSON.parse(trimmed) as RawTranscriptStep);
    } catch {
      // skip malformed line
    }
  }

  stats.totalSteps = steps.length;
  const turns: ParsedTurn[] = [];
  const pendingToolNames: string[] = [];

  for (const step of steps) {
    if (step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') {
      const cleaned = cleanUserInput(step.content || '');
      if (!cleaned) continue;
      stats.userMessages += 1;
      pendingToolNames.length = 0;
      turns.push({
        role: 'user',
        timestamp: step.created_at,
        text: cleaned,
      });
    } else if (step.type === 'PLANNER_RESPONSE') {
      const thinking = step.thinking?.trim() || '';
      const text = step.content?.trim() || '';
      const toolCalls = (step.tool_calls || []).map((tc) => ({
        name: tc.name || 'unknown_tool',
        args: tc.args ?? {},
      }));

      if (thinking) stats.thinkingBlocks += 1;
      if (text) stats.assistantMessages += 1;
      if (toolCalls.length > 0) {
        stats.toolCalls += toolCalls.length;
        for (const tc of toolCalls) {
          pendingToolNames.push(tc.name);
        }
      }

      const keepThinking = settings.includeThinking && Boolean(thinking);
      const keepTools = settings.includeToolCalls && toolCalls.length > 0;
      if (!text && !keepThinking && !keepTools) continue;

      turns.push({
        role: 'assistant',
        timestamp: step.created_at,
        model: step.model,
        text: text || undefined,
        thinking: keepThinking ? thinking : undefined,
        toolCalls: keepTools ? toolCalls : undefined,
      });
    } else if (step.type === 'GENERIC' && step.content) {
      const toolName = pendingToolNames.shift() || 'tool';
      if (!settings.includeToolCalls || !settings.includeToolResults) continue;
      const body = truncateText(step.content.trim(), settings.maxToolResultChars);
      turns.push({
        role: 'tool_result',
        timestamp: step.created_at,
        toolName,
        text: body,
      });
    }
  }

  let output = '';
  if (settings.fileFormat === 'json') {
    const jsonObj = {
      prefixPrompt: settings.prefixPrompt || undefined,
      metadata: settings.includeMetadata
        ? {
            conversationId: conv.id,
            title: conv.title,
            projectId: conv.projectId,
            projectName: conv.projectName,
            archived: conv.archived,
            createTime: conv.createTime,
            updateTime: conv.updateTime,
            exportedAt: new Date().toISOString(),
          }
        : undefined,
      turns: turns.map((t) => ({
        role: t.role,
        ...(settings.includeTimestamps && t.timestamp ? { timestamp: t.timestamp } : {}),
        ...(t.model ? { model: t.model } : {}),
        ...(t.toolName ? { toolName: t.toolName } : {}),
        ...(t.thinking ? { thinking: t.thinking } : {}),
        ...(t.toolCalls ? { toolCalls: t.toolCalls } : {}),
        ...(t.text ? { content: t.text } : {}),
      })),
    };
    output = JSON.stringify(jsonObj, null, 2);
  } else if (settings.fileFormat === 'txt') {
    const parts: string[] = [];
    if (settings.prefixPrompt.trim()) {
      parts.push(settings.prefixPrompt.trim());
      parts.push('============================================================');
    }
    if (settings.includeMetadata) {
      parts.push(
        [
          `对话标题: ${conv.title}`,
          `所属项目: ${conv.projectName}`,
          `会话 ID: ${conv.id}`,
          `归档状态: ${conv.archived ? '已归档' : '活跃'}`,
          conv.createTime ? `创建时间: ${conv.createTime}` : '',
          conv.updateTime ? `更新时间: ${conv.updateTime}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      parts.push('------------------------------------------------------------');
    }
    for (const turn of turns) {
      const ts = settings.includeTimestamps && turn.timestamp ? ` [${turn.timestamp}]` : '';
      if (turn.role === 'user') {
        parts.push(`[USER]${ts}\n${turn.text}`);
      } else if (turn.role === 'assistant') {
        const blocks: string[] = [];
        if (turn.thinking) {
          blocks.push(`[THINKING]\n${turn.thinking}`);
        }
        if (turn.toolCalls && turn.toolCalls.length > 0) {
          const callsStr = turn.toolCalls
            .map((tc) => `- ${tc.name}(${formatToolArgs(tc.args)})`)
            .join('\n');
          blocks.push(`[TOOL CALLS]\n${callsStr}`);
        }
        if (turn.text) {
          blocks.push(turn.text);
        }
        parts.push(`[ASSISTANT]${ts}\n${blocks.join('\n\n')}`);
      } else if (turn.role === 'tool_result') {
        parts.push(`[TOOL RESULT: ${turn.toolName}]${ts}\n${turn.text}`);
      }
    }
    output = parts.join('\n\n');
  } else {
    // Markdown format (default)
    const parts: string[] = [];
    if (settings.prefixPrompt.trim()) {
      parts.push(settings.prefixPrompt.trim());
      parts.push('---');
    }
    if (settings.includeMetadata) {
      parts.push(
        [
          `# ${conv.title}`,
          '',
          `- **所属项目**: ${conv.projectName}`,
          `- **会话 ID**: \`${conv.id}\``,
          `- **状态**: ${conv.archived ? '已归档 (Archived)' : '活跃 (Active)'}`,
          conv.createTime ? `- **创建时间**: ${conv.createTime}` : '',
          conv.updateTime ? `- **更新时间**: ${conv.updateTime}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      parts.push('---');
    }

    for (const turn of turns) {
      const ts = settings.includeTimestamps && turn.timestamp ? ` <sub>${turn.timestamp}</sub>` : '';
      if (turn.role === 'user') {
        parts.push(`## User${ts}\n\n${turn.text}`);
      } else if (turn.role === 'assistant') {
        const blocks: string[] = [];
        if (turn.thinking) {
          blocks.push(`### Thinking\n\n> ${turn.thinking.replace(/\n/g, '\n> ')}`);
        }
        if (turn.toolCalls && turn.toolCalls.length > 0) {
          const callsMd = turn.toolCalls
            .map((tc) => `#### Tool Call: \`${tc.name}\`\n\`\`\`json\n${formatToolArgs(tc.args)}\n\`\`\``)
            .join('\n\n');
          blocks.push(callsMd);
        }
        if (turn.text) {
          blocks.push(turn.text);
        }
        parts.push(`## Assistant${ts}\n\n${blocks.join('\n\n')}`);
      } else if (turn.role === 'tool_result') {
        parts.push(`#### Tool Result: \`${turn.toolName}\`${ts}\n\`\`\`text\n${turn.text}\n\`\`\``);
      }
    }
    output = parts.join('\n\n');
  }

  stats.charCount = output.length;
  stats.estimatedTokens = estimateTokens(output);

  return {
    conversationId: conv.id,
    title: conv.title,
    projectName: conv.projectName,
    content: output,
    stats,
  };
}

function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 60) || 'conversation'
  );
}

export function saveTranscriptToFile(
  conv: ConversationItem,
  content: string,
  settings: ExportSettings,
): string {
  const dir = expandHomePath(settings.saveDirectory);
  fs.mkdirSync(dir, { recursive: true });
  const ext = settings.fileFormat === 'json' ? 'json' : settings.fileFormat === 'txt' ? 'txt' : 'md';
  const datePart = (conv.updateTime || new Date().toISOString()).slice(0, 10);
  const safeTitle = sanitizeFilename(conv.title);
  const shortId = conv.id.slice(0, 8);

  let baseName: string;
  if (settings.filenamePattern === 'id') {
    baseName = conv.id;
  } else if (settings.filenamePattern === 'title-id') {
    baseName = `${safeTitle}_${shortId}`;
  } else {
    baseName = `${datePart}_${safeTitle}_${shortId}`;
  }

  const targetPath = path.join(dir, `${baseName}.${ext}`);
  fs.writeFileSync(targetPath, content, 'utf-8');
  return targetPath;
}
