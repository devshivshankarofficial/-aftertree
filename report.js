import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const printable = (value) =>
  String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu, '?');
const route = (steps) => steps.map((s) => s.name + (s.peer ? ' (peer)' : '')).join(' → ');
const label = (item) => item.name + (item.version ? '@' + item.version : '');
const list = (names, limit = 5) =>
  names.slice(0, limit).join(', ') + (names.length > limit ? ' and ' + (names.length - limit) + ' more' : '');
const signed = (n) => (n > 0 ? '+' + n : String(n));

function goalLines(goal, push) {
  const { query, matches, remaining, remainingRoots, unreachable } = goal;
  push('Target  ' + query);
  if (!matches.length)
    push(unreachable.length ? 'No reachable copies.' : 'No matching copies in this lockfile.');
  else if (matches.length === 1)
    push(remaining ? 'The matching copy stays reachable.' : 'The matching copy would drop.');
  else push(remaining + ' of ' + matches.length + ' matching copies stay reachable.');
  if (unreachable.length)
    push(unreachable.length + ' matching paths are also recorded outside the reachable graph.');
  const ordered = [...matches].sort((a, b) => Number(!!b.keptBy.length) - Number(!!a.keptBy.length));
  for (const copy of ordered.slice(0, 5)) {
    push(
      '  ' +
        (copy.keptBy.length ? 'Stays' : 'Drops') +
        '   ' +
        copy.path +
        '  ·  ' +
        label(copy) +
        (copy.devOnly ? '  [dev]' : '')
    );
    const shortest = [...copy.chains].sort((a, b) => a.length - b.length)[0];
    if (shortest) push('          ' + route(shortest) + (shortest.length === 1 ? ' (direct)' : ''));
  }
  if (matches.length > 5) push('  Use --json to inspect every matching path.');
  if (remainingRoots.length) {
    push('', 'Direct dependencies still reaching the target (' + remainingRoots.length + ')');
    push('  ' + list(remainingRoots, 8));
    push(
      '  Including ' +
        (remainingRoots.length === 1 ? 'this dependency' : 'these dependencies') +
        ' in the plan would drop ' +
        goal.totalWithRemainingRoots +
        ' paths in total.'
    );
    push('  Review upgrades or replacements before removing direct dependencies.');
  }
}

function comparisonLines(r, push) {
  push(
    'Recorded paths    ' + r.before + ' → ' + r.after + '  (net ' + signed(r.net) + ')',
    r.removed.length +
      ' absent  ·  ' +
      r.added.length +
      ' new  ·  ' +
      r.changed.length +
      ' changed name or version in place'
  );
  if (r.directRemoved.length) push('Direct dependencies removed  ' + list(r.directRemoved));
  if (r.directAdded.length) push('Direct dependencies added    ' + list(r.directAdded));
  for (const c of r.changes.slice(0, 3)) push('  ' + c.path + '   ' + label(c.before) + ' → ' + label(c.after));
  const p = r.plan;
  if (p) {
    push(
      '',
      'Original estimate for ' + list(p.names),
      p.predicted
        ? p.predicted - p.pathsStillPresent.length + ' of ' + p.predicted + ' predicted paths are absent.'
        : 'No paths were predicted to disappear.'
    );
    if (p.stillDirect.length) push('  Still declared directly  ' + list(p.stillDirect));
    if (p.targetsStillPresent.length)
      push('  Requested packages still recorded  ' + list(p.targetsStillPresent));
    if (p.namesStillPresent.length)
      push('  Expected to leave but still recorded  ' + list(p.namesStillPresent));
    if (p.unrelatedPruned.length || p.otherRemoved.length)
      push(
        '  Also absent  ' +
          p.unrelatedPruned.length +
          ' previously unreachable paths, ' +
          p.otherRemoved.length +
          ' other paths.'
      );
  }
  push('', 'The diff counts all recorded paths except the root. A move is one removal and one addition.');
}

