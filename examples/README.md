# Reproducible examples

These JSON files are for analysis in the release candidate. They require no project installation. They contain package metadata only. Do not substitute them for your own lockfile.

- `htmx.json` is a reduced graph of the [htmx 2.0.4 lockfile](https://raw.githubusercontent.com/bigskysoftware/htmx/v2.0.4/package-lock.json). It retains names, versions, edges and optional peer flags. Dependency specs are replaced with `*`. Load it in the explorer, search for `debug@4.3.5`, open its row and add its four direct owners. The modeled change removes 267 paths, leaving 140. This example illustrates reachability only.
- `moment.json` keeps the package names, versions and dependency edges from the [Moment 2.30.1 tag](https://raw.githubusercontent.com/moment/moment/2.30.1/package-lock.json). The original is lockfile v2 and its root version field still says 2.29.4. The tag and manifest identify the source. The reduced graph gives the same analysis as the full lock. The original hashes appear in `test/projects.json`.
- `two.json` was resolved in an empty project with npm 11.19.1 using `npm install --ignore-scripts --no-audit --no-fund --package-lock-only jest ts-jest`. This run locked Jest 30.5.2 and ts-jest 29.4.16. The example records two regular dependencies. A future install can resolve other versions.
- `vitest.json` is a replacement experiment using npm 11.19.1 on Linux and Node 24.22.3. In a temporary copy, the root of `test/fixtures/jest.json` supplied the manifest. npm first removed jest and ts-jest offline, then added vitest@3.2.6 as an exact dev dependency. Both steps used package-lock-only mode with scripts, audit and funding disabled. The saved result is specific to these resolutions. No application was migrated or executed.

## Commands from the source folder

```sh
node cli.js -f examples/htmx.json --target debug@4.3.5
node cli.js -f examples/htmx.json --target debug@4.3.5 eslint eslint-config-standard eslint-plugin-import mocha-chrome
node cli.js -f examples/moment.json
node cli.js -f examples/moment.json karma
node cli.js -f examples/moment.json --why karma
node cli.js -f examples/moment.json grunt-karma karma karma-qunit
node cli.js -f examples/two.json ts-jest
node cli.js --compare test/fixtures/jest.json -f examples/vitest.json jest ts-jest --json
```

## A pull request that checks the result

The generated [sample summary](pull-request.md) illustrates a distinction that matters in review. `picomatch@2.3.2` is absent after the change, while the name survives at 4.0.7. Change the selector to `picomatch` and the presence check exits 3. A comparison always checks the target in the actual second lockfile.

```sh
node cli.js --compare test/fixtures/jest.json -f examples/vitest.json jest ts-jest --target picomatch@2.3.2 --fail-if-present --markdown
```

Once the release is public, a project can pin the candidate and append a summary to a GitHub Actions job. Use a Linux runner with Node installed and both commits fetched. Replace the example target with your project's policy. Include the peer mode used to create the lockfiles. This example runs on pull requests from a single npm project at the repository root. It only reads the two versions of the lockfile and the current package.json. No PR comment or write permission is required.

```yaml
name: Review npm changes
on: pull_request
permissions:
  contents: read
jobs:
  changes:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 24
          package-manager-cache: false
      - name: Compare base to the proposed merge
        shell: bash
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
        run: |
          set -euo pipefail
          git show "$BASE_SHA:package-lock.json" |
            npx --yes aftertree@1.2.0-rc.1 --compare - --check --strict \
              --target picomatch@2.3.2 --fail-if-present --markdown >> "$GITHUB_STEP_SUMMARY"
```

Confirm the npm owner, version and registry before enabling this example. For a locked CI toolchain, install a reviewed version in a separate tools project with a committed lockfile. Inspect the summary before sharing it outside your team.
