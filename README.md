# Aftertree

**See what stays after an npm dependency change.** Find the direct dependencies that keep a version reachable, model a migration, then compare the result with your new lockfile.

Node.js 20+ · npm lockfiles v2 and v3 · No runtime dependencies · No network calls or project edits by the analyzer

## Try the four-dependency demo

Preview **1.2.0-rc.1** uses the `next` tag. From source, run `node cli.js --demo jest ts-jest`.

```sh
npx aftertree@next --demo jest
npx aftertree@next --demo jest ts-jest
npx aftertree@next --demo jest ts-jest --html > aftertree.html
```

The first npx call may download Aftertree. From a source checkout, replace `npx aftertree@next` with `node cli.js` to run offline. Open the generated HTML in a browser to change the selection, search versions, trace a path or load a local lockfile. Exported files contain dependency names, versions and relationships. Review them before sharing.

Here, ts-jest requires Jest as a peer. Jest alone drops 0 paths. Removing ts-jest alone drops 11. Removing both drops **271 of 343**, including 260 that require both changes. The saved project also declares Express and TypeScript. Your numbers depend on your lockfile.

## Use a real project

Run from the project root. Each row shows the arguments after `npx aftertree@next`.

| Arguments | Result |
| --- | --- |
| None | Rank pairs, highlight a stronger triple when one exists, and show individual impact. |
| `jest ts-jest` | Estimate the impact of any set of direct names. Use JSON for the shared impact of adding another dependency. |
| `--why chalk` | Show a shortest route from each owner to each reachable copy. |
| `--target chalk@4.1.2 jest` | Simulate removing Jest. Find remaining owners of this exact version and the additional impact of removing those roots. |
| `--target node_modules/a/node_modules/b` | Inspect one physical path. Names, aliases and scoped names also work. Version ranges are unsupported. |
| `--compare old.json -f new.json jest ts-jest` | Check a plan from the old tree against the new one. A target, if specified, is checked on the new tree. |
| `-f PATH` | Read another lockfile. Use `-` on either side for stdin. |
| `--check` | Compare direct specs and optional peer flags with the adjacent package.json. |
| `--legacy-peer-deps` | Ignore peers on both sides for projects using npm’s legacy mode. |
| `--html`, `--json` or `--markdown` | Generate a local planner, a full schema-1 report or a review summary. Choose one. |

### Verify a pull request

Use a pinned installation in CI. Pipe a committed lockfile into the comparison to avoid checking out another branch.

```sh
git show HEAD:package-lock.json | npx aftertree@1.2.0-rc.1 --compare - --markdown
npx aftertree@1.2.0-rc.1 --check --strict --target chalk@4.1.2 --fail-if-present
```

The first example compares HEAD with a working copy. In CI use the fetched base commit. Exit 0 indicates completion, 1 invalid input, 2 strict warnings and 3 a failed presence check. A presence check also returns 2 when warnings make an absence uncertain. A matching unreachable record counts as present. With `--strict`, warnings take precedence. For actual verification use the final lockfile without a simulated removal list.

### JavaScript and TypeScript

```js
import { analyze, compare, checkManifest } from 'aftertree'
const plan = analyze(lock, { target: 'chalk@4.1.2', drop: ['jest'] })
console.log(plan.target.remainingRoots)
```

Pass parsed JSON objects. The ESM library includes types. `compare(before, after, options)` returns path changes. `checkManifest(lock, manifest)` returns warnings.

### What the numbers mean

A path drops when every direct dependency reaching it goes. A name disappears when its last reachable copy goes. Dev-only paths are reached exclusively from dev declarations. Required peers and locked optionals count by default. Optional peers do not. `scenario.droppedPaths` excludes previously unreachable paths. `projectedRemovedPaths` includes them for npm comparisons. A moved path counts as a removal and an addition.

The model holds today's resolution fixed. npm can move, re-resolve or add packages. An upgrade can remove a target without removing a root. Check usage, configuration and tests. Counts cannot predict bytes, speed or removal safety.

Single npm projects only. Workspaces and links are unsupported. Each input is limited to 32 MiB, 128 nested levels, five million root visits and 500,000 explanation steps. Run `npm run check` in the source for tests, real npm fixtures and a loopback npx check.

MIT
