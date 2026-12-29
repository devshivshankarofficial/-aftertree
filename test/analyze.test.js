import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze } from '../analyze.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const deps = (...names) => ({ dependencies: Object.fromEntries(names.map(name => [name, '*'])) });
const project = (names, tree, lockfileVersion = 3) => ({
  lockfileVersion,
  packages: {
    '': deps(...names),
    ...Object.fromEntries(Object.entries(tree).map(([key, pkg]) => ['node_modules/' + key, pkg]))
  }
});
const example = read('./fixtures/jest.json');
const demo = read('../demo.json');

test('the compact demo preserves the measured Jest results and explanations', () => {
  for (const options of [{}, { drop: ['jest'] }, { drop: ['jest', 'ts-jest'] }, { why: 'jest' }]) {
    assert.deepEqual(analyze(demo, options), analyze(example, options));
  }
  assert.deepEqual(analyze(example).pairs[0], {
    names: ['jest', 'ts-jest'], alone: [0, 11], onlyTogether: 260, together: 271
  });
});

test('reports which peer keeps Jest when the direct declaration goes', () => {
  const { scenario } = analyze(example, { drop: ['jest'] });
  assert.equal(scenario.together, 0);
  assert.deepEqual(scenario.retained[0].chain.map(step => [step.name, step.peer]),
    [['ts-jest', false], ['jest', true]]);
});

test('a third owner prevents a shared package from counting for a pair', () => {
  const lock = project(['a', 'b', 'c'], { a: deps('z'), b: deps('z'), c: deps('z'), z: {} });
  const result = analyze(lock, { drop: ['a', 'a', 'b'] });
  assert.deepEqual(result.pairs, []);
  assert.deepEqual(result.scenario.droppedPaths, ['node_modules/a', 'node_modules/b']);
  assert.equal(analyze(lock, { drop: ['a', 'b', 'c'] }).scenario.together, 4);
});

test('nested and hoisted copies resolve independently, including scoped paths in v2', () => {
  const lock = project(['@lib/a', 'b'], {
    '@lib/a': deps('x'), b: deps('x'), x: { version: '2.0.0' },
    '@lib/a/node_modules/x': { version: '1.0.0', ...deps('@lib/util') },
    '@lib/a/node_modules/@lib/util': deps('c'), c: {}
  }, 2);
  const { scenario, warnings } = analyze(lock, { drop: ['@lib/a'] });
  assert.deepEqual(warnings, []);
  assert.deepEqual(scenario.droppedPaths, [
    'node_modules/@lib/a', 'node_modules/@lib/a/node_modules/@lib/util',
    'node_modules/@lib/a/node_modules/x', 'node_modules/c'
  ]);
  assert.equal(analyze(lock, { why: 'x' }).explanations.length, 2);
});

test('cycles and multiple paths count once, and an explanation uses a short path', () => {
  const lock = project(['a', 'b'], {
    a: deps('x', 'z'), b: deps('x'), x: deps('z'), z: deps('x')
  });
  const { pairs, explanations } = analyze(lock, { why: 'z' });
  assert.equal(pairs[0].onlyTogether, 2);
  assert.deepEqual(explanations[0].chains[0].map(x => x.name), ['a', 'z']);
});

test('includes locked optional dependencies, ignoring missing optionals and optional peers', () => {
  const lock = project(['app', 'dev'], {
    app: {
      optionalDependencies: { included: '*', absent: '*' },
      peerDependencies: { dev: '*', missing: '*' },
      peerDependenciesMeta: { dev: { optional: true }, missing: { optional: true } }
    },
    included: {}, dev: {}
  });
  const result = analyze(lock, { drop: ['dev'] });
  assert.deepEqual(result.warnings, []);
  assert.equal(result.scenario.together, 1);
  assert.equal(result.singles[0].count, 2);
});

test('unresolved required edges and orphan paths cause warnings, never extra drops', () => {
  const lock = project(['app'], { app: deps('missing'), orphan: {} });
  const result = analyze(lock, { drop: ['app'] });
  assert.equal(result.warnings.length, 2);
  assert.equal(result.entries, 1);
  assert.equal(result.scenario.together, 1);
});

test('rejects unknown names, legacy lockfiles, workspaces and links', () => {
  assert.throws(() => analyze(example, { drop: ['jset'] }), /not a direct dependency/);
  assert.throws(() => analyze(example, { why: 'jset' }), /not reachable/);
  assert.throws(() => analyze({ lockfileVersion: 1 }), /lockfileVersion/);
  assert.throws(() => analyze({ lockfileVersion: 3, packages: { '': { workspaces: ['apps/*'] } } }), /workspaces/);
  assert.throws(() => analyze(project(['a'], { a: { link: true } })), /links/);
});

test('rankings match brute force for every pair in 25 small deterministic graphs', () => {
  let seed = 381;
  const next = () => (seed = (seed * 48271) % 2147483647);
  const nodes = 'abcdefghijklmno'.split('');
  const roots = nodes.slice(0, 5);
  for (let trial = 0; trial < 25; trial++) {
    const tree = Object.fromEntries(nodes.map(n => [n, deps(...nodes.filter(() => next() % 11 === 0))]));
    function reachable(omitted) {
      const seen = new Set(roots.filter(root => !omitted.includes(root)));
      for (const n of seen) for (const child of Object.keys(tree[n].dependencies)) seen.add(child);
      return seen.size;
    }
    const lock = project(roots, tree);
    const { entries, singles, pairs } = analyze(lock);
    const count = name => singles.find(s => s.name === name).count;
    assert.equal(entries, reachable([]));
    for (const [i, a] of roots.entries()) {
      assert.equal(count(a), entries - reachable([a]));
      for (const b of roots.slice(i + 1)) {
        const pair = pairs.find(p => p.names[0] === a && p.names[1] === b);
        assert.equal((pair?.onlyTogether ?? 0) + count(a) + count(b), entries - reachable([a, b]));
      }
    }
  }
});

test('the CLI emits valid JSON, supports help and rejects conflicting arguments', () => {
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../cli.js', import.meta.url)), ...args],
    { encoding: 'utf8', cwd: fileURLToPath(new URL('.', import.meta.url)) });
  const result = run('--demo', '--json', 'ts-jest', 'jest');
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).scenario.droppedPaths.length, 271);
  assert.match(run('-h').stdout, /--demo/);
  assert.match(run('--demo', '--why', 'jest', 'ts-jest').stderr, /--why/);
  assert.equal(run('--invalid').status, 1);
  assert.match(run().stderr, /package-lock.json/);
});
