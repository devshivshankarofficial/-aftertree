#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { analyze, compare, checkManifest } from './analyze.js';
import { format, html, printable } from './report.js';

const help = `Aftertree   See what stays after a dependency change

  aftertree                               Find groups worth reviewing together
  aftertree jest ts-jest                  Simulate removing direct dependencies
  aftertree --why chalk                   Trace each copy to its direct owners
  aftertree --target chalk@4.1.2 jest     Which owners survive the proposed cut?
  aftertree --compare OLD -f NEW jest     Check a prediction against a new lock
  aftertree --demo jest ts-jest --html > aftertree.html

Inputs
  -f, --file PATH      Defaults to ./package-lock.json. Use - for stdin.
  --demo               Use a bundled Jest example with four direct dependencies
  --compare BEFORE     Use a previous lockfile or - and check the current file
  --target SELECTOR    Name, exact name@version, or full node_modules/ path
  --why SELECTOR       Explain existing copies without modeling a removal
  --check              Check the current lock against its adjacent package.json
  --legacy-peer-deps   Ignore required peers, matching npm's legacy mode

Output and CI
  --json               Full machine-readable report, schema 1
  --markdown           Short review summary for a pull request
  --html               Offline interactive planner for one lockfile
  --strict             Exit 2 for graph or manifest warnings
  --fail-if-present    Exit 3 if the target remains. Requires --target.
  -h, --help           Show this guide
  -v, --version        Print the version

Node 20+ • npm lock v2/v3 • Single project • Offline analysis • No project edits
Estimates hold dependency resolution fixed. Check usage before removing anything.`;

const max = 32 * 1024 * 1024;
async function fromStdin() {
  if (process.stdin.isTTY) throw new Error('Pipe a lockfile into stdin when using -.');
  let size = 0;
  const blocks = [];
  for await (const block of process.stdin) {
    size += block.length;
    if (size > max) throw new Error('Input exceeds 32 MiB.');
    blocks.push(block);
  }
  return Buffer.concat(blocks, size).toString('utf8');
}

async function load(file, kind = 'lockfile') {
  let raw;
  try {
    if (file === '-') raw = await fromStdin();
    else {
      const info = statSync(file);
      if (!info.isFile() || info.size > max) throw new Error('Expected a regular file of at most 32 MiB.');
      raw = readFileSync(file, 'utf8');
    }
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT')
      throw new Error(
        'File not found: ' +
          file +
          (kind === 'manifest'
            ? '. --check needs an adjacent package.json.'
            : '. Use -f PATH or try aftertree --demo.')
      );
    if (error instanceof SyntaxError) throw new Error('Could not parse the ' + kind + ' as JSON.');
    throw error;
  }
}

function validate(v, drop) {
  const diff = v.compare !== undefined;
  if ([v.html, v.markdown, v.json].filter(Boolean).length > 1)
    throw new Error('Choose one of --html, --json and --markdown.');
  if (v.demo && (v.file !== undefined || diff || v.check))
    throw new Error('Use --demo without --file, --compare or --check.');
  if (v.why !== undefined && (!v.why || drop.length || v.target !== undefined || diff)) {
    throw new Error('Use --why with one selector. To simulate a change use --target instead.');
  }
  if (v.html && (v.why || diff || v.target !== undefined))
    throw new Error('Use --html with one lockfile and optional direct names. Search inside the planner.');
  if (v['fail-if-present'] && !v.target) throw new Error('--fail-if-present requires --target.');
  if (v.file === '-' && v.compare === '-') throw new Error('Only one lockfile may come from stdin.');
  if (v.check && v.file === '-')
    throw new Error('Use a local --file for --check so package.json can be located.');
}

async function main() {
  const flag = { type: 'boolean' },
    arg = { type: 'string' };
  const { values: v, positionals: drop } = parseArgs({
    allowPositionals: true,
    options: {
      'legacy-peer-deps': flag,
      strict: flag,
      'fail-if-present': flag,
      check: flag,
      file: { ...arg, short: 'f' },
      compare: arg,
      why: arg,
      target: arg,
      demo: flag,
      json: flag,
      markdown: flag,
      html: flag,
      help: { ...flag, short: 'h' },
      version: { ...flag, short: 'v' }
    }
  });
  if (v.help) return console.log(help);
  const { version } = await load(new URL('./package.json', import.meta.url), 'manifest');
  if (v.version) return console.log(version);
  validate(v, drop);
  const file = v.demo ? new URL('./demo.json', import.meta.url) : (v.file ?? 'package-lock.json');
  const lock = await load(file);
  const opts = { drop, why: v.why, target: v.target, legacyPeerDeps: v['legacy-peer-deps'], explore: false };
  const diff = v.compare !== undefined;
  const report = diff ? compare(await load(v.compare), lock, opts) : analyze(lock, opts);
  if (v.check) {
    const issues = checkManifest(lock, await load(join(dirname(file), 'package.json'), 'manifest'));
    report.manifest = { matches: issues.length === 0, issues };
    report.warnings.push(...issues);
  }
  const gate = !!v['fail-if-present'];
  const present = report.target && (report.target.remaining > 0 || report.target.unreachable.length > 0);
  // Uncertain graph data must never let a negative assertion silently pass.
  const status =
    v.strict && report.warnings.length ? 2 : gate && present ? 3 : gate && report.warnings.length ? 2 : 0;
  process.exitCode = status;
  const meta = {
    schemaVersion: 1,
    version,
    mode: diff ? 'compare' : v.why ? 'why' : v.target ? 'target' : drop.length ? 'simulate' : 'rank',
    demo: !!v.demo,
    status
  };
  if (v.html) return console.log(html(lock, report, meta));
  if (v.json) return console.log(JSON.stringify({ ...meta, ...report }, null, 2));
  console.log(format(report, meta, !!v.markdown));
}
process.stdout.on('error', (error) => {
  if (error.code !== 'EPIPE') throw error;
});
try {
  await main();
} catch (error) {
  const message = printable(error.message);
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: message }) : 'aftertree  ' + message);
  process.exitCode = 1;
}
