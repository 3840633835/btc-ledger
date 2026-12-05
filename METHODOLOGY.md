# METHODOLOGY.md — btc-ledger

## Design

Score = final BTC x (1 - worst drawdown), on 288 fifteen-minute candles of
ETH, SOL and RAY quoted in BTC. Every trade pays 0.3% and fills at the next
candle's open (one step of lag). Two facts from the practice window
(2026-12-01T00:15Z – 2026-12-04T00:00Z) drive the design:

1. **The window trends up, but the gains arrive late.** All three assets
   end +7–10% vs BTC, yet the first half is flat (ETH −0.04%, SOL −0.97%,
   RAY +0.16%) and the rally is concentrated in the second half
   (ETH +9.44%, SOL +8.03%, RAY +9.43%). The worst drawdown of a
   buy-and-hold portfolio (2.45% for an equal split) comes from a slow
   mid-rally grind, not a crash — there is no sharp drop to dodge.
2. **Fifteen-minute noise is large next to the trend.** Per-step volatility
   is 0.31% (ETH), 0.37% (SOL), 0.46% (RAY). Any rule that trades on
   one-candle moves pays 0.6% per round trip against moves of that size.

So the bot trades rarely and only on confirmation: a 12-hour average, a 6-hour
return over +2%, and breadth (a second asset confirming). It holds the rally
and exits only when the 12-hour trend itself breaks (close under the average
*and* 12-hour return negative). The weights tilt to the steadiest pair
(ETH 50 / SOL 25 / RAY 25) because ETH/BTC is the lowest-volatility leg and
had the shallowest drawdown in practice.

## Variants tried (offline simulator replicating the ledger rules, then confirmed with grade-local)

| Variant | Practice score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| Hold (no trades) | 1.0000 | 1.000 | 0.0% | 0 |
| Momentum baseline (buy 20% on up candle, sell on down) | 0.6209 | 0.788 | 21.2% | 440 |
| Buy-and-hold ETH only | 1.0689 | 1.089 | 1.8% | 1 |
| Buy-and-hold equal split 33/33/33 | 1.0544 | 1.081 | 2.5% | 3 |
| Buy-and-hold tilt 50/25/25 | 1.0626 | 1.083 | 1.9% | 3 |
| SMA trend-following (enter/exit on average cross) | 0.72–0.89 | 0.83–0.97 | 9–18% | 65–200 |
| Donchian breakout + trailing stop | 0.90–1.01 | 0.96–1.04 | 3–6% | 14–69 |
| Take-profit (+3–6% then sell 25–50%) | 1.00–1.04 | 1.03–1.06 | 2.5% | 6 |
| Rotation (top-1/top-2 by 24–96 step return) | 0.88–1.01 | 0.94–1.06 | 2–13% | 4–61 |
| **This bot (confirmed breakout + two-condition exit)** | **1.0446** | **1.065** | **1.9%** | **3** |

Losers' lesson, repeated in every family: stops, profit-taking, rotation
and per-candle rules all sell the dip or churn on noise and give back more
in fees and missed upside than they save in drawdown. The practice window's
pullbacks are shallow and recover fast; the only trade that pays is entering
a real rally and staying in it. (The simulator's float version of this bot
scored 1.0467 / final 1.067; the grade-local exact-integer score is 1.0446
/ final 1.0650 — the gap is the fill-at-next-open and integer floors.)

## Robustness checks (same strategy, different windows)

The practice window is one 3-day sample, and the final window (Dec 11–14)
is a different 3 days. The strategy was checked on synthetic regimes built
from the same candles, to make sure the result is not a knife-edge fit to
one window:

| Window | Score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| Practice (up +7–10%) | 1.0467 | 1.067 | 1.9% | 3 |
| Practice sign-flipped (down −7–10%) | 1.0000 | 1.000 | 0.0% | 0 |
| Practice, first half only (flat) | 1.0000 | 1.000 | 0.0% | 0 |
| Practice, second half only (rally) | 1.0467 | 1.067 | 1.9% | 3 |
| Practice, returns shuffled (same drift, random order; 5 seeds) | 0.969–1.014 | 0.99–1.03 | 1.8–2.6% | 6–15 |
| Practice, second half sign-flipped (rally then decline) | 1.0000 | 1.000 | 0.0% | 0 |

(Simulator float numbers; grade-local exact-integer practice score is
1.0446. The shuffled range is for the final config including the 96-close
re-entry cooldown; before the cooldown the worst shuffle was 0.9687.)

