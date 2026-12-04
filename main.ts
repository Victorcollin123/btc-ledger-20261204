// BTC Ledger bot — "patient core + crash brake".
//
// Strategy (see STRATEGY.md for the full write-up):
//   - On each asset's first line, buy a fixed target of total holdings:
//     ETH 50%, SOL 25%, RAY 25% (each capped so the three buys together never
//     over-commit the BTC balance). Then hold: no swing trading, no trend exits.
//   - Protection only, sized so it never fires on ordinary chop:
//       * equity brake: if tracked total holdings fall 3% below their peak,
//         sell every position and wait 24 steps before buying back;
//       * per-asset crash exit: if an asset's 48-step (12 h) return is -6% or
//         worse, sell that asset; buy back only once its 24-step return is
//         back above +1% (after the same 24-step wait).
//   - Everything is deterministic: integer / BigInt math on the pBTC strings,
//     no clock, no randomness, no network, no file reads. The bot replays the
//     ledger's own rules from its stdin lines alone (BTC balance, quantities,
//     pending fills, latest closes), so it always knows its own holdings.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in per asset per
// 15-minute step (ETH, SOL, RAY), exactly one decision line out per line in.
// Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
// A buy/sell of N% spends/sells floor(E * N / 100) of total holdings E and
// fills at the asset's next candle open with a 0.3% fee.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const FEE_NUM = 9970n;
const FEE_DEN = 10_000n;
const HOLD = { action: 'hold' } as const;

const ALLOC: Record<string, number> = { ETH: 50, SOL: 25, RAY: 25 };
const BRAKE_BPS = 300; // sell everything if equity falls 3% below its peak
const BRAKE_WAIT_MS = 24 * STEP_MS; // 6 h before any buy-back
const CRASH_BPS = 600; // sell an asset whose 48-step return is -6% or worse
const CRASH_REBUY_BPS = 100; // buy it back only once its 24-step return is +1%
const BRAKE_REBUY_BPS = 0; // after a brake, buy back once the 24-step return is >= 0
const CAP_NUM = 100n; // a buy may spend at most all of the free BTC balance
// (free = balance less the spend of buys still waiting to fill, which this bot
// tracks exactly, so the spend can never exceed what the replay allows)

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

interface PendingOrder {
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend (pBTC), or a sell's quantity
  t: number; // the t of the line the order was decided on
}

interface AssetState {
  closes: bigint[]; // every close seen, oldest first
  peak: bigint; // highest close since the current position opened (0 when flat)
  mode: 'LONG' | 'OUT';
  kind: '' | 'brake' | 'crash'; // why it went OUT
  soldT: number; // t of the line the exit was decided on
}

const assets = new Map<string, AssetState>();
let btc = PBTC; // tracked BTC balance (pBTC)
const qty = new Map<string, bigint>();
const latest = new Map<string, bigint>(); // latest close per asset
const pending = new Map<string, PendingOrder>();
let peakEq = PBTC; // highest tracked total holdings
let brakeUntilT = -1; // ms: no buys before this (after an equity brake)
let lastStepT = -1; // t of the most recent step seen

function assetState(a: string): AssetState {
  let s = assets.get(a);
  if (s === undefined) {
    s = { closes: [], peak: 0n, mode: 'OUT', kind: '', soldT: -1 };
    assets.set(a, s);
    qty.set(a, 0n);
    latest.set(a, 0n);
  }
  return s;
}

/** Total holdings: BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const [a, q] of qty) {
    if (q > 0n) e += value(q, latest.get(a)!);
  }
  return e;
}

/** Return of the asset's close over the last n candles, in basis points, or null. */
function retBps(a: string, n: number): number | null {
  const h = assetState(a).closes;
  if (h.length <= n) return null;
  const c0 = h[h.length - 1 - n];
  const c1 = h[h.length - 1];
  return Number(((c1 - c0) * 10_000n) / c0);
}

/** Apply the pending order for this asset, if this line is its next candle. */
function applyFill(a: string, open: bigint, t: number): void {
  const p = pending.get(a);
  if (p === undefined) return;
  pending.delete(a);
  if (t !== p.t + STEP_MS) return; // no candle at the next step: rejected, nothing changes
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC) / open;
    if (q === 0n) return; // zero quantity: rejected, takes no BTC
    btc -= p.amount;
    qty.set(a, qty.get(a)! + q);
  } else {
    const gross = value(p.amount, open);
    btc += afterFee(gross);
    qty.set(a, qty.get(a)! - p.amount);
  }
}

