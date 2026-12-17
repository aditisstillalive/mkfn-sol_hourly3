// OrderPlanner: target weights to wire orders, under the harness's own decision-time rules
// (sim/bars/engine.ts, checked when the reply is taken, at the latest close):
//   - a buy needs notional <= the cash left after this reply's earlier buys (a sell's proceeds never
//     fund a buy of the same reply), >= fees.min_notional_quote_units, and
//     held value + this reply's buys of the symbol <= max_weight_bps x equity;
//   - a sell needs qty <= the held qty, and a partial sell >= min notional in value;
//   - at most caps.max_orders_per_bar orders, past which every order is rejected.
// So the planner sizes every order to pass those checks as written, trades a symbol only when its
// target moved past the rebalance band (fees and impact make small trims a pure loss; the band is
// relative to the position, so it scales with the slice, and risk-cutting sells skip it), sends
// sells before buys, and caps each fill's distance from the close (max_slippage_bps) wide on
// sells and entries, so neither an exit nor the opening is refused when it matters.

import { BPS, type BarsState, type OrderInput } from '../vendor/makefun-bars.ts';
import type { StrategyConfig } from './config.ts';

export interface PlanOptions {
  /** Pieces per buy (the opening split), 1 for an ordinary rebalance. */
  split: number;
  /** The allocator is cutting risk (market off or ramped, drawdown guard on): sells skip the band. */
  reducing: boolean;
}

/** The band a symbol's target must move past: min(bandBps of equity, bandRelative x max(target, held)). */
export function bandFor(equity: bigint, target: bigint, held: bigint, cfg: StrategyConfig): bigint {
  const absolute = (equity * BigInt(cfg.bandBps)) / BPS;
  const base = target > held ? target : held;
  const relative = (base * BigInt(Math.round(cfg.bandRelative * 10_000))) / BPS;
  return absolute < relative ? absolute : relative;
}

interface Leg {
  symbol: string;
  /** Target minus held value, quote units: > 0 buys, < 0 sells. */
  delta: bigint;
  target: bigint;
  held: bigint;
  qty: bigint;
}

/** Weight (a share of equity) to quote units of the given equity, truncated through basis points x 100. */
export function weightToQuote(weight: number, equity: bigint): bigint {
  const microBps = BigInt(Math.max(0, Math.floor(weight * 1_000_000)));
  return (equity * microBps) / 1_000_000n;
}

export function planOrders(state: BarsState, weights: ReadonlyMap<string, number>, cfg: StrategyConfig, opt: PlanOptions): OrderInput[] {
  const { caps, fees } = state.hello;
  const equity = state.equity;
  const minNotional = BigInt(fees.min_notional_quote_units);
  const capQuote = (BigInt(caps.max_weight_bps) * equity) / BPS;

  const legs: Leg[] = [];
  for (const s of state.hello.symbols) {
    const symbol = s.symbol;
    if (state.close(symbol) === null) continue;
    const qty = state.positions.get(symbol)?.qty ?? 0n;
    const held = state.value(symbol, qty);
    const target = weightToQuote(weights.get(symbol) ?? 0, equity);
    const delta = target - held;
    const exiting = target === 0n && qty > 0n;
    const entering = held === 0n && target >= minNotional;
    // While risk is being cut a sell only needs to clear the minimum notional, not the band.
    const band = opt.reducing && delta < 0n ? minNotional : bandFor(equity, target, held, cfg);
    if (!exiting && !entering && (delta < 0n ? -delta : delta) <= band) continue;
    legs.push({ symbol, delta, target, held, qty });
  }

  const orders: OrderInput[] = [];
  const limit = caps.max_orders_per_bar;

  // Sells first, largest first: they cut risk and free cash for the next bar's buys.
  const sells = legs.filter((l) => l.delta < 0n).sort((a, b) => (a.delta < b.delta ? -1 : a.delta > b.delta ? 1 : a.symbol < b.symbol ? -1 : 1));
  for (const l of sells) {
    if (orders.length >= limit) break;
    let qty: bigint;
    if (l.target === 0n) qty = l.qty;
    else {
      qty = (l.qty * -l.delta) / l.held;
      if (qty > l.qty) qty = l.qty;
      if (state.value(l.symbol, qty) < minNotional && qty !== l.qty) continue;
    }
    if (qty <= 0n) continue;
    orders.push({ side: 'sell', symbol: l.symbol, qty, max_slippage_bps: cfg.sellSlippageBps });
  }

  // Buys, largest gap first, each cut to the cash left and the weight cap's room.
  let cashLeft = state.cash;
  const buys = legs.filter((l) => l.delta > 0n).sort((a, b) => (a.delta > b.delta ? -1 : a.delta < b.delta ? 1 : a.symbol < b.symbol ? -1 : 1));
  for (const l of buys) {
    const room = capQuote - l.held;
    let amount = l.delta;
    if (amount > room) amount = room;
    if (amount > cashLeft) amount = cashLeft;
    if (amount < minNotional) continue;
    // An entry (from zero: the opening or a re-entry) takes the wide price protection.
    const maxSlip = l.held === 0n ? cfg.entrySlippageBps : cfg.buySlippageBps;
    const pieces = BigInt(Math.max(1, opt.split));
    const piece = amount / pieces;
    if (piece < minNotional || orders.length + Number(pieces) > limit) {
      if (orders.length >= limit) break;
      orders.push({ side: 'buy', symbol: l.symbol, notional_quote_units: amount, max_slippage_bps: maxSlip });
    } else {
      // The last piece takes the remainder, so the pieces add up to the amount exactly.
      for (let i = 0n; i < pieces; i++) {
        const n = i === pieces - 1n ? amount - piece * (pieces - 1n) : piece;
        orders.push({ side: 'buy', symbol: l.symbol, notional_quote_units: n, max_slippage_bps: maxSlip });
      }
    }
    cashLeft -= amount;
  }
  return orders;
}
