// DrawdownGuard: keeps the account inside the guardrail (max drawdown 25%, measured over every
// equity point from the starting cash) with a wide margin.
//
// Exposure ramps linearly from 1 at softDrawdown to 0 at hardDrawdown below the running peak of
// equity, with no cliff in between. Reaching hardDrawdown latches the book flat for the rest of the
// window: the peak is never reset, so re-entering would spend drawdown budget the guardrail no
// longer has, and the worst case stays hardDrawdown plus one bar's gap between decision and fill.

import type { StrategyConfig } from './config.ts';

export class DrawdownGuard {
  #peak = 0;
  #worst = 0;
  #latched = false;
  readonly #soft: number;
  readonly #hard: number;

  constructor(cfg: StrategyConfig) {
    this.#soft = cfg.softDrawdown;
    this.#hard = cfg.hardDrawdown;
  }

  /** Fold in the equity at this close; returns the exposure scale in [0, 1]. */
  update(equity: number): number {
    if (equity > this.#peak) this.#peak = equity;
    const dd = this.drawdown(equity);
    if (dd > this.#worst) this.#worst = dd;
    if (dd >= this.#hard) this.#latched = true;
    if (this.#latched) return 0;
    if (dd <= this.#soft) return 1;
    return (this.#hard - dd) / (this.#hard - this.#soft);
  }

  drawdown(equity: number): number {
    return this.#peak > 0 ? 1 - equity / this.#peak : 0;
  }

  get latched(): boolean {
    return this.#latched;
  }

  get worst(): number {
    return this.#worst;
  }
}
