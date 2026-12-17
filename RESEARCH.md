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

## Results, revision 2 (DEFAULT_CONFIG)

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

## Reproduce

```sh
node tools/check-replay.ts                 # replay vs the kit grader
node tools/walkforward.ts --split tune     # or holdout / all
node tools/sweep.ts --grid crash           # tune split only
node --test tests/*.test.ts
node ~/.makefun/kits/<kit>/cli/makefun.mjs grade-local --kit ~/.makefun/kits/<kit> --bot . --driver docker
```
