import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileText,
  Folder,
  FolderKanban,
  History,
  MessageSquarePlus,
  Pencil,
  Pin,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ConversationItem,
  ExportSettings,
  FileFormat,
  FileModePrefixPlacement,
  FilenamePattern,
  OutputMode,
  ProjectInfo,
  TranscriptStats,
} from '../server/types';

interface DashboardData {
  apiConnected: boolean;
  apiError?: string;
  currentProjectId: string | null;
  currentConversationId: string | null;
  projects: ProjectInfo[];
  conversations: ConversationItem[];
  settings: ExportSettings;
}

interface PreviewData {
  conversationId: string;
  title: string;
  projectName: string;
  preview: string;
  isPreviewTruncated: boolean;
  stats: TranscriptStats;
}

const PREFIX_SLOT_LABELS = ['待选 1', '待选 2', '待选 3'] as const;

function formatRelativeTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [canUpdateContext, setCanUpdateContext] = useState(false);

  const [activeTab, setActiveTab] = useState<'manager' | 'settings'>('manager');
  const [loading, setLoading] = useState(true);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 760 : false,
  );
  const [activeConv, setActiveConv] = useState<ConversationItem | null>(null);
  const [quickExporting, setQuickExporting] = useState(false);
  const [quickExportDone, setQuickExportDone] = useState(false);

  const [apiConnected, setApiConnected] = useState(true);
  const [apiError, setApiError] = useState<string | undefined>();
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [settings, setSettings] = useState<ExportSettings | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);

  // Filters & selection
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);

  // Preview state
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);

  // Rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Delete confirmation modal
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[]>([]);

  // Toast
  const [toast, setToast] = useState<{ type: 'info' | 'success' | 'error'; message: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const callTool = useCallback(async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const app = appRef.current;
    if (!app) throw new Error('MCP App 未连接');
    const result = await app.callServerTool({ name, arguments: args });
    if (result.isError) {
      const errText =
        (result.content?.[0] && 'text' in result.content[0] ? result.content[0].text : '') || '操作失败';
      throw new Error(errText);
    }
    return (result.structuredContent ?? {}) as T;
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await callTool<DashboardData>('app_get_dashboard');
      setApiConnected(Boolean(data.apiConnected));
      setApiError(data.apiError);
      setCurrentProjectId(data.currentProjectId);
      setProjects(data.projects || []);
      setConversations(data.conversations || []);
      const detectedActive =
        (data.conversations || []).find((c) => c.id === data.currentConversationId || c.isCurrent) ||
        (data.conversations || [])[0] ||
        null;
      setActiveConv(detectedActive);
      if (data.settings) {
        setSettings(data.settings);
        setSettingsDirty(false);
      }
    } catch (err) {
      showToast(`加载失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [callTool, showToast]);

  // Connect MCP App SDK
  useEffect(() => {
    const app = new McpApp({ name: 'AGY History Manager', version: '1.0.0' }, {});
    appRef.current = app;

    app.ontoolresult = (result) => {
      const sc = result.structuredContent as { initialProjectId?: string; initialFilter?: 'all' | 'active' | 'archived' } | undefined;
      if (sc?.initialProjectId) setSelectedProjectId(sc.initialProjectId);
      if (sc?.initialFilter) setStatusFilter(sc.initialFilter);
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app
      .connect()
      .then(() => {
        const ctx = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps = app.getHostCapabilities();
        setCanUpdateContext(Boolean(caps?.updateModelContext));
        setConnected(true);
      })
      .catch((err) => {
        showToast(`连接宿主失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
        setLoading(false);
      });
  }, [showToast]);

  useEffect(() => {
    const onResize = () => setIsCompact(window.innerWidth <= 760);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const refreshActiveConversation = useCallback(async () => {
    if (!connected) return;
    try {
      const res = await callTool<{ activeConversation: ConversationItem | null }>(
        'app_get_active_conversation',
      );
      if (res.activeConversation) {
        setActiveConv(res.activeConversation);
      }
    } catch {
      // ignore transient poll errors
    }
  }, [connected, callTool]);

  useEffect(() => {
    if (!connected) return;
    const onFocus = () => {
      refreshActiveConversation();
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') refreshActiveConversation();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshActiveConversation();
    }, 5000);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(timer);
    };
  }, [connected, refreshActiveConversation]);

  useEffect(() => {
    if (connected) {
      loadDashboard();
    }
  }, [connected, loadDashboard]);

  // Load preview whenever selected conversation or settings change
  const loadPreview = useCallback(
    async (convId: string, overrideSettings?: ExportSettings | null) => {
      setPreviewLoading(true);
      try {
        const data = await callTool<PreviewData>('app_preview_transcript', {
          conversationId: convId,
          ...(overrideSettings ? { settingsOverride: overrideSettings } : {}),
        });
        setPreviewData(data);
      } catch (err) {
        setPreviewData(null);
        showToast(`预览加载失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        setPreviewLoading(false);
      }
    },
    [callTool, showToast],
  );

  useEffect(() => {
    if (selectedConvId && connected) {
      loadPreview(selectedConvId, settings);
    } else {
      setPreviewData(null);
    }
  }, [
    selectedConvId,
    connected,
    settings?.outputMode,
    settings?.fileFormat,
    settings?.fileModePrefixPlacement,
    settings?.includeToolCalls,
    settings?.includeToolResults,
    settings?.includeThinking,
    settings?.includeMetadata,
    settings?.includeTimestamps,
    settings?.prefixPrompt,
    loadPreview,
  ]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (selectedProjectId !== 'all' && c.projectId !== selectedProjectId) return false;
      if (statusFilter === 'active' && c.archived) return false;
      if (statusFilter === 'archived' && !c.archived) return false;
      if (q) {
        const hay = `${c.title} ${c.summary} ${c.id} ${c.projectName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [conversations, selectedProjectId, statusFilter, searchQuery]);

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId],
  );

  const totalArchivedCount = useMemo(
    () => conversations.filter((c) => c.archived).length,
    [conversations],
  );

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCheckAllVisible = () => {
    const visibleIds = filteredConversations.map((c) => c.id);
    const allChecked = visibleIds.length > 0 && visibleIds.every((id) => checkedIds.has(id));
    if (allChecked) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(visibleIds));
    }
  };

  const handleArchiveToggle = async (ids: string[], archived: boolean) => {
    if (!ids.length) return;
    setBusyIds((prev) => new Set([...prev, ...ids]));
    try {
      const res = await callTool<{ ok: boolean; results: Array<{ id: string; ok: boolean; error?: string }> }>(
        'app_update_conversations',
        { conversationIds: ids, annotations: { archived } },
      );
      const okCount = res.results.filter((r) => r.ok).length;
      if (okCount > 0) {
        showToast(archived ? `已归档 ${okCount} 条对话` : `已取消归档 ${okCount} 条对话`, 'success');
        setCheckedIds(new Set());
        await loadDashboard();
      } else {
        showToast(res.results[0]?.error || '操作失败', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const handleTogglePinOrStar = async (conv: ConversationItem, field: 'pinned' | 'starred') => {
    setBusyIds((prev) => new Set([...prev, conv.id]));
    try {
      await callTool('app_update_conversations', {
        conversationIds: [conv.id],
        annotations: { [field]: !conv[field] },
      });
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(conv.id);
        return next;
      });
    }
  };

  const handleRenameSubmit = async (convId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    try {
      await callTool('app_update_conversations', {
        conversationIds: [convId],
        annotations: { title: trimmed },
      });
      showToast('已更新对话标题', 'success');
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleConfirmDelete = async () => {
    const ids = [...deleteTargetIds];
    setDeleteTargetIds([]);
    if (!ids.length) return;
    setBusyIds((prev) => new Set([...prev, ...ids]));
    try {
      const res = await callTool<{ ok: boolean; results: Array<{ id: string; ok: boolean; error?: string }> }>(
        'app_delete_conversations',
        { conversationIds: ids },
      );
      const okCount = res.results.filter((r) => r.ok).length;
      if (okCount > 0) {
        showToast(`已永久删除 ${okCount} 条对话`, 'success');
        if (selectedConvId && ids.includes(selectedConvId)) {
          setSelectedConvId(null);
        }
        setCheckedIds(new Set());
        await loadDashboard();
      } else {
        showToast(res.results[0]?.error || '删除失败', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const handleExport = async (convId: string, overridePatch?: Partial<ExportSettings>) => {
    setBusyIds((prev) => new Set([...prev, convId]));
    try {
      const effectiveOverride = settings ? { ...settings, ...overridePatch } : overridePatch;
      const res = await callTool<{
        ok: boolean;
        outputMode: OutputMode;
        fileModePrefixPlacement?: FileModePrefixPlacement;
        savedFilePath: string | null;
        copiedToClipboard: boolean;
        clipboardError: string | null;
        fallbackCopyText: string | null;
      }>('app_export_conversation', {
        conversationId: convId,
        ...(effectiveOverride ? { settingsOverride: effectiveOverride } : {}),
      });

      let copied = res.copiedToClipboard;
      if (!copied && res.fallbackCopyText && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(res.fallbackCopyText);
          copied = true;
        } catch {
          // ignore
        }
      }

      const msgs: string[] = [];
      if (res.savedFilePath) msgs.push(`已保存文件: ${res.savedFilePath}`);
      if (copied) {
        if (res.outputMode === 'file') {
          msgs.push(
            res.fileModePrefixPlacement === 'file_only'
              ? '已将文件路径复制到剪贴板'
              : '已将引导语与文件路径复制到剪贴板',
          );
        } else {
          msgs.push('已复制完整对话历史到剪贴板');
        }
      } else if (res.clipboardError) {
        msgs.push(`剪贴板失败: ${res.clipboardError}`);
      }
      showToast(msgs.join(' | ') || '导出完成', copied || res.savedFilePath ? 'success' : 'error');
    } catch (err) {
      showToast(`导出失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(convId);
        return next;
      });
    }
  };

  const handleQuickExportActive = async () => {
    setQuickExporting(true);
    try {
      const res = await callTool<{
        ok: boolean;
        conversationId: string;
        title: string;
        projectName: string;
        outputMode: OutputMode;
        fileModePrefixPlacement?: FileModePrefixPlacement;
        savedFilePath: string | null;
        copiedToClipboard: boolean;
        clipboardError: string | null;
        fallbackCopyText: string | null;
      }>('app_export_active_conversation', settings ? { settingsOverride: settings } : {});

      let copied = res.copiedToClipboard;
      if (!copied && res.fallbackCopyText && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(res.fallbackCopyText);
          copied = true;
        } catch {
          // ignore
        }
      }

      const msgs: string[] = [`「${res.title}」`];
      if (res.savedFilePath) msgs.push(`已保存: ${res.savedFilePath}`);
      if (copied) {
        if (res.outputMode === 'file') {
          msgs.push(
            res.fileModePrefixPlacement === 'file_only' ? '已复制文件路径' : '已复制引导语与路径',
          );
        } else {
          msgs.push('已复制到剪贴板');
        }
      } else if (res.clipboardError) {
        msgs.push(`剪贴板失败: ${res.clipboardError}`);
      }
      showToast(msgs.join(' | '), copied || res.savedFilePath ? 'success' : 'error');
      setQuickExportDone(true);
      window.setTimeout(() => setQuickExportDone(false), 1800);
      refreshActiveConversation();
    } catch (err) {
      showToast(`一键导出失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setQuickExporting(false);
    }
  };

  const handleAttachToCurrentChat = async () => {
    if (!appRef.current || !previewData || !selectedConv) return;
    try {
      await appRef.current.updateModelContext({
        content: [
          {
            type: 'text',
            text: previewData.preview,
            _meta: {
              'com.google.antigravity/ui': {
                label: `历史参考: ${selectedConv.title}`,
              },
            },
          },
        ],
      });
      showToast(`已将「${selectedConv.title}」附加到当前对话上下文`, 'success');
    } catch (err) {
      showToast(`附加上下文失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const updateSettingsField = <K extends keyof ExportSettings>(
    key: K,
    value: ExportSettings[K],
    persistImmediately = false,
  ) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [key]: value };
      if (persistImmediately) {
        callTool<{ settings: ExportSettings }>('app_save_settings', { settings: { [key]: value } })
          .then((r) => {
            if (r.settings) setSettings(r.settings);
          })
          .catch(() => {});
      } else {
        setSettingsDirty(true);
      }
      return next;
    });
  };

  const handleSelectPrefixSlot = (slotIdx: 0 | 1 | 2) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const slots: [string, string, string] = prev.prefixPromptSlots
        ? [...prev.prefixPromptSlots] as [string, string, string]
        : [prev.prefixPrompt || '', '', ''];
      setSettingsDirty(true);
      return {
        ...prev,
        prefixPromptSlots: slots,
        activePrefixSlot: slotIdx,
        prefixPrompt: slots[slotIdx] ?? '',
      };
    });
  };

  const handleEditActivePrefixPrompt = (value: string) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const idx = prev.activePrefixSlot ?? 0;
      const slots: [string, string, string] = prev.prefixPromptSlots
        ? [...prev.prefixPromptSlots] as [string, string, string]
        : [prev.prefixPrompt || '', '', ''];
      slots[idx] = value;
      setSettingsDirty(true);
      return {
        ...prev,
        prefixPromptSlots: slots,
        activePrefixSlot: idx,
        prefixPrompt: value,
      };
    });
  };

  const handleSaveSettings = async () => {
    if (!settings) return;
    try {
      const res = await callTool<{ settings: ExportSettings }>('app_save_settings', { settings });
      if (res.settings) setSettings(res.settings);
      setSettingsDirty(false);
      showToast('导出与复制设置已保存', 'success');
    } catch (err) {
      showToast(`保存失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleResetSettings = async () => {
    try {
      const res = await callTool<{ settings: ExportSettings }>('app_save_settings', {
        settings: {},
        reset: true,
      });
      if (res.settings) setSettings(res.settings);
      setSettingsDirty(false);
      showToast('已恢复默认设置', 'success');
    } catch (err) {
      showToast(`重置失败: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const deleteTargets = useMemo(
    () => conversations.filter((c) => deleteTargetIds.includes(c.id)),
    [conversations, deleteTargetIds],
  );

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-icon">
            <History size={14} />
          </div>
          <span className="brand-title">{isCompact ? 'History Manager' : 'AGY History Manager'}</span>
          {isCompact ? (
            <span
              className={`status-dot ${apiConnected ? 'ok' : 'warn'}`}
              title={
                apiConnected
                  ? `已连接 ConversationService · ${conversations.length} 条会话`
                  : apiError || '离线只读模式'
              }
            />
          ) : (
            <span className="status-pill" title={apiError || '已连接 Antigravity ConversationService'}>
              <span className={`status-dot ${apiConnected ? 'ok' : 'warn'}`} />
              {apiConnected ? `已连接 · ${conversations.length} 会话` : '离线只读模式'}
            </span>
          )}
        </div>

        <div className="topbar-actions">
          <div className="tab-group">
            <button
              className={`tab-btn ${isCompact ? 'icon-only' : ''} ${activeTab === 'manager' ? 'active' : ''}`}
              onClick={() => setActiveTab('manager')}
              title="会话管理"
              aria-label="会话管理"
            >
              <FolderKanban size={14} />
              {!isCompact && <span>会话管理</span>}
            </button>
            <button
              className={`tab-btn ${isCompact ? 'icon-only' : ''} ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => setActiveTab('settings')}
              title="复制与导出设置"
              aria-label="复制与导出设置"
            >
              <Settings size={14} />
              {!isCompact && <span>复制与导出设置</span>}
              {settingsDirty &&
                (isCompact ? (
                  <span className="tab-dirty-dot" />
                ) : (
                  <span style={{ color: '#f59e0b' }}>●</span>
                ))}
            </button>
          </div>
          <button className="btn btn-icon" onClick={loadDashboard} disabled={loading} title="刷新会话列表">
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </header>

      {!apiConnected && apiError && (
        <div className="warning-banner">
          <AlertTriangle size={14} />
          <span>{apiError}（浏览和复制本地历史仍可用，归档/删除需连接 Language Server）</span>
        </div>
      )}

      {activeTab === 'manager' ? (
        <>
          {/* Quick Export Bar: 1-click export of the currently viewed conversation */}
          <div className="quick-export-bar">
            <div className="quick-export-info">
              <span className="badge badge-current">当前对话</span>
              <span className="quick-export-title" title={activeConv?.title || '未检测到活跃对话'}>
                {activeConv ? activeConv.title : '正在检测当前对话...'}
              </span>
              {!isCompact && activeConv && (
                <span className="quick-export-meta">
                  {activeConv.projectName} · {settings?.outputMode === 'file' ? '保存文件' : '复制文本'}
                </span>
              )}
            </div>
            <button
              className={`btn btn-quick-export ${quickExportDone ? 'just-done' : ''}`}
              disabled={quickExporting || !activeConv}
              onClick={handleQuickExportActive}
              title="自动检测当前正在查看的对话并按当前设置一键导出"
            >
              {quickExportDone ? (
                <>
                  <Check size={13} /> 已导出
                </>
              ) : (
                <>
                  <Zap size={13} />
                  {quickExporting
                    ? '导出中...'
                    : isCompact
                      ? settings?.outputMode === 'file'
                        ? '一键导出'
                        : '一键复制'
                      : settings?.outputMode === 'file'
                        ? '一键导出当前对话'
                        : '一键复制当前对话'}
                </>
              )}
            </button>
          </div>

          <div className={`workspace ${isCompact ? 'compact' : ''}`}>
          {/* Left Sidebar: Projects (hidden in compact aux_pane, replaced by dropdown) */}
          {!isCompact && (
            <aside className="projects-sidebar">
              <div className="sidebar-header">项目空间 ({projects.length})</div>
              <div className="projects-list">
                <button
                  className={`project-item ${selectedProjectId === 'all' ? 'active' : ''}`}
                  onClick={() => setSelectedProjectId('all')}
                >
                  <span className="project-name-wrap">
                    <FolderKanban size={14} />
                    <span className="project-name">全部项目</span>
                  </span>
                  <span className="project-counts">
                    <span className="count-pill">{conversations.length}</span>
                  </span>
                </button>

                {projects.map((p) => (
                  <button
                    key={p.id}
                    className={`project-item ${selectedProjectId === p.id ? 'active' : ''}`}
                    onClick={() => setSelectedProjectId(p.id)}
                    title={p.folderPath || p.id}
                  >
                    <span className="project-name-wrap">
                      <Folder size={14} />
                      <span className="project-name">
                        {p.name}
                        {p.id === currentProjectId ? ' ★' : ''}
                      </span>
                    </span>
                    <span className="project-counts">
                      {p.archivedCount > 0 && (
                        <span title={`含 ${p.archivedCount} 条已归档`} style={{ fontSize: 10 }}>
                          📦{p.archivedCount}
                        </span>
                      )}
                      <span className="count-pill">{p.totalCount}</span>
                    </span>
                  </button>
                ))}
              </div>
            </aside>
          )}

          {/* Center Pane: Conversations List */}
          {(!isCompact || !selectedConv) && (
          <section className="list-pane">
            <div className="list-toolbar">
              {isCompact && (
                <div className="compact-project-row">
                  <select
                    className="compact-project-select"
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                  >
                    <option value="all">全部项目 ({conversations.length})</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.totalCount}
                        {p.archivedCount > 0 ? ` · 含${p.archivedCount}归档` : ''})
                      </option>
                    ))}
                  </select>
                  <button className="btn btn-sm" onClick={toggleCheckAllVisible} title="全选 / 取消全选当前列表">
                    {filteredConversations.length > 0 &&
                    filteredConversations.every((c) => checkedIds.has(c.id))
                      ? '取消全选'
                      : '全选'}
                  </button>
                </div>
              )}
              <div className="search-box">
                <Search size={13} />
                <input
                  className="search-input"
                  placeholder="搜索标题、摘要或会话 ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div className="filter-pills">
                <button
                  className={`filter-pill ${statusFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('all')}
                >
                  全部 ({conversations.length})
                </button>
                <button
                  className={`filter-pill ${statusFilter === 'active' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('active')}
                >
                  活跃 ({conversations.length - totalArchivedCount})
                </button>
                <button
                  className={`filter-pill ${statusFilter === 'archived' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('archived')}
                >
                  已归档 ({totalArchivedCount})
                </button>
              </div>

              {!isCompact && (
                <button className="btn btn-sm" onClick={toggleCheckAllVisible} title="全选 / 取消全选当前列表">
                  {filteredConversations.length > 0 &&
                  filteredConversations.every((c) => checkedIds.has(c.id))
                    ? '取消全选'
                    : '全选'}
                </button>
              )}
            </div>

            {checkedIds.size > 0 && (
              <div className="batch-bar">
                <span>已选 {checkedIds.size} 条会话</span>
                <div className="batch-actions">
                  <button
                    className="btn btn-sm"
                    disabled={!apiConnected}
                    onClick={() => handleArchiveToggle(Array.from(checkedIds), true)}
                  >
                    <Archive size={12} /> 批量归档
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={!apiConnected}
                    onClick={() => handleArchiveToggle(Array.from(checkedIds), false)}
                  >
                    <ArchiveRestore size={12} /> 取消归档
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    disabled={!apiConnected}
                    onClick={() => setDeleteTargetIds(Array.from(checkedIds))}
                  >
                    <Trash2 size={12} /> 批量删除
                  </button>
                  <button className="btn btn-sm" onClick={() => setCheckedIds(new Set())}>
                    <X size={12} />
                  </button>
                </div>
              </div>
            )}

            <div className="conv-list">
              {loading ? (
                <div className="empty-state">正在加载对话历史...</div>
              ) : filteredConversations.length === 0 ? (
                <div className="empty-state">
                  <History size={28} />
                  <div>当前筛选条件下没有对话历史</div>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const isBusy = busyIds.has(conv.id);
                  const isSelected = selectedConvId === conv.id;
                  return (
                    <div
                      key={conv.id}
                      className={`conv-card ${isSelected ? 'selected' : ''} ${conv.archived ? 'archived' : ''}`}
                      onClick={() => setSelectedConvId(conv.id)}
                    >
                      <input
                        type="checkbox"
                        className="conv-checkbox"
                        checked={checkedIds.has(conv.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleCheck(conv.id)}
                      />

                      <div className="conv-body">
                        <div className="conv-title-row">
                          {renamingId === conv.id ? (
                            <input
                              className="form-input"
                              style={{ padding: '2px 6px', fontSize: 12.5 }}
                              value={renameDraft}
                              autoFocus
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleRenameSubmit(conv.id);
                                if (e.key === 'Escape') setRenamingId(null);
                              }}
                              onBlur={() => handleRenameSubmit(conv.id)}
                            />
                          ) : (
                            <span className="conv-title" title={conv.title}>
                              {conv.pinned && '📌 '}
                              {conv.starred && '⭐ '}
                              {conv.title}
                            </span>
                          )}

                          {conv.archived && (
                            <span className="badge badge-archived">
                              <Archive size={10} /> 已归档
                            </span>
                          )}
                          {conv.isCurrent && <span className="badge badge-current">当前会话</span>}
                        </div>

                        {conv.summary && conv.summary !== conv.title && (
                          <div className="conv-summary" title={conv.summary}>
                            {conv.summary}
                          </div>
                        )}

                        <div className="conv-meta-row">
                          <div className="conv-meta-left">
                            {selectedProjectId === 'all' && (
                              <span className="badge badge-project" title={conv.projectName}>
                                {conv.projectName}
                              </span>
                            )}
                            <span className="conv-meta-item">{formatRelativeTime(conv.updateTime)}</span>
                            <span className="conv-meta-item">
                              {conv.hasTranscript ? formatBytes(conv.transcriptSizeBytes) : '无日志'}
                            </span>
                          </div>

                          <div className="conv-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              className="btn btn-icon"
                              title="按当前设置一键复制/导出"
                              disabled={!conv.hasTranscript || isBusy}
                              onClick={() => handleExport(conv.id)}
                            >
                              {settings?.outputMode === 'file' ? <Download size={12} /> : <Copy size={12} />}
                            </button>
                            <button
                              className="btn btn-icon"
                              title="重命名"
                              disabled={!apiConnected || isBusy}
                              onClick={() => {
                                setRenamingId(conv.id);
                                setRenameDraft(conv.title);
                              }}
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              className="btn btn-icon"
                              title={conv.archived ? '取消归档' : '归档'}
                              disabled={!apiConnected || isBusy}
                              onClick={() => handleArchiveToggle([conv.id], !conv.archived)}
                            >
                              {conv.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
                            </button>
                            <button
                              className="btn btn-icon btn-danger"
                              title="永久删除"
                              disabled={!apiConnected || isBusy}
                              onClick={() => setDeleteTargetIds([conv.id])}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
          )}

          {/* Right Pane: Selected Conversation Preview & Copy/Export */}
          {(!isCompact || selectedConv) && (
          <section className="detail-pane">
            {!selectedConv ? (
              <div className="empty-state">
                <FileText size={30} />
                <div style={{ fontWeight: 600 }}>选择一条对话查看详情与复制预览</div>
                <div style={{ fontSize: 12 }}>
                  支持实时预览导出文本、切换工具调用/思考过程开关，并一键复制或保存为文件供其他 AI Agent 参考。
                </div>
              </div>
            ) : (
              <>
                <div className="detail-header">
                  <div className="detail-title-row">
                    {isCompact && (
                      <button
                        className="btn btn-sm"
                        onClick={() => setSelectedConvId(null)}
                        title="返回对话列表"
                      >
                        <ArrowLeft size={12} /> 返回
                      </button>
                    )}
                    <span className="detail-title" title={selectedConv.title}>
                      {selectedConv.title}
                    </span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        className="btn btn-icon"
                        title={selectedConv.pinned ? '取消置顶' : '置顶'}
                        disabled={!apiConnected}
                        onClick={() => handleTogglePinOrStar(selectedConv, 'pinned')}
                      >
                        <Pin size={12} />
                      </button>
                      <button
                        className="btn btn-icon"
                        title={selectedConv.starred ? '取消星标' : '加星标'}
                        disabled={!apiConnected}
                        onClick={() => handleTogglePinOrStar(selectedConv, 'starred')}
                      >
                        <Star size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="detail-sub">
                    <span>项目: {selectedConv.projectName}</span>
                    <span>•</span>
                    <span style={{ fontFamily: 'monospace' }}>{selectedConv.id.slice(0, 12)}…</span>
                    {selectedConv.archived && <span className="badge badge-archived">已归档</span>}
                  </div>
                </div>

                {previewData && (
                  <div className="stats-strip">
                    <div className="stat-card">
                      <div className="stat-label">用户 / 助手</div>
                      <div className="stat-value">
                        {previewData.stats.userMessages} / {previewData.stats.assistantMessages}
                      </div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">工具调用</div>
                      <div className="stat-value">{previewData.stats.toolCalls}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">思考块</div>
                      <div className="stat-value">{previewData.stats.thinkingBlocks}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">估算 Token</div>
                      <div className="stat-value">~{previewData.stats.estimatedTokens.toLocaleString()}</div>
                    </div>
                  </div>
                )}

                {settings && (
                  <div className="quick-toggles">
                    <select
                      className="form-select"
                      style={{ width: 'auto', padding: '3px 7px', fontSize: 11.5 }}
                      value={settings.outputMode}
                      onChange={(e) =>
                        updateSettingsField('outputMode', e.target.value as OutputMode, true)
                      }
                      title="输出模式"
                    >
                      <option value="text">模式: 复制文本</option>
                      <option value="file">模式: 保存文件</option>
                    </select>

                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={settings.includeToolCalls}
                        onChange={(e) =>
                          updateSettingsField('includeToolCalls', e.target.checked, true)
                        }
                      />
                      工具调用
                    </label>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={settings.includeToolResults}
                        disabled={!settings.includeToolCalls}
                        onChange={(e) =>
                          updateSettingsField('includeToolResults', e.target.checked, true)
                        }
                      />
                      工具结果
                    </label>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={settings.includeThinking}
                        onChange={(e) =>
                          updateSettingsField('includeThinking', e.target.checked, true)
                        }
                      />
                      思考过程
                    </label>
                  </div>
                )}

                <div className="preview-area">
                  {previewLoading ? (
                    <div className="empty-state">正在解析对话日志...</div>
                  ) : previewData ? (
                    <pre className="preview-pre">{previewData.preview}</pre>
                  ) : (
                    <div className="empty-state">无法加载预览</div>
                  )}
                </div>

                <div className="detail-footer">
                  <div style={{ display: 'flex', gap: 6 }}>
                    {canUpdateContext && previewData && (
                      <button
                        className="btn"
                        onClick={handleAttachToCurrentChat}
                        title="将此对话历史作为上下文 Pill 附加到当前输入框"
                      >
                        <MessageSquarePlus size={13} />
                        附加到当前对话
                      </button>
                    )}
                    <button className="btn" onClick={() => setActiveTab('settings')}>
                      <Settings size={13} />
                      更多设置
                    </button>
                  </div>

                  <button
                    className="btn btn-primary"
                    disabled={!selectedConv.hasTranscript || busyIds.has(selectedConv.id)}
                    onClick={() => handleExport(selectedConv.id)}
                  >
                    {settings?.outputMode === 'file' ? (
                      <>
                        <Download size={13} /> 保存对话文件
                      </>
                    ) : (
                      <>
                        <Copy size={13} /> 一键复制历史
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </section>
          )}
        </div>
        </>
      ) : (
        /* Settings View */
        <div className="settings-page">
          {!settings ? (
            <div className="empty-state">正在加载设置...</div>
          ) : (
            <>
              <div className="settings-section">
                <h3 className="settings-section-title">
                  <Copy size={15} /> 输出方式与文件保存位置
                </h3>

                <div className="form-grid">
                  <div className="form-field">
                    <label className="form-label">复制/导出模式</label>
                    <select
                      className="form-select"
                      value={settings.outputMode}
                      onChange={(e) => updateSettingsField('outputMode', e.target.value as OutputMode)}
                    >
                      <option value="text">直接复制完整文本到剪贴板</option>
                      <option value="file">保存为对话文件到指定目录</option>
                    </select>
                  </div>

                  <div className="form-field">
                    <label className="form-label">导出格式</label>
                    <select
                      className="form-select"
                      value={settings.fileFormat}
                      onChange={(e) => updateSettingsField('fileFormat', e.target.value as FileFormat)}
                    >
                      <option value="markdown">Markdown (.md) — 推荐给 AI Agent</option>
                      <option value="txt">纯文本 (.txt)</option>
                      <option value="json">结构化 JSON (.json)</option>
                    </select>
                  </div>
                </div>

                <div className="form-field">
                  <label className="form-label">文件保存目录</label>
                  <input
                    className="form-input"
                    value={settings.saveDirectory}
                    onChange={(e) => updateSettingsField('saveDirectory', e.target.value)}
                    placeholder="例如: ~/Documents/agy-history-exports 或任意绝对路径"
                  />
                  <span className="form-hint">
                    支持 <code>~/</code> 路径，目录不存在时会自动创建。
                  </span>
                </div>

                <div className="form-grid">
                  <div className="form-field">
                    <label className="form-label">文件命名规则</label>
                    <select
                      className="form-select"
                      value={settings.filenamePattern}
                      onChange={(e) =>
                        updateSettingsField('filenamePattern', e.target.value as FilenamePattern)
                      }
                    >
                      <option value="date-title">日期_标题_短ID (2026-12-15_Title_2476b950)</option>
                      <option value="title-id">标题_短ID (Title_2476b950)</option>
                      <option value="id">仅完整会话 ID</option>
                    </select>
                  </div>

                  <div className="form-field" style={{ justifyContent: 'center' }}>
                    <label className="checkbox-label" style={{ marginTop: 18 }}>
                      <input
                        type="checkbox"
                        checked={settings.copyFilePathWhenFileMode}
                        onChange={(e) =>
                          updateSettingsField('copyFilePathWhenFileMode', e.target.checked)
                        }
                      />
                      保存为文件时，自动复制文件路径到剪贴板
                    </label>
                  </div>
                </div>

                <div className="form-field">
                  <label className="form-label">文件模式下，默认前置引导文本的添加位置</label>
                  <select
                    className="form-select"
                    value={settings.fileModePrefixPlacement}
                    onChange={(e) =>
                      updateSettingsField(
                        'fileModePrefixPlacement',
                        e.target.value as FileModePrefixPlacement,
                      )
                    }
                  >
                    <option value="file_only">仅加到导出的文件里面（剪贴板仅复制文件路径）</option>
                    <option value="clipboard_only">仅加到复制的剪贴板里面（默认前置引导文本 + 文件路径）</option>
                    <option value="both">文件和剪贴板都加上</option>
                  </select>
                  <span className="form-hint">
                    仅在「保存为对话文件」模式下生效；直接复制文本模式始终将前置引导文本加到文本开头。
                  </span>
                </div>
              </div>

              <div className="settings-section">
                <h3 className="settings-section-title">
                  <FileText size={15} /> 对话内容过滤选项
                </h3>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>包含工具调用（Tool Calls）</div>
                    <div className="form-hint">记录 Agent 调用的工具名称与参数（如 read_file、run_command）</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.includeToolCalls}
                    onChange={(e) => updateSettingsField('includeToolCalls', e.target.checked)}
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>包含工具返回结果（Tool Results）</div>
                    <div className="form-hint">附带完整工具执行输出内容（需开启「包含工具调用」）</div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!settings.includeToolCalls}
                    checked={settings.includeToolResults}
                    onChange={(e) => updateSettingsField('includeToolResults', e.target.checked)}
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>包含思考过程（Thinking）</div>
                    <div className="form-hint">将模型的内部推理思考块一并导出</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.includeThinking}
                    onChange={(e) => updateSettingsField('includeThinking', e.target.checked)}
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>包含会话元信息头</div>
                    <div className="form-hint">在顶部附带标题、所属项目、会话 ID、归档状态与时间</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.includeMetadata}
                    onChange={(e) => updateSettingsField('includeMetadata', e.target.checked)}
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>包含每条消息时间戳</div>
                    <div className="form-hint">在每轮 User / Assistant 标题旁标注 UTC 时间</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.includeTimestamps}
                    onChange={(e) => updateSettingsField('includeTimestamps', e.target.checked)}
                  />
                </div>
              </div>

              <div className="settings-section">
                <h3 className="settings-section-title">
                  <MessageSquarePlus size={15} /> 默认前置引导文本（Prefix Prompt）
                </h3>
                <div className="form-hint" style={{ marginBottom: 8 }}>
                  支持 3 个可自定义保存的待选槽位。点击切换待选槽位，在下方编辑内容后点击「保存设置」即可持久化保存。
                </div>

                <div className="preset-chips">
                  {PREFIX_SLOT_LABELS.map((label, idx) => {
                    const slotIdx = idx as 0 | 1 | 2;
                    const isSelected = (settings.activePrefixSlot ?? 0) === slotIdx;
                    const slotVal = settings.prefixPromptSlots?.[slotIdx] ?? (slotIdx === 0 ? settings.prefixPrompt : '');
                    return (
                      <button
                        key={label}
                        className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                        onClick={() => handleSelectPrefixSlot(slotIdx)}
                      >
                        {label}
                        {!slotVal.trim() ? ' (空)' : ''}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  className="form-textarea"
                  value={settings.prefixPrompt}
                  onChange={(e) => handleEditActivePrefixPrompt(e.target.value)}
                  placeholder={`编辑「${PREFIX_SLOT_LABELS[settings.activePrefixSlot ?? 0]}」的前置引导文本（留空则不添加前缀）...`}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button className="btn" onClick={handleResetSettings}>
                  <RotateCcw size={13} /> 恢复默认设置
                </button>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn" onClick={() => setActiveTab('manager')}>
                    返回会话管理
                  </button>
                  <button className="btn btn-primary" onClick={handleSaveSettings}>
                    <Save size={13} /> 保存设置
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTargets.length > 0 && (
        <div className="modal-backdrop" onClick={() => setDeleteTargetIds([])}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ color: 'var(--text-danger)' }}>
              <AlertTriangle size={16} />
              确认永久删除 {deleteTargets.length} 条对话？
            </div>
            <div className="modal-body">
              <div>
                此操作<strong>不可撤销</strong>，将永久删除对话及其全部内容。如果只想暂时隐藏并保留记录，请使用「归档」。
              </div>
              <ul className="modal-list">
                {deleteTargets.map((t) => (
                  <li key={t.id}>
                    {t.title} {t.archived ? '(已归档)' : ''}
                  </li>
                ))}
              </ul>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setDeleteTargetIds([])}>
                取消
              </button>
              <button className="btn btn-danger" onClick={handleConfirmDelete}>
                <Trash2 size={13} /> 确认永久删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className={`toast ${toast.type}`}>
          {toast.type === 'success' ? <Check size={14} /> : null}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
