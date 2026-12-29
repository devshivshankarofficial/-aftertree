// Repeat the goal-based trial on the exact projects in projects.json.
// npm run targets -- DIR accepts local inputs organised as standard/00, legacy/12, etc.
// With no directory specified, fetch only the public manifest and lockfile via curl.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { analyze, compare } from '../analyze.js';

const npm = process.env.npm_execpath;
const records = JSON.parse(readFileSync(new URL('./projects.json', import.meta.url)));
const base = process.argv[2];
function load(rec, id, file) {
  const bytes = base
    ? readFileSync(join(base, rec.legacyPeerDeps ? 'legacy' : 'standard', id, file))
    : execFileSync(
        'curl',
        ['-fsSL', '--max-time', '45', 'https://raw.githubusercontent.com/' + rec.source + '/' + file],
        { maxBuffer: 33554432 }
      );
  assert.equal(createHash('sha256').update(bytes).digest('hex'), rec.sha256[file], rec.source + '/' + file);
  return JSON.parse(bytes);
}
function pick(lock, options) {
  const { nodes, roots } = analyze(lock, { ...options, explore: true }).explorer;
  const direct = new Set(roots.map((x) => x.node));
  const versions = new Map();
  for (const [i, n] of nodes.entries()) {
    const key = n.name + '@' + n.version;
    if (!versions.has(key)) versions.set(key, { query: key, direct: false, owners: new Set() });
    const v = versions.get(key);
    if (direct.has(i)) v.direct = true;
    n.owners.forEach((k) => v.owners.add(k));
  }
  // Deliberately reach beyond pairs/triples where possible. Deterministic tie-break.
  return [...versions.values()]
    .filter((v) => !v.direct && v.owners.size <= 4)
    .sort((a, b) => b.owners.size - a.owners.size || (a.query < b.query ? -1 : 1))[0].query;
}
for (const [i, rec] of records.entries()) {
  const id = String(i).padStart(2, '0'),
    lock = load(rec, id, 'package-lock.json'),
    manifest = load(rec, id, 'package.json');
  const opts = { legacyPeerDeps: !!rec.legacyPeerDeps };
  const target = pick(lock, opts);
  const drop = analyze(lock, { ...opts, target }).target.remainingRoots;
  const predicted = analyze(lock, { ...opts, drop, target });
  assert.equal(predicted.target.remaining, 0);
  // Every proper subset must leave a matching path. These are simulations only.
  for (let mask = 0; mask < 1 << drop.length; mask++) {
    const subset = drop.filter((_, j) => mask & (1 << j));
    const check = analyze(lock, { ...opts, target, drop: subset });
    assert.equal(check.target.remaining > 0, subset.length !== drop.length);
    assert.deepEqual(
      check.target.remainingRoots,
      drop.filter((name) => !subset.includes(name))
    );
    assert.equal(check.target.totalWithRemainingRoots, predicted.scenario.together);
  }
  const cwd = mkdtempSync('.check-');
  try {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
    writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify(lock));
    execFileSync(
      process.execPath,
      [
        npm,
        'uninstall',
        '--offline',
        '--ignore-scripts',
        '--package-lock-only',
        '--no-fund',
        '--no-audit',
        '--legacy-peer-deps=' + opts.legacyPeerDeps,
        '--',
        ...drop
      ],
      { cwd, timeout: 120000 }
    );
    const after = JSON.parse(readFileSync(join(cwd, 'package-lock.json')));
    const actual = compare(lock, after, { ...opts, drop, target });
    const exact = JSON.stringify(predicted.scenario.projectedRemovedPaths) === JSON.stringify(actual.removed);
    const remains = actual.target.remaining + actual.target.unreachable.length;
    console.log(
      JSON.stringify({
        source: rec.source,
        target,
        drop,
        expected: predicted.scenario.projectedRemovedPaths.length,
        removed: actual.removed.length,
        added: actual.added.length,
        exact,
        remains
      })
    );
    if (!exact || remains) process.exitCode = 1;
  } catch (e) {
    console.log(
      JSON.stringify({
        source: rec.source,
        target,
        drop,
        error: e.stderr?.toString().match(/code (\w+)/)?.[1] || 'failed'
      })
    );
    process.exitCode = 1;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
