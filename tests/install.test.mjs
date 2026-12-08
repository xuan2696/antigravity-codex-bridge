import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const WINDOWS = process.platform === 'win32';
const START = '<!-- codex-bridge:start -->';
const END = '<!-- codex-bridge:end -->';

function fixture(t) {
  const parent = realpathSync(tmpdir());
  const path = mkdtempSync(join(parent, 'codex-bridge-install-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(path)), parent);
    rmSync(path, { recursive: true, force: true });
  });
  const home = join(path, 'user home');
  const codex = join(path, 'custom codex');
  mkdirSync(home);
  return {
    path,
    home,
    codex,
    plugin: join(home, '.gemini', 'config', 'plugins', 'codex-bridge'),
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: codex },
  };
}

function run({ path, env }, command, args) {
  const stdout = join(path, 'stdout');
  const stderr = join(path, 'stderr');
  const outFd = openSync(stdout, 'w');
  const errFd = openSync(stderr, 'w');
  let result;
  try {
    result = spawnSync(command, args, {
      cwd: ROOT, env, stdio: ['ignore', outFd, errFd], windowsHide: true, timeout: 15_000,
    });
    assert.ifError(result.error);
  } finally {
    closeSync(outFd);
    closeSync(errFd);
  }
  return { status: result.status, stdout: readFileSync(stdout, 'utf8'), stderr: readFileSync(stderr, 'utf8') };
}

function install(ctx, { apply = false, rules = false } = {}) {
  const shell = WINDOWS ? 'powershell.exe' : 'sh';
  const args = WINDOWS
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'install.ps1')]
    : [join(ROOT, 'install.sh')];
  if (apply) args.push(WINDOWS ? '-Apply' : '--apply');
  if (rules) args.push(WINDOWS ? '-WithCodexRules' : '--with-codex-rules');
  return run(ctx, shell, args);
}

function expectOk({ status, stdout, stderr }) {
  assert.equal(status, 0, `${stdout}\n${stderr}`);
  return stdout;
}

test('default installation is a dry run even when Codex rules are selected', (t) => {
  const ctx = fixture(t);
  assert.match(expectOk(install(ctx, { rules: true })), /Dry run/);
  assert.equal(existsSync(join(ctx.home, '.gemini')), false);
  assert.equal(existsSync(ctx.codex), false);
});

test('installation copies only runtime files, preserves unrelated files, and leaves Codex rules opt-in', (t) => {
  const ctx = fixture(t);
  mkdirSync(ctx.plugin, { recursive: true });
  const custom = join(ctx.plugin, 'user-owned.txt');
  writeFileSync(custom, 'keep');
  expectOk(install(ctx, { apply: true }));
  assert.equal(readFileSync(custom, 'utf8'), 'keep');
  for (const file of [
    'plugin.json', 'mcp_config.json', 'assets/logo.svg', 'lib/store.mjs',
    'mcp/server.mjs', 'sidecars/codex_worker/main.mjs', 'rules/AGENTS.md',
    'skills/codex-delegate/SKILL.md',
  ]) {
    assert.deepEqual(readFileSync(join(ctx.plugin, file)), readFileSync(join(ROOT, file)), file);
  }
  for (const name of ['.git', '.github', 'codex', 'extras', 'tests', 'install.ps1', 'install.sh', 'install.mjs']) {
    assert.equal(existsSync(join(ctx.plugin, name)), false, name);
  }
  assert.equal(existsSync(ctx.codex), false);
});

