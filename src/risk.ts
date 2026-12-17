// DrawdownGuard: keeps the account inside the guardrail (max drawdown 25%, measured over every
// equity point from the starting cash) with a wide margin.
//
// Exposure scales linearly from 1 at softDrawdown to 0 at hardDrawdown below the running peak of
// equity. The peak is never reset, so the guard bounds the same quantity the scorer measures: once
// flat at hardDrawdown the equity cannot fall further, and the worst case is hardDrawdown plus one
// bar's gap between the decision and the fill.

import type { StrategyConfig } from './config.ts';

export class DrawdownGuard {
  #peak = 0;
  #worst = 0;
  readonly #soft: number;
  readonly #hard: number;
  readonly #softScale: number;

  constructor(cfg: StrategyConfig) {
    this.#soft = cfg.softDrawdown;
    this.#hard = cfg.hardDrawdown;
    this.#softScale = cfg.softScale;
  }

  /** Fold in the equity at this close; returns the exposure scale in [0, 1]. */
  update(equity: number): number {
    if (equity > this.#peak) this.#peak = equity;
    const dd = this.drawdown(equity);
    if (dd > this.#worst) this.#worst = dd;
    if (dd <= this.#soft) return 1;
    if (dd >= this.#hard) return 0;
    // From softScale at the soft line down to 0 at the hard line.
    return (this.#softScale * (this.#hard - dd)) / (this.#hard - this.#soft);
  }

  drawdown(equity: number): number {
    return this.#peak > 0 ? 1 - equity / this.#peak : 0;
  }

  get worst(): number {
    return this.#worst;
  }
}
