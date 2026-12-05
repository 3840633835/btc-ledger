// Tests for the btc-ledger bot: protocol shape, ledger accounting, and the
// confirmed-breakout behaviour. Run with: node --test test/bot.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = join(dir, 'main.ts');

function runBot(lines) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [MAIN], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
    child.stdin.end(lines.join('\n') + (lines.length ? '\n' : ''));
  });
}

const line = (asset, t, close) =>
  JSON.stringify({ asset, t, open: String(close), high: String(close), low: String(close), close: String(close), volume: '0' });

const T0 = 1796084100000; // first practice close
const STEP = 15 * 60_000;

// Flat prices, then a rally: 60 flat steps, then +0.5% per step for 30 steps.
function rallyFeed() {
  const lines = [];
  let eth = 28_000_000_000_000n; // 0.028 BTC per ETH, in pBTC
  let sol = 1_200_000_000n;
  let ray = 22_000_000n;
  for (let i = 0; i < 90; i++) {
    const t = T0 + i * STEP;
    if (i >= 60) {
      eth = (eth * 1005n) / 1000n;
      sol = (sol * 1005n) / 1000n;
      ray = (ray * 1005n) / 1000n;
    }
    lines.push(line('ETH', t, eth), line('SOL', t, sol), line('RAY', t, ray));
  }
  return lines;
}

test('answers one valid JSON line per input line, holds on flat prices', async () => {
  const lines = [];
  for (let i = 0; i < 10; i++) {
    const t = T0 + i * STEP;
    lines.push(line('ETH', t, 28_000_000_000_000n), line('SOL', t, 1_200_000_000n), line('RAY', t, 22_000_000n));
  }
  const { code, out, err } = await runBot(lines);
  assert.equal(code, 0);
  assert.equal(err, '');
  const answers = out.trim().split('\n');
  assert.equal(answers.length, lines.length);
  for (const a of answers) {
    const d = JSON.parse(a);
    assert.equal(d.action, 'hold');
  }
});

test('buys on a confirmed rally and the buys are valid (pct 20..100)', async () => {
  const { code, out, err } = await runBot(rallyFeed());
  assert.equal(code, 0);
  assert.equal(err, '');
  const answers = out.trim().split('\n').map((l) => JSON.parse(l));
  const buys = answers.filter((d) => d.action === 'buy');
  assert.ok(buys.length >= 3, `expected >=3 buys, got ${buys.length}`);
  for (const b of buys) {
    assert.ok(Number.isInteger(b.pct) && b.pct >= 20 && b.pct <= 100, `bad pct ${b.pct}`);
  }
  // The ETH buy is 50% of holdings.
  assert.ok(buys.some((b) => b.pct === 50), 'expected a 50% ETH buy');
});

test('malformed lines are answered with hold, one line each', async () => {
  const { code, out } = await runBot(['not json', '', '{"asset":"ETH"}', line('ETH', T0, 28_000_000_000_000n)]);
  assert.equal(code, 0);
  const answers = out.trim().split('\n');
  assert.equal(answers.length, 4);
  for (const a of answers) assert.equal(JSON.parse(a).action, 'hold');
});

test('exits on a confirmed trend break after a rally', async () => {
  const lines = rallyFeed();
  // Crash: -1% per step for 30 steps after the rally.
  let eth = 28_000_000_000_000n;
  let sol = 1_200_000_000n;
  let ray = 22_000_000n;
  // Recompute the rally-end prices by replaying the same growth.
  for (let i = 0; i < 30; i++) {
    eth = (eth * 1005n) / 1000n;
    sol = (sol * 1005n) / 1000n;
    ray = (ray * 1005n) / 1000n;
  }
  for (let i = 90; i < 120; i++) {
    const t = T0 + i * STEP;
    eth = (eth * 99n) / 100n;
    sol = (sol * 99n) / 100n;
    ray = (ray * 99n) / 100n;
    lines.push(line('ETH', t, eth), line('SOL', t, sol), line('RAY', t, ray));
  }
  const { code, out, err } = await runBot(lines);
  assert.equal(code, 0);
  assert.equal(err, '');
  const answers = out.trim().split('\n').map((l) => JSON.parse(l));
  const sells = answers.filter((d) => d.action === 'sell');
  assert.ok(sells.length >= 1, `expected >=1 sell after the crash, got ${sells.length}`);
  for (const s of sells) assert.equal(s.pct, 100);
});

test('does not re-enter within 96 closes after an exit, even on a fresh rally', async () => {
  const lines = rallyFeed();
  let eth = 28_000_000_000_000n;
  let sol = 1_200_000_000n;
  let ray = 22_000_000n;
  for (let i = 0; i < 30; i++) {
    eth = (eth * 1005n) / 1000n;
    sol = (sol * 1005n) / 1000n;
    ray = (ray * 1005n) / 1000n;
  }
  // Crash 30 steps, then rally again for 30 steps (well inside the 96-close cooldown).
  for (let i = 90; i < 120; i++) {
    const t = T0 + i * STEP;
    eth = (eth * 99n) / 100n;
    sol = (sol * 99n) / 100n;
    ray = (ray * 99n) / 100n;
    lines.push(line('ETH', t, eth), line('SOL', t, sol), line('RAY', t, ray));
  }
  for (let i = 120; i < 150; i++) {
    const t = T0 + i * STEP;
    eth = (eth * 1005n) / 1000n;
    sol = (sol * 1005n) / 1000n;
    ray = (ray * 1005n) / 1000n;
    lines.push(line('ETH', t, eth), line('SOL', t, sol), line('RAY', t, ray));
  }
  const { code, out, err } = await runBot(lines);
  assert.equal(code, 0);
  assert.equal(err, '');
  const answers = out.trim().split('\n').map((l) => JSON.parse(l));
  // Find the first sell; no buy may follow it within this feed (30 crash +
  // 30 rally steps after the exit is far short of the 96-close cooldown).
  const firstSell = answers.findIndex((d) => d.action === 'sell');
  assert.ok(firstSell >= 0, 'expected a sell after the crash');
  const buysAfterSell = answers.slice(firstSell + 1).filter((d) => d.action === 'buy');
  assert.equal(buysAfterSell.length, 0, `expected no re-entry inside the cooldown, got ${buysAfterSell.length} buys`);
});

test('repo files required by the competition exist', () => {
  for (const f of ['main.ts', 'STRATEGY.md', 'README.md', 'LICENSE', 'METHODOLOGY.md']) {
    assert.ok(readFileSync(join(dir, f), 'utf8').length > 0, `${f} is missing or empty`);
  }
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');
  assert.ok(readme.includes('make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg'));
  assert.ok(readme.includes('ref=brisk-lark-63-4025'));
});
