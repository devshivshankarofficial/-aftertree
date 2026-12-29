// Point at a directory of checkouts. Only copies of the two JSON files enter npm.
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { analyze } from '../analyze.js';

const base = process.argv[2];
if (!base) throw Error('Pass a folder of npm project directories.');
const queue = readdirSync(base).sort().filter(name => existsSync(join(base,name,'package.json')) && existsSync(join(base,name,'package-lock.json')));
const read = path => JSON.parse(readFileSync(path,'utf8'));
async function run(name) {
  const dir = join(base,name);
  const lock = read(join(dir,'package-lock.json'));
  const manifest = read(join(dir,'package.json'));
  const source = existsSync(join(dir,'source')) ? readFileSync(join(dir,'source'),'utf8').trim() : name;
  const legacyPeerDeps = process.env.npm_config_legacy_peer_deps === 'true';
  const report = analyze(lock,{legacyPeerDeps});
  const pair = report.pairs[0]?.names ?? report.singles.slice(0,2).map(s=>s.name);
  const results = [];
  for (const drop of [...pair.map(x=>[x]), pair]) {
    const cwd = mkdtempSync('.check-');
    try {
      writeFileSync(join(cwd,'package.json'),JSON.stringify(manifest));
      writeFileSync(join(cwd,'package-lock.json'),JSON.stringify(lock));
      const predicted = analyze(lock,{drop,legacyPeerDeps}).scenario.projectedRemovedPaths;
      await promisify(execFile)(process.execPath,[process.env.npm_execpath,'uninstall','--offline','--ignore-scripts','--package-lock-only','--no-audit','--no-fund','--',...drop],{cwd,timeout:60000});
      const current = read(join(cwd,'package-lock.json')).packages;
      const actual = Object.keys(lock.packages).filter(k=>!Object.hasOwn(current,k)).sort();
      const changed = Object.keys(current).filter(k=>k && (!Object.hasOwn(lock.packages,k)||current[k].version!==lock.packages[k].version));
      results.push({predicted:predicted.length,actual:actual.length,match:JSON.stringify(predicted)===JSON.stringify(actual),changed:changed.length});
    } catch(e) { results.push({error:e.stderr?.match(/code (\w+)/)?.[1] ?? e.message.slice(0,80)}); }
    finally { rmSync(cwd,{recursive:true,force:true}); }
  }
  console.log(JSON.stringify({source,legacyPeerDeps,version:lock.lockfileVersion,entries:report.entries,unreachable:report.unreachablePaths.length,warnings:report.warnings.length,pair,results}));
  if (results.some(r=>!r.match)) process.exitCode=1;
}
async function worker() {
  while(queue.length) {
    const name=queue.shift();
    try {await run(name);} catch(e) {console.error(name,e.message);process.exitCode=1;}
  }
}
await Promise.all(Array.from({length:3},worker));
