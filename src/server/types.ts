export type OutputMode = 'text' | 'file' | 'both';
export type FileFormat = 'markdown' | 'txt' | 'json';
export type FilenamePattern = 'date-title' | 'title-id' | 'id';

export interface ExportSettings {
  outputMode: OutputMode;
  saveDirectory: string;
  fileFormat: FileFormat;
  copyFilePathWhenFileMode: boolean;
  includeToolCalls: boolean;
  includeToolResults: boolean;
  includeThinking: boolean;
  includeMetadata: boolean;
  includeTimestamps: boolean;
  maxToolResultChars: number;
  prefixPrompt: string;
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
