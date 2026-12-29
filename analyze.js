// Each lockfile path is a separate entry, even when two versions have the same name.
const prefix = 'node_modules/';
const parent = (path) => path.slice(0, path.lastIndexOf(prefix)).replace(/\/$/, '');
const nameOf = (path) => path.slice(path.lastIndexOf(prefix) + prefix.length);
const fields = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function resolve(packages, path, name) {
  for (;;) {
    const key = (path ? path + '/' : '') + prefix + name;
    if (Object.hasOwn(packages, key)) return key;
    if (!path) return;
    path = parent(path);
  }
}

const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const validName = (name) =>
  /^(?:@[^/@\s\\]+\/)?[^/@\s\\]+$/u.test(name) &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name) &&
  !name.split('/').some((part) => part === '.' || part === '..');

// npm can install the same package under a different name (an npm: alias).
const packageName = (pkg, path) =>
  typeof pkg.name === 'string' && validName(pkg.name) ? pkg.name : nameOf(path);

function buildGraph(lock, legacyPeerDeps) {
  const packages = lock?.packages;
  if (![2, 3].includes(lock?.lockfileVersion) || !record(packages) || !record(packages[''])) {
    throw new Error('Expected an npm package-lock.json with lockfileVersion 2 or 3 and a root entry.');
  }
  if (
    packages[''].workspaces ||
    Object.entries(packages).some(([p, v]) => v?.link || (p && !p.startsWith(prefix)))
  ) {
    throw new Error('This version supports a single npm project without workspaces or links.');
  }

  const edges = new Map();
  const warnings = [];
  for (const [path, pkg] of Object.entries(packages)) {
    if (!record(pkg)) throw new Error('Invalid package entry at ' + path);
    if (path) {
      if (pkg.version !== undefined && (typeof pkg.version !== 'string' || /[\r\n]/.test(pkg.version))) {
        throw new Error('Invalid package version at ' + path);
      }
      const parts = path.slice(prefix.length).split('/node_modules/');
      if (parts.length > 128 || !parts.every(validName))
        throw new Error('Invalid or excessively nested lockfile path.');
    }
    const next = new Map();
    for (const field of path ? fields : ['devDependencies', ...fields]) {
      if (legacyPeerDeps && field === 'peerDependencies') continue;
      if (!Object.hasOwn(pkg, field)) continue;
      if (!record(pkg[field])) throw new Error('Invalid ' + field + ' map at ' + (path || 'root'));
      for (const [name, spec] of Object.entries(pkg[field])) {
        if (!validName(name) || typeof spec !== 'string')
          throw new Error('Invalid dependency in ' + field + ' at ' + (path || 'root'));
        const peer = field === 'peerDependencies';
        // Optional peers can use a package, but do not require npm to install it.
        if (peer && pkg.peerDependenciesMeta?.[name]?.optional) continue;
        if (next.has(name)) continue;
        const target = resolve(packages, peer && path ? parent(path) : path, name);
        if (target) next.set(name, { path: target, peer });
        else if (field !== 'optionalDependencies' && !Object.hasOwn(pkg.optionalDependencies ?? {}, name)) {
          warnings.push((path || 'root') + ' cannot resolve ' + name);
        }
      }
    }
    edges.set(path, next);
  }
  return { edges, warnings };
}

// One breadth-first walk per direct dependency. The predecessor doubles as
// a cycle guard and gives a shortest explanation for a retained package.
function trace(edges, start) {
  const paths = new Map([[start, null]]);
  for (const current of paths.keys()) {
    for (const { path, peer } of edges.get(current).values()) {
      if (!paths.has(path))
        paths.set(path, { from: current, peer, depth: (paths.get(current)?.depth ?? 0) + 1 });
    }
  }
  return paths;
}

function chain(paths, path) {
  const result = [];
  while (path) {
    const via = paths.get(path);
    result.push({ path, name: nameOf(path), peer: via?.peer ?? false });
    path = via?.from;
  }
  return result.reverse();
}

