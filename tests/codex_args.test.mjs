import assert from 'node:assert/strict';
import test from 'node:test';
import { REASONING_EFFORTS, buildCodexArgs } from '../lib/codex_args.mjs';

const cwd = '/a workspace';
const out = '/store/cdx_test.last_message.md';
const session = 'a2222222-3333-4444-5555-666666666666';

test('exec uses workspace-write by default and accepts explicit sandbox modes', () => {
  const prefix = ['exec', '--skip-git-repo-check', '-C', cwd];
  assert.deepEqual(buildCodexArgs({ cwd }, out), [...prefix, '-s', 'workspace-write', '--json', '-o', out, '-']);
  for (const sandbox of ['read-only', 'workspace-write', 'danger-full-access']) {
    assert.deepEqual(buildCodexArgs({ cwd, sandbox }, out), [...prefix, '-s', sandbox, '--json', '-o', out, '-']);
  }
  assert.throws(() => buildCodexArgs({ cwd, sandbox: 'inherited' }, out), /Invalid sandbox/);
});

test('resume puts workspace flags before the subcommand and applies sandbox config', () => {
  const args = buildCodexArgs({
    cwd,
    sandbox: 'read-only',
    resume_session_id: session,
    model: 'explicit-model',
    reasoning_effort: 'xhigh',
  }, out);
  assert.deepEqual(args, [
    'exec', '-C', cwd, '-s', 'read-only', 'resume', '--skip-git-repo-check', '--json', '-o', out,
    '-m', 'explicit-model', '-c', 'model_reasoning_effort="xhigh"', '-c', 'sandbox_mode="read-only"', session, '-',
  ]);
  assert.ok(buildCodexArgs({ cwd, resume_session_id: session }, out).includes('sandbox_mode="workspace-write"'));
  assert.throws(() => buildCodexArgs({ cwd, resume_session_id: '--latest' }, out), /resume_session_id/);
});

test('passes supported reasoning levels as one config argument and rejects other values', () => {
  assert.deepEqual(REASONING_EFFORTS, ['low', 'medium', 'high', 'xhigh', 'ultra']);
  for (const reasoning_effort of REASONING_EFFORTS) {
    assert.deepEqual(
      buildCodexArgs({ cwd, reasoning_effort, model: 'chosen' }, out).slice(-5),
      ['-m', 'chosen', '-c', `model_reasoning_effort="${reasoning_effort}"`, '-'],
    );
  }
  for (const bad of [false, 1, '', 'minimal', ' high', 'ultra"']) {
    assert.throws(() => buildCodexArgs({ cwd, reasoning_effort: bad }, out), /Invalid reasoning_effort/);
  }
});

test('Windows sandbox defaults to inherit and only valid opt-ins are forwarded', () => {
  for (const platform of ['win32', 'linux', 'darwin']) {
    for (const mode of [undefined, 'inherit', 'unelevated', 'elevated', 'local']) {
      for (const sandbox of [undefined, 'read-only', 'danger-full-access']) {
        for (const resume_session_id of [undefined, session]) {
          const args = buildCodexArgs({ cwd, sandbox, resume_session_id }, out, {
            platform, env: { CODEX_BRIDGE_WINDOWS_SANDBOX: mode },
          });
          const overrides = args.filter((arg) => arg.startsWith('windows.sandbox='));
          const expected = platform === 'win32' && sandbox !== 'danger-full-access' &&
            (mode === 'unelevated' || mode === 'elevated');
          assert.deepEqual(overrides, expected ? [`windows.sandbox="${mode}"`] : []);
        }
      }
    }
  }
});
