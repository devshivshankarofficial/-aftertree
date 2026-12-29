export interface Options {
  drop?: readonly string[];
  legacyPeerDeps?: boolean;
  /** An exact name, name@version or node_modules path. May be combined with drop. */
  target?: string;
}
export interface AnalyzeOptions extends Options {
  /** Explain the current tree. Mutually exclusive with target and nonempty drop. */
  why?: string;
}
export interface Step {
  path: string;
  name: string;
  peer: boolean;
}
export interface Identity {
  name: string;
  version?: string;
}
export interface Copy extends Identity {
  path: string;
  owners: string[];
  chains: Step[][];
}
export interface Target {
  query: string;
  matches: (Copy & { keptBy: string[]; devOnly: boolean })[];
  unreachable: string[];
  remaining: number;
  remainingRoots: string[];
  additionalDrops: number;
  totalWithRemainingRoots: number;
}
export interface Group {
  names: string[];
  alone: number[];
  together: number;
  onlyTogether: number;
}
export interface Scenario {
  names: string[];
  alone: number[];
  together: number;
  beyondSingles: number;
  devOnly: number;
  namesGone: string[];
  namesStillPresent: string[];
  retained: { name: string; keptBy: string[]; chain: Step[] }[];
  droppedPaths: string[];
  projectedRemovedPaths: string[];
  next: { name: string; additional: number; shared: number; total: number }[];
}
export interface Report {
  entries: number;
  lockfileVersion: 2 | 3;
  legacyPeerDeps: boolean;
  devRoots: string[];
  singles: { name: string; count: number }[];
  pairs: Group[];
  triples: Group[];
  unreachablePaths: string[];
  warnings: string[];
  scenario?: Scenario;
  explanations?: Copy[];
  allOwners?: string[];
  target?: Target;
}
export interface Comparison {
  before: number;
  after: number;
  net: number;
  legacyPeerDeps: boolean;
  warnings: string[];
  removed: string[];
  added: string[];
  changed: string[];
  changes: { path: string; before: Identity; after: Identity }[];
  directAdded: string[];
  directRemoved: string[];
  target?: Target;
  plan?: {
    names: string[];
    predicted: number;
    stillDirect: string[];
    pathsStillPresent: string[];
    namesStillPresent: string[];
    targetsStillPresent: string[];
    unrelatedPruned: string[];
    otherRemoved: string[];
  };
}
/** Reads the npm v2/v3 packages map. Throws on unsupported input. */
export function analyze(lock: unknown, options?: AnalyzeOptions): Report;
/** Applies drop to the before graph. Resolves target against the actual after graph. */
export function compare(before: unknown, after: unknown, options?: Options): Comparison;
/** Compares direct declarations and optional peer flags, without exposing dependency specs. */
export function checkManifest(lock: unknown, manifest: unknown): string[];
