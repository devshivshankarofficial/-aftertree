import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze, compare } from '../analyze.js';

const file = path => fileURLToPath(new URL(path, import.meta.url));
const read = path => JSON.parse(readFileSync(file(path)));
const run = (...args) => spawnSync(process.execPath, [file('../cli.js'), ...args], { encoding: 'utf8' });
const dep = (...names) => ({ dependencies: Object.fromEntries(names.map(n => [n, '*'])) });
const lock = (root, entries) => ({
  lockfileVersion: 3, packages: { '': root,
    ...Object.fromEntries(Object.entries(entries).map(([n, value]) => ['node_modules/' + n, value])) }
});
const jest = read('./fixtures/jest.json');
const moment = read('../examples/moment.json');
const vitest = read('../examples/vitest.json');

test('two other direct dependencies retain karma and the triple accounts for 84 extra paths', () => {
  const r = analyze(moment, { drop: ['karma'] });
  assert.equal(r.scenario.together, 0);
  assert.deepEqual(r.scenario.retained[0].keptBy, ['grunt-karma', 'karma-qunit']);
  assert.deepEqual(r.triples[0], { names: ['grunt-karma', 'karma', 'karma-qunit'],
    onlyTogether: 84, together: 86, alone: [1, 0, 1] });
  const pair = analyze(moment, { drop: ['karma','grunt-karma'] }).scenario;
  assert.deepEqual(pair.retained[0].keptBy, ['karma-qunit']);
  assert.equal(pair.together, 1);
  assert.equal(analyze(moment, { drop: r.triples[0].names }).scenario.together, 86);
  assert.match(run('-f', file('../examples/moment.json'), 'karma').stdout, /86 together.*84 only if all three go/);
});

test('the shortest remaining route can start at a later root', () => {
  const tree = lock(dep('a', 'b', 'x'), {a:dep('c'), b:dep('x'), c:dep('x'), x:{}});
  const [item] = analyze(tree, {drop:['x']}).scenario.retained;
  assert.deepEqual(item.chain.map(s => s.name), ['b','x']);
  assert.deepEqual(item.keptBy, ['a','b']);
});

test('triple totals count pair-only paths once and exclude fourth owners', () => {
  const tree = lock(dep('a','b','c','d'), {
    a:dep('ab','ac','abc','all'), b:dep('ab','abc','all'), c:dep('ac','abc','all'),
    d:dep('all'), ab:{}, ac:{}, abc:{}, all:{}
  });
  const r = analyze(tree, { drop:['a','b','c'] });
  assert.equal(r.triples[0].onlyTogether, 1);
  assert.equal(r.triples[0].together, 6);
  assert.equal(r.scenario.beyondSingles, 3);
  assert.equal(r.scenario.together, 6);
});

test('all triple rankings agree with exhaustive reachability on small cyclic graphs', () => {
  const nodes = [...'abcdefghijklmnop'];
  const roots = nodes.slice(0, 6);
  let seed = 111;
  for (let trial = 0; trial < 30; trial++) {
    const graph = Object.fromEntries(nodes.map(n => [n, nodes.filter(() => (seed = seed * 48271 % 2147483647) % 10 === 0)]));
    const tree = lock(dep(...roots), Object.fromEntries(nodes.map(n => [n, dep(...graph[n])])));
    const r = analyze(tree);
    function reachable(without) {
      const seen = new Set(roots.filter(n => !without.includes(n)));
      for (const n of seen) for (const v of graph[n]) seen.add(v);
      return seen;
    }
    const all = reachable([]);
    for (const a of roots) for (const b of roots.filter(n => n > a)) for (const c of roots.filter(n => n > b)) {
      const removed = reachable([a,b,c]);
      const smaller = [[a,b],[a,c],[b,c]].map(reachable);
      const exact = [...all].filter(n => !removed.has(n) && smaller.every(s => s.has(n))).length;
      const item = r.triples.find(t => t.names.join('') === a+b+c);
      assert.equal(item?.onlyTogether ?? 0, exact);
      if (item) assert.equal(item.together, all.size - removed.size);
    }
  }
});

