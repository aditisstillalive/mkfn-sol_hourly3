# Research log

## What is scored

- **Net PnL (USDC) on the final 72 hourly bars** after 2026-12-19T00:00Z, for 7 assets (FARTCOIN, JITOSOL,
  POPCAT, RAY, SOL, WETH, WIF). Highest first. An exact tie goes to the earlier receipt.
- **Prize only above buy-and-hold** (equal slice of all 7 on batch 0, held, flattened at the end).
- **Guardrails:** ≥ 8 own filled trades (flatten closes excluded) and max drawdown ≤ 25%. A miss ranks
  below every compliant entry. Buy-and-hold itself makes only 7 trades.
- **Costs:** fee 10 bps + slippage 5 bps per fill, plus constant-product impact against the bar's pool
  depth. Fills happen at the next bar's open. No warm-up: the final window starts cold.
- **Caps:** 25% per asset, long only, 16 orders per bar.

## Method

`tools/replay.ts` re-implements the documented fill model in BigInt and drives the shipped strategy
object through the SDK's own `BarsState`. `tools/check-replay.ts` pins it to the kit grader. On the full
dev window it is off by 4 micro-USDC for buy-and-hold and 5 for the bot.

The split was fixed before tuning: 72-bar cold windows (the final window's shape).

| split | windows |
|---|---|
| tune | dev bars starting 0, 8, 16, 24, each as-is, mirrored (p → p0²/p: the same path as a rally), and with a −/+0.25%/h drift |
| holdout | starts 40, 48, 56, 64, each as-is, mirrored, reversed, drifted down, mirrored and drifted up, plus a gap-injected copy |

The drift variants were added in revision 2, before that round's sweep. The dev tape has no sustained
trend, so without them nothing would test the market gate on the job it exists for. Sweeps
(`tools/sweep.ts`) only ever read the tune split. The holdout was scored once per revision.

## Findings

1. **The dev tape mean-reverts.** Over 6–24 hours, a basket move correlates −0.3 to −0.58 with the next
   6–24 hours. Cross-sectional relative moves correlate −0.13 to −0.33. A fast trend gate (pass 1:
   EMA 6/24, off at −1σ) whipsaws: on tune it lost on average (−34.8 USDC, worst −442 vs buy-and-hold).
2. **The drawdown guard was too tight.** At 10% soft it sold the lows of ordinary sell-offs that
   buy-and-hold itself rode at 10.9% drawdown. Moved to 14% soft, flat at 21%. The guardrail is 25%.
3. **A slow, normalized market gate works as crash insurance.** EMA 6/48, off at z < −1.5, where z is
   the EMA spread over its random-walk standard deviation. It stays quiet in the dev chop and steps
   aside in sustained sell-offs. The whole slow-48 / gap 1.5–2 plateau kept a worst tune margin of 0.
   I took the middle of that plateau, not the best cell.
4. **The relative-value tilt is small but useful.** It leans against 24h cross-sectional moves at
   strength 0.5, with an 8% band. It adds about +2.5 USDC mean on tune. It is the only part that
   earns a positive margin in a rally (tune@8:mirror +40.8). Without it, a quiet rally ties
   buy-and-hold to within micro-USDC, and a tie earns no prize.

## Results, revision 2 (superseded by revision 3, below)

Margin = bot net PnL − buy-and-hold net PnL, USDC on 10,000 capital.

| split | windows beaten | mean margin | worst margin | worst DD | min trades |
|---|---|---|---|---|---|
| tune | 9/16 | +260.6 | −0.00 | 12.96% | 14 |
| holdout | 10/21 | +279.0 | −0.00 | 5.43% | 14 |

Holdout by window (scored once):

| window | B&H | bot | margin |
|---|---|---|---|
| hold@40 | −125.71 | −125.71 | 0.00 |
| hold@40 drift −0.25%/h | −1720.45 | −460.44 | **+1260.01** |
| hold@48 | −508.89 | −507.94 | +0.95 |
| hold@48 drift −0.25%/h | −2041.75 | −470.38 | **+1571.37** |
| hold@56 | −436.53 | −436.53 | 0.00 |
| hold@56 drift −0.25%/h | −1981.07 | −421.28 | **+1559.79** |
| hold@64 | −311.77 | −311.77 | 0.00 |
| hold@64 drift −0.25%/h | −1876.46 | −410.04 | **+1466.42** |
| mirrors, reversals, rallies (+0.25%/h) | — | — | −0.00 to 0.00 |

Kit grader, full dev window (136 bars): bot −860.46 vs buy-and-hold −869.34 (**+8.88**). 16 trades,
max DD 10.92%, compliant, reproduced on both runs. Pass 1 scored −402.00 there, but it was fitted to
that one sell-off and lost on the tune windows.

## Revision 3 (review round)

### Changes

1. **Band.** The rebalance band is now the smaller of 350 bps of equity and 30% of the position
   (`bandFor`). At 800 bps of equity it was more than half a 1,430 bps slice, so the guard's trims
   never traded. Risk-cutting sells (market off, drawdown guard on) skip the band and only need to
   clear the minimum notional.
2. **Split counter.** The opening split now keys on the bot's own **filled** trades, read from each
   batch's fills, not on orders sent. A refused opening is split again on the next try. There is a
   unit test for this.
3. **Entry slippage.** Entries, meaning a position opened from zero (the opening and every re-entry),
   use `max_slippage_bps` 2,000. Top-ups stay at 300 and sells at 1,500.
4. **Caps.** The allocator honours `hello.caps`: the weight ceiling is the lower of the config's and
   100 bps under `max_weight_bps`, and the book holds at most `max_open_positions` names. There is a
   unit test for this.
5. **Graded exposure.** A ramp over the basket's z is now a config switch, and the drawdown guard is
   a continuous ramp (no cliff) with a **terminal latch** at the hard line. The switch was swept
   against the hysteresis gate (below), and the gate was kept.
6. **Split.** Revision 3 uses the max-separation windows, A = bars 0..71 (tune) and B = bars 64..135
   (holdout). Each runs through 10 regimes laid over its real hourly noise: raw, mirror, reverse,
   drift ±0.25%/h, V and inverted V (±0.4%/h for 36 hours, then back), a narrow rally and a narrow
   sell-off (two names ±0.6%/h, different names per split), and a −12% crash over 4 hours that never
   recovers. The holdout also gets a gap-injected copy. Rolling raw windows are reported too.

### The comparison the review asked for (tune A, 10 regimes)

Blend = mean margin + worst margin.

| choice | mean margin | worst margin | blend |
|---|---|---|---|
| hysteresis gate, tilt 0, redistribute 0.5, band 350 | 258.6 | −182.5 | **76.1** |
| graded ramp, best cell (−1 → −3, floor 0) | 153.2 | −128.6 | 24.6 |
| contrarian tilt +0.5 | 237.0 | −498.5 (narrow rally) | −261.5 |
| momentum tilt −0.5 | 243.1 | −182.5 | 60.6 |
| **chosen**: gate, momentum −0.25, redistribute 0.5, band 350 / 30% | 262.2 | −182.5 | **79.7** |

- **Plateau.** The top 30 cells by blend all used the gate, with tilt 0 or −0.25, redistribute 0
  to 1, and band 350 or 800. They span means of 245–269 and share one worst case, so the choice is
  the middle of that plateau.
- **Crash.** The worst case is the crash window. The gate exits after a drop that the recorded path
  then partly retraces. The ramp only softens that by about 55, and pays about 100 of mean margin
  in sustained sell-offs.
- **Tilt.** The contrarian tilt was revision 2's choice. Once the band let it trade, it sold the
  running names in a narrow rally, so it is gone.

### Results, revision 3

Tune A, after the choice:

| regime | B&H | bot | margin |
|---|---|---|---|
| raw | −686.14 | −687.44 | −1.30 |
| mirror | 649.89 | 646.18 | −3.71 |
| reverse | 702.61 | 702.61 | −0.00 |
| drift −0.25%/h | −2190.42 | −602.78 | **+1587.64** |
| drift +0.25%/h | 1107.70 | 1101.68 | −6.02 |
| V (−0.4%/h then back) | −630.12 | −248.96 | **+381.16** |
| inverted V | −741.82 | −291.62 | **+450.20** |
| narrow rally FARTCOIN+WIF | 707.59 | 707.59 | −0.00 |
| narrow sell-off SOL+WETH | −1615.39 | −1218.73 | **+396.66** |
| crash −12% @20 | −1738.78 | −1921.29 | −182.51 |

Holdout B, scored once:

| regime | B&H | bot | margin |
|---|---|---|---|
| raw | −311.77 | −300.14 | +11.63 |
| mirror | 238.26 | 227.46 | −10.80 |
| reverse | 216.06 | 216.45 | +0.39 |
| drift −0.25%/h | −1876.46 | −410.04 | **+1466.42** |
| drift +0.25%/h | 1554.06 | 1548.60 | −5.46 |
| V | −253.51 | −48.03 | **+205.48** |
| inverted V | −369.69 | 87.54 | **+457.23** |
| narrow rally POPCAT+RAY | 1110.17 | 1110.17 | −0.00 |
| narrow sell-off JITOSOL+FARTCOIN | −1266.47 | −311.39 | **+955.09** |
| crash −12% @20 | −1406.68 | −1267.02 | **+139.66** |
| gaps (SOL ×2, RAY ×1) | −311.77 | −306.44 | +5.33 |

| split | beaten | mean margin | worst margin | worst DD | min trades |
|---|---|---|---|---|---|
| tune A | 4/10 | +262.2 | −182.5 | 19.21% | 14 |
| holdout B | 8/11 | +293.2 | −10.8 | 12.67% | 14 |
| rolling raw (9, overlapping) | 4/9 | +3.8 | −4.6 | 10.92% | 15 |

Kit grader, docker driver, full dev window (136 bars): bot −862.09 vs buy-and-hold −869.34
(**+7.25**). 20 trades, max DD 10.92%, compliant, reproduced on both runs, 0 faults. The research
replay agrees to 3 micro-USDC.

## Reproduce

```sh
node tools/check-replay.ts                 # replay vs the kit grader
node tools/walkforward.ts --split tune     # or holdout / all / rolling
node tools/sweep.ts --grid book --rank blend   # tune split only
node --test tests/*.test.ts
node ~/.makefun/kits/<kit>/cli/makefun.mjs grade-local --kit ~/.makefun/kits/<kit> --bot . --driver docker
```