// Exact selectors avoid treating a misspelled range as an absent package.
function selectCopies(lock, input, warnings) {
  if (typeof input !== 'string' || /[~^*|<>=?#]/.test(input))
    throw new Error('Use a package name, exact version, or node_modules/ path.');
  const parts = input.startsWith(prefix) ? input.slice(prefix.length).split('/node_modules/') : null;
  const split = input.lastIndexOf('@');
  const version = !parts && split > 0 ? input.slice(split + 1) : null;
  const name = version === null ? input : input.slice(0, split);
  const exact =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;
  if (parts ? !parts.every(validName) : !validName(name) || (version !== null && !exact.test(version))) {
    throw new Error('Use a package name, an exact version like chalk@4.1.2, or a node_modules/ path.');
  }
  const paths = new Set();
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path) continue;
    if (parts ? path !== input : nameOf(path) !== name && packageName(pkg, path) !== name) continue;
    if (version !== null && !pkg.version) warnings.push('Cannot check the missing version at ' + path);
    if (version === null || pkg.version === version) paths.add(path);
  }
  return paths;
}

// The check compares declarations only. Never echo a spec, which may contain a private URL.
export function checkManifest(lock, manifest) {
  if (!record(manifest) || !record(lock?.packages?.['']))
    throw new Error('Expected a project manifest and lockfile root.');
  const warnings = [];
  for (const field of ['devDependencies', ...fields]) {
    const actual = Object.hasOwn(manifest, field) ? manifest[field] : {};
    const recorded = lock.packages[''][field] ?? {};
    if (!record(actual) || !record(recorded)) throw new Error('Invalid ' + field + ' in manifest or lockfile.');
    const keys = new Set([...Object.keys(actual), ...Object.keys(recorded)]);
    for (const key of [...keys].sort()) {
      if (!validName(key) || (Object.hasOwn(actual, key) && typeof actual[key] !== 'string')) {
        throw new Error('Invalid name or specification in ' + field + '.');
      }
      const label = field + '.' + key;
      if (!Object.hasOwn(actual, key)) warnings.push(label + ' is only in the lockfile.');
      else if (!Object.hasOwn(recorded, key)) warnings.push(label + ' is missing in the lockfile.');
      else if (actual[key] !== recorded[key])
        warnings.push(label + ' has a different specification in package.json.');
    }
  }
  for (const key of Object.keys(manifest.peerDependencies ?? {})) {
    const optional = (pkg) => !!pkg.peerDependenciesMeta?.[key]?.optional;
    if (optional(manifest) !== optional(lock.packages['']))
      warnings.push('Optional peer flag differs for ' + key + '.');
  }
  if (manifest.workspaces)
    warnings.push('The manifest declares workspaces. Only single projects are supported.');
  return warnings;
}

function hint(needle, choices) {
  if (needle.length > 80) return '';
  // Bounded distance, used only for mistakes, with a small allowance for transposed letters.
  let closest = '',
    best = Math.min(3, Math.ceil(needle.length / 3)) + 1;
  for (const s of choices) {
    if (Math.abs(needle.length - s.length) >= best) continue;
    let last = Array.from({ length: s.length + 1 }, (_, i) => i);
    for (let i = 0; i < needle.length; i++) {
      const row = [i + 1];
      for (let j = 0; j < s.length; j++) {
        row.push(Math.min(last[j] + Number(needle[i] !== s[j]), last[j + 1] + 1, row[j] + 1));
      }
      last = row;
    }
    if (last.at(-1) < best) {
      closest = s;
      best = last.at(-1);
    }
  }
  return closest ? ' Did you mean ' + closest + '?' : '';
}

