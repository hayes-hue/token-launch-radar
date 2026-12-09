// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board of pre-token protocols out.
//
// The question the board answers: if a protocol that records no token had one today, priced the way
// the market already prices its launched peers, what would that token be worth? The answer is built
// only from the snapshot's own figures, in four factors:
//
//   peerMultiple  the median market-cap / TVL ratio of launched protocols in the same category
//                 (a category with fewer than three launched peers falls back to the all-market
//                 median). This is the market's own price for a dollar of TVL in that line of work.
//   growthFactor  1 + 0.55 x clamp(change_7d, -45, +135) / 100: a protocol gaining TVL this week is
//                 worth more than its static TVL says; one bleeding TVL is worth less. An unreported
//                 change counts as flat, never as growth.
//   tenureFactor  0.70 + 0.30 x min(age_days, 1825) / 1825: the longer a protocol has run at size
//                 with no token, the more of its value is proven rather than promised. A protocol
//                 DefiLlama gives no start date for is scored as 540 days old.
//   reachFactor   1 + 0.025 x min(chains - 1, 8): a protocol live on more chains has more users a
//                 launch can reach, worth a small premium per extra chain.
//
//   implied_value_usd = round(TVL x peerMultiple x growthFactor x tenureFactor x reachFactor)
//
// No protocol's name is read anywhere in this file: the same arithmetic scores every row, and the
// board separates protocols that record no token (ranked here) from ones whose token already trades
// (listed apart, at the market's own value, never ranked by the model).

/** One protocol record, exactly the ten fields the sealed snapshot carries. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document. */
export interface SnapshotDoc {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** The model's constants, printed on the dashboard so a reader can re-run the arithmetic. */
export interface RadarConstants {
  growth_weight: number;
  growth_floor_pct: number;
  growth_cap_pct: number;
  tenure_base: number;
  tenure_span: number;
  tenure_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_max_extra_chains: number;
  multiple_min: number;
  multiple_max: number;
  min_category_peers: number;
}

export const CONSTANTS: RadarConstants = {
  growth_weight: 0.55,
  growth_floor_pct: -45,
  growth_cap_pct: 135,
  tenure_base: 0.7,
  tenure_span: 0.3,
  tenure_days: 1825,
  unknown_age_days: 540,
  reach_per_chain: 0.025,
  reach_max_extra_chains: 8,
  multiple_min: 0.08,
  multiple_max: 15,
  min_category_peers: 3,
};

/** The model's version label, shown on the dashboard next to the formula. */
export const MODEL_LABEL = 'peer-multiple radar v2';

/** Pre-token protocols below the watchlist floor the board adds, largest TVL first. */
export const EARLY_LIMIT = 180;

/** Launched protocols the dashboard's live view carries, largest market cap first. */
export const LIVE_LIMIT = 24;

/** Why the snapshot cannot be scored. */
export class SnapshotShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotShapeError';
  }
}

const MS_PER_DAY = 86_400_000;

/** Whole days between the day DefiLlama began tracking a protocol and the snapshot's day. */
export function daysTracked(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / MS_PER_DAY));
}

/** Records no token: no market cap, no CoinGecko id, no symbol. (A record, not a proof of none.) */
export function recordsNoToken(p: ProtocolRecord): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_HEADED = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPER_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * A clean pre-token candidate: records no token and is not a wrapped, staked, bridged or versioned
 * product of something else. This is the watchlist's own rule, applied at any size, so the early
 * rows below the floor are held to the same standard as the rows on it.
 */
export function isCleanPreToken(p: ProtocolRecord): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && WRAPPER_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name) || WRAPPER_WORD.test(p.name) || EXCHANGE_HEADED.test(p.name)) return false;
  return true;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * The market's price for a dollar of TVL, per category, learned from the snapshot itself: for every
 * launched protocol (one that records a token, with a market cap and TVL above zero) take
 * mcap / TVL, then the median per category. Categories with too few launched peers share the
 * all-market median, so no category's multiple rests on one or two names.
 */
export function peerMultiples(snapshot: SnapshotDoc, c: RadarConstants = CONSTANTS): Map<string, number> {
  const ratiosByCategory = new Map<string, number[]>();
  const everyRatio: number[] = [];
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    everyRatio.push(ratio);
    const key = p.category ?? '(uncategorised)';
    const list = ratiosByCategory.get(key);
    if (list === undefined) ratiosByCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  const marketMedian = everyRatio.length > 0 ? median(everyRatio) : 1;
  const multiples = new Map<string, number>();
  for (const [key, ratios] of ratiosByCategory) {
    const raw = ratios.length >= c.min_category_peers ? median(ratios) : marketMedian;
    multiples.set(key, clamp(raw, c.multiple_min, c.multiple_max));
  }
  multiples.set('*', clamp(marketMedian, c.multiple_min, c.multiple_max));
  return multiples;
}

