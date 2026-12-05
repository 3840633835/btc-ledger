// BTC Ledger bot: confirmed-breakout trend follower with a two-condition exit.
//
// Idea (see STRATEGY.md for the full reasoning): the score is final BTC x
// (1 - worst drawdown), so a bot that rides a real alt/BTC rally but refuses
// to sit through a real downtrend beats both buy-and-hold (which eats the
// whole drawdown) and per-candle momentum (which churns itself to death on
// 0.3% fees). The bot therefore:
//
//   - stays in BTC until a rally is CONFIRMED: the asset's close is above
//     its 48-candle (12h) average, its 24-candle (6h) return is over +2%,
//     AND at least one other asset's 24-candle return is also over +2%
//     (breadth: a lone noisy spike is not a rally);
//   - then buys once per asset (ETH 50%, SOL 25%, RAY 25% of total holdings
//     -- the steadiest pair gets the biggest weight) and holds;
//   - exits an asset only when BOTH its close falls under its 48-candle
//     average AND its 48-candle return has turned negative (a real trend
//     break, not a one-candle wobble), selling the whole position, and then
//     waits 96 closes (24h) before re-entering that asset: a signal still
//     there a day later is a new rally, one flashing within hours of the
//     exit is usually the same noise that stopped the bot out;
//   - otherwise holds, forever if needed. No stops, no profit-taking, no
//     rebalancing: on 15-minute candles every extra trade pays 0.3% plus a
//     one-step fill lag, and the practice data shows all of those variants
//     lose to simply holding a confirmed rally.
//
// The bot keeps its own exact copy of the ledger (BigInt pBTC, the same
// floors the rules use), so every order it sends is one the replay will
// accept: buys are capped by the BTC actually left after pending buys, and
// a buy/sell is never sent while one for the same asset is still waiting to
// fill. Nothing is random, nothing reads the clock: the same candles always
// give the same decisions.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per candle, exactly
// one JSON line out per candle, nothing else on either stream. A line in:
//   {"asset":"ETH","t":<close ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
// Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
// A line out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// with N a whole number from 20 to 100. Anything else counts as a hold.
//
// Fills: an order decided on a line fills at the open of that asset's next
// candle (next step, t + 15 minutes), less the 0.3% fee. An order whose
// asset has no candle at the next step is rejected, as is an order on the
// last step. The bot settles a pending order when the asset's next line
// arrives: if that line closes exactly one step after the order's line it
// filled at this line's open, otherwise it was rejected and nothing changed.

const STEP_MS = 15 * 60_000;
const START_PBTC = 1_000_000_000_000n; // 1 BTC in pBTC
const SCALE = 1_000_000_000_000n; // 10^12, pBTC per BTC / units per whole unit
const FEE_NUM = 9_970n; // keep 99.7% after the 0.3% fee
const FEE_DEN = 10_000n;

const SMA_N = 48; // 12 hours of 15-minute candles
const RET_ENTRY_N = 24; // 6 hours, for the entry return
const RET_EXIT_N = 48; // 12 hours, for the exit return
const REENTRY_COOLDOWN = 96; // 24 hours: after an exit, wait this many closes before re-entering the same asset
const RET_ENTRY_MIN_NUM = 2n; // entry needs a return over +2% ...
const RET_ENTRY_MIN_DEN = 100n; // ... i.e. close24ago * 102 < lastClose * 100
const WEIGHTS: Record<string, number> = { ETH: 50, SOL: 25, RAY: 25 };
const HOLD = '{"action":"hold"}\n';

/** One asset's state: its close history, its position, its pending order. */
interface AssetState {
  closes: bigint[]; // closes seen so far, oldest first (this line's close not yet appended)
  lastClose: bigint | null; // latest close seen (previous step's, until this line)
  qty: bigint; // position held, in 10^-12 units
  pending: { side: 'buy' | 'sell'; spendOrQty: bigint; t: number } | null;
  lastExitCloses: number; // closes.length when this asset was last exited (-1: never)
}

const assets = new Map<string, AssetState>();
let btc = START_PBTC; // BTC balance in pBTC
let pendingBuySpend = 0n; // pBTC committed to buys waiting to fill

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], lastClose: null, qty: 0n, pending: null, lastExitCloses: -1 };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E in pBTC, valuing every position at its latest close. */
function totalHoldings(currentAsset: string, currentClose: bigint): bigint {
  let e = btc;
  for (const [name, s] of assets) {
    const price = name === currentAsset ? currentClose : s.lastClose;
    if (s.qty > 0n && price !== null) e += (s.qty * price) / SCALE;
  }
  return e;
}

/** Mean of the last n closes before this line (null when fewer than n seen). */
function sma(s: AssetState, n: number): bigint | null {
  if (s.closes.length < n) return null;
  let sum = 0n;
  for (let i = s.closes.length - n; i < s.closes.length; i++) sum += s.closes[i];
  return sum / BigInt(n);
}