test('alias and canonical lookups expose every matching version and unique root', () => {
  const tree = lock(dep('alias','app'), {
    alias:{name:'@scope/lib', version:'1.2.3'}, app:dep('@scope/lib'),
    'app/node_modules/@scope/lib':{version:'2.0.0'}
  });
  const {explanations, allOwners} = analyze(tree, {why:'@scope/lib'});
  assert.deepEqual(explanations.map(e => e.version), ['1.2.3','2.0.0']);
  assert.deepEqual(allOwners, ['alias','app']);
  assert.equal(analyze(tree, {why:'alias'}).explanations[0].name, '@scope/lib');
  assert.deepEqual(analyze(tree, {drop:['alias']}).scenario.namesStillPresent, ['@scope/lib']);
  assert.throws(() => analyze(tree, {drop:['@scope/lib']}), /--why/);
});

test('development reachability and names describe different units', () => {
  const r = analyze(jest, {drop:['jest','ts-jest']}).scenario;
  assert.equal(r.devOnly, 271);
  assert.equal(r.namesGone.length, 260);
  const tree = lock({ ...dep('app'), devDependencies:{tool:'*'} }, { app:dep('x'), tool:dep('x'), x:{} });
  assert.equal(analyze(tree, {drop:['app','tool']}).scenario.devOnly, 1);
  const two = analyze(read('../examples/two.json'), {drop:['ts-jest']}).scenario;
  assert.deepEqual(two.namesStillPresent, ['semver','type-fest']);
  assert.equal(two.devOnly, 0);
});

test('lockfile comparison separates returning paths, versions and names', () => {
  const diff = compare(jest, vitest, {drop:['jest','ts-jest']});
  assert.deepEqual([diff.before, diff.after, diff.removed.length, diff.added.length], [343,173,266,96]);
  assert.deepEqual(diff.changed, ['node_modules/js-tokens','node_modules/picomatch']);
  assert.equal(diff.plan.pathsStillPresent.length, 5);
  assert.equal(diff.plan.namesStillPresent.length, 5);
  assert.deepEqual(diff.plan.targetsStillPresent, []);
  assert.equal(compare(jest, jest).plan, undefined);
  assert.deepEqual(compare(jest, jest, {drop:['jest']}).plan.targetsStillPresent, ['jest']);
});

test('moved copies, changed aliases and prior cleanup are counted separately', () => {
  const pre = lock(dep('a','b'), {a:dep('x'), b:{name:'blue'}, 'a/node_modules/x':{version:'1'}, old:{}});
  const post = lock(dep('b'), {b:{...dep('x'),name:'green'}, x:{version:'1'}});
  const diff = compare(pre, post, {drop:['a']});
  assert.deepEqual(diff.plan.unrelatedPruned, ['node_modules/old']);
  assert.deepEqual(diff.changed, ['node_modules/b']);
  assert.deepEqual(diff.added, ['node_modules/x']);
  assert.deepEqual(diff.plan.namesStillPresent, ['x']);
  assert.deepEqual(diff.plan.pathsStillPresent, []);
  assert.equal(diff.warnings.length, 1);
});

test('comparison has stable strict exits, rejects conflicts and preserves both inputs', t => {
  const dir = mkdtempSync('.check-');
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const a = dir + '/a.json', b = dir + '/b.json';
  const old = JSON.stringify(lock(dep('a'),{a:{}})), now = JSON.stringify(lock({}, {stale:{}}));
  writeFileSync(a, old);
  writeFileSync(b, now);
  const res = run('--strict','--json','--compare',a,'--file',b,'a');
  assert.equal(res.status, 2);
  assert.deepEqual(JSON.parse(res.stdout).removed, ['node_modules/a']);
  assert.equal(readFileSync(a,'utf8'), old);
  assert.equal(readFileSync(b,'utf8'), now);
  assert.equal(run('--demo','--compare',a).status, 1);
  assert.equal(run('--why','a','--compare',a,'-f',b).status, 1);
});

test('peer mode is explicit in JSON and terminal output', () => {
  const r = analyze(jest, {legacyPeerDeps:true,drop:['jest']});
  assert.equal(r.legacyPeerDeps, true);
  assert.equal(r.scenario.together, 235);
  assert.match(run('--demo','--legacy-peer-deps','jest').stdout, /ignoring peer edges/);
});
