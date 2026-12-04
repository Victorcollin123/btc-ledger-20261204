# btc-ledger-20261204

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Victorcollin123/btc-ledger-20261204/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Victorcollin123/btc-ledger-20261204/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

**BTC Ledger bot — patient core + crash brake**: a deterministic Node 22 trading bot for the
[BTC Ledger bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
that trades ETH, SOL and RAY against BTC on 15-minute candles, keeps the most BTC, and scores
final BTC × (1 − worst drawdown).

## What is in the bot

- **Patient core allocation — ETH 50%, SOL 25%, RAY 25% of total holdings** — bought once, on
  each asset's first candle, and then held; no swing trading, no trend chasing, no churn.
- **Fee-aware by construction** — the 0.3% fee per trade makes 15-minute whipsaw a guaranteed
  loss (verified in backtests: every momentum, mean-reversion, spike-sell and trailing-stop
  variant scored below buy-and-hold), so the bot makes exactly 3 trades in a normal window.
- **Exact ledger tracking** — the bot replays the grader's own rules from its stdin lines
  alone (BTC balance, quantities, pending fills at next-open, latest closes, all in BigInt
  pBTC), so it always knows its own holdings and never over-commits the BTC balance.
- **Equity brake — sell everything if holdings fall 3% below their peak**, then wait 24 steps
  (6 h) and buy back only once the 24-step return is back at or above 0.
- **Per-asset crash exit — sell an asset whose 48-step (12 h) return is −6% or worse**,
  and buy it back only once its 24-step return is back above +1%.
- **Fully deterministic** — integer/BigInt math only, no clock, no randomness, no network, no
  file reads; the two grader runs reproduce byte for byte.
- **Practice grade (local, kit grader)** — score **1.06255 BTC** (final 1.08340 BTC, worst
  drawdown 1.9245%, 3 trades, 0 rejected) on the 1–4 Dec 2026 practice window.

## Run it

```sh
# the grader runs this; it reads candle lines on stdin and answers one decision per line
node main.ts
```

One line in per asset per 15-minute step (ETH, SOL, RAY), one JSON decision out per line in:
`{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`. See
[STRATEGY.md](STRATEGY.md) for how the bot decides.

## Files

- `main.ts` — the bot (erasable TypeScript, no imports, Node 22).
- `STRATEGY.md` — the strategy, the evidence behind it, and the parameters.
- `LICENSE` — MIT.
- `.makefun/owner.json` — the payout wallet.
