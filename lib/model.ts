// The token radar's model: one sealed DefiLlama snapshot in, one ranked board out.
//
// How the implied value is derived (nothing is hardcoded per protocol; every figure below is
// computed from the snapshot itself at run time):
//
//   1. Fit. Every protocol that already has a token (mcap_usd present) contributes a ratio
//      mcap_usd / tvl_usd. The model takes the median ratio per category, then shrinks it
//      toward the global median with a pseudo-count of SHRINK_K protocols, so a category
//      with one wild observation cannot dominate the board. The fitted multiple is clamped
//      to [MULT_MIN, MULT_MAX]: across the whole snapshot almost no category's typical
//      token trades beyond 3x its TVL, and none below 0.02x.
//   2. Base. base = tvl_usd x fitted multiple of the protocol's own category.
//   3. Growth. growthFactor reads change_7d (per cent, missing counts as 0), clamped to
//      [-50, +100] so one freak week cannot multiply a valuation away; each point of
//      growth moves the value by GROWTH_WEIGHT points.
//   4. Maturity. maturityFactor grows from 0.70 to 1.20 over the first four years a
//      protocol has run with no token: the longer it has operated tokenless, the more
//      of its record a launch price can stand on. Unknown listing dates count as one year.
//   5. Scale. sizeFactor runs from 0.85 at $1M of TVL to 1.15 at $10B: deep protocols
//      sustain large absolute valuations, thin ones get a fragility haircut.
//   implied = round(base x growth x maturity x size), at least $1.
//
// Who gets ranked: every watchlist slug (the floor), plus every other protocol that
// records no token, minus the ones that are plainly a wrapped, staked or bridged
// derivative of a protocol whose token already trades (the house watchlist rule's own
// tests: derivative categories, versioned names, "wrapped/staked/staking" in the name,
// exchange house brands). A bridge or staking protocol that itself records no token and
// carries no derivative name stays in: it is a launch candidate in its own right.
// Protocols whose token already trades never enter the board; the dashboard lists the
// biggest of them separately at the market's own prices.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label, stated on the dashboard. */
export const MODEL_VERSION = 'radar-2';

/** Pseudo-count pulling a thin category's median toward the global median when fitting. */
export const SHRINK_K = 5;
/** Clamp for a fitted mcap/TVL multiple: the snapshot's own bulk lives inside this band. */
export const MULT_MIN = 0.02;
export const MULT_MAX = 3.0;
/** How much one point of 7-day TVL growth (per cent) moves the implied value. */
export const GROWTH_WEIGHT = 0.5;
/** The 7-day growth reading is clamped to this band before it moves any value. */
export const GROWTH_FLOOR = -50;
export const GROWTH_CAP = 100;
/** Days over which the maturity factor climbs from MATURITY_MIN to MATURITY_MAX. */
export const MATURITY_DAYS = 1460;
export const MATURITY_MIN = 0.7;
export const MATURITY_MAX = 1.2;
/** Age assumed when DefiLlama records no listing date: one year. */
export const UNKNOWN_AGE_DAYS = 365;

/** One category's fitted multiple: its raw median, its sample size, and the shrunk value used. */
export interface CategoryFit {
  median: number;
  n: number;
  fitted: number;
}

/** The fitted multiples for one snapshot: the global median and one fit per category. */
export interface MultipleFit {
  global: number;
  samples: number;
  byCategory: Map<string, CategoryFit>;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Fit the mcap/TVL multiples from the snapshot's own token protocols. A protocol counts
 * as a sample when it records a market cap and a positive TVL. Categories are keyed by
 * their DefiLlama name; a missing category fits under the empty key and is only used for
 * protocols that also record no category.
 */
export function fitMultiples(protocols: SnapshotProtocol[]): MultipleFit {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    const key = p.category ?? '';
    const list = ratios.get(key) ?? [];
    list.push(ratio);
    ratios.set(key, list);
    all.push(ratio);
  }
  const global = all.length > 0 ? median(all) : 0.15;
  const byCategory = new Map<string, CategoryFit>();
  for (const [key, list] of ratios) {
    const med = median(list);
    const shrunk = (list.length * med + SHRINK_K * global) / (list.length + SHRINK_K);
    byCategory.set(key, { median: med, n: list.length, fitted: clamp(shrunk, MULT_MIN, MULT_MAX) });
  }
  return { global, samples: all.length, byCategory };
}