/** The four factors and the implied value they give one protocol. */
export interface FactorBreakdown {
  peer_multiple: number;
  growth_factor: number;
  tenure_factor: number;
  reach_factor: number;
  age_days: number | null;
  implied_value_usd: number;
}

/** Score one protocol under the model. Pure arithmetic on its own record; no name is special. */
export function scoreProtocol(p: ProtocolRecord, asOf: string, multiples: Map<string, number>, c: RadarConstants = CONSTANTS): FactorBreakdown {
  const multiple = multiples.get(p.category ?? '(uncategorised)') ?? multiples.get('*') ?? 1;
  const change = p.change_7d === null ? 0 : clamp(p.change_7d, c.growth_floor_pct, c.growth_cap_pct);
  const growthFactor = 1 + (change / 100) * c.growth_weight;
  const age = daysTracked(asOf, p.listed_at);
  const effectiveAge = age ?? c.unknown_age_days;
  const tenureFactor = c.tenure_base + (Math.min(Math.max(effectiveAge, 0), c.tenure_days) / c.tenure_days) * c.tenure_span;
  const extraChains = clamp(p.chains.length - 1, 0, c.reach_max_extra_chains);
  const reachFactor = 1 + extraChains * c.reach_per_chain;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthFactor * tenureFactor * reachFactor));
  return {
    peer_multiple: round4(multiple),
    growth_factor: round4(growthFactor),
    tenure_factor: round4(tenureFactor),
    reach_factor: round4(reachFactor),
    age_days: age,
    implied_value_usd: implied,
  };
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/** One ranked row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  factors: {
    peer_multiple: number;
    growth_factor: number;
    tenure_factor: number;
    reach_factor: number;
  };
  farm_steps: string[];
}

/** A launched protocol, shown apart at the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything data.js hands the dashboard. */
export interface RadarPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  model_label: string;
  constants: RadarConstants;
  scanned: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

/** Starting capital for one farm position, scaled to the protocol's size. */
function positionSize(tvl: number): number {
  if (tvl >= 2_000_000_000) return 300;
  if (tvl >= 500_000_000) return 200;
  if (tvl >= 50_000_000) return 100;
  if (tvl >= 10_000_000) return 75;
  return 50;
}

/** How long a position should season, from how long the protocol has already run. */
function seasonDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 200) return 75;
  if (age < 500) return 60;
  if (age < 1000) return 45;
  return 30;
}

/** The core on-protocol action for a category, in plain words a first-time farmer can follow. */
function coreAction(category: string | null, name: string, chain: string, dollars: number): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('money market')) return `Supply $${dollars} of USDC as collateral in ${name} on ${chain}; supplying, not borrowing, is the activity that counts`;
  if (c.includes('dex') || c.includes('swap')) return `Swap about $${dollars} through ${name} on ${chain} across two or three trades rather than one, so the volume looks like real use`;
  if (c.includes('yield') || c.includes('farm')) return `Deposit $${dollars} into ${name}'s main yield vault on ${chain} and leave the vault shares untouched`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${dollars} of margin on ${name} and trade one small position a week; the goal is activity, not profit`;
  if (c.includes('bridge')) return `Bridge $${dollars} to ${chain} through ${name}, then use the bridged funds once inside its app instead of bridging straight back`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${dollars} of the base asset through ${name} on ${chain} and keep the staking receipt in the same wallet`;
  if (c.includes('prediction')) return `Fund the wallet with $${dollars} and take one position in a liquid market on ${name}, then let it settle`;
  if (c.includes('nft') || c.includes('gaming') || c.includes('game')) return `Buy one entry-level asset in ${name} on ${chain} for about $${dollars} and use it in the app weekly`;
  if (c.includes('stable')) return `Mint or deposit $${dollars} of the stable asset through ${name} on ${chain} and hold it in the wallet`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${dollars} into one of ${name}'s curated vaults on ${chain} and keep the vault shares; curator vaults are where its users actually sit`;
  if (c.includes('rwa')) return `Mint $${dollars} of ${name}'s yield-bearing asset on ${chain} and hold it past one full payout cycle`;
  if (c.includes('insurance')) return `Buy about $${dollars} of cover from ${name} on ${chain} and keep the policy active for a month`;
  if (c.includes('launchpad')) return `Deposit $${dollars} into one open pool on ${name} and complete the participation steps it lists`;
  return `Deposit $${dollars} of USDC into ${name} on ${chain} through its own app and keep the position open`;
}

/**
 * One protocol's farm plan: six concrete steps, each naming its cost and its time. Every figure in a
 * step comes from the protocol's own record (category, first chain, TVL tier, age) through the
 * helpers above; no step is written for a protocol by name.
 */
