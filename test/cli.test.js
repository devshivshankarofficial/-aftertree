import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze } from '../analyze.js';

const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../cli.js', import.meta.url)), ...args], {encoding:'utf8'});
const tree = root => ({lockfileVersion:3,packages:{'':root}});
test('invalid package records, paths, maps and versions fail cleanly', () => {
  for (const root of [null, [], 'oops', {dependencies:[]}, {dependencies:{'../x':'5'}}, {dependencies:{a:1}}]) {
    assert.throws(()=>analyze(tree(root)));
  }
  for (const path of ['node_modules/../a','node_modules/bad\nname','node_modules/x/extra']) {
    const lock = tree({});
    lock.packages[path] = {};
    assert.throws(()=>analyze(lock), /path/);
  }
});
test('strict mode distinguishes unrelated pruning and never rewrites input', t => {
  const dir = mkdtempSync('.check-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = dir + '/nonstandard name.json';
  const lock = tree({dependencies:{one:'1'}});
  lock.packages['node_modules/one']={};
  lock.packages['node_modules/stale']={};
  const input = '\uFEFF'+JSON.stringify(lock);
  writeFileSync(file,input);
  const result = run('--file',file,'--strict','--json','one');
  assert.equal(result.status,2);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.unreachablePaths,['node_modules/stale']);
  assert.deepEqual(report.scenario.droppedPaths,['node_modules/one']);
  assert.deepEqual(report.scenario.projectedRemovedPaths,['node_modules/one','node_modules/stale']);
  assert.equal(readFileSync(file,'utf8'),input);
  assert.equal(run('-f',file).status,0);
  writeFileSync(file,'{');
  assert.match(JSON.parse(run('-f',file,'--json').stderr).error,/parse/);
});
test('invalid arguments stay on stderr without terminal escapes', () => {
  for (const args of [['--demo','--file','x'],['--demo','\x1b[31minvalid'],['--bad']]) {
    const result=run('--json',...args);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.doesNotMatch(JSON.parse(result.stderr).error,/\x1b/);
  }
});
test('deep chains do not overflow the call stack', () => {
  const lock=tree({dependencies:{x0:'*'}});
  for(let i=0;i<10000;i++) lock.packages['node_modules/x'+i] = i===9999 ? {} : {dependencies:{['x'+(i+1)]:'*'}};
  assert.equal(analyze(lock).singles[0].count,10000);
});

test('legacy mode ignores peer edges without changing normal dependencies', () => {
  const lock=tree({dependencies:{a:'*',b:'*'}});
  lock.packages['node_modules/a']={peerDependencies:{b:'*'}};
  lock.packages['node_modules/b']={};
  assert.equal(analyze(lock,{drop:['b']}).scenario.together,0);
  assert.equal(analyze(lock,{drop:['b'],legacyPeerDeps:true}).scenario.together,1);
  assert.match(run('--demo','--legacy-peer-deps','jest').stdout,/jest alone/);
});
