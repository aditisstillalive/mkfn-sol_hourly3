// Invariants the score depends on:  node --test tests/
//   - the opening reply alone meets the guardrail's trade count (min_trades 8);
//   - every order the planner writes passes the harness's decision-time checks as written;
//   - the allocator never passes the weight cap and keeps the kept book's gross;
//   - the bot is a pure function of its input (the grader runs it twice and compares the logs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BarsState, type Batch } from '../vendor/makefun-bars.ts';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { waterFill } from '../src/allocator.ts';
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
    const r = replay(tape, (s) => {
      const o = st.decide(s);
      lastOrders = o.length;
      return o;
    });
    // Only the last batch's orders may be refused (after_end, by design).
    assert.equal(r.rejected, lastOrders, `${tape.label}: ${r.rejected} refused`);
    assert.ok(r.trades >= 8, `${tape.label}: ${r.trades} trades`);
    assert.ok(r.maxDrawdown < 0.25, `${tape.label}: drawdown ${r.maxDrawdown}`);
  }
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
    return replay(tape, (s) => st.decide(s)).equity.join(',');
  };
  assert.equal(run(), run());
});