// Owners are already complete, so the union of surviving owners is the exact
// set of extra roots a removal-only plan would need for every matching path.
function targetReport(query, copies, routes, owners, removed, devRoots, packages, baseCount) {
  const left = new Set(),
    matches = [],
    unreachable = [];
  for (const path of [...copies].sort()) {
    const group = owners.get(path);
    if (!group) {
      unreachable.push(path);
      continue;
    }
    const keptBy = group.filter((n) => !removed.has(n));
    for (const n of keptBy) left.add(n);
    matches.push({
      path,
      name: packageName(packages[path], path),
      version: packages[path].version,
      owners: group,
      keptBy,
      devOnly: group.every((n) => devRoots.has(n)),
      chains: routes.get(path).filter((steps) => !removed.has(steps[0].name))
    });
  }
  const remainingRoots = [...left].sort();
  let total = baseCount;
  if (left.size) {
    total = 0;
    for (const group of owners.values()) if (group.every((n) => removed.has(n) || left.has(n))) total++;
  }
  const remaining = matches.filter((x) => x.keptBy.length).length;
  return {
    query,
    matches,
    unreachable,
    remaining,
    remainingRoots,
    additionalDrops: total - baseCount,
    totalWithRemainingRoots: total
  };
}

// The HTML report gets graph data only. Omit specs, URLs, integrity strings and scripts.
function explorerData(lock, owners, edges, names, devRoots, report) {
  const paths = [...owners.keys()].sort();
  const index = new Map(paths.map((p, i) => [p, i]));
  const ids = new Map(names.map((n, i) => [n, i]));
  const nodes = paths.map((p) => {
    const pkg = lock.packages[p];
    return {
      path: p,
      name: packageName(pkg, p),
      version: pkg.version,
      owners: owners.get(p).map((n) => ids.get(n)),
      children: Array.from(edges.get(p).values(), (e) => [index.get(e.path), e.peer])
    };
  });
  const solo = new Map(report.singles.map((x) => [x.name, x.count]));
  const roots = names.map((name) => ({
    name,
    dev: devRoots.has(name),
    node: index.get(prefix + name),
    solo: solo.get(name)
  }));
  const suggested = [...report.pairs.slice(0, 3), ...report.triples.slice(0, 2)].sort(
    (a, b) => b.onlyTogether - a.onlyTogether || b.together - a.together
  );
  return {
    nodes,
    roots,
    suggested,
    version: lock.lockfileVersion,
    legacy: report.legacyPeerDeps,
    warnings: report.warnings,
    initial: report.scenario?.names ?? []
  };
}

