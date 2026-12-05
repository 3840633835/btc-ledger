#!/bin/sh
# Determinism check: feed the practice window to the bot twice (via the kit
# harness's BTC-quoted replay is what grade-local does; here we do a direct
# double run over a synthetic feed and diff the full decision logs).
# Usage: ./test_determinism.sh
set -e
cd "$(dirname "$0")"
node --input-type=module -e "
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const feed = [];
let eth = 28000000000000n, sol = 1200000000n, ray = 22000000n;
const T0 = 1796084100000, STEP = 900000;
for (let i = 0; i < 288; i++) {
  const t = T0 + i * STEP;
  if (i >= 150) { eth = eth * 1005n / 1000n; sol = sol * 1005n / 1000n; ray = ray * 1005n / 1000n; }
  if (i >= 230) { eth = eth * 995n / 1000n; sol = sol * 995n / 1000n; ray = ray * 995n / 1000n; }
  for (const [a, p] of [['ETH', eth], ['SOL', sol], ['RAY', ray]])
    feed.push(JSON.stringify({ asset: a, t, open: String(p), high: String(p), low: String(p), close: String(p), volume: '0' }));
}
const input = feed.join('\n') + '\n';
const r1 = spawnSync('node', ['main.ts'], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const r2 = spawnSync('node', ['main.ts'], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (r1.status !== 0 || r2.status !== 0) { console.error('bot exited non-zero', r1.status, r2.status, r1.stderr, r2.stderr); process.exit(1); }
if (r1.stdout !== r2.stdout) { console.error('NON-DETERMINISTIC: two runs differ'); process.exit(1); }
const n = r1.stdout.trim().split('\n').length;
const buys = (r1.stdout.match(/\"buy\"/g) || []).length;
const sells = (r1.stdout.match(/\"sell\"/g) || []).length;
console.log('determinism OK: ' + n + ' answers, ' + buys + ' buys, ' + sells + ' sells, two runs identical');
"
