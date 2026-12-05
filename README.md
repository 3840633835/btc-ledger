# btc-ledger

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/3840633835/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/3840633835/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for the [BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) bounty on make.fun: it starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, judged on the BTC it finishes with times one minus its worst drawdown.

## How it trades

- **Stays in BTC until a rally is confirmed**: the asset's close is above its 48-candle (12h) average, its 24-candle (6h) return is over +2%, **and** at least one other asset's 24-candle return is also over +2% (breadth — a lone noisy spike is not a rally).
- **Then buys once and holds**: ETH 50%, SOL 25%, RAY 25% of total holdings — the steadiest pair gets the biggest weight.
- **Exits only on a confirmed trend break**: the close falls under the 48-candle average **and** the 48-candle return turns negative. Then it sells the whole position, and waits 24 hours before re-entering that asset.
- **Otherwise holds.** No stops, no profit-taking, no rebalancing: every extra trade pays a 0.3% fee plus a one-step fill lag, and backtests show those variants lose to holding a confirmed rally.

The bot keeps its own exact copy of the ledger (BigInt pBTC, the same floors the rules use), so every order it sends is one the replay will accept. It is fully deterministic: no randomness, no clock, no network — the same candles always give the same decisions.

## Practice-window result (local grader, Dec 1–4 2026)

- **Score 1,044,624,274,984 pBTC (≈ 1.045 BTC)** — final BTC 1.0650, worst drawdown 1.91%, 3 trades.
- Buy-and-hold baseline: 1.000 BTC (score 1,000,000,000,000 pBTC, no trades — ranks below every entry that traded).
- Momentum baseline: 620,892,344,722 pBTC (final 0.788 BTC, drawdown 21.2%, 440 trades churned away by fees).
- See [METHODOLOGY.md](METHODOLOGY.md) for the variants tried and the robustness checks.

## Run it

```sh
node main.ts
```

It reads one JSON candle per line on stdin and answers each line with exactly one JSON decision line on stdout, then exits when stdin closes. Node 22+ (the grader runs Node 22.23.4). See [STRATEGY.md](STRATEGY.md) for the full decision rules.

<sub>Entered on [make.fun](https://make.fun/?ref=brisk-lark-63-4025&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