/** The multiple one protocol is valued at: its category's fit, or the global median when unfitted. */
export function multipleFor(fit: MultipleFit, category: string | null): CategoryFit {
  const found = fit.byCategory.get(category ?? '');
  if (found !== undefined) return found;
  return { median: fit.global, n: 0, fitted: clamp(fit.global, MULT_MIN, MULT_MAX) };
}

/** The growth factor from a 7-day TVL change in per cent; an unreported change counts as 0. */
export function growthFactor(change7d: number | null): number {
  const pct = clamp(change7d ?? 0, GROWTH_FLOOR, GROWTH_CAP);
  return 1 + (pct / 100) * GROWTH_WEIGHT;
}

const DAY_MS = 86_400_000;

/** Whole days from the listing date to the snapshot date; null when either date is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The maturity factor: a tokenless track record earns value, saturating at four years. */
export function maturityFactor(age: number | null): number {
  const days = clamp(age ?? UNKNOWN_AGE_DAYS, 0, MATURITY_DAYS);
  return MATURITY_MIN + (days / MATURITY_DAYS) * (MATURITY_MAX - MATURITY_MIN);
}

/** The scale factor: 0.85 at $1M TVL rising to 1.15 at $10B, linear in log10(TVL). */
export function sizeFactor(tvlUsd: number): number {
  const t = clamp((Math.log10(Math.max(tvlUsd, 1)) - 6) / 4, 0, 1);
  return 0.85 + 0.3 * t;
}

/** The full valuation of one protocol: the fitted multiple and every factor, for the detail view. */
export interface Valuation {
  multiple: number;
  category_median: number;
  category_samples: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  size_multiplier: number;
  age_days: number | null;
  implied_value_usd: number;
}

/** Value one pre-token protocol under the fitted model. */
export function valueProtocol(p: SnapshotProtocol, asOf: string, fit: MultipleFit): Valuation {
  const cat = multipleFor(fit, p.category);
  const age = ageDays(asOf, p.listed_at);
  const growth = growthFactor(p.change_7d);
  const maturity = maturityFactor(age);
  const size = sizeFactor(p.tvl_usd);
  const implied = Math.max(1, Math.round(p.tvl_usd * cat.fitted * growth * maturity * size));
  return {
    multiple: cat.fitted,
    category_median: cat.median,
    category_samples: cat.n,
    growth_multiplier: growth,
    maturity_multiplier: maturity,
    size_multiplier: size,
    age_days: age,
    implied_value_usd: implied,
  };
}

/** Categories that hold another protocol's wrapped, staked or bridged product by construction. */
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
/** A name ending in a release marker is one version's pool of another protocol, not a launch candidate. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word in the name that marks the entry itself as a wrapped or staked derivative. */
const DERIVATIVE_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchange house brands: their entries are the exchange's own products, not independent protocols. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
/** Asset markers in the name: inside a derivative category they mark a wrapped asset product (USDT0, FBTC, an LST). */
const ASSET_TICKER = /\b(BTC|ETH|SOL|USDC|USDT|DAI|WBTC|WETH)\d*\b|btc|bitcoin|steth|\blst/i;

/** Whether a protocol records no token at all in the snapshot. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the name itself shows a derivative or house product rather than a standalone protocol. */
function derivativeName(p: SnapshotProtocol): boolean {
  return VERSIONED_NAME.test(p.name) || DERIVATIVE_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name);
}

/**
 * The protocols the board ranks. The watchlist is included whole, whatever its names look
 * like. Beyond it, a pre-token protocol is ranked unless it is an exchange's own product
 * or carries a derivative name. Inside a derivative category (bridges, liquid staking and
 * their kin) a name carrying a bare asset ticker — WBTC is the type case — also marks the
 * entry as a wrapped product of an asset that already trades, so it is dropped too; a
 * bridge or staking protocol with a brand name of its own and no token recorded stays in,
 * because it is a launch candidate in its own right.
 */