export function analyze(lock, { drop = [], why, target, legacyPeerDeps = false, explore = false } = {}) {
  if (why !== undefined && (target !== undefined || drop.length))
    throw new Error('Use --why alone, or --target with a removal plan.');
  const { edges, warnings } = buildGraph(lock, legacyPeerDeps);
  const roots = edges.get('');
  const names = [...roots.keys()].sort();
  const manifest = lock.packages[''];
  const devRoots = new Set(
    names.filter(
      (n) =>
        Object.hasOwn(manifest.devDependencies ?? {}, n) &&
        !fields.some((field) => Object.hasOwn(manifest[field] ?? {}, n))
    )
  );
  const identity = (p) => packageName(lock.packages[p], p);
  const query = why ?? target;
  const copies = query === undefined ? new Set() : selectCopies(lock, query, warnings);
  const removed = new Set(drop);
  for (const name of removed) {
    if (roots.has(name)) continue;
    const found = Object.keys(lock.packages).some((p) => p && (nameOf(p) === name || identity(p) === name));
    const tip = found
      ? ' Trace it with --target ' + name + ' or --why ' + name + '.'
      : hint(name, names) || ' Try --why ' + name + '.';
    throw new Error(name + ' is not a direct dependency in this lockfile.' + tip);
  }
  const owners = new Map();
  // Keep predecessor maps for just one walk at a time. Only materialize requested paths.
  const routes = new Map();
  const targets = new Set([...removed].map((n) => roots.get(n).path));
  const keepers = new Map();
  let visits = 0,
    explanationSteps = 0;
  for (const name of names) {
    const paths = trace(edges, roots.get(name).path);
    visits += paths.size;
    if (visits > 5_000_000) throw new Error('Dependency graph too large to analyze safely.');
    for (const path of paths.keys()) {
      if (!removed.has(name) && targets.has(path)) {
        const prior = keepers.get(path);
        if (!prior || paths.get(path).depth + 1 < prior.length) keepers.set(path, chain(paths, path));
      }
      if (copies.has(path)) {
        explanationSteps += (paths.get(path)?.depth ?? 0) + 1;
        if (explanationSteps > 500_000)
          throw new Error('Too many explanation steps. Select one exact lockfile path.');
        if (!routes.has(path)) routes.set(path, []);
        routes.get(path).push(chain(paths, path));
      }
      if (!owners.has(path)) owners.set(path, []);
      owners.get(path).push(name);
    }
  }

  const solo = new Map(names.map((name) => [name, 0]));
  const shared = new Map();
  const threes = new Map();
  const gone = [];
  const lastOwner = new Map();
  const namesDropping = new Set(),
    namesStaying = new Set();
  let devOnly = 0;
  for (const [path, group] of owners) {
    if (group.length === 1) solo.set(group[0], solo.get(group[0]) + 1);
    // Bucket exact owner sets. Any additional owner keeps the path reachable.
    if (group.length === 2 || group.length === 3) {
      const groups = group.length === 2 ? shared : threes;
      const key = JSON.stringify(group);
      if (!groups.has(key)) groups.set(key, { names: group, onlyTogether: 0 });
      groups.get(key).onlyTogether++;
    }
    if (removed.size) {
      if (group.every((root) => removed.has(root))) {
        gone.push(path);
        namesDropping.add(identity(path));
        if (group.every((n) => devRoots.has(n))) devOnly++;
      } else {
        namesStaying.add(identity(path));
        if (group.length > 1) {
          const remaining = group.filter((n) => !removed.has(n));
          if (remaining.length === 1) {
            const n = remaining[0];
            lastOwner.set(n, (lastOwner.get(n) ?? 0) + 1);
          }
        }
      }
    }
  }

  const singles = names
    .map((name) => ({ name, count: solo.get(name) }))
    .sort((a, b) => b.count - a.count || byName(a.name, b.name));
  // A triple's total also includes every exact two-owner subset.
  function rank(groups) {
    return Array.from(groups.values(), (item) => {
      const alone = item.names.map((name) => solo.get(name));
      let together = alone.reduce((a, b) => a + b, item.onlyTogether);
      if (item.names.length === 3) {
        for (const n of item.names) {
          const key = JSON.stringify(item.names.filter((x) => x !== n));
          together += shared.get(key)?.onlyTogether ?? 0;
        }
      }
      return { ...item, alone, together };
    }).sort(
      (a, b) =>
        b.onlyTogether - a.onlyTogether ||
        b.together - a.together ||
        byName(a.names.join(' '), b.names.join(' '))
    );
  }
  const pairs = rank(shared),
    triples = rank(threes);

  const unreachablePaths = [...edges.keys()].filter((path) => path && !owners.has(path)).sort();
  const skipped = unreachablePaths.length;
  if (skipped)
    warnings.push('Excluded ' + skipped + ' already unreachable entries. npm may prune these separately.');
  const report = {
    entries: owners.size,
    singles,
    pairs,
    triples,
    warnings,
    unreachablePaths,
    lockfileVersion: lock.lockfileVersion,
    legacyPeerDeps,
    devRoots: [...devRoots]
  };
  if (removed.size) {
    const retained = [];
    for (const name of removed) {
      const path = roots.get(name).path;
      if (keepers.has(path))
        retained.push({
          name,
          chain: keepers.get(path),
          keptBy: owners.get(path).filter((n) => !removed.has(n))
        });
    }
    const alone = [...removed].map((name) => solo.get(name));
    report.scenario = {
      names: [...removed],
      alone,
      together: gone.length,
      beyondSingles: gone.length - alone.reduce((a, b) => a + b, 0),
      next: Array.from(lastOwner, ([name, shared]) => ({
        name,
        shared,
        additional: solo.get(name) + shared,
        total: gone.length + solo.get(name) + shared
      })).sort((a, b) => b.shared - a.shared || b.additional - a.additional || byName(a.name, b.name)),
      devOnly,
      namesGone: [...namesDropping].filter((n) => !namesStaying.has(n)).sort(),
      namesStillPresent: [...namesDropping].filter((n) => namesStaying.has(n)).sort(),
      retained,
      droppedPaths: gone.sort(),
      projectedRemovedPaths: [...gone, ...unreachablePaths].sort()
    };
  }
  if (why) {
    report.explanations = [...routes.keys()].sort().map((path) => ({
      path,
      name: identity(path),
      version: lock.packages[path].version,
      owners: owners.get(path),
      chains: routes.get(path)
    }));
    if (!report.explanations.length) {
      const candidates = [...new Set([...owners.keys()].map(identity))].sort();
      throw new Error(why + ' is not reachable in this lockfile.' + hint(why, candidates));
    }
    report.allOwners = [...new Set(report.explanations.flatMap((x) => x.owners))].sort();
  }
  if (target !== undefined)
    report.target = targetReport(target, copies, routes, owners, removed, devRoots, lock.packages, gone.length);
  if (explore) report.explorer = explorerData(lock, owners, edges, names, devRoots, report);
  return report;
}

