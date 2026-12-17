// Allocator: the regime read and the drawdown guard's scale become a target weight per symbol.
//
// The neutral book is buy-and-hold's: an equal slice of every priced symbol, fully invested. The
// regime only ever takes risk away from it (the market gate scales the whole book, the asset gates
// drop single names), and, when `redistribute` > 0, hands part of a dropped name's slice to the
// names still trending, never past the per-asset ceiling. So in a rally the book is buy-and-hold,
// and the edge comes from stepping aside when the trend breaks.

import type { StrategyConfig } from './config.ts';
import type { RegimeRead } from './regime.ts';

export interface Allocation {
  /** Target weight per symbol, a share of equity in [0, ceiling]. */
  weights: Map<string, number>;
  /** The gross exposure those weights add up to. */
  gross: number;
  /** Why the book is where it is (diagnostics). */
  mode: 'neutral' | 'risk-off' | 'guarded' | 'flat';
}

export function allocate(read: RegimeRead, priced: readonly string[], ddScale: number, cfg: StrategyConfig): Allocation {
  const weights = new Map<string, number>();
  const n = priced.length;
  if (n === 0) return { weights, gross: 0, mode: 'flat' };
  const ceiling = cfg.weightCeilBps / 10_000;
  const slice = Math.min(1 / n, ceiling);
  const exposure = (read.marketOn ? 1 : cfg.riskOffExposure) * ddScale;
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
  const mode = gross === 0 ? 'flat' : !read.marketOn ? 'risk-off' : ddScale < 1 ? 'guarded' : 'neutral';
  return { weights, gross, mode };
}