export function selectProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) {
    if (watch.has(p.slug)) {
      chosen.set(p.slug, p);
      continue;
    }
    if (!recordsNoToken(p)) continue;
    if (p.category === 'CEX') continue;
    if (derivativeName(p)) continue;
    if (DERIVATIVE_CATEGORIES.has(p.category ?? '') && ASSET_TICKER.test(p.name)) continue;
    chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

/** A compact dollar figure for prose: $2.8B, $340M, $12K. */
export function moneyShort(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}

/** The starting capital a farm position needs, scaled to the protocol's own depth. */
function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5e9) return 500;
  if (tvlUsd >= 1e9) return 250;
  if (tvlUsd >= 2.5e8) return 150;
  if (tvlUsd >= 5e7) return 100;
  return 50;
}

/** How long a position should be held, from the protocol's age: younger means a longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 730) return 30;
  return 21;
}

/** The category's core farming action, written for this protocol, chain and stake. */
function coreAction(p: SnapshotProtocol, amt: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Supply $${amt} of USDC as collateral in ${n} on ${chain}, then borrow about 40% against it and re-supply the loan so both sides of the book carry your address`;
  if (c.includes('dex') || c.includes('liquidity')) return `Add $${amt} split between USDC and the pool's other asset to ${n}'s busiest pool on ${chain}, and leave the LP position untouched between weekly check-ins`;
  if (c.includes('bridge')) return `Bridge $${amt} of USDC from Ethereum to ${chain === 'Ethereum' ? 'a chain ' + n + ' serves' : chain} through ${n}, then put the bridged funds to work in one app on the far side instead of bridging straight back`;
  if (c.includes('restak')) return `Restake $${amt} of ETH or LST through ${n} on ${chain}, keep the receipt token in the same wallet, and enrol in every operator set the app offers`;
  if (c.includes('liquid staking') || c.includes('staking')) return `Stake $${amt} of the chain's native asset through ${n} on ${chain} and hold the staking receipt; do not sell it into a pool in the first month`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options')) return `Deposit $${amt} of USDC as margin on ${n} and trade small, hedged positions weekly; volume and open interest are what venues like this usually count`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('collateral')) return `Deposit $${amt} into one of ${n}'s curated vaults on ${chain} and keep the vault shares; curators track depositors who stay through several epochs`;
  if (c.includes('rwa')) return `Mint $${amt} of ${n}'s yield-bearing asset on ${chain} after its onboarding check, and hold the position rather than flipping it on a secondary market`;
  if (c.includes('basis') || c.includes('synthetic') || c.includes('algo-stable') || c.includes('stablecoin') || c.includes('dual-token')) return `Mint or deposit $${amt} of the protocol's stable asset through ${n} on ${chain} and park it in the protocol's own staking or savings module`;
  if (c.includes('launchpad')) return `Register the wallet on ${n}, complete its identity or allowlist steps, and take part in one small sale or lock $${amt} in its staking tier`;
  if (c.includes('prediction')) return `Fund the wallet with $${amt} on ${n} and hold positions in three different markets to resolution instead of cashing out early`;
  if (c.includes('insurance')) return `Buy $${amt} of cover from ${n} on ${chain} for a full policy term and keep the policy NFT in the wallet until it expires`;
  if (c.includes('yield') || c.includes('farm')) return `Deposit $${amt} into ${n}'s main vault on ${chain} and switch on auto-compounding if the vault offers it, so the balance grows on its own record`;
  if (c.includes('index')) return `Buy $${amt} of one index basket on ${n} and hold it whole; index protocols count holders, not traders who churn the basket`;
  if (c.includes('payments') || c.includes('card')) return `Activate ${n} with the wallet, load $${amt}, and route two ordinary payments a month through it so the account shows real usage`;
  return `Deposit $${amt} of USDC into ${n} on ${chain} through the protocol's own app and keep the position open between weekly visits`;
}

