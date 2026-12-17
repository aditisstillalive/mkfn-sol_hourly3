// Invariants the score depends on:  node --test tests/
//   - the opening reply alone meets the guardrail's trade count (min_trades 8);
//   - every order the planner writes passes the harness's decision-time checks as written;
//   - the allocator never passes the weight cap and keeps the kept book's gross;
//   - the bot is a pure function of its input (the grader runs it twice and compares the logs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BarsState, type Batch, type Fill } from '../vendor/makefun-bars.ts';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { allocate, waterFill } from '../src/allocator.ts';
import { DrawdownGuard } from '../src/risk.ts';
import { spreadVarianceFactor } from '../src/signals.ts';
import { RegimeTrendStrategy } from '../src/strategy.ts';
import { makeHello, replay } from '../tools/replay.ts';
import { cut, drift, loadDevTape } from '../tools/tape.ts';

const dev = loadDevTape();

test('the opening reply alone meets min_trades (8) and passes the decision-time checks', () => {
  const tape = cut(dev, 0, 72);
  const hello = makeHello(tape);
  const state = new BarsState(hello);
  const batch: Batch = { type: 'batch', seq: 0, t: tape.times[0]!, bars: tape.bars[0]!, fills: [], account: { cash_quote_units: hello.capital.quote_units, positions: [], equity_quote_units: hello.capital.quote_units } };
  state.applyBatch(batch);
  const orders = new RegimeTrendStrategy(DEFAULT_CONFIG).decide(state);
  assert.ok(orders.length >= 8, `opening orders ${orders.length}`);
  assert.ok(orders.length <= hello.caps.max_orders_per_bar);
  let spent = 0n;
  const bySymbol = new Map<string, bigint>();
  for (const o of orders) {
    assert.equal(o.side, 'buy');
    if (o.side !== 'buy') continue;
    const n = BigInt(o.notional_quote_units);
    assert.ok(n >= BigInt(hello.fees.min_notional_quote_units));
    spent += n;
    bySymbol.set(o.symbol, (bySymbol.get(o.symbol) ?? 0n) + n);
  }
  assert.ok(spent <= state.cash, 'buys fit the cash');
  for (const [s, n] of bySymbol) assert.ok(n * 10_000n <= BigInt(hello.caps.max_weight_bps) * state.equity, `${s} under the weight cap`);
});

test('whole windows (chop, crash, rally) meet the guardrails with no refused order', () => {
  for (const tape of [cut(dev, 0, 72), drift(cut(dev, 40, 72), -0.0025), drift(cut(dev, 64, 72), 0.0025)]) {
    const st = new RegimeTrendStrategy(DEFAULT_CONFIG);
    let lastOrders = 0;
    const r = replay(tape, (s, f) => {
      const o = st.decide(s, f);
      lastOrders = o.length;
      return o;
    });
    // Only the last batch's orders may be refused (after_end, by design).
    assert.equal(r.rejected, lastOrders, `${tape.label}: ${r.rejected} refused`);
    assert.ok(r.trades >= 8, `${tape.label}: ${r.trades} trades`);
    assert.ok(r.maxDrawdown < 0.25, `${tape.label}: drawdown ${r.maxDrawdown}`);
  }
});

test('a refused opening is split again: the split follows filled trades, not orders sent', () => {
  const tape = cut(dev, 0, 72);
  const hello = makeHello(tape);
  const state = new BarsState(hello);
  const cash = hello.capital.quote_units;
  const account = { cash_quote_units: cash, positions: [], equity_quote_units: cash };
  const st = new RegimeTrendStrategy(DEFAULT_CONFIG);
  state.applyBatch({ type: 'batch', seq: 0, t: tape.times[0]!, bars: tape.bars[0]!, fills: [], account });
  const first = st.decide(state, []);
  // Every opening buy refused at the open (a gap past max_slippage): nothing held, nothing filled.
  const refused: Fill[] = first.map((o, i) => ({ client_id: `o${i + 1}`, symbol: o.symbol, side: o.side, status: 'rejected', reason: 'max_slippage', decided_bar: tape.times[0]!, fill_bar: tape.times[1]!, price: '0', qty: '0', notional_quote_units: '0', fee_quote_units: '0' }));
  state.applyBatch({ type: 'batch', seq: 1, t: tape.times[1]!, bars: tape.bars[1]!, fills: refused, account });
  const retry = st.decide(state, refused);
  assert.ok(retry.length >= 8, `retry sends ${retry.length} orders`);
  assert.ok(retry.every((o) => o.side === 'buy' && o.max_slippage_bps === DEFAULT_CONFIG.entrySlippageBps), 'entries take the wide protection');
});

test('the allocator honours hello caps tighter than the config', () => {
  const read = { bars: 1, marketZ: 0, marketVol: 0.01, marketOn: true, basketLog: 0, assets: ['A', 'B', 'C', 'D'].map((symbol) => ({ symbol, z: 0, vol: 0.01, inTrend: true, bars: 1, lookbackRet: null })) };
  const a = allocate(read, ['A', 'B', 'C', 'D'], 1, DEFAULT_CONFIG, { max_weight_bps: 1500, max_open_positions: 3 });
  assert.equal([...a.weights.keys()].length, 3);
  for (const w of a.weights.values()) assert.ok(w <= 0.14 + 1e-12, `weight ${w}`);
});

test('the drawdown guard ramps without a cliff and latches flat at the hard line', () => {
  const g = new DrawdownGuard(DEFAULT_CONFIG);
  g.update(100);
  const justIn = g.update(100 * (1 - DEFAULT_CONFIG.softDrawdown - 0.001));
  assert.ok(justIn > 0.95, `scale just past soft ${justIn}`);
  assert.equal(g.update(100 * (1 - DEFAULT_CONFIG.hardDrawdown) - 0.01), 0);
  assert.equal(g.update(99), 0, 'stays flat after a bounce');
});

test('waterFill keeps the gross and the ceiling', () => {
  const w = waterFill([0.5, 0.1, 0.1, 0.1], 0.6, 0.24);
  assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 0.6) < 1e-12);
  assert.ok(w.every((x) => x <= 0.24 + 1e-12));
  assert.equal(w[0], 0.24);
});

test('the EMA spread variance factor is positive and grows with the span gap', () => {
  assert.ok(spreadVarianceFactor(6, 48) > spreadVarianceFactor(6, 24));
  assert.ok(spreadVarianceFactor(6, 24) > 0);
});

test('two runs give the same result (determinism)', () => {
  const tape = cut(dev, 16, 72);
  const run = (): string => {
    const st = new RegimeTrendStrategy(DEFAULT_CONFIG);
    return replay(tape, (s, f) => st.decide(s, f)).equity.join(',');
  };
  assert.equal(run(), run());
});