/** Buy `pct`% of total holdings in this asset, capped at 99% of free BTC. */
function buy(a: string, targetPct: number, t: number): object {
  const e = equity();
  if (e <= 0n) return HOLD;
  // Free BTC: balance less the spend of buys still waiting to fill.
  let waiting = 0n;
  for (const p of pending.values()) if (p.side === 'buy') waiting += p.amount;
  const avail = btc - waiting;
  if (avail <= 0n) return HOLD;
  const maxSpend = (avail * CAP_NUM) / 100n;
  const maxPct = Number((maxSpend * 100n) / e);
  let pct = targetPct;
  if (pct > maxPct) pct = maxPct;
  if (pct < 20) return HOLD;
  const spend = (e * BigInt(pct)) / 100n;
  if (spend <= 0n || spend > avail) return HOLD;
  const s = assetState(a);
  pending.set(a, { side: 'buy', amount: spend, t });
  // A buy-back after an exit starts from a fresh peak basis, so the old peak
  // (from before the exit) cannot re-trigger the brake at once.
  if (s.mode === 'OUT') peakEq = e;
  s.mode = 'LONG';
  s.kind = '';
  s.peak = latest.get(a)!;
  return { action: 'buy', pct };
}

/** Sell the whole position in this asset (pct 100 always covers it). */
function sellAll(a: string, kind: 'brake' | 'crash', t: number): object {
  const q = qty.get(a)!;
  if (q <= 0n) return HOLD;
  const s = assetState(a);
  pending.set(a, { side: 'sell', amount: q, t });
  s.mode = 'OUT';
  s.kind = kind;
  s.soldT = t;
  s.peak = 0n;
  return { action: 'sell', pct: 100 };
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    (asset !== 'ETH' && asset !== 'SOL' && asset !== 'RAY') ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset;
  const tt = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  const s = assetState(a);
  const firstLine = s.closes.length === 0;

  // The order decided on this asset's previous line filled at this candle's
  // open (or was rejected, when this is not the very next step).
  applyFill(a, o, tt);
  latest.set(a, k);
  s.closes.push(k);
  if (qty.get(a)! > 0n && k > s.peak) s.peak = k;

  // Once per step (all three lines share one t): refresh the equity peak and
  // arm the brake when holdings fall 3% below it. A brake may re-arm once a
  // previous brake's wait has expired.
  if (tt !== lastStepT) {
    lastStepT = tt;
    const e = equity();
    if (e > peakEq) peakEq = e;
    const brakeActive = brakeUntilT >= 0 && tt < brakeUntilT;
    if (!brakeActive && (e * 10_000n) < peakEq * BigInt(10_000 - BRAKE_BPS)) {
      brakeUntilT = tt + BRAKE_WAIT_MS;
    }
  }
  const inBrake = brakeUntilT >= 0 && tt < brakeUntilT;
  const holding = qty.get(a)! > 0n;

  // First line for this asset: open the target allocation.
  if (firstLine) {
    const target = ALLOC[a] ?? 0;
    if (target >= 20) return buy(a, target, tt);
    return HOLD;
  }

  if (holding) {
    // Protection only: the equity brake, or this asset crashing over 12 h.
    const r48 = retBps(a, 48);
    if (inBrake) return sellAll(a, 'brake', tt);
    if (r48 !== null && r48 <= -CRASH_BPS) return sellAll(a, 'crash', tt);
    return HOLD;
  }

  // Flat: buy back only after the wait, and only once the asset has stopped
  // falling (its 24-step return back at or above the rebuy bar).
  if (s.mode === 'OUT' && !inBrake && tt >= s.soldT + BRAKE_WAIT_MS) {
    const r24 = retBps(a, 24);
    const need = s.kind === 'crash' ? CRASH_REBUY_BPS : BRAKE_REBUY_BPS;
    if (r24 !== null && r24 >= need) {
      const target = ALLOC[a] ?? 0;
      if (target >= 20) return buy(a, target, tt);
    }
  }
  return HOLD;
}

// Every line of stdin, split on "\n" alone: each is answered before the next
// is read on. An empty line or one that cannot be read is answered hold.
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
