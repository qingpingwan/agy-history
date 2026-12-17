export type OutputMode = 'text' | 'file';
export type FileFormat = 'markdown' | 'txt' | 'json';
export type FilenamePattern = 'date-title' | 'title-id' | 'id';
export type FileModePrefixPlacement = 'file_only' | 'clipboard_only' | 'both';

export interface ExportSettings {
  outputMode: OutputMode;
  saveDirectory: string;
  fileFormat: FileFormat;
  copyFilePathWhenFileMode: boolean;
  fileModePrefixPlacement: FileModePrefixPlacement;
  includeToolCalls: boolean;
  includeToolResults: boolean;
  includeThinking: boolean;
  includeMetadata: boolean;
  includeTimestamps: boolean;
  prefixPrompt: string;
  prefixPromptSlots: [string, string, string];
  activePrefixSlot: 0 | 1 | 2;
  filenamePattern: FilenamePattern;
}

export interface ProjectInfo {
  id: string;
  name: string;
  folderPath?: string;
  totalCount: number;
  activeCount: number;
  archivedCount: number;
}

export interface ConversationItem {
  id: string;
  title: string;
  summary: string;
  projectId: string;
  projectName: string;
  archived: boolean;
  pinned: boolean;
  starred: boolean;
  tags: string[];
  runState: string;
  createTime: string;
  updateTime: string;
  hasTranscript: boolean;
  transcriptSizeBytes: number;
  isCurrent: boolean;
}

export interface TranscriptStats {
  totalSteps: number;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  thinkingBlocks: number;
  charCount: number;
  estimatedTokens: number;
  sourceFile: 'transcript_full.jsonl' | 'transcript.jsonl' | 'none';
}

export interface FormattedTranscriptResult {
  conversationId: string;
  title: string;
  projectName: string;
  content: string;
  stats: TranscriptStats;
}