In a down window the bot never enters and keeps exactly 1 BTC, while
buy-and-hold ETH scores 0.8166 there. In a flat window it also stays out.
The parameter neighbourhood is flat, not a peak: entry return bars of
+2.0% / +2.5%, SMA lookbacks of 24 / 36 / 48 / 72 and exit lookbacks of
48 all score 1.04–1.05 on practice, and weights 33/33/33, 40/30/30 and
50/25/25 all score within 0.001 of each other. The choice (SMA 48,
24-step return > +2%, breadth, 50/25/25) sits in the middle of that
plateau, not on its edge.

## Grade-local (kit, `--driver process`, Node v24.22.1 local; grader runs Node 22.23.4)

```
bot       /home/hatch/workspace/makefun-btc-ledger/bot @ worktree@1706cbc59d60
score     1044624274984 pBTC  (final BTC x (1 - worst drawdown), floored once)
final BTC 1064997269216 pBTC (1.0650 BTC), worst drawdown 19129 millionths (1.9129%)
trading   3 trades (ETH 1, SOL 1, RAY 1), 0 of 864 decisions rejected,
          fees 6150759210 pBTC
bar       met (trades ok)
L1 regrade reproduced byte for byte (two runs identical)
action_log_sha256 7f9a9c9d4eb937941794de70ad0db58c84275bcc5946e6a3afb4fe2b6046cc0b
```

For comparison on the same command: hold scores 1,000,000,000,000 pBTC
(final 1.000 BTC, 0 trades, bar NOT met) and momentum scores
620,892,344,722 pBTC (final 0.788 BTC, worst drawdown 21.2%, 440 trades,
fees 232,407,921,365 pBTC). The momentum-python twin could not be run
locally (no python3.13 on PATH, Docker unavailable); the kit states it
answers every line the same as momentum. The bot's own wall time for the
full 864-line replay is ~0.4 s (budget 300 s).

The bot's actual practice decisions (exact BTC-quoted replay): step 232
ETH buy 50% and SOL buy 25%; step 234 RAY buy 24% (capped from 25% by the
affordable-cash rule — after the ETH+SOL fills only 25% of holdings is
left in BTC and the position value has risen slightly, so 24% is the most
that fits). No exits fire on the practice window; the rally never breaks
by both exit conditions.

## Revision round (genuine second edit, after v1 was grade-local green)

v1 grade-local: score 1,044,624,274,984 pBTC (see above). Two candidate
revisions were tested in the simulator across eight regimes (practice,
sign-flipped practice, half-flipped practice, five shuffled-return
windows) before touching the code:

1. **"Fresh indicators" — REJECTED on evidence.** Using the current close
   in the SMA and the returns (instead of only closes before the line)
   scored practice 1.0376 vs 1.0457, mean 0.9973 vs 1.0012 and worst
   0.9647 vs 0.9764 across the eight regimes. It wins only on the two
   flipped windows (stays out entirely, 1.0000) and loses on practice and
   four of five shuffles. Not adopted.
2. **96-close (24h) re-entry cooldown after an exit — ADOPTED.** After an
   exit the bot waits 96 closes before re-entering the same asset.
   Practice / flipped / half-flipped unchanged (1.0467 / 1.0000 / 1.0000
   in the simulator), mean across eight regimes 1.0021 -> 1.0041, worst
   regime 0.9687 -> 0.9763, shuffle trade counts fall (e.g. 15 -> 8).
   Rationale: a re-entry signal still there a day later is a new rally;
   one flashing within hours of the exit is usually the same noise that
   stopped the bot out.

v2 grade-local after the cooldown edit reproduces v1 exactly:
score 1,044,624,274,984 pBTC, final 1,064,997,269,216 pBTC, drawdown
19,129 millionths, 3 trades, 0 rejected, same
action_log_sha256 7f9a9c9d4eb937941794de70ad0db58c84275bcc5946e6a3afb4fe2b6046cc0b
(the exit never fires on practice, so no decision changes; result_sha256
differs only because the bot files changed). A test was added proving the
bot does not re-buy within the cooldown even when the price rallies again
right after an exit (6 tests pass, `node --test test/bot.test.mjs`).

## Determinism

Two runs on the same candles give identical decisions: the bot has no
randomness, no clock, no network and no floating point in any decision
(all comparisons are BigInt). Verified with `test_determinism.sh`, which
feeds the practice candles to the bot twice and diffs the outputs.
