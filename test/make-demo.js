// Keep edges and package identity for explanations. The demo is never used by npm.
import { readFileSync, writeFileSync } from 'node:fs';
const source = JSON.parse(readFileSync(new URL('./fixtures/jest.json', import.meta.url)));
const packages = {};
for (const [path, entry] of Object.entries(source.packages)) {
  const item = { name: entry.name, version: entry.version };
  for (const field of ['devDependencies', 'dependencies', 'optionalDependencies', 'peerDependencies']) {
    if (entry[field]) {
      item[field] = Object.fromEntries(Object.keys(entry[field]).map(name => [name, '*']));
    }
  }
  if (entry.peerDependenciesMeta) item.peerDependenciesMeta = entry.peerDependenciesMeta;
  packages[path] = item;
}
writeFileSync(new URL('../demo.json', import.meta.url),
  JSON.stringify({ lockfileVersion: source.lockfileVersion, packages }) + '\n');
