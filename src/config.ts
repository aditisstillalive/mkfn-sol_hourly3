// Strategy parameters. Every value is a prior chosen before the walk-forward (see RESEARCH.md),
// then checked on the tuning windows only; the held-out windows were scored once per revision.
// Spans are in hourly bars. Gaps are in units of the series' own hourly volatility.

export interface StrategyConfig {
  /** Fast and slow EMA spans of the log price (the trend cross). */
  fastSpan: number;
  slowSpan: number;
  /** Span of the EWMA of squared hourly log returns (the volatility estimate). */
  volSpan: number;
  /** Volatility floor and the seed used before two closes exist (hourly, log units). */
  volFloor: number;
  volSeed: number;

  /** Market regime (the equal-weight basket): go risk-off below -offGap, back on above +onGap (hysteresis). */
  marketOffGap: number;
  marketOnGap: number;
  /** Exposure kept while the market regime is off (0 = all cash). */
  riskOffExposure: number;

  /** Per-asset trend gate: an asset is dropped below -assetOffGap and re-admitted above +assetOnGap. */
  assetOffGap: number;
  assetOnGap: number;
  /** Share of a dropped asset's slice handed to the assets still in trend (0 = keep it in cash). */
  redistribute: number;

  /** Relative-value tilt: lookback (bars) of the cross-sectional return it leans against, and its
   *  strength (0 = equal book; 1 = a laggard 1.5 cross-sectional sd below the mean gets twice its slice). */
  tiltLookback: number;
  tiltStrength: number;
  /** Clip on the cross-sectional score (in sd) before it sizes the tilt. */
  tiltClip: number;

  /** Drawdown guard on the account: scale exposure down past softDrawdown, go flat past hardDrawdown. */
  softDrawdown: number;
  hardDrawdown: number;
  softScale: number;

  /** Per-asset weight ceiling, kept under the harness cap (max_weight_bps) for rounding headroom. */
  weightCeilBps: number;
  /** Rebalance band: trade a symbol only when its target moves by more than this share of equity. */
  bandBps: number;
  /** Price protection: the most a fill may sit from the latest close, slippage and impact included. */
  buySlippageBps: number;
  sellSlippageBps: number;
  /** Orders per symbol for the opening buys: splitting costs nothing (pieces pay the whole's impact)
   *  and guarantees the guardrail's minimum trade count on the very first fill. */
  openingSplit: number;
}

// Revision 2 (RESEARCH.md): chosen from the flat region of the tune sweep (slow 48, off gap 1.5-2
// all kept a worst-window margin of 0), not its single best cell.
export const DEFAULT_CONFIG: StrategyConfig = {
  fastSpan: 6,
  slowSpan: 48,
  volSpan: 24,
  volFloor: 0.003,
  volSeed: 0.008,

  marketOffGap: 1.5,
  marketOnGap: 0.5,
  riskOffExposure: 0.0,

  assetOffGap: 2.5,
  assetOnGap: 0.5,
  redistribute: 0.0,

  tiltLookback: 24,
  tiltStrength: 0.5,
  tiltClip: 1.5,

  softDrawdown: 0.14,
  hardDrawdown: 0.21,
  softScale: 0.6,

  weightCeilBps: 2400,
  bandBps: 800,
  buySlippageBps: 300,
  sellSlippageBps: 1500,
  openingSplit: 2,
};

/** A copy of the defaults with some values replaced (the research tools sweep through this). */
export function withConfig(patch: Partial<StrategyConfig>): StrategyConfig {
  return { ...DEFAULT_CONFIG, ...patch };
}
