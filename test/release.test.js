import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyze, compare, checkManifest } from '../analyze.js';
import { format, html } from '../report.js';
const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const run = (args, input) =>
  spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', timeout: 30000, maxBuffer: 8000000 });
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const jest = read('./fixtures/jest.json'),
  vitest = read('../examples/vitest.json');
const deps = (...names) => ({ dependencies: Object.fromEntries(names.map((n) => [n, '*'])) });
const tree = (names, items) => ({
  lockfileVersion: 3,
  packages: {
    '': deps(...names),
    ...Object.fromEntries(Object.entries(items).map(([n, k]) => ['node_modules/' + n, k]))
  }
});
const four = tree(['one', 'two', 'three', 'four', 'kept'], {
  one: deps('lib'),
  two: deps('lib'),
  three: deps('lib'),
  four: { peerDependencies: { lib: '*' } },
  kept: {},
  lib: { version: '1.0.0', ...deps('downstream') },
  downstream: {}
});
test('a four-owner target reports only the missing direct changes and their incremental cost', () => {
  const q = analyze(four, { target: 'lib@1.0.0', drop: ['one', 'three'] });
  assert.equal(q.target.remaining, 1);
  assert.deepEqual(q.target.remainingRoots, ['four', 'two']);
  assert.equal(q.target.additionalDrops, 4);
  assert.equal(q.target.totalWithRemainingRoots, 6);
  assert.equal(q.target.matches[0].chains.length, 2);
  assert(q.target.matches[0].chains[0].at(-1).peer);
  const final = analyze(four, { target: 'lib', drop: ['one', 'two', 'three', 'four'] });
  assert.equal(final.target.remaining, 0);
  assert.equal(final.scenario.together, 6);
  assert.equal(final.target.additionalDrops, 0);
});
test('version and nested path selectors resolve aliases without merging other versions', () => {
  const mixed = tree(['app', 'alias', 'third'], {
    app: deps('@s/lib'),
    'app/node_modules/@s/lib': { version: '1.0.0-rc.2+build.1' },
    alias: { name: '@s/lib', version: '2.0.0' },
    third: deps('@s/lib'),
    '@s/lib': { version: '2.0.0' }
  });
  assert.equal(analyze(mixed, { why: '@s/lib' }).explanations.length, 3);
  assert.equal(analyze(mixed, { why: 'alias@2.0.0' }).explanations.length, 1);
  assert.deepEqual(analyze(mixed, { target: '@s/lib@2.0.0', drop: ['alias'] }).target.remainingRoots, [
    'third'
  ]);
  assert.equal(analyze(mixed, { why: '@s/lib@1.0.0-rc.2+build.1' }).explanations[0].owners[0], 'app');
  assert.deepEqual(analyze(mixed, { target: 'node_modules/app/node_modules/@s/lib' }).target.remainingRoots, [
    'app'
  ]);
  assert.equal(analyze(mixed, { target: '@s/lib@3.0.0' }).target.remaining, 0);
});
test('ambiguous selectors, partial versions, ranges and relative paths fail explicitly', () => {
  for (const target of [
    '',
    'lib@1',
    'lib@^1.0.0',
    '@s/lib@latest',
    'node_modules/../lib',
    'node_modules/lib/',
    'lib*',
    'lib@@1.0.0',
    'lib@1.0.0/other'
  ]) {
    assert.throws(() => analyze(four, { target }), /exact|path/);
  }
  assert.throws(() => analyze(four, { target: 'lib', why: 'lib' }), /--why/);
});
test('conditional next choices rank shared gain and include a solo contribution only once', () => {
  const a = analyze(jest, { drop: ['jest'] }).scenario.next[0];
  assert.deepEqual(a, { name: 'ts-jest', additional: 271, total: 271, shared: 260 });
  const b = analyze(four, { drop: ['one', 'two', 'three'] }).scenario.next[0];
  assert.deepEqual(b, { name: 'four', additional: 3, total: 6, shared: 2 });
});
test('independent exhaustive reachability on 80 cyclic graphs and every subset of five roots', () => {
  let seed = 8901;
  const rnd = () => (seed = (seed * 48271) % 2147483647);
  const nodes = [...'abcdefghijklmn'],
    roots = nodes.slice(0, 5);
  for (let trial = 0; trial < 80; trial++) {
    const children = new Map(nodes.map((n) => [n, nodes.filter(() => rnd() % 12 === 0)]));
    const lock = tree(roots, Object.fromEntries(nodes.map((n) => [n, deps(...children.get(n))])));
    const target = nodes[rnd() % nodes.length];
    function reachable(drop) {
      const out = new Set(roots.filter((n) => !drop.has(n)));
      for (const n of out) for (const c of children.get(n)) out.add(c);
      return out;
    }
    const original = reachable(new Set());
    for (let mask = 0; mask < 32; mask++) {
      const drop = roots.filter((_, i) => mask & (1 << i));
      const actual = reachable(new Set(drop));
      const report = analyze(lock, { target, drop });
      const t = report.target;
      const expected = roots.filter(
        (n) => !drop.includes(n) && reachable(new Set(roots.filter((x) => x !== n))).has(target)
      );
      assert.deepEqual(t.remainingRoots, expected);
      assert.equal(t.remaining, Number(actual.has(target)));
      assert.equal(t.additionalDrops, actual.size - reachable(new Set([...drop, ...expected])).size);
      assert.equal(t.totalWithRemainingRoots, original.size - reachable(new Set([...drop, ...expected])).size);
      for (const choice of report.scenario?.next ?? []) {
        const then = reachable(new Set([...drop, choice.name]));
        const solo = original.size - reachable(new Set([choice.name])).size;
        assert.equal(choice.total, original.size - then.size);
        assert.equal(choice.additional, actual.size - then.size);
        assert.equal(choice.shared, choice.additional - solo);
      }
    }
  }
});
test('the comparison checks a target against the actual final resolution', () => {
  const r = compare(jest, vitest, { target: 'picomatch@2.3.2', drop: ['jest', 'ts-jest'] });
  assert.equal(r.net, -170);
  assert.equal(r.target.remaining, 0);
  assert.deepEqual(r.directAdded, ['vitest']);
  assert.deepEqual(r.directRemoved, ['jest', 'ts-jest']);
  assert.equal(r.changes.find((x) => x.path === 'node_modules/picomatch').after.version, '4.0.7');
  assert.deepEqual(compare(jest, vitest, { target: 'picomatch' }).target.remainingRoots, ['vitest']);
  assert.deepEqual(compare(jest, jest, { drop: ['jest'] }).plan.stillDirect, ['jest']);
});
test('manifest checks compare every declaration kind and never print raw specs', () => {
  const lock = tree(['a', 'b'], { a: {}, b: {} });
  const m = {
    dependencies: { a: 'https://private.example/token' },
    devDependencies: { c: '*' },
    optionalDependencies: { x: '*' },
    peerDependencies: { p: '*' },
    peerDependenciesMeta: { p: { optional: true } }
  };
  const issues = checkManifest(lock, m);
  assert.equal(issues.length, 6);
  assert.doesNotMatch(issues.join(' '), /private|token/);
  assert.deepEqual(checkManifest(jest, jest.packages['']), []);
  assert.throws(() => checkManifest(lock, { dependencies: null }));
  assert.throws(() => checkManifest(lock, []));
  assert(checkManifest(lock, { workspaces: ['apps/*'] }).some((w) => /workspaces/.test(w)));
});
test('check finds the manifest next to the selected current file, leaving both untouched', (t) => {
  const dir = mkdtempSync('.check-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'new lock.json'),
    pkg = join(dir, 'package.json');
  const lockText = JSON.stringify(four);
  writeFileSync(path, lockText);
  assert.equal(run(['--check', '-f', path]).status, 1);
  const stale = '{"dependencies":{"extra":"secret-spec"}}';
  writeFileSync(pkg, stale);
  const check = run(['-f', path, '--check', '--strict', '--json']);
  assert.equal(check.status, 2);
  assert.equal(JSON.parse(check.stdout).manifest.matches, false);
  assert(!check.stdout.includes('secret-spec'));
  assert.equal(readFileSync(path, 'utf8'), lockText);
  assert.equal(readFileSync(pkg, 'utf8'), stale);
  writeFileSync(pkg, JSON.stringify(four.packages['']));
  assert.equal(run(['-f', path, '--check', '--strict']).status, 0);
});
test('CI reports a present target even for unreachable recorded copies and prioritizes strict warnings', () => {
  const args = ['--file', '-', '--json', '--fail-if-present', '--target', 'lib'];
  const check = (lock, more = [], argv = args) => run([...argv, ...more], JSON.stringify(lock));
  assert.equal(check(four).status, 3);
  assert.equal(check(four, ['one', 'two', 'three', 'four']).status, 0);
  const orphan = tree([], { lib: { version: '1.0.0' } });
  assert.equal(check(orphan).status, 3);
  assert.equal(check(orphan, ['--strict']).status, 2);
  const incomplete = tree(['x'], { x: deps('missing') });
  assert.equal(check(incomplete).status, 2);
  const partial = tree(['lib'], { lib: {} });
  assert.equal(check(partial, [], [...args.slice(0, -1), 'lib@1.0.0']).status, 2);
  assert.equal(check(tree([], {})).status, 0);
});
test('invalid flag combinations and selectors fail with clean JSON errors on stderr', () => {
  for (const args of [
    ['--demo', '--check'],
    ['--demo', '--target', 'foo@^1'],
    ['--demo', '--target', 'a', '--why', 'x'],
    ['--markdown'],
    ['--html'],
    ['--compare', '-', '-f', '-'],
    ['--fail-if-present'],
    ['-f', '-', '--check']
  ]) {
    const res = run(['--json', ...args]);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.ok(JSON.parse(res.stderr).error);
  }
  assert.match(run(['--demo', 'jset']).stderr, /Did you mean jest/);
  assert.match(run(['--demo', 'chalk']).stderr, /--target chalk/);
});
test('a slow pipe of lockfile data works without EAGAIN', async () => {
  const proc = spawn(process.execPath, [
    cli,
    '--compare',
    '-',
    '--file',
    fileURLToPath(new URL('../examples/vitest.json', import.meta.url)),
    '--json',
    'jest',
    'ts-jest'
  ]);
  const done = once(proc, 'close');
  let out = '',
    err = '';
  proc.stdout.on('data', (s) => (out += s));
  proc.stderr.on('data', (s) => (err += s));
  const payload = JSON.stringify(jest);
  proc.stdin.write(payload.slice(0, 50));
  await new Promise((resolve) => setTimeout(resolve, 200));
  proc.stdin.end(payload.slice(50));
  assert.equal((await done)[0], 0, err);
  assert.equal(JSON.parse(out).net, -170);
});
test('markdown can be generated without writing inputs and protects text inside its fence', () => {
  const odd = tree(['a'], { a: { version: '~~~<a>[@name]' } });
  const md = format(analyze(odd, { why: 'a' }), { mode: 'why' }, true);
  assert.match(md, /~~~~text/);
  assert.match(md, /~~~~$/);
  const x = run(['--demo', '--markdown', 'jest', 'ts-jest']);
  assert.equal(x.status, 0);
  assert.match(x.stdout, /271 paths would drop/);
  const y = run(
    [
      '--compare',
      '-',
      '-f',
      fileURLToPath(new URL('../examples/vitest.json', import.meta.url)),
      '--markdown',
      'jest',
      'ts-jest'
    ],
    JSON.stringify(jest)
  );
  assert.match(y.stdout, /266 removed.*96 added.*2 changed/);
});
test('the offline explorer carries neither install metadata nor executable strings from lockfiles', () => {
  const lock = tree(['a'], {
    a: {
      name: 'a',
      resolved: 'https://private.example/token',
      scripts: { preinstall: 'SECRET' },
      version: '</script><script>unexpected()</script>$&'
    }
  });
  lock.packages[''].dependencies.a = 'https://private.example/spec';
  const doc = html(lock, analyze(lock), { version: 'test', demo: false });
  assert.doesNotMatch(doc, /private.example|SECRET|<script>unexpected/);
  assert.equal((doc.match(/<\/script>/g) ?? []).length, 1);
  const script = doc.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  assert(doc.includes("'sha256-" + hash + "'"));
  const cliHtml = run(['--demo', '--html', 'jest', 'ts-jest']);
  assert.equal(cliHtml.status, 0);
  assert.match(cliHtml.stdout, /Aftertree · Dependency explorer/);
});
test('bad JSON, unsupported workspaces and missing versions do not silently produce successful checks', () => {
  const res = run(['--file', '-', '--json'], '{');
  assert.equal(res.status, 1);
  assert.match(JSON.parse(res.stderr).error, /parse/);
  assert.throws(() => analyze({ lockfileVersion: 3, packages: { '': { workspaces: [] } } }), /workspaces/);
  assert.throws(() => analyze(tree(['n'], { n: { version: 'x\ny' } })));
});
test('the graph API preserves inputs and handles scoped roots and empty projects', () => {
  const x = tree(['@org/kit'], { '@org/kit': deps('x'), x: { version: '1.0.0' } });
  const before = JSON.stringify(x);
  assert.deepEqual(analyze(x, { target: 'x' }).target.remainingRoots, ['@org/kit']);
  assert.equal(compare(x, x, { target: 'x' }).net, 0);
  assert.equal(JSON.stringify(x), before);
  assert.equal(analyze(tree([], {}), { target: 'x' }).target.remaining, 0);
});

test('review hints prioritize a blocker and never expand a completed group or cross categories for incidental reuse', () => {
  const show = (r) => format(r, { mode: 'scenario' });
  assert.match(show(analyze(jest, { drop: ['jest'] })), /Review with ts-jest/);
  const finished = analyze(jest, { drop: ['jest', 'ts-jest'] });
  assert(finished.scenario.next.some((x) => x.name === 'express'));
  assert.doesNotMatch(show(finished), /Review with/);
  const mixed = tree(['app'], { app: deps('common'), tool: deps('common'), common: {} });
  mixed.packages[''].devDependencies = { tool: '*' };
  const q = analyze(mixed, { drop: ['tool'] });
  assert.equal(q.scenario.next[0].name, 'app');
  assert.doesNotMatch(show(q), /Review with/);
});
