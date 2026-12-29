// Use "node test/replay.js" on Linux or macOS. An optional source prefix selects a subset.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const records = JSON.parse(readFileSync(new URL('./projects.json',import.meta.url)))
  .filter(row => row.source.startsWith(process.argv[2] ?? ''));
assert.ok(records.length, 'No matching project records');
for (const mode of [false,true]) {
  const group = records.filter(row => !!row.legacyPeerDeps === mode);
  if (!group.length) continue;
  const base = mkdtempSync('.check-');
  try {
    for (const [index,row] of group.entries()) {
      const dir = join(base,String(index));
      mkdirSync(dir);
      writeFileSync(join(dir,'source'),row.source);
      for (const file of ['package.json','package-lock.json']) {
        const url = 'https://raw.githubusercontent.com/'+row.source+'/'+file;
        const bytes = execFileSync('curl',['-fsSL','--max-time','45',url],{maxBuffer:33554432});
        assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256[file],url);
        writeFileSync(join(dir,file),bytes);
      }
    }
    const out = execFileSync('npm',['run','--silent','real','--',base],{
      env:{...process.env,npm_config_legacy_peer_deps:String(mode)},encoding:'utf8'
    });
    const results = out.trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(results.length,group.length);
    for (const item of results) {
      const baseline = group.find(row=>row.source===item.source);
      assert.deepEqual(item.pair,baseline.pair);
      assert.deepEqual(item.results,baseline.results);
      console.log(item.source,'passed');
    }
  } finally {
    rmSync(base,{recursive:true,force:true});
  }
}
