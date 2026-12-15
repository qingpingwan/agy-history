import { spawn } from 'node:child_process';

function runClipboardCommand(command: string, args: string[], text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} exited with code ${code}: ${stderr.trim()}`));
      }
    });
    child.stdin?.write(text, 'utf-8');
    child.stdin?.end();
  });
}

export async function copyTextToClipboard(text: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (process.platform === 'win32') {
      await runClipboardCommand(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; [System.Console]::In.ReadToEnd() | Set-Clipboard',
        ],
        text,
      );
      return { ok: true };
    }
    if (process.platform === 'darwin') {
      await runClipboardCommand('pbcopy', [], text);
      return { ok: true };
    }
    // Linux fallbacks
    for (const [cmd, args] of [
      ['wl-copy', []],
      ['xclip', ['-selection', 'clipboard']],
      ['xsel', ['--clipboard', '--input']],
    ] as const) {
      try {
        await runClipboardCommand(cmd, [...args], text);
        return { ok: true };
      } catch {
        // try next
      }
    }
    return { ok: false, error: 'No supported clipboard utility found (wl-copy / xclip / xsel).' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
