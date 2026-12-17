// LocalReplay: a research replay of agent-fun/bars-replay/v1 over any Tape, written from the
// protocol header's market model (sdk/makefun-bars.ts, "Market model") and the engine notes in the
// kit's RULES/harness, so windows the kit's grader cannot run (cuts, mirrors, reversals) can be
// scored with the same costs:
//   - orders decided on batch k fill at bar k + 1's open; the last batch's orders are refused;
//   - buy:  spend = notional * (1e4 - fee) / 1e4, price = open * (1e4 + slip) * M(spend) / 1e4;
//     sell: price = open * (1e4 - slip) / (1e4 * M(value at open)), proceeds = gross * (1e4 - fee) / 1e4;
//     M(a) = 1 + a/D1 (+ a/D2), the bar's open depth per hop; fills of one symbol at one open move
//     the pool, so a piece pays what the cumulative trade's margin costs;
//   - decision-time checks (cash, min notional, weight cap at the latest close, position) and the
//     fill-time max_slippage check against the decision's close;
//   - every position flattened at the end at its latest close against that close's depth.
// It drives the real strategy object through the SDK's own BarsState, so the code under test is the
// code main.ts ships. tools/check-replay.ts pins it to the kit grader's number on the dev window.

import { BPS, BarsState, type Account, type Batch, type Bar, type Fill, type Hello, type OrderInput } from '../vendor/makefun-bars.ts';
import type { Tape } from './tape.ts';

export interface DecideFn {
  (state: BarsState, fills: readonly Fill[]): OrderInput[];
}

export interface ReplayResult {
  label: string;
  netPnl: bigint;
  equity: bigint[];
  maxDrawdown: number;
  trades: number;
  rejected: number;
  fees: bigint;
  exposure: number;
}

const CAPITAL = 10_000_000_000n;

export function makeHello(tape: Tape): Hello {
  return {
    type: 'hello',
    protocol: 'agent-fun/bars-replay/v1',
    seed: '1',
    symbols: tape.symbols,
    capital: { quote: 'USDC', quote_scale: 6, quote_units: CAPITAL.toString() },
    bar_interval: '1h',
    first_close_ms: tape.times[0]!,
    caps: { max_open_positions: 10, max_orders_per_bar: 16, max_weight_bps: 2500, shorts: false, leverage: false },
    fees: { fee_bps: 10, slippage_bps: 5, min_notional_quote_units: '1000000' },
    latency_bars: 1,
  };
}

interface Pending { order: OrderInput & { client_id: string }; close: bigint; seq: number }

