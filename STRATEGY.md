# STRATEGY.md — how this bot decides

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY, each quoted in BTC, on
15-minute candles. A buy or sell of N% spends or sells `floor(total holdings × N / 100)` and
fills at the asset's **next** candle open with a **0.3% fee**. The score is
`final BTC × (1 − worst drawdown)`, where the drawdown is the worst peak-to-trough fall of the
equity curve (marked at every step's closes). An entry needs at least one filled trade.

## The strategy: patient core + crash brake

1. **Open the core allocation once, on each asset's first candle, and then hold.**
   ETH 50%, SOL 25%, RAY 25% of total holdings. Each buy is capped at 100% of the free BTC
   balance (balance less the spend of buys still waiting to fill), so the three buys together
   never over-commit. No swing trading, no trend exits, no rebalancing in a normal window.
2. **Protection only — two rules, both sized so they never fire on ordinary chop:**
   - **Equity brake.** If tracked total holdings fall **3%** below their peak, sell every
     position, wait 24 steps (6 h), then buy the allocation back only once the asset's
     24-step return is back at or above 0.
   - **Per-asset crash exit.** If an asset's **48-step (12 h) return is −6% or worse**, sell
     that asset; buy it back (after the same 24-step wait) only once its 24-step return is
     back above **+1%**.
3. **Everything else is a hold.** In particular the bot never trades on a single candle's
   direction, never sells a fast rise, and never chases a dip.

## Why this shape — the evidence

The practice window (1–4 Dec 2026, 288 steps) was backtested with an exact replica of the
grader's ledger (BigInt math, fill at next open, 0.3% fee, score = final × (1 − drawdown)).
The window is a BTC crash (~−11% in USD) in which the alts fell less, so quoted in BTC they
**rose** ~7–10% (ETH +9.5%, SOL +7.1%, RAY +9.9%), mostly in one sustained rally on day 3,
with per-step noise of ~31–46 bps and weak lag-1 autocorrelation. That structure decides
everything:

- **Buy-and-hold beats every timing rule tried.** Hundreds of parameter combinations were
  swept across trend-following (4/8/16/24-step returns), mean-reversion (SMA deviation,
  contrarian candles), spike-sell + pullback-rebuy, trailing stops (150–500 bps), momentum
  with hysteresis, cross-asset rotation, and allocation grids. Every active variant scored
  **below** buy-and-hold (best active ≈ 1.04, best static ≈ 1.07), because a 0.6% round-trip
  fee exceeds the edge on any 15-minute signal and every exit mistimes the recovery. The
  momentum baseline the kit ships scores 0.621 — churn is the losing move.
- **ETH is the smoothest asset, RAY the highest-beta.** Buy-and-hold scores: ETH-only 1.069
  (drawdown 1.81%), RAY-only 1.039 (drawdown 4.73%), SOL-only 1.025. The 50/25/25 blend
  keeps most of ETH's smoothness while staying diversified across all three assets instead
  of betting the final window on one of them: score **1.0626**, final 1.0834 BTC, worst
  drawdown 1.92%, 3 trades.
- **The protection thresholds are set above anything the practice window does**, so they
  cost nothing there and only fire in a genuine crash: the worst 48-step return on practice
  is −370 bps (RAY) vs the −600 bps crash bar, and the worst equity drawdown is 192 bps vs
  the 300 bps brake. Split-half check: days 1–2 (flat chop) 0.968, day 3 (the rally) 1.073 —
  the bot loses nothing to chop beyond the market's own drift and captures the rally in full.

## Parameters

| Parameter | Value | Meaning |
|---|---|---|
| Allocation | ETH 50 / SOL 25 / RAY 25 | % of total holdings, bought on first line |
| Buy cap | 100% of free BTC | never over-commit the balance |
| Equity brake | −300 bps vs peak | sell all; 24-step wait; rebuy at 24-step return ≥ 0 |
| Crash exit | 48-step return ≤ −600 bps | sell that asset; rebuy at 24-step return ≥ +100 bps |
| Rebuy wait | 24 steps (6 h) | after any exit, before any buy-back |

## Determinism and safety

- Pure integer/BigInt math on the pBTC strings; no `Date.now()`, no `Math.random()`, no
  network, no file reads, no environment dependence. Two runs produce identical action logs.
- The bot replays the ledger's rules from stdin alone (balance, quantities, pending fills,
  latest closes), so its sizing always matches what the replay will accept; it never issues
  a buy its balance cannot cover.
- One decision line per input line, nothing on stderr, exits when stdin closes.
- Practice grade (kit `grade-local`, `--driver process`, run twice): score **1.06255 BTC**,
  final 1.08340 BTC, worst drawdown 1.9245%, 3 trades, 0 rejected, action logs identical
  across runs (`action_log_sha256 584642f7df8bdfdb8c5ef577dc844f935b64e251fb98964c9dc7683371707f48`).
