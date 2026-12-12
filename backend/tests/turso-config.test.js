// backend/tests/turso-config.test.js
// Run with:  npm test
// Which database gets used. Each case starts a fresh Node process, because config is read once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const PROJECT_ROOT = path.join(import.meta.dirname, '..', '..');

function readConfig(env) {
  const script = `const c = await import('./backend/config/env.js');
    console.log(JSON.stringify({ useTurso: c.config.useTurso, shown: JSON.stringify(c.config), problems: c.getProductionProblems() }));`;
  // Every variable is set explicitly (even to ''), so a developer's own .env cannot change the result.
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, DATABASE_PATH: '', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const turso = { TURSO_DATABASE_URL: 'libsql://example.invalid', TURSO_AUTH_TOKEN: 'fake-token-for-test' };

test('Turso is used when its address is set', () => {
  assert.equal(readConfig(turso).useTurso, true);
});

test('an explicit DATABASE_PATH wins, so tests can never reach hosted data', () => {
  assert.equal(readConfig({ ...turso, DATABASE_PATH: ':memory:' }).useTurso, false);
});

test('production is refused without Turso, and the token is never printed', () => {
  assert.ok(readConfig({}).problems.some((p) => p.includes('TURSO_DATABASE_URL')));
  const ready = readConfig(turso);
  assert.ok(!ready.problems.some((p) => p.includes('TURSO_DATABASE_URL')));
  assert.ok(!ready.shown.includes('fake-token-for-test'));
});
