// TrendTracker: the trend state of one log-price series, updated once per hourly close.
//
// It keeps a fast and a slow EMA of the log price and an EWMA of squared hourly log returns. The
// trend score z is the EMA spread (fast - slow) in units of its own standard deviation under a
// random walk with the current volatility: for increments e with variance s^2,
//   fast - slow = sum_j [(1 - a_s)^(j+1) - (1 - a_f)^(j+1)] e_(t-j),
// so its variance is s^2 * K with K = sum_j c_j^2 (spreadVarianceFactor). z is then a unitless
// "how unusual is this spread" number, comparable across assets and volatility regimes, which is
// what lets one set of thresholds serve WETH and FARTCOIN alike.

import type { StrategyConfig } from './config.ts';

/** EMA smoothing factor for a span of n bars (the usual 2 / (n + 1)). */
export function alphaOf(span: number): number {
  return 2 / (span + 1);
}

/** K in var(fast - slow) = sigma^2 * K for a random walk (see the header). */
export function spreadVarianceFactor(fastSpan: number, slowSpan: number): number {
  const kf = 1 - alphaOf(fastSpan);
  const ks = 1 - alphaOf(slowSpan);
  let sum = 0;
  let pf = kf;
  let ps = ks;
  for (let j = 0; j < 2000; j++) {
    const c = ps - pf;
    sum += c * c;
    pf *= kf;
    ps *= ks;
  }
  return sum;
}

export class TrendTracker {
  readonly #af: number;
  readonly #as: number;
  readonly #av: number;
  readonly #floor: number;
  readonly #spreadSd: number;
  #fast = NaN;
  #slow = NaN;
  #last = NaN;
  #var: number;
  #bars = 0;

  constructor(cfg: StrategyConfig) {
    this.#af = alphaOf(cfg.fastSpan);
    this.#as = alphaOf(cfg.slowSpan);
    this.#av = alphaOf(cfg.volSpan);
    this.#floor = cfg.volFloor;
    this.#var = cfg.volSeed * cfg.volSeed;
    this.#spreadSd = Math.sqrt(spreadVarianceFactor(cfg.fastSpan, cfg.slowSpan));
  }

  /** Fold in the next close's log price. */
  update(logPrice: number): void {
    if (!Number.isFinite(logPrice)) return;
    if (this.#bars === 0) {
      this.#fast = this.#slow = logPrice;
    } else {
      const r = logPrice - this.#last;
      this.#var += this.#av * (r * r - this.#var);
      this.#fast += this.#af * (logPrice - this.#fast);
      this.#slow += this.#as * (logPrice - this.#slow);
    }
    this.#last = logPrice;
    this.#bars++;
  }

  get bars(): number {
    return this.#bars;
  }

  /** Hourly volatility (log units), floored. */
  get vol(): number {
    return Math.max(Math.sqrt(this.#var), this.#floor);
  }

  /** The trend score: EMA spread over its random-walk standard deviation (0 before two closes). */
  get z(): number {
    if (this.#bars < 2) return 0;
    return (this.#fast - this.#slow) / (this.vol * this.#spreadSd);
  }

  /** Log distance of the latest close from the slow EMA (diagnostics). */
  get stretch(): number {
    return this.#bars === 0 ? 0 : this.#last - this.#slow;
  }
}

/**
 * Hysteresis gate: flips off when z falls below -offGap, back on when it rises above +onGap, and
 * otherwise keeps its state, so a score hovering near zero cannot churn the book.
 */
export class HysteresisGate {
  #on: boolean;
  readonly #offGap: number;
  readonly #onGap: number;

  constructor(offGap: number, onGap: number, startOn = true) {
    this.#offGap = offGap;
    this.#onGap = onGap;
    this.#on = startOn;
  }

  step(z: number): boolean {
    if (this.#on && z < -this.#offGap) this.#on = false;
    else if (!this.#on && z > this.#onGap) this.#on = true;
    return this.#on;
  }

  get on(): boolean {
    return this.#on;
  }
}
