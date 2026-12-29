// Integration check only. This file and the full fixtures stay outside the npm package.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, equal } from 'node:assert';
import { analyze } from '../analyze.js';

const cases = [
  ['jest', 'jest', 'ts-jest'],
  ['aws', '@aws-sdk/client-sns', '@aws-sdk/client-sqs'],
  ['babel', '@babel/preset-react', '@babel/preset-typescript'],
  ['api', 'body-parser', 'express'],
  ['lint', '@typescript-eslint/parser', '@typescript-eslint/eslint-plugin']
];
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const npm = (args, cwd) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
  { cwd, env: { ...process.env, npm_config_dry_run: 'false' }, encoding: 'utf8', timeout: 60000 });
if (!process.env.npm_execpath) throw new Error('Use npm run verify to run this check.');
console.log('Node ' + process.version + ' / npm ' + npm(['--version']).trim());
let checks = 0;
for (const [sample, first, second] of cases) {
  const lock = read(new URL('./fixtures/' + sample + '.json', import.meta.url));
  const original = lock.packages;
  for (const drop of [[first], [second], [first, second]]) {
    const cwd = mkdtempSync('.check-');
    try {
      writeFileSync(cwd + '/package-lock.json', JSON.stringify(lock));
      writeFileSync(cwd + '/package.json', JSON.stringify({ ...original[''], private: true }));
      const prediction = analyze(lock, { drop });
      deepStrictEqual(prediction.warnings, []);
      npm(['uninstall', '--offline', '--package-lock-only', '--ignore-scripts',
        '--no-audit', '--no-fund', '--', ...drop], cwd);
      const current = read(cwd + '/package-lock.json').packages;
      const removed = Object.keys(original).filter(path => !Object.hasOwn(current, path)).sort();
      deepStrictEqual(prediction.scenario.droppedPaths, removed);
      for (const [path, pkg] of Object.entries(current)) {
        equal(Object.hasOwn(original, path), true, 'Unexpected new path ' + path);
        equal(pkg.version, original[path].version, 'Changed version at ' + path);
      }
      console.log('  ' + sample + '  ' + drop.join(' + ') + '  ' + removed.length + ' removed paths match');
      checks++;
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
console.log(checks + ' comparisons passed.');
