// Allocator: the regime read and the drawdown guard's scale become a target weight per symbol.
//
// The neutral book is buy-and-hold's: an equal slice of every priced symbol, fully invested. The
// regime only ever takes risk away from it (the market gate or ramp scales the whole book, the
// asset gates drop single names), and, when `redistribute` > 0, hands part of a dropped name's
// slice to the names still trending, never past the per-asset ceiling (the lower of the config's
// and 100 bps under hello.caps.max_weight_bps). A cross-sectional tilt reshapes the kept book
// without changing its gross. So in a rally the book is buy-and-hold's, and the edge comes from
// stepping aside when the trend breaks.

import type { StrategyConfig } from './config.ts';
import type { RegimeRead } from './regime.ts';

export interface Allocation {
  /** Target weight per symbol, a share of equity in [0, ceiling]. */
  weights: Map<string, number>;
  /** The gross exposure those weights add up to. */
  gross: number;
  /** Why the book is where it is (diagnostics). */
  mode: 'neutral' | 'risk-off' | 'guarded' | 'flat';
  /** True while the market or the drawdown guard is cutting exposure: sells then skip the band. */
  reducing: boolean;
}

/** The harness caps the allocator honours (hello.caps). */
export interface BookCaps {
  max_weight_bps: number;
  max_open_positions: number;
}

/** The market's exposure multiplier: the hysteresis gate, or the graded ramp over z. */
export function marketExposure(read: RegimeRead, cfg: StrategyConfig): number {
  if (cfg.marketRamp === 0) return read.marketOn ? 1 : cfg.riskOffExposure;
  const z = read.marketZ;
  if (z >= cfg.marketRampHi) return 1;
  if (z <= cfg.marketRampLo) return cfg.marketFloor;
  const t = (cfg.marketRampHi - z) / (cfg.marketRampHi - cfg.marketRampLo);
  return 1 - t * (1 - cfg.marketFloor);
}

export function allocate(read: RegimeRead, pricedAll: readonly string[], ddScale: number, cfg: StrategyConfig, caps: BookCaps): Allocation {
  const weights = new Map<string, number>();
  // At most max_open_positions names, in universe order (as buy-and-hold picks them).
  const priced = pricedAll.slice(0, Math.max(0, caps.max_open_positions));
  const n = priced.length;
  if (n === 0) return { weights, gross: 0, mode: 'flat', reducing: ddScale < 1 };
  // 100 bps under the harness cap: the cap is checked at the decision close on the whole book.
  const ceiling = Math.max(0, Math.min(cfg.weightCeilBps, caps.max_weight_bps - 100)) / 10_000;
  const slice = Math.min(1 / n, ceiling);
  const market = marketExposure(read, cfg);
  const exposure = market * ddScale;
  const pricedSet = new Set(priced);

  const kept: string[] = [];
  let freed = 0;
  for (const a of read.assets) {
    if (!pricedSet.has(a.symbol)) continue;
    if (a.inTrend) {
      kept.push(a.symbol);
      weights.set(a.symbol, slice * exposure);
    } else {
      weights.set(a.symbol, 0);
      freed += slice * exposure;
    }
  }

  // Relative-value tilt inside the kept book: lean against the cross-sectional move of the last
  // tiltLookback bars, keeping the kept book's gross unchanged and every name under the ceiling.
  const tilts = relativeTilt(read, kept, cfg);
  if (tilts !== null) {
    const gross = slice * exposure * kept.length;
    const raw = kept.map((s) => slice * exposure * tilts.get(s)!);
    const filled = waterFill(raw, gross, ceiling);
    kept.forEach((s, i) => weights.set(s, filled[i]!));
  }

  // Hand part of the freed slices to the names still in trend, ceiling-capped, strongest first.
  let pool = freed * cfg.redistribute;
  if (pool > 0 && kept.length > 0) {
    const zOf = new Map(read.assets.map((a) => [a.symbol, a.z]));
    const order = [...kept].sort((x, y) => zOf.get(y)! - zOf.get(x)! || (x < y ? -1 : 1));
    const share = pool / kept.length;
    for (const s of order) {
      const room = ceiling - weights.get(s)!;
      const add = Math.max(0, Math.min(room, share));
      weights.set(s, weights.get(s)! + add);
      pool -= add;
    }
  }

  let gross = 0;
  for (const w of weights.values()) gross += w;
  const mode = gross === 0 ? 'flat' : market < 1 ? 'risk-off' : ddScale < 1 ? 'guarded' : 'neutral';
  return { weights, gross, mode, reducing: market < 1 || ddScale < 1 };
}

/**
 * Multipliers (mean 1 over the kept names) from each name's lookback return relative to the kept
 * names' mean, in cross-sectional standard deviations, clipped: tiltStrength > 0 leans against it
 * (contrarian), < 0 with it (momentum). Null when the tilt is off, the lookback is not filled yet,
 * or the names moved together (no dispersion to read).
 */
export function relativeTilt(read: RegimeRead, kept: readonly string[], cfg: StrategyConfig): Map<string, number> | null {
  if (cfg.tiltStrength === 0 || kept.length < 2) return null;
  const rets = new Map(read.assets.map((a) => [a.symbol, a.lookbackRet]));
  const xs = kept.map((s) => rets.get(s));
  if (xs.some((x) => x === null || x === undefined)) return null;
  const vals = xs as number[];
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  if (!(sd > 1e-6)) return null;
  const clip = cfg.tiltClip;
  const out = new Map<string, number>();
  kept.forEach((s, i) => {
    const score = Math.max(-clip, Math.min(clip, -(vals[i]! - mean) / sd));
    out.set(s, Math.max(0, 1 + (cfg.tiltStrength * score) / clip));
  });
  return out;
}

/** Scale raw weights to add up to `gross`, capping each at `ceiling` and refilling the others. */
export function waterFill(raw: readonly number[], gross: number, ceiling: number): number[] {
  const out = raw.map(() => 0);
  let free = raw.map((_w, i) => i);
  let left = Math.min(gross, ceiling * raw.length);
  for (let pass = 0; pass < raw.length && free.length > 0 && left > 1e-12; pass++) {
    const mass = free.reduce((a, i) => a + raw[i]!, 0);
    if (!(mass > 0)) break;
    const k = left / mass;
    const capped = free.filter((i) => raw[i]! * k >= ceiling);
    if (capped.length === 0) {
      for (const i of free) out[i] = raw[i]! * k;
      return out;
    }
    for (const i of capped) {
      out[i] = ceiling;
      left -= ceiling;
    }
    free = free.filter((i) => !capped.includes(i));
  }
  return out;
}