function scenarioLines(r, push) {
  const s = r.scenario;
  for (const [i, name] of s.names.entries())
    push(name + ' alone  ' + s.alone[i] + ' removed' + (r.devRoots.includes(name) ? '  [dev]' : ''));
  if (s.names.length > 1)
    push('Together  ' + s.together + ' removed  (' + s.beyondSingles + ' beyond individual drops)');
  push('', 'Estimated reachable paths    ' + r.entries + ' → ' + (r.entries - s.together));
  if (s.together) {
    push(
      'Distinct package names gone  ' + s.namesGone.length,
      'Paths reached only from dev dependencies  ' + s.devOnly + ' of ' + s.together
    );
    if (s.namesStillPresent.length) push('Another copy stays  ' + list(s.namesStillPresent));
  }
  if (r.unreachablePaths.length)
    push('Including previous cleanup, npm may remove ' + s.projectedRemovedPaths.length + ' paths in total.');
  for (const { name, keptBy, chain } of s.retained) {
    push(
      '',
      name +
        ' stays via ' +
        keptBy.length +
        ' other direct ' +
        (keptBy.length === 1 ? 'dependency' : 'dependencies') +
        '  ·  ' +
        list(keptBy),
      '  Shortest path  ' + route(chain)
    );
    if (keptBy.length > 1 && !r.target) push('  Use --target ' + name + ' to see the full removal plan.');
  }
  if (r.target) return;
  if (s.names.length !== 1) return;
  const item = s.retained[0];
  const best = s.next.find((x) =>
    item
      ? item.keptBy.length === 1 && item.keptBy[0] === x.name
      : r.devRoots.includes(x.name) === r.devRoots.includes(s.names[0])
  );
  if (item && item.keptBy.length === 2) {
    const names = [item.name, ...item.keptBy];
    const trio = r.triples.find((g) => names.every((n) => g.names.includes(n)));
    if (trio)
      push(
        '',
        'Review together  ' + trio.names.join(' + '),
        '  ' + trio.together + ' together  ·  ' + trio.onlyTogether + ' only if all three go'
      );
  } else if (best) {
    push(
      '',
      'Review with ' + best.name + '  ·  ' + best.additional + ' additional paths, ' + best.total + ' together',
      '  ' + best.shared + ' shared with the current selection.'
    );
  }
}

function rankings(r, push) {
  const show = (item) => {
    const dev = item.names.every((n) => r.devRoots.includes(n));
    push(
      '  ' + item.names.join(' + ') + (dev ? '  [dev]' : ''),
      '    ' +
        item.alone.join(' / ') +
        ' alone  →  ' +
        item.together +
        ' together  ·  ' +
        item.onlyTogether +
        ' only if ' +
        (item.names.length === 2 ? 'both' : 'all three') +
        ' go'
    );
  };
  if (!r.singles.length) return push('This lockfile has no resolved direct dependencies.');
  if (r.pairs.length) {
    push('Pairs ranked by paths that drop only together');
    r.pairs.slice(0, 5).forEach(show);
  } else push('No paths are shared exclusively by a pair.');
  if (r.triples.length && r.triples[0].onlyTogether > (r.pairs[0]?.onlyTogether ?? 0)) {
    push('', 'More paths depend on this exact group of three');
    show(r.triples[0]);
  }
  push('', 'Largest individual drops');
  for (const s of r.singles.slice(0, 5)) push('  ' + String(s.count).padStart(5) + '  ' + s.name);
}

