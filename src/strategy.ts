// RegimeTrendStrategy: the bot's decision per hourly batch.
//
//   closes -> RegimeBook (market gate on the equal-weight basket, a trend gate per asset)
//   equity -> DrawdownGuard (exposure scale)
//   both   -> allocate (target weights; buy-and-hold's equal book when the trend is up)
//          -> planOrders (bigint orders the harness accepts as written)
//
// The window opens cold (no warm-up bars), so the first decision has one close per symbol and no
// trend to read: the strategy opens buy-and-hold's book, split into pieces until the guardrail's
// minimum trade count has filled, and lets the gates take risk off as the trend forms.
//
// `fills` must be passed each batch (main.ts does): the trade count comes from them.

import type { BarsState, Fill, OrderInput } from '../vendor/makefun-bars.ts';
import { allocate, type Allocation } from './allocator.ts';
import type { StrategyConfig } from './config.ts';
import { planOrders } from './execution.ts';
import { RegimeBook, type RegimeRead } from './regime.ts';
import { DrawdownGuard } from './risk.ts';

/** One decision as the research tools see it. */
export interface DecisionTrace {
  seq: number;
  read: RegimeRead;
  ddScale: number;
  drawdown: number;
  allocation: Allocation;
  orders: OrderInput[];
}

export class RegimeTrendStrategy {
  readonly #cfg: StrategyConfig;
  #book: RegimeBook | null = null;
  #guard: DrawdownGuard;
  #lastBarT = new Map<string, number>();
  /** The bot's own filled orders so far (the guardrail's trade count; flatten closes never reach the bot). */
  #filled = 0;
  onTrace: ((t: DecisionTrace) => void) | null = null;

  constructor(cfg: StrategyConfig) {
    this.#cfg = cfg;
    this.#guard = new DrawdownGuard(cfg);
  }

  /** The orders decided on this batch. `fills` are the batch's fills (the previous batch's orders). */
  decide(state: BarsState, fills: readonly Fill[] = []): OrderInput[] {
    for (const f of fills) if (f.status === 'filled') this.#filled++;
    const symbols = state.hello.symbols.map((s) => s.symbol);
    this.#book ??= new RegimeBook(symbols, this.#cfg);

    // Only bars new this hour feed the trend: a symbol with no bar this batch keeps its last close.
    const logCloses = new Map<string, number>();
    for (const s of symbols) {
      const bar = state.latest.get(s);
      if (bar === undefined || this.#lastBarT.get(s) === bar.t) continue;
      this.#lastBarT.set(s, bar.t);
      const c = Number(bar.c);
      if (c > 0) logCloses.set(s, Math.log(c));
    }
    const read = this.#book.update(logCloses);

    const equity = Number(state.equity);
    const ddScale = this.#guard.update(equity);
    const priced = symbols.filter((s) => state.close(s) !== null);
    const allocation = allocate(read, priced, ddScale, this.#cfg, state.hello.caps);

    // Split buys until the guardrail's trade count has filled (refused orders do not count), so a
    // refused opening is split again on the next try.
    const split = this.#filled < this.#cfg.minTrades ? this.#cfg.openingSplit : 1;
    const orders = state.warmingUp ? [] : planOrders(state, allocation.weights, this.#cfg, { split, reducing: allocation.reducing });

    this.onTrace?.({ seq: state.seq, read, ddScale, drawdown: this.#guard.drawdown(equity), allocation, orders });
    return orders;
  }
}