// This measures all recorded paths, even if npm pruned old unreachable entries.
// A moved path counts as one removal and one addition. No move is inferred.
export function compare(before, after, { drop = [], legacyPeerDeps = false, target } = {}) {
  const a = analyze(before, { drop, legacyPeerDeps });
  const b = analyze(after, { legacyPeerDeps, target });
  const old = before.packages,
    current = after.packages;
  const paths = (obj) => Object.keys(obj).filter(Boolean).sort();
  const left = paths(old),
    right = paths(current);
  const removed = left.filter((p) => !Object.hasOwn(current, p));
  const added = right.filter((p) => !Object.hasOwn(old, p));
  const changed = right.filter(
    (p) =>
      Object.hasOwn(old, p) &&
      (current[p].version !== old[p].version || packageName(current[p], p) !== packageName(old[p], p))
  );
  const warnings = [...a.warnings.map((w) => 'Before: ' + w), ...b.warnings.map((w) => 'After: ' + w)];
  const from = new Set(a.singles.map((s) => s.name)),
    to = new Set(b.singles.map((s) => s.name));
  const describe = (packages, p) => ({ name: packageName(packages[p], p), version: packages[p].version });
  const comparison = {
    before: left.length,
    after: right.length,
    removed,
    added,
    changed,
    legacyPeerDeps,
    warnings,
    net: right.length - left.length,
    directAdded: [...to].filter((n) => !from.has(n)).sort(),
    directRemoved: [...from].filter((n) => !to.has(n)).sort(),
    changes: changed.map((path) => ({ path, before: describe(old, path), after: describe(current, path) }))
  };
  if (b.target) comparison.target = b.target;
  if (a.scenario) {
    const { names, droppedPaths, namesGone } = a.scenario;
    const predicted = new Set(droppedPaths);
    const present = new Set(right.map((p) => packageName(current[p], p)));
    const unreachable = new Set(a.unreachablePaths);
    const targets = new Set(names.map((n) => packageName(old[prefix + n], prefix + n)));
    comparison.plan = {
      names,
      predicted: droppedPaths.length,
      stillDirect: names.filter((n) => to.has(n)),
      pathsStillPresent: droppedPaths.filter((p) => Object.hasOwn(current, p)),
      namesStillPresent: namesGone.filter((n) => present.has(n)),
      targetsStillPresent: [...targets].filter((n) => present.has(n)),
      unrelatedPruned: removed.filter((p) => unreachable.has(p)),
      otherRemoved: removed.filter((p) => !predicted.has(p) && !unreachable.has(p))
    };
  }
  return comparison;
}
