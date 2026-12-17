import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExportSettings } from './types.js';

export const DEFAULT_PREFIX_PROMPT =
  '以下是另一个 AI 编码代理会话的完整对话历史，请将其作为参考上下文来理解此前的背景、决策与已完成的工作，并在此基础上继续协助我：';

export function getDefaultSettings(dataDir: string): ExportSettings {
  return {
    outputMode: 'text',
    saveDirectory: path.join(dataDir, 'exports'),
    fileFormat: 'markdown',
    copyFilePathWhenFileMode: true,
    fileModePrefixPlacement: 'both',
    includeToolCalls: true,
    includeToolResults: true,
    includeThinking: false,
    includeMetadata: true,
    includeTimestamps: false,
    prefixPrompt: DEFAULT_PREFIX_PROMPT,
    filenamePattern: 'date-title',
  };
}

export function expandHomePath(inputPath: string): string {
  if (!inputPath) return inputPath;
  if (inputPath === '~') return os.homedir();
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export class SettingsStore {
  private readonly filePath: string;
  private readonly defaults: ExportSettings;

  constructor(private readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'settings.json');
    this.defaults = getDefaultSettings(dataDir);
  }

  get(): ExportSettings {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...this.defaults };
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<ExportSettings> & { outputMode?: string };
      const outputMode = parsed.outputMode === 'file' ? 'file' : 'text';
      const fileModePrefixPlacement =
        parsed.fileModePrefixPlacement === 'file_only' ||
        parsed.fileModePrefixPlacement === 'clipboard_only' ||
        parsed.fileModePrefixPlacement === 'both'
          ? parsed.fileModePrefixPlacement
          : this.defaults.fileModePrefixPlacement;
      return {
        ...this.defaults,
        ...parsed,
        outputMode,
        fileModePrefixPlacement,
        saveDirectory: parsed.saveDirectory?.trim() || this.defaults.saveDirectory,
      };
    } catch {
      return { ...this.defaults };
    }
  }

  update(patch: Partial<ExportSettings>): ExportSettings {
    const current = this.get();
    const next: ExportSettings = {
      ...current,
      ...patch,
    };
    if (!next.saveDirectory || !next.saveDirectory.trim()) {
      next.saveDirectory = this.defaults.saveDirectory;
    }
    if (next.outputMode !== 'text' && next.outputMode !== 'file') {
      next.outputMode = 'text';
    }
    if (
      next.fileModePrefixPlacement !== 'file_only' &&
      next.fileModePrefixPlacement !== 'clipboard_only' &&
      next.fileModePrefixPlacement !== 'both'
    ) {
      next.fileModePrefixPlacement = this.defaults.fileModePrefixPlacement;
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(next, null, 2), 'utf-8');
    return next;
  }

  reset(): ExportSettings {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.defaults, null, 2), 'utf-8');
    return { ...this.defaults };
  }
}