/** The follow-up action that deepens the same position, again category-aware. */
function deepenAction(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (p.chains.length > 1) return `Repeat a smaller position on ${p.chains[1]}, the protocol's second chain: multi-chain activity is the cheapest signal that separates farmers from one-off visitors`;
  if (c.includes('lend') || c.includes('cdp')) return `Vote in ${n}'s governance or rate-setting polls when they open, and keep the borrow open across at least two interest snapshots`;
  if (c.includes('dex')) return `Route five ordinary swaps a week through ${n}'s own interface rather than an aggregator, so the trading history sits with the protocol itself`;
  if (c.includes('bridge')) return `Bridge back a different asset than the one you sent, a week later: two-way traffic reads as usage, one-way traffic reads as farming`;
  if (c.includes('staking') || c.includes('restak')) return `Claim and re-stake every reward the position pays instead of selling it, so the wallet's staked balance only grows during the window`;
  return `Turn on every points, loyalty or season programme ${n} runs from its own site, and link the same wallet you deposited with; a second wallet splits your record`;
}

/**
 * One protocol's farm plan: five to six concrete steps, each naming the action, its cost
 * and its time. Everything in the text comes from the protocol's own record — its name,
 * category, first chain, TVL depth and age — so no two protocols share a plan verbatim.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const amt = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = amt >= 250 ? 10 : amt >= 100 ? 6 : 3;
  return [
    `Start with a fresh wallet used only for ${p.name}; fund it on ${chain} with the gas token plus the $${amt} stake below. Cost: about $${gas} of gas to set up. Time: 10 minutes.`,
    `${coreAction(p, amt, chain)}. Cost: $${amt} of capital plus roughly $${gas} of gas. Time: 15 minutes to open.`,
    `${deepenAction(p, chain)}. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Hold every position for at least ${hold} days; ${p.name} already holds ${moneyShort(p.tvl_usd)} of TVL, and snapshots along the way are what a points programme can count. Cost: the $${amt} stays locked in. Time: ${hold} days.`,
    `Once a month, open the rewards or points page linked from ${p.name}'s official site and screenshot your balance into a farm log with dates and transaction hashes. Cost: nothing, and never pay a third party to claim. Time: 10 minutes a month.`,
    `If a token or points conversion is announced, claim only from the link the protocol itself publishes, then unwind the position over a week rather than in one transaction. Cost: about $${gas} of gas to exit. Time: one week to unwind.`,
  ];
}

/** One row of board.json. */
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
  watchlist: boolean;
  implied_value_usd: number;
  model: {
    multiple: number;
    category_median: number;
    category_samples: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    size_multiplier: number;
  };
  farm_steps: string[];
}

/** The dashboard's compact row: everything the page renders, farm plan included. */
export interface RadarRow extends BoardRow {}

/** A protocol whose token already trades: shown apart, at the market's own value. */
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
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  global_multiple: number;
  fit_samples: number;
  watchlist_size: number;
  board_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Build the ranked board: fit the model, select the protocols, value and rank them. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const fit = fitMultiples(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const scored = selectProtocols(snapshot).map((p) => ({ p, v: valueProtocol(p, snapshot.as_of, fit) }));
  scored.sort((a, b) => b.v.implied_value_usd - a.v.implied_value_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.v.age_days,
    watchlist: watch.has(s.p.slug),
    implied_value_usd: s.v.implied_value_usd,
    model: {
      multiple: round4(s.v.multiple),
      category_median: round4(s.v.category_median),
      category_samples: s.v.category_samples,
      growth_multiplier: round4(s.v.growth_multiplier),
      maturity_multiplier: round4(s.v.maturity_multiplier),
      size_multiplier: round4(s.v.size_multiplier),
    },
    farm_steps: farmSteps(s.p, s.v.age_days),
  }));
}

/** The biggest already-trading protocols, kept off the board and shown at market prices. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

/** The board plus everything the dashboard needs, from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitMultiples(snapshot.protocols);
  const board = buildBoard(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_multiple: round4(fit.global),
    fit_samples: fit.samples,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    rows: board,
    live: liveRows(snapshot),
  };
  return { board, radar };
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
