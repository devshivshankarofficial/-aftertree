// End-to-end test. Serve the actual npm tarball over loopback to a cold npx.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const run = promisify(execFile);
const npm = process.env.npm_execpath;
const npx = join(dirname(npm), 'npx-cli.js');
const temp = resolve(mkdtempSync('.check-'));
const manifest = JSON.parse(readFileSync('package.json'));
const { name, version } = manifest;
const server = createServer();
try {
  const { stdout } = await run(process.execPath, [
    npm,
    'pack',
    '--dry-run=false',
    '--ignore-scripts',
    '--json',
    '--pack-destination',
    temp
  ]);
  const [pack] = Object.values(JSON.parse(stdout));
  assert.deepEqual(pack.files.map((x) => x.path).sort(), [
    'LICENSE',
    'README.md',
    'analyze.js',
    'cli.js',
    'demo.json',
    'explorer.html',
    'index.d.ts',
    'package.json',
    'report.js'
  ]);
  // v1.2 includes a self-contained browser explorer, type declarations and the original demo.
  assert.ok(pack.size < 32768, 'The compressed CLI must fit in 32 KiB');
  assert.equal(manifest.dependencies, undefined);
  assert(!['preinstall', 'install', 'postinstall'].some((key) => key in manifest.scripts));
  assert.equal(pack.files.find((x) => x.path === 'cli.js').mode & 0o111, 0o111);
  const bytes = readFileSync(join(temp, pack.filename));
  const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  assert.equal(pack.integrity, integrity);
  const lock = readFileSync('test/fixtures/jest.json');
  writeFileSync(join(temp, 'package-lock.json'), lock);
  writeFileSync(join(temp, 'package.json'), JSON.stringify(JSON.parse(lock).packages['']));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const registry = 'http://127.0.0.1:' + server.address().port + '/';
  let fetched = false;
  server.on('request', (req, res) => {
    if (req.url === '/' + name) {
      res.setHeader('Content-Type', 'application/json');
      const dist = { integrity, tarball: registry + pack.filename };
      res.end(
        JSON.stringify({ name, 'dist-tags': { next: version }, versions: { [version]: { ...manifest, dist } } })
      );
    } else if (req.url === '/' + pack.filename) {
      fetched = true;
      res.end(bytes);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_/i.test(k)));
  Object.assign(env, {
    npm_config_registry: registry,
    npm_config_cache: join(temp, 'cache'),
    npm_config_yes: 'true',
    npm_config_audit: 'false',
    npm_config_fetch_retries: '0',
    npm_config_update_notifier: 'false'
  });
  const invoke = async (args) =>
    (await run(process.execPath, [npx, ...args], { cwd: temp, env, timeout: 60000 })).stdout;
  assert.match(await invoke([name + '@next']), /271 together/);
  assert.equal(fetched, true);
  assert.equal((await invoke([name + '@' + version, '--version'])).trim(), version);
  const target = JSON.parse(
    await invoke([name + '@next', '--json', '--demo', '--target', 'chalk@4.1.2', 'jest'])
  );
  assert.deepEqual(target.target.remainingRoots, ['ts-jest']);
  assert.match(await invoke([name + '@next', '--demo', '--html', 'jest', 'ts-jest']), /<title>Aftertree/);
  assert.deepEqual(readFileSync(join(temp, 'package-lock.json')), lock);
  console.log('Cold-cache npx passed via local registry', pack.filename, pack.size, 'bytes', integrity);
} finally {
  server.close();
  rmSync(temp, { recursive: true, force: true });
}
