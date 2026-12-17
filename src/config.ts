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
  /** Graded market exposure instead of the gate (1 = on): exposure falls linearly from 1 at
   *  z = marketRampHi to marketFloor at z = marketRampLo, a pure function of the basket's z. */
  marketRamp: number;
  marketRampHi: number;
  marketRampLo: number;
  marketFloor: number;

  /** Per-asset trend gate: an asset is dropped below -assetOffGap and re-admitted above +assetOnGap. */
  assetOffGap: number;
  assetOnGap: number;
  /** Share of a dropped asset's slice handed to the assets still in trend (0 = keep it in cash). */
  redistribute: number;

  /** Cross-sectional tilt: lookback (bars) of the relative return it reads, and its strength
   *  (0 = equal book; > 0 contrarian: a laggard tiltClip sd below the mean gets (1 + s) x its slice;
   *  < 0 momentum: the leader does). */
  tiltLookback: number;
  tiltStrength: number;
  /** Clip on the cross-sectional score (in sd) before it sizes the tilt. */
  tiltClip: number;

  /** Drawdown guard on the account: exposure ramps linearly from 1 at softDrawdown to 0 at
   *  hardDrawdown; reaching hardDrawdown latches the book flat for the rest of the window. */
  softDrawdown: number;
  hardDrawdown: number;

  /** Per-asset weight ceiling; the allocator also stays 100 bps under hello.caps.max_weight_bps. */
  weightCeilBps: number;
  /** Rebalance band: trade a symbol only when its target moves by more than the smaller of bandBps
   *  of equity and bandRelative x the larger of its target and held value. Risk-reducing sells
   *  (market gate off or ramped, drawdown guard active) skip the band. */
  bandBps: number;
  bandRelative: number;
  /** Price protection: the most a fill may sit from the latest close, slippage and impact included.
   *  Entries (a position opened from zero: the opening and every re-entry) get the wide one, so a
   *  gap-up at the open cannot leave the book in cash while buy-and-hold rides it. */
  buySlippageBps: number;
  entrySlippageBps: number;
  sellSlippageBps: number;
  /** Until the guardrail's trade count (minTrades) has filled, every buy is split into this many
   *  pieces (pieces pay the whole's impact, so splitting is free). Counted from fills, not sends. */
  openingSplit: number;
  minTrades: number;
}

// Revision 2 chose the market gate (slow 48, off gap 1.5) from a flat region of its sweep.
// Revision 3 (RESEARCH.md) re-swept the book on the max-separation split with the regime set and
// took the middle of the plateau ranked by mean + worst margin: the gate over the graded ramp,
// a mild momentum tilt (the contrarian one lost 500 in a narrow rally once the band let it trade),
// half of a dropped name's slice redistributed, a 350 bps / 30%-of-position band.
export const DEFAULT_CONFIG: StrategyConfig = {
  fastSpan: 6,
  slowSpan: 48,
  volSpan: 24,
  volFloor: 0.003,
  volSeed: 0.008,

  marketOffGap: 1.5,
  marketOnGap: 0.5,
  riskOffExposure: 0.0,
  marketRamp: 0,
  marketRampHi: -1.0,
  marketRampLo: -2.5,
  marketFloor: 0.25,

  assetOffGap: 2.5,
  assetOnGap: 0.5,
  redistribute: 0.5,

  tiltLookback: 24,
  tiltStrength: -0.25,
  tiltClip: 1.5,

  softDrawdown: 0.14,
  hardDrawdown: 0.21,

  weightCeilBps: 2400,
  bandBps: 350,
  bandRelative: 0.3,
  buySlippageBps: 300,
  entrySlippageBps: 2000,
  sellSlippageBps: 1500,
  openingSplit: 2,
  minTrades: 8,
};

/** A copy of the defaults with some values replaced (the research tools sweep through this). */
export function withConfig(patch: Partial<StrategyConfig>): StrategyConfig {
  return { ...DEFAULT_CONFIG, ...patch };
}
