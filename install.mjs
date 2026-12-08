import { randomUUID } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = dirname(fileURLToPath(import.meta.url));
const RUNTIME_FILES = ['plugin.json', 'mcp_config.json'];
const RUNTIME_DIRS = ['assets', 'lib', 'mcp', 'rules', 'sidecars', 'skills'];
const EXCLUDED_DIRS = new Set(['codex', 'extras', 'node_modules', 'tests']);
const START = '<!-- codex-bridge:start -->';
const END = '<!-- codex-bridge:end -->';

function lstatOptional(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function inspect(path) {
  const stats = lstatOptional(path);
  if (stats?.isSymbolicLink()) throw new Error(`Refusing symbolic link: ${path}`);
  return stats;
}

function inspectFile(path) {
  const stats = inspect(path);
  if (stats && !stats.isFile()) throw new Error(`Expected a regular file: ${path}`);
  return stats;
}

function inspectDirectories(path, create = false) {
  const missing = [];
  for (let dir = path; ; dir = dirname(dir)) {
    const stats = inspect(dir);
    if (stats && !stats.isDirectory()) throw new Error(`Expected a directory: ${dir}`);
    if (!stats) missing.push(dir);
    if (dirname(dir) === dir) break;
  }
  if (create) {
    for (const dir of missing.reverse()) {
      try {
        mkdirSync(dir, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST' || !inspect(dir)?.isDirectory()) throw error;
      }
    }
  }
}

function collectFiles(dir) {
  if (!inspect(join(ROOT, dir))?.isDirectory()) {
    throw new Error(`Runtime directory not found: ${dir}`);
  }
  const files = [];
  for (const name of readdirSync(join(ROOT, dir)).sort()) {
    if (name.startsWith('.') || /^install\./i.test(name) || EXCLUDED_DIRS.has(name)) continue;
    const relative = join(dir, name);
    const stats = inspect(join(ROOT, relative));
    if (stats?.isDirectory()) files.push(...collectFiles(relative));
    else if (stats?.isFile()) files.push(relative);
    else throw new Error(`Expected a runtime file or directory: ${relative}`);
  }
  return files;
}

function readSource(path) {
  if (!inspectFile(path)) throw new Error(`Source file not found: ${path}`);
  return readFileSync(path);
}

function readText(bytes, path) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`Expected UTF-8 text; file left untouched: ${path}`);
  }
}

function markerOffset(text, marker) {
  const start = text.indexOf(marker);
  if (start < 0) return start;
  const end = start + marker.length;
  const atLineStart = start === 0 || (start === 1 && text[0] === '\uFEFF')
    || /[\r\n]/.test(text[start - 1]);
  if (!atLineStart || (end !== text.length && !/[\r\n]/.test(text[end]))
    || text.indexOf(marker, end) >= 0) {
    throw new Error('Malformed or duplicate codex-bridge markers in AGENTS.md.');
  }
  return start;
}

function mergeRules(previous, incoming) {
  const start = markerOffset(previous, START);
  const end = markerOffset(previous, END);
  const eol = previous.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const rules = incoming.replace(/^\uFEFF/, '').trimEnd().replace(/\r\n|\n|\r/g, eol);
  const block = `${START}${eol}${rules}${eol}${END}`;
  if (start === -1 && end === -1) {
    const separator = previous && previous !== '\uFEFF'
      ? `${/[\r\n]$/.test(previous) ? '' : eol}${eol}`
      : '';
    return `${previous}${separator}${block}${eol}`;
  }
  if (start === -1 || end <= start) {
    throw new Error('Missing or out-of-order codex-bridge markers in AGENTS.md.');
  }
  return `${previous.slice(0, start)}${block}${previous.slice(end + END.length)}`;
}

function planRules(home) {
  const codexHome = process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(home, '.codex');
  inspectDirectories(codexHome);
  const target = join(codexHome, 'AGENTS.md');
  const stats = inspectFile(target);
  const original = stats ? readFileSync(target) : null;
  const source = join(ROOT, 'codex', 'AGENTS.md');
  const merged = mergeRules(original ? readText(original, target) : '', readText(readSource(source), source));
  return {
    target,
    original,
    merged: Buffer.from(merged),
    mode: stats ? stats.mode & 0o777 : 0o600,
    hasOverride: Boolean(lstatOptional(join(codexHome, 'AGENTS.override.md'))),
  };
}

function replaceFile(target, data, mode, beforeReplace) {
  const parent = dirname(target);
  inspectDirectories(parent, true);
  inspectFile(target);
  const temp = join(parent, `.${basename(target)}.${randomUUID()}.tmp`);
  const fd = openSync(temp, 'wx', mode);
  try {
    try {
      writeFileSync(fd, data);
    } finally {
      closeSync(fd);
    }
    inspectDirectories(parent);
    inspectFile(target);
    if (beforeReplace) beforeReplace();
    renameSync(temp, target);
  } finally {
    if (inspectFile(temp)) unlinkSync(temp);
  }
}

function applyRules(plan) {
  if (plan.original?.equals(plan.merged)) return;
  replaceFile(plan.target, plan.merged, plan.mode, () => {
    const current = inspectFile(plan.target) ? readFileSync(plan.target) : null;
    const unchanged = plan.original === null ? current === null : current?.equals(plan.original);
    if (!unchanged) throw new Error(`Rules changed during installation; retry: ${plan.target}`);
    if (plan.original) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backup = `${plan.target}.${stamp}.${randomUUID()}.bak`;
      writeFileSync(backup, plan.original, { flag: 'wx', mode: 0o600 });
      console.log(`Backed up ${backup}`);
    }
  });
}

function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean' },
      'with-codex-rules': { type: 'boolean' },
    },
  });
  const home = realpathSync(homedir());
  const plugin = join(home, '.gemini', 'config', 'plugins', 'codex-bridge');
  const files = [...RUNTIME_FILES, ...RUNTIME_DIRS.flatMap(collectFiles)].map((relative) => {
    const target = join(plugin, relative);
    inspectDirectories(dirname(target));
    inspectFile(target);
    return { target, data: readSource(join(ROOT, relative)) };
  });
  const rules = values['with-codex-rules'] ? planRules(home) : null;
  console.log(`${values.apply ? 'Installing' : 'Dry run: would install'} ${files.length} plugin files to ${plugin}`);
  if (rules) {
    const unchanged = rules.original?.equals(rules.merged);
    const action = unchanged ? 'already up to date' : rules.original ? 'back up and update' : 'create';
    console.log(`Codex rules (${action}): ${rules.target}`);
    if (rules.hasOverride) {
      console.warn(`AGENTS.override.md takes precedence over ${rules.target}.`);
    }
  }
  if (!values.apply) {
    console.log('No files written. Use -Apply (PowerShell) or --apply (shell) to install.');
    return;
  }
  for (const { target, data } of files) replaceFile(target, data, 0o644);
  if (rules) applyRules(rules);
  console.log('Installation complete.');
}

try {
  main();
} catch (error) {
  console.error(`Installation stopped: ${error.message}`);
  process.exitCode = 1;
}
