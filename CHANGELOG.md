# Aftertree 1.2.0-rc.1

Aftertree is the next release candidate of the local Whatdrops 1.1.0 preview. The package name, executable and report heading change to aftertree. No package has to be removed to test the candidate locally.

## New

- Trace names, aliases, exact versions and nested paths with `--target`. Simulate a change and see every remaining direct owner and the minimum additional root set under fixed resolution.
- Explore combinations in a standalone offline HTML file. Load another lockfile locally, search copies and inspect a route from each owner.
- Check manifest consistency, compare against stdin and use an explicit target presence check in CI. Generate a Markdown summary or schema-versioned JSON.
- See direct changes and old/new versions in a comparison, plus the highest additional shared gain for an existing plan.
- Import the ESM analyzer with TypeScript types. No runtime dependencies, build step, install hooks, credentials or telemetry.

## Compatibility

The 1.1 preview commands `--demo`, `--file`, `--why`, `--compare`, `--legacy-peer-deps`, `--strict` and `--json` remain. Existing report fields are retained. New JSON properties include mode, version, status, optional target data, next choices and comparison details. Human-readable text has changed. Use JSON for integrations.

The preview's 16 KiB package budget increased to 32 KiB to include the interactive planner, declarations and additional CLI features. The smoke test verifies the package allowlist, size limit, CLI permissions and offline behavior of an isolated install.
