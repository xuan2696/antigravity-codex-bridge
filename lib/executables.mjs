import { execFileSync } from 'node:child_process';
import { accessSync, constants, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, win32 } from 'node:path';

function nativeExecutable(file) {
  if (!file || !isAbsolute(file) || (process.platform === 'win32' && !/\.exe$/i.test(file))) {
    return false;
  }
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function pathEntries(name) {
  const windows = process.platform === 'win32';
  const where = process.env.SystemRoot
    ? join(process.env.SystemRoot, 'System32', 'where.exe')
    : 'where.exe';
  try {
    // Search PATH explicitly; plain `where` also considers the current directory.
    const found = execFileSync(windows ? where : 'which', [windows ? `$PATH:${name}` : name], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return found.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function commonUnixPaths(name) {
  return [
    join(homedir(), '.local', 'bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ];
}

function configuredCodex() {
  try {
    const config = readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8');
    const match = config.match(/^[ \t]*CODEX_CLI_PATH[ \t]*=[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)')[ \t]*(?:#.*)?\r?$/m);
    if (match?.[1]) {
      try {
        return JSON.parse(`"${match[1]}"`);
      } catch {
        return match[1];
      }
    }
    return match?.[2];
  } catch {
    return undefined;
  }
}

function windowsAppCodex() {
  const local = process.env.LOCALAPPDATA;
  const direct = [
    local && join(local, 'Programs', 'Codex', 'resources', 'codex.exe'),
    local && join(local, 'OpenAI', 'Codex', 'bin', 'codex.exe'),
  ].find(nativeExecutable);
  if (direct) return direct;

  const programFiles = process.env.ProgramFiles;
  if (!programFiles) return undefined;
  const apps = join(programFiles, 'WindowsApps');
  try {
    return readdirSync(apps)
      .filter((name) => name.startsWith('OpenAI.Codex_'))
      .map((name) => join(apps, name, 'app', 'resources', 'codex.exe'))
      .filter(nativeExecutable)
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  } catch {
    return undefined;
  }
}

export function resolveCodexBinary() {
  const configured = [process.env.CODEX_CLI_PATH, configuredCodex()].find(nativeExecutable);
  if (configured) return configured;
  if (process.platform === 'win32') {
    return windowsAppCodex() || pathEntries('codex.exe').find(nativeExecutable) || null;
  }
  return [
    ...commonUnixPaths('codex'),
    '/Applications/Codex.app/Contents/Resources/codex',
    ...pathEntries('codex'),
  ].find(nativeExecutable) || null;
}

export function parseAgentApiWindowsShim(script) {
  // Recognize the generated wrapper only; never interpret batch commands or expansion.
  const match = script.trim().match(/^(?:@echo[ \t]+off[ \t]*\r?\n[ \t]*)?"([^"%!\u0000-\u001f]+)"[ \t]+agentapi[ \t]+%\*$/i);
  const file = match?.[1];
  return file && /^(?:[A-Za-z]:[\\/]|\\\\)/.test(file) && win32.isAbsolute(file) &&
    /^language_server\.exe$/i.test(win32.basename(file))
    ? file
    : null;
}

export function resolveAgentApiInvocation() {
  const hostExe = process.env.ANTIGRAVITY_AGENTAPI_EXE;
  if (nativeExecutable(hostExe)) {
    return { displayPath: hostExe, bin: hostExe, prefixArgs: ['agentapi'] };
  }

  const homeBin = join(homedir(), '.gemini', 'antigravity', 'bin');
  if (process.platform !== 'win32') {
    const bin = [
      ...pathEntries('agentapi'),
      join(homeBin, 'agentapi'),
      ...commonUnixPaths('agentapi'),
      '/Applications/Antigravity.app/Contents/Resources/bin/agentapi',
    ].find(nativeExecutable);
    return bin
      ? { displayPath: bin, bin, prefixArgs: [] }
      : { detail: 'agentapi executable not found. Run the worker inside Antigravity or put agentapi on PATH.' };
  }

  const bin = [...pathEntries('agentapi.exe'), join(homeBin, 'agentapi.exe')].find(nativeExecutable);
  if (bin) return { displayPath: bin, bin, prefixArgs: [] };

  for (const suffix of ['bat', 'cmd']) {
    const name = `agentapi.${suffix}`;
    for (const wrapper of new Set([...pathEntries(name), join(homeBin, name)])) {
      if (!isAbsolute(wrapper)) continue;
      try {
        const exe = parseAgentApiWindowsShim(readFileSync(wrapper, 'utf8'));
        if (nativeExecutable(exe)) return { displayPath: wrapper, bin: exe, prefixArgs: ['agentapi'] };
      } catch {
        // Wrapper unavailable; try the next installed candidate.
      }
    }
  }

  return {
    detail: 'agentapi.exe not found, and no Antigravity agentapi wrapper resolves to language_server.exe. ' +
      'Run the worker inside Antigravity or put agentapi.exe on PATH. Batch files are never executed.',
  };
}
