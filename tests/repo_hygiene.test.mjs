import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));

function* repositoryFiles(dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (dir === root && entry.name === '.git') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* repositoryFiles(path);
    else if (entry.isFile() || entry.isSymbolicLink()) yield { path, entry };
  }
}

test('every repository JSON file parses', () => {
  for (const { path, entry } of repositoryFiles()) {
    if (!path.endsWith('.json')) continue;
    const name = relative(root, path);
    assert.ok(entry.isFile(), `${name} must be a regular file`);
    let json;
    assert.doesNotThrow(() => { json = JSON.parse(readFileSync(path, 'utf8')); }, name);
    if (entry.name === 'package.json') {
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        assert.deepEqual(Object.keys(json[field] ?? {}), [], `${name}:${field} must be empty`);
      }
    }
  }
});

test('the release manifest and MCP config point to bundled plugin files', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), [
    'description', 'displayName', 'logo', 'name', 'suggestedPrompts', 'version',
  ]);
  assert.equal(manifest.name, 'codex-bridge');
  assert.equal(manifest.version, '1.1.0');
  assert.equal(manifest.logo, 'assets/logo.svg');
  assert.ok(readFileSync(join(root, manifest.logo)).length);

  const config = JSON.parse(readFileSync(join(root, 'mcp_config.json'), 'utf8'));
  assert.deepEqual(config.mcpServers.runner, {
    command: 'node',
    args: ['${PLUGIN_ROOT}/mcp/server.mjs'],
  });
  assert.ok(readFileSync(join(root, 'mcp/server.mjs')).length);
});

test('every repository .mjs file passes node --check', () => {
  for (const { path, entry } of repositoryFiles()) {
    if (!path.endsWith('.mjs')) continue;
    const name = relative(root, path);
    assert.ok(entry.isFile(), `${name} must be a regular file`);
    const result = spawnSync(process.execPath, ['--check', path], { stdio: ['ignore', 'ignore', 'inherit'] });
    assert.ifError(result.error);
    assert.equal(result.status, 0, name);
  }
});

const homePathStart = /(?:(?<!\w)(?:file:\/\/\/)?[a-z]:[\\/]+users[\\/]+|(?<![\w./-])(?:file:\/\/)?\/(?:users|home)\/)/gi;
const homePlaceholder = /^(?:<[^>]+>|%USER(?:NAME)?%|\$(?:USER(?:NAME)?|\{USER(?:NAME)?\})|your[-_]user(?:name)?|example[-_]?user)$/i;
const email = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
const publicEmailDomains = new Set(['example.com', 'users.noreply.github.com']);
const sensitivePatterns = [
  ['private drive path', /(?<!\w)[d-z]:[\\/]/i],
  ['OpenAI token', /\bsk-[a-zA-Z0-9_-]{16,}/],
  ['GitHub token', /\b(?:ghp_|github_pat_)[a-zA-Z0-9_]{16,}/],
  ['Google API key', /\bAIza[a-zA-Z0-9_-]{16,}/],
  ['private key header', /\bBEGIN(?:[ \t]+[A-Z0-9]+)*[ \t]+PRIVATE[ \t]+KEY\b/],
  ['bearer token', /\bbearer[ \t]+[a-z0-9._~+/-]{16,}={0,2}/i],
];