export function replay(tape: Tape, decide: DecideFn, feeBps = 10): ReplayResult {
  const hello = makeHello(tape);
  hello.fees.fee_bps = feeBps;
  const fee = BigInt(feeBps);
  const slip = BigInt(hello.fees.slippage_bps);
  const minNotional = BigInt(hello.fees.min_notional_quote_units);
  const scales = new Map(tape.symbols.map((s) => [s.symbol, s]));
  const q10 = 10n ** BigInt(hello.capital.quote_scale);
  const state = new BarsState(hello);

  let cash = CAPITAL;
  const qty = new Map<string, bigint>();
  const cost = new Map<string, bigint>();
  const latest = new Map<string, Bar>();
  const equity: bigint[] = [CAPITAL];
  let pending: Pending[] = [];
  let trades = 0;
  let rejected = 0;
  let fees = 0n;
  let exposureSum = 0;
  let nextId = 1;

  const value = (sym: string, q: bigint, price: bigint): bigint => {
    const s = scales.get(sym)!;
    return (q * price * q10) / 10n ** BigInt(s.qty_scale + s.price_scale);
  };
  const markEquity = (): bigint => {
    let e = cash;
    for (const [s, q] of qty) if (q > 0n) e += value(s, q, BigInt(latest.get(s)!.c));
    return e;
  };
  // Depth fraction M(a) = num / den with den = D1 D2 (or D1), num = den + a (D2 + D1).
  const impact = (depth: string[], a: bigint): [bigint, bigint] => {
    const d = depth.map(BigInt);
    const den = d.reduce((p, x) => p * x, 1n);
    const sumOthers = d.reduce((s, _x, i) => s + d.reduce((p, y, j) => (i === j ? p : p * y), 1n), 0n);
    return [den + a * sumOthers, den];
  };

  for (let k = 0; k < tape.bars.length; k++) {
    const hour = tape.bars[k]!;
    const byS = new Map(hour.map((b) => [b.symbol, b]));
    const fills: Fill[] = [];
    // Resolve the orders decided on the previous batch at this bar's open.
    const flowBuy = new Map<string, bigint>();
    const flowSell = new Map<string, bigint>();
    for (const p of pending) {
      const o = p.order;
      const bar = byS.get(o.symbol);
      const s = scales.get(o.symbol)!;
      const scale = 10n ** BigInt(s.qty_scale + s.price_scale);
      const base = { client_id: o.client_id, symbol: o.symbol, side: o.side, decided_bar: tape.times[p.seq]!, fill_bar: tape.times[k]!, price: '0', qty: '0', notional_quote_units: '0', fee_quote_units: '0' } as const;
      if (bar === undefined) { rejected++; fills.push({ ...base, status: 'rejected', reason: 'no_bar' }); continue; }
      const open = BigInt(bar.o);
      if (o.side === 'buy') {
        const notional = BigInt(o.notional_quote_units);
        const spend = (notional * (BPS - fee)) / BPS;
        const c0 = flowBuy.get(o.symbol) ?? 0n;
        const qtyOf = (a: bigint): bigint => {
          if (a === 0n) return 0n;
          const [num, den] = impact(bar.o_depth, a);
          return (a * scale * BPS * den) / (q10 * open * (BPS + slip) * num);
        };
        const got = qtyOf(c0 + spend) - qtyOf(c0);
        const [num, den] = impact(bar.o_depth, c0 + spend);
        const price = (open * (BPS + slip) * num) / (BPS * den);
        if (price * BPS > p.close * (BPS + BigInt(o.max_slippage_bps)) || got <= 0n) { rejected++; fills.push({ ...base, status: 'rejected', reason: 'max_slippage' }); continue; }
        flowBuy.set(o.symbol, c0 + spend);
        cash -= notional;
        fees += notional - spend;
        qty.set(o.symbol, (qty.get(o.symbol) ?? 0n) + got);
        cost.set(o.symbol, (cost.get(o.symbol) ?? 0n) + notional);
        trades++;
        fills.push({ ...base, status: 'filled', reason: null, price: price.toString(), qty: got.toString(), notional_quote_units: notional.toString(), fee_quote_units: (notional - spend).toString() });
      } else {
        const q = BigInt(o.qty);
        const held = qty.get(o.symbol) ?? 0n;
        const take = q > held ? held : q;
        const v0 = flowSell.get(o.symbol) ?? 0n;
        const gross = (vq: bigint): bigint => {
          if (vq === 0n) return 0n;
          const [num, den] = impact(bar.o_depth, vq);
          return (vq * (BPS - slip) * den) / (BPS * num);
        };
        const va = value(o.symbol, take, open);
        const g = gross(v0 + va) - gross(v0);
        const [num, den] = impact(bar.o_depth, v0 + va);
        const price = (open * (BPS - slip) * den) / (BPS * num);
        if (price * BPS < p.close * (BPS - BigInt(o.max_slippage_bps)) || take <= 0n) { rejected++; fills.push({ ...base, status: 'rejected', reason: 'max_slippage' }); continue; }
        flowSell.set(o.symbol, v0 + va);
        const proceeds = (g * (BPS - fee)) / BPS;
        cash += proceeds;
        fees += g - proceeds;
        const left = held - take;
        cost.set(o.symbol, held === 0n ? 0n : ((cost.get(o.symbol) ?? 0n) * left) / held);
        qty.set(o.symbol, left);
        trades++;
        fills.push({ ...base, status: 'filled', reason: null, price: price.toString(), qty: take.toString(), notional_quote_units: g.toString(), fee_quote_units: (g - proceeds).toString() });
      }
    }
    pending = [];
    for (const b of hour) latest.set(b.symbol, b);

    const eq = markEquity();
    equity.push(eq);
    if (eq > 0n) exposureSum += Number(eq - cash) / Number(eq);
    const account: Account = {
      cash_quote_units: cash.toString(),
      positions: [...qty].filter(([, q]) => q > 0n).map(([symbol, q]) => ({ symbol, qty: q.toString(), cost_quote_units: (cost.get(symbol) ?? 0n).toString() })),
      equity_quote_units: eq.toString(),
    };
    const batch: Batch = { type: 'batch', seq: k, t: tape.times[k]!, bars: hour, fills, account };
    state.applyBatch(batch);
    const orders = state.toOrders(decide(state, fills));
    state.recordOrders(orders);
    if (k === tape.bars.length - 1) { rejected += orders.length; break; }

    // Decision-time checks, as the engine takes the reply.
    let buys = 0n;
    const bought = new Map<string, bigint>();
    const sold = new Map<string, bigint>();
    for (const o of orders) {
      const sym = o.symbol;
      const bar = latest.get(sym);
      if (bar === undefined) { rejected++; continue; }
      const close = BigInt(bar.c);
      if (o.side === 'buy') {
        const amount = BigInt(o.notional_quote_units);
        const held = value(sym, qty.get(sym) ?? 0n, close);
        const b = bought.get(sym) ?? 0n;
        if (amount < minNotional || amount > cash - buys || (held + b + amount) * BPS > BigInt(hello.caps.max_weight_bps) * eq) { rejected++; continue; }
        buys += amount;
        bought.set(sym, b + amount);
      } else {
        const amount = BigInt(o.qty);
        const avail = (qty.get(sym) ?? 0n) - (sold.get(sym) ?? 0n);
        if (amount > avail || (amount !== avail && value(sym, amount, close) < minNotional)) { rejected++; continue; }
        sold.set(sym, (sold.get(sym) ?? 0n) + amount);
      }
      pending.push({ order: { ...o, client_id: `r${nextId++}` } as OrderInput & { client_id: string }, close, seq: k });
    }
  }

  // Flatten at each latest close against that close's depth.
  for (const [sym, q] of qty) {
    if (q <= 0n) continue;
    const bar = latest.get(sym)!;
    const close = BigInt(bar.c);
    const v = value(sym, q, close);
    const [num, den] = impact(bar.c_depth, v);
    const g = (v * (BPS - slip) * den) / (BPS * num);
    const proceeds = (g * (BPS - fee)) / BPS;
    cash += proceeds;
    fees += g - proceeds;
  }
  equity.push(cash);

  let peak = 0n;
  let mdd = 0;
  for (const e of equity) {
    if (e > peak) peak = e;
    const dd = peak > 0n ? Number(peak - e) / Number(peak) : 0;
    if (dd > mdd) mdd = dd;
  }
  return { label: tape.label, netPnl: cash - CAPITAL, equity, maxDrawdown: mdd, trades, rejected, fees, exposure: exposureSum / tape.bars.length };
}

/** The house baseline, re-stated for the research replay: equal slices of every priced symbol on batch 0, then hold. */
export function buyAndHold(): DecideFn {
  let done = false;
  return (state) => {
    if (done) return [];
    const priced = state.hello.symbols.map((s) => s.symbol).filter((s) => state.close(s) !== null);
    if (priced.length === 0) return [];
    done = true;
    const n = BigInt(Math.min(priced.length, state.hello.caps.max_open_positions, state.hello.caps.max_orders_per_bar));
    const even = state.cash / n;
    const byWeight = (BigInt(state.hello.caps.max_weight_bps) * state.equity) / BPS;
    const slice = even < byWeight ? even : byWeight;
    return priced.slice(0, Number(n)).map((symbol) => ({ side: 'buy' as const, symbol, notional_quote_units: slice, max_slippage_bps: 10_000 }));
  };
}
