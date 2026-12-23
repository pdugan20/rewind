import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

function lint(code) {
  const dir = mkdtempSync(join(process.cwd(), 'src/.lint-drizzle-'));
  const file = join(dir, 'probe.ts');
  try {
    writeFileSync(file, code + '\n');
    const result = spawnSync(
      'node_modules/.bin/oxlint',
      ['--format', 'unix', file],
      { encoding: 'utf8' }
    );
    return result.stdout.match(/drizzle\(([a-z-]+)\)/g) ?? [];
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const DELETE = 'drizzle(enforce-delete-with-where)';
const UPDATE = 'drizzle(enforce-update-with-where)';

test('a delete or update with no where fails the lint', () => {
  assert.deepEqual(
    lint('export const a = (db: any, t: any) => db.delete(t);'),
    [DELETE]
  );
  assert.deepEqual(
    lint('export const a = (db: any, t: any) => db.update(t).set({ x: 1 });'),
    [UPDATE]
  );
});

test('a where anywhere in the chain passes', () => {
  assert.deepEqual(
    lint('export const a = (db: any, t: any) => db.delete(t).where(t.id);'),
    []
  );
  assert.deepEqual(
    lint(
      'export const a = (db: any, t: any) => db.update(t).set({ x: 1 }).where(t.id).returning();'
    ),
    []
  );
});