function hasPrivateHomePath(text) {
  for (const { 0: prefix, index } of text.matchAll(homePathStart)) {
    const tail = text.slice(index + prefix.length);
    const quoted = /["'`]/.test(text[index - 1] ?? '');
    const accountPattern = quoted ? /^[^\\/"'`<>\0\r\n]+/ : /^[^\\/\s"'`<>\0]+/;
    const account = (/^<[^>\\/\r\n]+>/.exec(tail) ?? accountPattern.exec(tail))?.[0];
    if (account && !homePlaceholder.test(account)) return true;
  }
  return false;
}

function sensitiveKinds(text) {
  const kinds = sensitivePatterns.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind);
  if (hasPrivateHomePath(text)) kinds.push('private home path');
  if ([...text.matchAll(email)].some(([, domain]) => !publicEmailDomains.has(domain.toLowerCase()))) {
    kinds.push('private email');
  }
  return kinds;
}

test('the privacy guard detects structured private data and allows publication examples', () => {
  // Construct synthetic hits at runtime so the checked-in test also passes the repository scan.
  const account = 'synthetic-account';
  const windowsHome = ['C:', 'Users', account, 'work'];
  const key = 'Ab0123zY'.repeat(5);
  const detections = [
    [windowsHome.join('\\'), 'private home path'],
    [windowsHome.join('\\\\'), 'private home path'],
    [windowsHome.join('/'), 'private home path'],
    [['', 'Users', account, 'work'].join('/'), 'private home path'],
    [['', 'home', account, 'work'].join('/'), 'private home path'],
    [`[local file](${['file://', 'home', account, 'work'].join('/')})`, 'private home path'],
    [`"${['file://', 'C:', 'Users', 'your-user suffix', 'work'].join('/')}"`, 'private home path'],
    ['`' + ['', 'Users', 'example-user suffix', 'work'].join('/') + '`', 'private home path'],
    [`"${['', 'home', 'your_user suffix'].join('/')}"`, 'private home path'],
    [['z:', 'workspace'].join('\\'), 'private drive path'],
    [['E:', 'workspace'].join('/'), 'private drive path'],
    ['sk-' + key, 'OpenAI token'],
    ['ghp_' + key, 'GitHub token'],
    ['github_pat_' + key, 'GitHub token'],
    ['AIza' + key.slice(0, 35), 'Google API key'],
    [['-----BEGIN', 'OPENSSH', 'PRIVATE KEY-----'].join(' '), 'private key header'],
    ['Bearer ' + key, 'bearer token'],
    [['person+test', 'mail.invalid'].join('@'), 'private email'],
    [['person', 'example.com.invalid'].join('@'), 'private email'],
  ];
  for (const [sample, kind] of detections) assert.deepEqual(sensitiveKinds(sample), [kind], kind);

  for (const example of [
    String.raw`C:\Users\<username>\workspace`,
    '/Users/YOUR_USERNAME/workspace',
    '/home/${USER}/workspace',
    'C:\\workspace',
    'sample@EXAMPLE.COM',
    '1234+sample@users.noreply.github.com',
    'Authorization: Bearer <token>',
    'sk-REDACTED',
  ]) {
    assert.deepEqual(sensitiveKinds(example), [], example);
  }
});

test('publication files and their names contain no private machine references', () => {
  const violations = [];
  for (const { path, entry } of repositoryFiles()) {
    const name = relative(root, path);
    const kindsInName = sensitiveKinds(name);
    const data = entry.isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path);
    const samples = [data.toString('utf8')];
    if (data.includes(0)) samples.push(data.toString('utf16le'), data.subarray(1).toString('utf16le'));
    for (const kind of new Set([...kindsInName, ...samples.flatMap(sensitiveKinds)])) {
      violations.push(`${kindsInName.length ? '[redacted filename]' : name}: ${kind}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('the worker loads the sidecar preload in the head before its inline script', () => {
  const html = readFileSync(join(root, 'sidecars/codex_worker/index.html'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  const head = /<head\b[^>]*>[\s\S]*?<\/head\s*>/i.exec(html)?.[0];
  const preload = '<script src="/preload.js"></script>';
  const inline = /<script\b(?![^>]*\ssrc\s*=)[^>]*>/i.exec(html);
  assert.ok(head?.includes(preload), 'expected the preload script in the head');
  assert.ok(inline && html.indexOf(preload) < inline.index, 'expected preload before the first inline script');
});

test('markdown docs do not contain CommonMark broken emphasis around CJK punctuation', () => {
  const isWord = (c) => /[\p{L}\p{N}]/u.test(c);
  const isPunct = (c) => /[\p{P}\p{S}]/u.test(c);
  const violations = [];
  for (const { path, entry } of repositoryFiles()) {
    if (!entry.isFile() || !path.endsWith('.md')) continue;
    const name = relative(root, path);
    const lines = readFileSync(path, 'utf8').split(/\r?\n/);
    let inFence = false;
    lines.forEach((line, idx) => {
      if (/^\s*```/.test(line)) { inFence = !inFence; return; }
      if (inFence) return;
      const clean = line.replace(/`[^`]*`/g, 'CODE');
      for (const m of clean.matchAll(/(\*\*|\*)([^\*\n]+?)\1/g)) {
        const start = m.index;
        const end = start + m[0].length;
        const before = start > 0 ? clean[start - 1] : ' ';
        const after = end < clean.length ? clean[end] : ' ';
        if ((isWord(before) && isPunct(m[2][0])) || (isPunct(m[2].at(-1)) && isWord(after))) {
          violations.push(`${name}:${idx + 1} ${m[0]}`);
        }
      }
    });
  }
  assert.deepEqual(violations, []);
});