export function farmPlan(p: ProtocolRecord, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'the chain the protocol lists first';
  const dollars = positionSize(p.tvl_usd);
  const season = seasonDays(age);
  const gas = dollars >= 200 ? 10 : dollars >= 100 ? 6 : 3;
  return [
    `Set up one fresh wallet for ${p.name} alone and fund it on ${chain}. Cost: about $${gas} of gas to make the first transactions. Time: 10 minutes, once.`,
    `${coreAction(p.category, p.name, chain, dollars)}. Cost: $${dollars} of working capital plus roughly $${gas} of gas. Time: about 20 minutes to set up carefully.`,
    `Return once a week and repeat a small version of the same action, a deposit, swap or claim, so the wallet reads as a regular user. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Keep the position open at least ${season} days, across at least two monthly snapshots, before withdrawing anything. Cost: the $${dollars} stays committed for the whole window. Time: ${season} days.`,
    `Check the points, rewards or governance page inside ${p.name}'s own app every fortnight and claim only through links the app itself publishes. Cost: nothing to check, and never pay a third party to claim. Time: 10 minutes a fortnight.`,
    `Log the wallet address, every date and every transaction hash in a farm diary, and set a calendar reminder for the ${season}-day mark. Cost: nothing. Time: 5 minutes after each session.`,
  ];
}

/** The ranked board: every watchlist slug, plus the strongest clean pre-token protocols below the floor. */
export function buildBoard(snapshot: SnapshotDoc, c: RadarConstants = CONSTANTS): BoardRow[] {
  const multiples = peerMultiples(snapshot, c);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);
  const picked = new Map<string, ProtocolRecord>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) picked.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && isCleanPreToken(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_LIMIT);
  for (const p of early) picked.set(p.slug, p);

  const scored = [...picked.values()].map((p) => ({ p, score: scoreProtocol(p, snapshot.as_of, multiples, c) }));
  scored.sort(
    (a, b) =>
      b.score.implied_value_usd - a.score.implied_value_usd ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : 1),
  );
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.score.age_days,
    on_watchlist: watchlist.has(s.p.slug),
    implied_value_usd: s.score.implied_value_usd,
    factors: {
      peer_multiple: s.score.peer_multiple,
      growth_factor: s.score.growth_factor,
      tenure_factor: s.score.tenure_factor,
      reach_factor: s.score.reach_factor,
    },
    farm_steps: farmPlan(s.p, s.score.age_days),
  }));
}

/** Launched protocols for the dashboard's live view, at the market's own values. */
export function liveRows(snapshot: SnapshotDoc): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_LIMIT)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The board and everything the dashboard renders, from one snapshot. */
export function buildRadar(snapshot: SnapshotDoc, c: RadarConstants = CONSTANTS): { board: BoardRow[]; payload: RadarPayload } {
  const board = buildBoard(snapshot, c);
  const live = liveRows(snapshot);
  const payload: RadarPayload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_label: MODEL_LABEL,
    constants: c,
    scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    live_size: live.length,
    rows: board,
    live,
  };
  return { board, payload };
}

/** Parse and shape-check the sealed snapshot; refuse anything that is not the documented shape. */
export function parseSnapshot(text: string): SnapshotDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotShapeError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotShapeError('snapshot.json is not a JSON object');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) throw new SnapshotShapeError('snapshot.json carries no as_of date');
  if (typeof doc.source !== 'string' || doc.source.length === 0) throw new SnapshotShapeError('snapshot.json carries no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) throw new SnapshotShapeError('snapshot.json carries no usable floor_usd');
  if (!Array.isArray(doc.protocols)) throw new SnapshotShapeError('snapshot.json carries no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotShapeError('snapshot.json carries no watchlist of slugs');
  const protocols = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new SnapshotShapeError(`protocol ${i} is not an object`);
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotShapeError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((x): x is string => typeof x === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: doc.as_of, source: doc.source, floor_usd: doc.floor_usd, protocols, watchlist: doc.watchlist as string[] };
}

/** Why the gate would refuse this board, or null when it would not. Mirrors the scorer's board rows. */
export function boardIssue(board: BoardRow[], snapshot: SnapshotDoc): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const seen = new Set<string>();
  for (const row of board) {
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `ranks are not exactly 1..${byRank.length}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${i + 1} carries a higher implied value than rank ${i}`;
  }
  if (board.length >= 2 && board.every((r) => r.implied_value_usd === board[0]!.implied_value_usd)) return 'every row carries the same implied value';
  for (const row of board) {
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has an unusable implied value`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) return `${row.slug} has a farm step of ${trimmed.length} characters`;
    }
  }
  return null;
}

/** data.js: the dashboard's dataset as one script assignment, no fetch, no network. */
export function dataScript(payload: RadarPayload): string {
  return `window.RADAR=${JSON.stringify(payload)};\n`;
}
