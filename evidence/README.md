# Validation · Aftertree 1.2.0-rc.1

## Results on Linux

| Node | npm | Node tests | npm fixture comparisons | Empty-cache npx |
| --- | --- | --- | --- | --- |
| 20.20.2 | 10.9.3 | 41/41 | 15/15 | Passed |
| 22.24.0 | 11.19.1 | 41/41 | 15/15 | Passed |
| 24.22.3 | 11.19.1 | 41/41 | 15/15 | Passed |
| 26.15.1 | 12.2.3 | 41/41 | 15/15 | Passed |

Each row repeats the same tests. `npm run check` runs them from the source without installing dependencies. Five local fixtures compare full path sets with offline, script-disabled npm uninstall in temporary copies. The npx test uses a temporary local registry with only the `next` tag. It packs the actual project, checks its nine-file contents and verifies the CLI, target JSON and HTML from the package. Every row produced identical npm integrity. These results predate the addition of GitHub metadata. The public release has its own integrity value. macOS and Windows are included in the test workflow but were not run here.

An independent traversal checked all 32 subsets of five direct dependencies on 80 generated graphs with cycles, giving 2,560 cases. The suite also covers a delayed stdin pipe, invalid selectors and inputs, changed aliases and versions, manifest mismatch, strict exits and pre-existing unreachable records. A separate local consumer compiled with TypeScript 5.9.3 in strict NodeNext mode, ran the installed ESM API and generated HTML identical to the supplied example. The final tarball passed normal and staged publish dry runs. No public operation was performed.

## 100 public-project comparisons

The 25 projects in `test/projects.json` include 13 v2 and 12 v3 lockfiles with 20,140 reachable paths in aggregate. Both input hashes matched for each snapshot. Node 24.22.3 and npm 11.19.1 on Linux operated on disposable copies of only the two JSON files. No third-party application or lifecycle scripts were run. VS Code used legacy peer handling.

- `public.ndjson` records 75 tests. Each line contains a selected pair, followed by results for its first member, second member and both together. Every sorted set of removed paths matched `scenario.projectedRemovedPaths`, including earlier unreachable entries. The `changed` count measures new paths or changed versions among the remaining records.
- `targets.ndjson` records one exact transitive version per project. The test picks the highest owner count up to four, breaking ties by name and version, and excludes direct entries. In 24 projects four owners were needed. One needed three. Across all 392 subsets of these owners the analysis retained a match on every proper subset. npm ran only on each full selection. All 25 resulting path sets matched and all 25 target versions were absent. Subset simulations do not count as npm trials.
- TypeORM illustrates the scope of the claim. All 106 forecast paths disappeared in the target trial and npm added two paths. Matching removals cannot predict an entire rewritten lockfile. A separate replacement experiment in `replacement.json` illustrates the same distinction.

The results describe this sample and peer configuration. They do not establish performance on other package managers, workspace projects or application safety. Earlier removal trials overlap the public sample and are counted separately below.

### Reproduction

On Linux or macOS, use `node test/replay.js` for the first 75 and `npm run targets` for the 25 target trials. Both require curl and network access to public JSON and abort on an input hash change. One snapshot references a moving branch. Use saved inputs when necessary. For the target suite, supply `npm run targets -- DIR` with `DIR/standard/00/package.json`, its lockfile, and so on in projects.json order, using `DIR/legacy/12/` for VS Code. These optional trials are excluded from npm package contents.

### Browser validation

With Playwright available to Node, run `node test/browser.cjs` with its installed Chromium, or set `CHROMIUM_PATH` to an existing browser. The test generates the report from the CLI and serves those exact bytes through an intercepted loopback URL. It fails on any unexpected page request or browser error. It covers widths of 320, 390, 550, 764, 880, 1024 and 1440 pixels, selection, peer mode, filters, paths, pagination, copy interaction, file import, invalid file recovery and the htmx four-owner trial. Playwright 1.62.1 and Chromium 156 passed. Direct file navigation was restricted in the test environment. Other browser engines were not tested.

### Regression evidence

The release candidate also matched all 110 saved prior npm removal sets, the shortest-route lengths for the 237 earlier zero-impact declarations and the recorded identities of all 37 alias paths. These are checks against saved data, not additional fresh npm trials.

## Earlier Whatdrops review

The earlier checks used Linux and Node 24.22.3. Only the fixtures were repeated on three npm versions. The public sample used npm 11.19.1. No public project's code, install scripts or application tests ran.

- `public-projects.csv` contains the results of analyzing 25 saved pairs of package.json and package-lock.json. Source identifiers are relative to https://raw.githubusercontent.com/ and include the reference and any subdirectory. Both SHA-256 digests matched the handoff's test/projects.json at download. One source uses a moving Node.js branch. The hashes identify the inputs even if that branch changes. The peer toggle column compares the first pair of names with and without required peers on the same lockfile. It measures sensitivity, without claiming which mode a project used.
- `removals.csv` has 110 comparisons. The first 75 use the handoff's original selections. The next 31 test a triple with the highest exclusive count in each project, plus Moment's six smaller nonempty subsets. On node-glob two or more groups tied at one exclusive path. The trial used sync-content, tap and tshy. The preview's secondary sort favors the larger total. The last four rows are the fresh two-package example and the removal stage of the replacement experiment.
- `zero-results.csv` lists all 237 zero-drop direct declarations in the 25-project sample. An asterisk on a step denotes a required peer. The original route is the first surviving root's shortest path in 1.0.0. The shortest route is the shortest across surviving roots, with alphabetical tie breaking. Counts and routes describe graph reachability. No npm uninstall was needed to enumerate these 237 results.
- `aliases.csv` lists all 37 reachable paths whose local name differs from the name recorded in their package entry. A name can map to more than one path.
- `replacement.json` now contains the release candidate’s comparison of test/fixtures/jest.json with examples/vitest.json. Recreate it with the JSON command in examples/README.md.

### How to reproduce the earlier comparisons

The 1.0.0 analyzer made the removal predictions. The preview was then checked against the same actual path sets. For each row, copy only the project's manifest and lockfile to a fresh directory. Use the matching peer setting for both tools. The VS Code snapshot alone uses legacy peer mode. In that **temporary directory**, run the following with the direct dependency names shown in the row, separated by spaces. This npm command edits the temporary copy.

```sh
npm uninstall --offline --ignore-scripts --package-lock-only --no-audit --no-fund -- <names>
```

Calculate the sorted list of old package keys missing from the new packages object. Compare the entire list to `scenario.projectedRemovedPaths`. The last CSV column is SHA-256 over UTF-8 JSON.stringify of that sorted array, with no newline. Projected includes earlier unreachable paths. Attributed excludes them. A matching set does not rule out added or changed entries. Names are counted over the reachable graph before and after modeled removal, grouping entries by the package's recorded name or its local name when no explicit name is available.

The source includes the original public replay command, `node test/replay.js`, which downloads JSON from public sources and applies hash checks. It covers the initial 75 comparisons only. The regular tests require no public project downloads. The five local fixtures passed 15 exact path checks on each of npm 10.9.3, 11.19.1 and 12.2.3. The same cases are repeated, so the 45 results reflect 15 scenarios.