/**
 * Return over n steps ending at the previous close, as a comparison instead
 * of a float: true when lastClose / closeNAgo - 1 is over the +2% entry bar
 * (strictly greater), false when it is not, null when not enough history.
 * lastClose is closes[len-1]; closeNAgo is closes[len-1-n].
 */
function returnOverMin(s: AssetState, n: number): boolean | null {
  if (s.closes.length <= n) return null;
  const last = s.closes[s.closes.length - 1];
  const ago = s.closes[s.closes.length - 1 - n];
  // last / ago > 102 / 100  <=>  last * 100 > ago * 102
  return last * 100n > ago * (100n + RET_ENTRY_MIN_NUM);
}

/** True when the n-step return ending at the previous close is negative. */
function returnNegative(s: AssetState, n: number): boolean | null {
  if (s.closes.length <= n) return null;
  return s.closes[s.closes.length - 1] < s.closes[s.closes.length - 1 - n];
}

/** Settle this asset's pending order against the line that just arrived. */
function settle(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  if (p === null) return;
  s.pending = null;
  if (t !== p.t + STEP_MS) return; // no candle at the next step: rejected
  if (p.side === 'buy') {
    pendingBuySpend -= p.spendOrQty;
    const qty = ((p.spendOrQty * FEE_NUM) / FEE_DEN) * SCALE / open;
    if (qty > 0n) {
      s.qty += qty;
      btc -= p.spendOrQty;
    }
    // A buy whose quantity floors to 0 is rejected at the fill: no BTC moves.
  } else {
    const qty = p.spendOrQty <= s.qty ? p.spendOrQty : s.qty;
    if (qty > 0n) {
      const proceeds = ((qty * open) / SCALE) * FEE_NUM / FEE_DEN;
      s.qty -= qty;
      btc += proceeds;
    }
  }
}

function decide(line: string): string {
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
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  const openPrice = BigInt(open);
  const closePrice = BigInt(close);
  if (openPrice <= 0n || closePrice <= 0n) return HOLD;

  const s = stateFor(asset);
  settle(s, tNum, openPrice);

  // Indicators use only closes BEFORE this line; this line's close joins
  // the history after the decision, exactly as the backtest does.
  const avg = sma(s, SMA_N);
  const entryRet = returnOverMin(s, RET_ENTRY_N);
  const exitRetNeg = returnNegative(s, RET_EXIT_N);

  let out = HOLD;
  if (s.pending === null) {
    const weight = WEIGHTS[asset] ?? 0;
    if (s.qty > 0n) {
      // Holding: exit only on a confirmed trend break (both conditions).
      if (avg !== null && exitRetNeg !== null && closePrice < avg && exitRetNeg) {
        out = '{"action":"sell","pct":100}\n';
        const e = totalHoldings(asset, closePrice);
        const qty = ((e * SCALE) / closePrice);
        s.pending = { side: 'sell', spendOrQty: qty, t: tNum };
        // Start the re-entry cooldown now: a signal that is still there a
        // day later is a new rally; one flashing within hours of the exit
        // is usually the same noise that stopped the bot out.
        s.lastExitCloses = s.closes.length;
      }
    } else if (
      weight > 0 &&
      avg !== null &&
      entryRet === true &&
      (s.lastExitCloses < 0 || s.closes.length - s.lastExitCloses >= REENTRY_COOLDOWN)
    ) {
      // Not holding: enter only on a confirmed rally (price above its
      // 12h average, 6h return over +2%, and breadth: another asset's
      // 6h return is over +2% too).
      let breadth = false;
      for (const [name, other] of assets) {
        if (name === asset) continue;
        if (returnOverMin(other, RET_ENTRY_N) === true) {
          breadth = true;
          break;
        }
      }
      if (breadth) {
        const e = totalHoldings(asset, closePrice);
        // Cap the spend by the BTC actually left after pending buys, so
        // the replay can never reject it for insufficient funds.
        const avail = btc - pendingBuySpend;
        let pct = weight;
        if (e > 0n && avail >= 0n) {
          const affordable = Number((avail * 100n) / e); // floor, whole percent
          if (affordable < pct) pct = affordable;
        } else {
          pct = 0;
        }
        if (pct >= 20) {
          const spend = (e * BigInt(pct)) / 100n;
          if (spend > 0n) {
            out = `{"action":"buy","pct":${pct}}\n`;
            s.pending = { side: 'buy', spendOrQty: spend, t: tNum };
            pendingBuySpend += spend;
          }
        }
      }
    }
  }

  s.closes.push(closePrice);
  s.lastClose = closePrice;
  return out;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r"
 * stays inside its line (the replay never sends one), an empty line is a
 * line, and a last line with no newline is yielded too. Each is answered
 * before the next is read on.
 */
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
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep.
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
