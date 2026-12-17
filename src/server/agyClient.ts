import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConversationItem, ProjectInfo } from './types.js';

export const GEMINI_DIR = path.join(os.homedir(), '.gemini');
export const PROJECTS_DIR = path.join(GEMINI_DIR, 'config', 'projects');
export const BRAIN_DIR = path.join(GEMINI_DIR, 'antigravity', 'brain');
export const DAEMON_DIR = path.join(GEMINI_DIR, 'antigravity', 'daemon');
export const ANNOTATIONS_DIR = path.join(GEMINI_DIR, 'antigravity', 'annotations');

interface HubDiscoveryFile {
  pid?: number;
  httpPort?: number;
  httpsPort?: number;
  lsVersion?: string;
  csrfToken?: string;
}

interface ResolvedEndpoint {
  lsAddress: string;
  csrfToken: string;
  source: 'env' | 'daemon';
  pid?: number;
}

function isPidAlive(pid?: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

interface RawProjectConfig {
  id?: string;
  name?: string;
  projectResources?: {
    resources?: Array<{ folderUri?: string }>;
  };
}

interface RawConversation {
  id: string;
  metadata?: {
    createTime?: string;
    projectId?: string;
    environmentId?: string;
    parentConversationId?: string;
    rootConversationId?: string;
    tags?: string[];
  };
  annotations?: {
    title?: string;
    tags?: string[];
    archived?: boolean;
    pinned?: boolean;
    starred?: boolean;
    conversationGroupId?: string;
  };
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

function decodeFolderUri(uri?: string): string | undefined {
  if (!uri) return undefined;
  try {
    const cleaned = uri.replace(/^file:\/\/\//i, '');
    const decoded = decodeURIComponent(cleaned);
    // On Windows, e.g. "m:/Py_Project/..."
    if (/^[a-zA-Z]:/.test(decoded)) {
      return decoded;
    }
    return '/' + decoded;
  } catch {
    return uri;
  }
}

export function loadProjectsMap(): Map<string, { id: string; name: string; folderPath?: string }> {
  const map = new Map<string, { id: string; name: string; folderPath?: string }>();
  map.set('outside-of-project', {
    id: 'outside-of-project',
    name: '未归属项目 (Outside of Project)',
  });
  map.set('default-cli-project', {
    id: 'default-cli-project',
    name: 'CLI Project',
  });

  if (!fs.existsSync(PROJECTS_DIR)) return map;
  try {
    const files = fs.readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(PROJECTS_DIR, file), 'utf-8')) as RawProjectConfig;
        const id = raw.id || file.replace(/\.json$/, '');
        const folderPath = decodeFolderUri(raw.projectResources?.resources?.[0]?.folderUri);
        const fallbackName =
          id === 'outside-of-project'
            ? '未归属项目 (Outside of Project)'
            : folderPath
              ? path.basename(folderPath)
              : id;
        const name = raw.name?.trim() || fallbackName;
        map.set(id, { id, name, folderPath });
      } catch {
        // skip invalid project file
      }
    }
  } catch {
    // ignore read dir errors
  }
  return map;
}

export function getTranscriptFileInfo(conversationId: string): {
  exists: boolean;
  fullPath?: string;
  sourceFile: 'transcript_full.jsonl' | 'transcript.jsonl' | 'none';
  sizeBytes: number;
} {
  const logsDir = path.join(BRAIN_DIR, conversationId, '.system_generated', 'logs');
  const full = path.join(logsDir, 'transcript_full.jsonl');
  if (fs.existsSync(full)) {
    const stat = fs.statSync(full);
    return { exists: true, fullPath: full, sourceFile: 'transcript_full.jsonl', sizeBytes: stat.size };
  }
  const compact = path.join(logsDir, 'transcript.jsonl');
  if (fs.existsSync(compact)) {
    const stat = fs.statSync(compact);
    return { exists: true, fullPath: compact, sourceFile: 'transcript.jsonl', sizeBytes: stat.size };
  }
  return { exists: false, sourceFile: 'none', sizeBytes: 0 };
}

