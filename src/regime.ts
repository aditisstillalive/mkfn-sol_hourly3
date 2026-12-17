// RegimeBook: the market regime (an equal-weight basket of the universe) and each asset's own
// trend gate, both fed from the hourly closes.
//
// The basket is the cumulative mean of the hourly log returns of the assets that printed a bar on
// both sides of the hour, so a missing bar (the window may miss up to 2% of an asset's hours) only
// drops that asset from that hour's mean instead of jolting the index.

import type { StrategyConfig } from './config.ts';
import { HysteresisGate, TrendTracker } from './signals.ts';

export interface AssetRead {
  symbol: string;
  z: number;
  vol: number;
  inTrend: boolean;
  bars: number;
  /** Log return over the last tiltLookback closes (null until that many exist). */
  lookbackRet: number | null;
}

export interface RegimeRead {
  /** Bars folded in so far. */
  bars: number;
  /** The basket's trend score and volatility, and whether the market gate is on. */
  marketZ: number;
  marketVol: number;
  marketOn: boolean;
  /** The basket's log level since the first close (diagnostics). */
  basketLog: number;
  assets: AssetRead[];
}

export class RegimeBook {
  readonly #symbols: string[];
  readonly #market: TrendTracker;
  readonly #marketGate: HysteresisGate;
  readonly #trackers = new Map<string, TrendTracker>();
  readonly #gates = new Map<string, HysteresisGate>();
  readonly #lastLog = new Map<string, number>();
  /** Each symbol's log close per hour folded in (its last close carried over a gap). */
  readonly #history = new Map<string, number[]>();
  readonly #lookback: number;
  #basketLog = 0;
  #bars = 0;

  constructor(symbols: readonly string[], cfg: StrategyConfig) {
    this.#symbols = [...symbols];
    this.#lookback = cfg.tiltLookback;
    for (const s of symbols) this.#history.set(s, []);
    this.#market = new TrendTracker(cfg);
    this.#marketGate = new HysteresisGate(cfg.marketOffGap, cfg.marketOnGap, true);
    for (const s of symbols) {
      this.#trackers.set(s, new TrendTracker(cfg));
      this.#gates.set(s, new HysteresisGate(cfg.assetOffGap, cfg.assetOnGap, true));
    }
  }

  /** Fold in one hour: the log close of every symbol that printed a bar this hour. */
  update(logCloses: ReadonlyMap<string, number>): RegimeRead {
    let sum = 0;
    let n = 0;
    for (const s of this.#symbols) {
      const lc = logCloses.get(s);
      if (lc === undefined || !Number.isFinite(lc)) continue;
      const prev = this.#lastLog.get(s);
      if (prev !== undefined) {
        sum += lc - prev;
        n++;
      }
      this.#lastLog.set(s, lc);
      this.#trackers.get(s)!.update(lc);
    }
    if (n > 0) this.#basketLog += sum / n;
    if (this.#bars === 0 || n > 0) this.#market.update(this.#basketLog);
    this.#bars++;
    for (const s of this.#symbols) {
      const last = this.#lastLog.get(s);
      if (last !== undefined) this.#history.get(s)!.push(last);
    }

    const marketZ = this.#market.z;
    const marketOn = this.#marketGate.step(marketZ);
    const L = this.#lookback;
    const assets = this.#symbols.map((symbol): AssetRead => {
      const t = this.#trackers.get(symbol)!;
      const inTrend = t.bars === 0 ? true : this.#gates.get(symbol)!.step(t.z);
      const h = this.#history.get(symbol)!;
      const lookbackRet = L > 0 && h.length > L ? h[h.length - 1]! - h[h.length - 1 - L]! : null;
      return { symbol, z: t.z, vol: t.vol, inTrend, bars: t.bars, lookbackRet };
    });
    return { bars: this.#bars, marketZ, marketVol: this.#market.vol, marketOn, basketLog: this.#basketLog, assets };
  }
}