test('rules installation backs up original bytes and replaces only the managed block', (t) => {
  const ctx = fixture(t);
  mkdirSync(ctx.codex);
  const target = join(ctx.codex, 'AGENTS.md');
  const override = join(ctx.codex, 'AGENTS.override.md');
  const first = '\uFEFF# Existing rules\r\n\r\n';
  const last = '\r\n\r\nKeep this at the end without a final newline.';
  const original = Buffer.from(`${first}${START}\r\nOld instructions\r\n${END}${last}`);
  writeFileSync(target, original);
  writeFileSync(override, 'override');

  const applied = install(ctx, { apply: true, rules: true });
  expectOk(applied);
  assert.match(`${applied.stdout}\n${applied.stderr}`, /AGENTS\.override\.md takes precedence/);

  const content = readFileSync(target, 'utf8');
  assert.ok(content.startsWith(`${first}${START}\r\n`));
  assert.ok(content.endsWith(`${END}${last}`));
  assert.doesNotMatch(content, /Old instructions|(?<!\r)\n/);
  const backups = readdirSync(ctx.codex).filter((name) => name.endsWith('.bak'));
  assert.equal(backups.length, 1);
  assert.match(backups[0], /^AGENTS\.md\.\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(readFileSync(join(ctx.codex, backups[0])), original);
  assert.equal(readFileSync(override, 'utf8'), 'override');

  assert.match(expectOk(install(ctx, { apply: true, rules: true })), /already up to date/);
  assert.deepEqual(readdirSync(ctx.codex).filter((name) => name.endsWith('.bak')), backups);
  assert.equal(readFileSync(target, 'utf8'), content);
});

test('rules installation creates a managed block under the default Codex home', (t) => {
  const ctx = fixture(t);
  delete ctx.env.CODEX_HOME;
  expectOk(install(ctx, { apply: true, rules: true }));
  const codexHome = join(ctx.home, '.codex');
  assert.deepEqual(readdirSync(codexHome), ['AGENTS.md']);
  const content = readFileSync(join(codexHome, 'AGENTS.md'), 'utf8');
  assert.ok(content.startsWith(`${START}\n`));
  assert.ok(content.endsWith(`${END}\n`));
});

test('rules installation appends to an existing unmarked file without changing original bytes', (t) => {
  const ctx = fixture(t);
  mkdirSync(ctx.codex);
  const target = join(ctx.codex, 'AGENTS.md');
  const original = '# Existing rules\n\nKeep this without a newline.';
  writeFileSync(target, original);
  expectOk(install(ctx, { apply: true, rules: true }));
  assert.ok(readFileSync(target, 'utf8').startsWith(`${original}\n\n${START}\n`));
  const backup = readdirSync(ctx.codex).find((name) => name.endsWith('.bak'));
  assert.ok(backup);
  assert.equal(readFileSync(join(ctx.codex, backup), 'utf8'), original);
});

test('malformed or duplicate markers are rejected before any plugin writes', (t) => {
  const ctx = fixture(t);
  mkdirSync(ctx.codex);
  const target = join(ctx.codex, 'AGENTS.md');
  for (const original of [`keep\n${START}\n`, `${START}\n${END}\n${START}\n${END}\n`]) {
    writeFileSync(target, original);
    const result = install(ctx, { apply: true, rules: true });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /codex-bridge markers/);
    assert.equal(readFileSync(target, 'utf8'), original);
    assert.equal(existsSync(ctx.plugin), false);
    assert.deepEqual(readdirSync(ctx.codex), ['AGENTS.md']);
  }
});

test('installation refuses linked destination directories', (t) => {
  const ctx = fixture(t);
  const elsewhere = join(ctx.path, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(ctx.home, '.gemini'), WINDOWS ? 'junction' : 'dir');
  const result = install(ctx, { apply: true });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /Refusing symbolic link/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('POSIX proxy launcher sets child-only proxy variables and preserves arguments', { skip: WINDOWS }, (t) => {
  const ctx = fixture(t);
  const executable = join(ctx.path, 'antigravity');
  writeFileSync(executable, '#!/bin/sh\nprintf "%s\\n" "$HTTPS_PROXY" "$no_proxy" "$@"\n', { mode: 0o700 });
  ctx.env.PATH = `${ctx.path}:${process.env.PATH}`;
  ctx.env.PROXY_URL = 'http://127.0.0.1:8080';
  const result = run(ctx, 'sh', [
    join(ROOT, 'extras', 'proxy', 'launch-antigravity-proxy.sh'), 'arg with spaces',
  ]);
  assert.equal(expectOk(result), 'http://127.0.0.1:8080\nlocalhost,127.0.0.1,::1\narg with spaces\n');
});