export function detectActiveConversationId(): string | undefined {
  const envId = process.env.ANTIGRAVITY_CONVERSATION_ID?.trim();
  if (envId) return envId;

  if (!fs.existsSync(ANNOTATIONS_DIR)) return undefined;
  try {
    const files = fs.readdirSync(ANNOTATIONS_DIR).filter((f) => f.endsWith('.pbtxt'));
    let bestId: string | undefined;
    let bestScore = -1;

    for (const file of files) {
      const full = path.join(ANNOTATIONS_DIR, file);
      try {
        const text = fs.readFileSync(full, 'utf-8');
        const m = text.match(/last_user_view_time\s*:\s*\{\s*seconds\s*:\s*(\d+)(?:\s+nanos\s*:\s*(\d+))?/);
        let score = 0;
        if (m && m[1]) {
          score = Number(m[1]) * 1000 + Math.floor((Number(m[2] || '0') || 0) / 1e6);
        } else {
          score = fs.statSync(full).mtimeMs;
        }
        if (score > bestScore) {
          bestScore = score;
          bestId = file.replace(/\.pbtxt$/, '');
        }
      } catch {
        // skip unreadable annotation file
      }
    }
    return bestId;
  } catch {
    return undefined;
  }
}

export class AntigravityClient {
  private cachedEndpoint: ResolvedEndpoint | null = null;

  get currentConversationId(): string | undefined {
    return detectActiveConversationId();
  }

  get currentProjectId(): string | undefined {
    return process.env.ANTIGRAVITY_PROJECT_ID?.trim() || undefined;
  }

  private async probeEndpoint(lsAddress: string, csrfToken: string): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`http://${lsAddress}/product.v1.ConversationService/ListConversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrfToken,
        },
        body: JSON.stringify({ pageSize: 1, includeArchived: false }),
        signal: controller.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private discoverDaemonCandidates(): ResolvedEndpoint[] {
    if (!fs.existsSync(DAEMON_DIR)) return [];
    try {
      const files = fs
        .readdirSync(DAEMON_DIR)
        .filter((f) => /^hub_\d+\.json$/i.test(f))
        .map((f) => {
          const full = path.join(DAEMON_DIR, f);
          const stat = fs.statSync(full);
          return { full, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      const alive: ResolvedEndpoint[] = [];
      const fallback: ResolvedEndpoint[] = [];

      for (const f of files) {
        try {
          const data = JSON.parse(fs.readFileSync(f.full, 'utf-8')) as HubDiscoveryFile;
          if (!data.httpPort || !data.csrfToken) continue;
          const ep: ResolvedEndpoint = {
            lsAddress: `127.0.0.1:${data.httpPort}`,
            csrfToken: data.csrfToken,
            source: 'daemon',
            pid: data.pid,
          };
          if (isPidAlive(data.pid)) {
            alive.push(ep);
          } else {
            fallback.push(ep);
          }
        } catch {
          // ignore malformed hub file
        }
      }
      // Prefer live PIDs first, then newest few as backup
      return [...alive, ...fallback.slice(0, 3)];
    } catch {
      return [];
    }
  }

  private async resolveEndpoint(forceRefresh = false): Promise<ResolvedEndpoint | null> {
    if (!forceRefresh && this.cachedEndpoint) {
      if (this.cachedEndpoint.source === 'env' || isPidAlive(this.cachedEndpoint.pid)) {
        return this.cachedEndpoint;
      }
      this.cachedEndpoint = null;
    }

    // 1. Check explicit environment variables first
    const envAddr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
    const envCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (envAddr && envCsrf) {
      if (await this.probeEndpoint(envAddr, envCsrf)) {
        this.cachedEndpoint = { lsAddress: envAddr, csrfToken: envCsrf, source: 'env' };
        return this.cachedEndpoint;
      }
    }

    // 2. Auto-discover from ~/.gemini/antigravity/daemon/hub_*.json
    const candidates = this.discoverDaemonCandidates();
    for (const candidate of candidates) {
      if (await this.probeEndpoint(candidate.lsAddress, candidate.csrfToken)) {
        this.cachedEndpoint = candidate;
        return candidate;
      }
    }

    this.cachedEndpoint = null;
    return null;
  }

  private async rpc<T>(method: string, body: Record<string, unknown>, retry = true): Promise<T> {
    const endpoint = await this.resolveEndpoint(!retry);
    if (!endpoint) {
      throw new Error(
        '无法连接到运行中的 Antigravity Language Server（已检查环境变量及 ~/.gemini/antigravity/daemon/hub_*.json）。',
      );
    }
    const url = `http://${endpoint.lsAddress}/product.v1.ConversationService/${method}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': endpoint.csrfToken,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (retry) {
        this.cachedEndpoint = null;
        return this.rpc<T>(method, body, false);
      }
      throw err;
    }
    if (!res.ok) {
      if (retry && (res.status === 401 || res.status === 403)) {
        this.cachedEndpoint = null;
        return this.rpc<T>(method, body, false);
      }
      const text = await res.text().catch(() => '');
      throw new Error(`ConversationService/${method} failed (${res.status}): ${text || res.statusText}`);
    }
    return (await res.json()) as T;
  }

  async listAll(includeArchived = true): Promise<{
    apiConnected: boolean;
    apiError?: string;
    projects: ProjectInfo[];
    conversations: ConversationItem[];
  }> {
    const projectMap = loadProjectsMap();
    const currentId = this.currentConversationId;
    let rawList: RawConversation[] = [];
    let apiConnected = false;
    let apiError: string | undefined;

    const endpoint = await this.resolveEndpoint();
    if (endpoint) {
      try {
        let pageToken: string | undefined;
        let safety = 0;
        do {
          const payload: Record<string, unknown> = {
            pageSize: 100,
            includeArchived,
          };
          if (pageToken) payload.pageToken = pageToken;
          const resp = await this.rpc<{ conversations?: RawConversation[]; nextPageToken?: string }>(
            'ListConversations',
            payload,
          );
          if (Array.isArray(resp.conversations)) {
            rawList.push(...resp.conversations);
          }
          pageToken = resp.nextPageToken || undefined;
          safety += 1;
        } while (pageToken && safety < 50);
        apiConnected = true;
      } catch (err) {
        apiError = err instanceof Error ? err.message : String(err);
      }
    } else {
      apiError = '未发现运行中的 Antigravity Language Server，已降级为本地只读扫描模式。';
    }

    // Fallback: scan brain dir when API is unavailable
    if (!apiConnected && fs.existsSync(BRAIN_DIR)) {
      try {
        const dirs = fs.readdirSync(BRAIN_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
        for (const d of dirs) {
          const info = getTranscriptFileInfo(d.name);
          if (!info.exists || !info.fullPath) continue;
          const stat = fs.statSync(info.fullPath);
          rawList.push({
            id: d.name,
            metadata: {
              projectId: 'outside-of-project',
              createTime: stat.birthtime.toISOString(),
            },
            annotations: {
              title: d.name,
              archived: false,
            },
            state: {
              summary: '(离线扫描模式)',
              runState: 'RUN_STATE_IDLE',
              updateTime: stat.mtime.toISOString(),
            },
          });
        }
      } catch {
        // ignore fallback errors
      }
    }

    const conversations: ConversationItem[] = rawList.map((c) => {
      const projectId = c.metadata?.projectId || 'outside-of-project';
      const proj = projectMap.get(projectId);
      const projectName = proj?.name || projectId;
      const tInfo = getTranscriptFileInfo(c.id);
      const title = c.annotations?.title?.trim() || c.state?.summary?.slice(0, 80)?.trim() || c.id;
      const tags = Array.from(new Set([...(c.metadata?.tags ?? []), ...(c.annotations?.tags ?? [])]));

      return {
        id: c.id,
        title,
        summary: c.state?.summary?.trim() || '',
        projectId,
        projectName,
        archived: Boolean(c.annotations?.archived),
        pinned: Boolean(c.annotations?.pinned),
        starred: Boolean(c.annotations?.starred),
        tags,
        runState: c.state?.runState || 'RUN_STATE_IDLE',
        createTime: c.metadata?.createTime || '',
        updateTime: c.state?.updateTime || c.metadata?.createTime || '',
        hasTranscript: tInfo.exists,
        transcriptSizeBytes: tInfo.sizeBytes,
        isCurrent: c.id === currentId,
      };
    });

    // Sort: pinned first, then most recently updated
    conversations.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.updateTime || '').localeCompare(a.updateTime || '');
    });

    // Aggregate projects
    const projectStats = new Map<string, ProjectInfo>();
    for (const [id, p] of projectMap.entries()) {
      projectStats.set(id, {
        id,
        name: p.name,
        folderPath: p.folderPath,
        totalCount: 0,
        activeCount: 0,
        archivedCount: 0,
      });
    }
    for (const conv of conversations) {
      let entry = projectStats.get(conv.projectId);
      if (!entry) {
        entry = {
          id: conv.projectId,
          name: conv.projectName,
          totalCount: 0,
          activeCount: 0,
          archivedCount: 0,
        };
        projectStats.set(conv.projectId, entry);
      }
      entry.totalCount += 1;
      if (conv.archived) {
        entry.archivedCount += 1;
      } else {
        entry.activeCount += 1;
      }
    }

    const currentConvObj = conversations.find((c) => c.id === currentId);
    const activeProjectId = this.currentProjectId || currentConvObj?.projectId;

    const projects = Array.from(projectStats.values())
      .filter((p) => p.totalCount > 0 || p.id === activeProjectId)
      .sort((a, b) => {
        if (a.id === activeProjectId) return -1;
        if (b.id === activeProjectId) return 1;
        if (a.id === 'outside-of-project') return 1;
        if (b.id === 'outside-of-project') return -1;
        return b.totalCount - a.totalCount || a.name.localeCompare(b.name);
      });

    return { apiConnected, apiError, projects, conversations };
  }

  async getConversation(conversationId: string): Promise<ConversationItem | null> {
    const endpoint = await this.resolveEndpoint();
    if (endpoint) {
      try {
        const c = await this.rpc<RawConversation>('GetConversation', { conversationId });
        const projectMap = loadProjectsMap();
        const projectId = c.metadata?.projectId || 'outside-of-project';
        const projectName = projectMap.get(projectId)?.name || projectId;
        const tInfo = getTranscriptFileInfo(c.id);
        return {
          id: c.id,
          title: c.annotations?.title?.trim() || c.state?.summary?.slice(0, 80)?.trim() || c.id,
          summary: c.state?.summary?.trim() || '',
          projectId,
          projectName,
          archived: Boolean(c.annotations?.archived),
          pinned: Boolean(c.annotations?.pinned),
          starred: Boolean(c.annotations?.starred),
          tags: Array.from(new Set([...(c.metadata?.tags ?? []), ...(c.annotations?.tags ?? [])])),
          runState: c.state?.runState || 'RUN_STATE_IDLE',
          createTime: c.metadata?.createTime || '',
          updateTime: c.state?.updateTime || c.metadata?.createTime || '',
          hasTranscript: tInfo.exists,
          transcriptSizeBytes: tInfo.sizeBytes,
          isCurrent: c.id === this.currentConversationId,
        };
      } catch {
        // fall through
      }
    }
    const tInfo = getTranscriptFileInfo(conversationId);
    if (!tInfo.exists) return null;
    return {
      id: conversationId,
      title: conversationId,
      summary: '',
      projectId: 'outside-of-project',
      projectName: '未归属项目 (Outside of Project)',
      archived: false,
      pinned: false,
      starred: false,
      tags: [],
      runState: 'RUN_STATE_IDLE',
      createTime: '',
      updateTime: '',
      hasTranscript: true,
      transcriptSizeBytes: tInfo.sizeBytes,
      isCurrent: conversationId === this.currentConversationId,
    };
  }

  async updateConversation(
    conversationId: string,
    annotations: {
      title?: string;
      archived?: boolean;
      pinned?: boolean;
      starred?: boolean;
    },
  ): Promise<void> {
    await this.rpc('UpdateConversation', { conversationId, annotations });
  }

  async deleteConversation(conversationId: string): Promise<void> {
    await this.rpc('DeleteConversation', { conversationId });
  }
}
