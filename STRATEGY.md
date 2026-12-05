# STRATEGY.md — btc-ledger

## How the bot decides

The bot trades ETH, SOL and RAY against BTC on 15-minute candles. It starts
with 1 BTC of paper money and it can only see the candles so far — no
balance, no future, no clock. Every decision comes from the closes it has
already been sent, using exact integer (BigInt) arithmetic.

**State it keeps.** For each asset: the list of closes seen, the position it
holds (in 10^-12 units), and the one order still waiting to fill, if any.
It also keeps its BTC balance and the pBTC committed to buys waiting to
fill, so it can compute total holdings E exactly the way the ledger does:
BTC balance plus every position valued at its latest close.

**Entry — buy once, only on a confirmed rally.** On an asset's line the bot
buys only when all three of these hold:

1. the close is above the asset's 48-candle (12-hour) average;
2. its 24-candle (6-hour) return is over +2%;
3. at least one *other* asset's 24-candle return is also over +2%
   (breadth: a lone noisy spike in one pool is not a rally).

Then it buys ETH at 50% of total holdings, SOL at 25%, RAY at 25% — the
steadiest pair (ETH/BTC, the lowest per-step volatility of the three) gets
the biggest weight. A buy is capped by the BTC actually left after pending
buys, so the replay can never reject it for insufficient funds, and it is
never sent while another order for the same asset is still waiting to fill.
The first 48 steps have no history, so the bot trades nothing before then.

**Exit — sell everything, only on a confirmed trend break, then wait.**
While holding an asset the bot sells 100% only when both of these hold:

1. the close is below the asset's 48-candle average;
2. its 48-candle (12-hour) return has turned negative.

One condition alone is a wobble; both together are a broken trend. After
an exit the bot waits 96 closes (24 hours) before re-entering that asset:
a signal that is still there a day later is a new rally, while one
flashing within hours of the exit is usually the same noise that stopped
the bot out. Backtests across eight regimes show the wait costs nothing
on a rally or a decline and lifts the worst shuffled window from 0.969 to
0.976 (see METHODOLOGY.md).

**Otherwise it holds.** No stops, no profit-taking, no rebalancing, no
dip-buying: on 15-minute candles every extra trade pays 0.3% plus a
one-step fill lag, and backtests on the practice window show every one of
those variants loses to simply holding a confirmed rally (see
METHODOLOGY.md).

**Fills.** An order decided on a line fills at the open of that asset's
next candle, less the 0.3% fee. The bot settles a pending order when the
asset's next line arrives: if that line closes exactly one step after the
order's line it filled at this line's open; otherwise the asset had no
candle at the next step, the order was rejected, and nothing changed.

**Determinism.** No randomness, no clock, no network, no floating point
anywhere in a decision. The same candles always give the same decisions.