export function format(r, meta, markdown = false) {
  const diff = meta.mode === 'compare',
    rows = [];
  const push = (...lines) => rows.push(...lines.map(printable));
  const title =
    'Aftertree' +
    (meta.demo ? '  ·  Jest demo' : '') +
    '  ·  ' +
    (diff
      ? 'Lockfile comparison'
      : r.entries + ' reachable paths  ·  ' + r.singles.length + ' direct dependencies');
  push(
    (diff ? '' : 'npm lock v' + r.lockfileVersion + '  ·  ') +
      (r.legacyPeerDeps ? 'legacy mode, ignoring peer edges' : 'required peers included') +
      (r.manifest ? '  ·  manifest ' + (r.manifest.matches ? 'matches' : 'differs') : '')
  );
  for (const w of r.warnings.slice(0, 3)) push('Warning  ' + w);
  if (r.warnings.length > 3) push('Use --json to see all warnings.');
  push('');
  if (diff) comparisonLines(r, push);
  else if (r.explanations) {
    for (const copy of r.explanations) {
      push(copy.path + '  ·  ' + label(copy));
      for (const steps of copy.chains) push('  ' + route(steps) + (steps.length === 1 ? ' (direct)' : ''));
    }
    push('', 'Direct dependencies reaching these copies (' + r.allOwners.length + ')  ' + list(r.allOwners));
  } else if (r.scenario) scenarioLines(r, push);
  else if (!r.target) rankings(r, push);
  if (r.target) {
    if (diff || r.scenario) push('');
    goalLines(r.target, push);
  }
  if (!diff) push('', 'Fixed-tree estimate. Review imports, configuration and tests before removing anything.');
  if (meta.status === 2) push('Check incomplete. Resolve warnings before relying on the result.');
  if (meta.status === 3) push('Check failed. The target is still present.');
  if (!markdown) return [title, ...rows].join('\n');

  // A fence longer than any run in the result also keeps arbitrary package
  // names, HTML and @mentions inert in a GitHub comment.
  const content = rows.join('\n');
  const fence = '~'.repeat((content.match(/~+/g) ?? []).reduce((n, s) => Math.max(n, s.length + 1), 3));
  const summary = diff
    ? '**' +
      signed(r.net) +
      ' paths** · ' +
      r.removed.length +
      ' removed · ' +
      r.added.length +
      ' added · ' +
      r.changed.length +
      ' changed'
    : r.scenario
      ? '**' +
        r.scenario.together +
        ' paths would drop** · ' +
        r.scenario.namesGone.length +
        ' distinct names would disappear'
      : r.target
        ? '**' + r.target.remaining + ' matching copies remain reachable**'
        : '';
  return ['### ' + title, '', ...(summary ? [summary, ''] : []), fence + 'text', content, fence].join('\n');
}

export function html(lock, report, meta) {
  // Preserve only graph topology and package identities, including optional peer flags.
  const packages = Object.create(null);
  for (const [path, pkg] of Object.entries(lock.packages)) {
    const item = path ? { name: pkg.name, version: pkg.version } : {};
    for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      if (key === 'devDependencies' && path) continue;
      if (pkg[key]) item[key] = Object.fromEntries(Object.keys(pkg[key]).map((n) => [n, '*']));
    }
    if (item.peerDependencies) {
      const optional = Object.keys(item.peerDependencies).filter(
        (n) => pkg.peerDependenciesMeta?.[n]?.optional
      );
      if (optional.length)
        item.peerDependenciesMeta = Object.fromEntries(optional.map((n) => [n, { optional: true }]));
    }
    packages[path] = item;
  }
  const data = {
    lock: { lockfileVersion: lock.lockfileVersion, packages },
    legacy: report.legacyPeerDeps,
    drop: report.scenario?.names ?? [],
    warnings: report.manifest?.issues ?? []
  };
  const source = (file) => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const json = JSON.stringify(JSON.stringify({ data, meta }))
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
  // Use callbacks for all replacements so a package name cannot expand a replacement string.
  const doc = source('explorer.html')
    .replace('/* CORE */', () => source('analyze.js'))
    .replace('/* DATA */', () => json);
  const script = doc.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  return doc.replace('__SCRIPT_HASH__', () => hash);
}
