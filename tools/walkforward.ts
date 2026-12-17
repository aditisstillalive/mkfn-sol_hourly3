// Walk-forward report: the strategy against buy-and-hold on every 72-bar window of a fixed split.
//
// The split (revision 3, fixed before that round's sweep; RESEARCH.md): the two 72-bar windows of
// the 136-bar dev tape that overlap least, each run through the same set of regimes.
//   tune     bars 0..71   (A)
//   holdout  bars 64..135 (B): scored once per revision, never swept.
// Regimes laid over each base's real hourly noise (tools/tape.ts), so every window is a plausible
// final window and the set covers what the dev tape lacks:
//   raw, mirror (the same path as a rally), reverse, drift -/+0.25%/h (a sustained sell-off and
//   rally), V (-0.4%/h for 36h, then all of it back), inverted V (a rally that gives it all back),
//   narrow rally (two names +0.6%/h, the rest as recorded; different names per split), narrow
//   sell-off (two names -0.6%/h), crash (-12% over 4h from hour 20, no recovery); the holdout also
//   gets a gap-injected copy.
//   rolling  the raw 72-bar windows starting every 8 bars (overlapping; a report, never a criterion).
// The final window is 72 forward bars with no warm-up, so every window here is 72 bars, cold.
//
//   node tools/walkforward.ts [--split tune|holdout|all|rolling] [--cfg key=value ...] [--json]

import { DEFAULT_CONFIG, withConfig, type StrategyConfig } from '../src/config.ts';
import { RegimeTrendStrategy } from '../src/strategy.ts';
import { buyAndHold, replay, type ReplayResult } from './replay.ts';
import { crash, cut, drift, loadDevTape, mirror, narrowRally, reverse, vReversal, withGaps, type Tape } from './tape.ts';

export const WINDOW = 72;
export const TUNE_START = 0;
export const HOLDOUT_START = 64;
/** The stress trend laid over real noise: 0.25%/h is about 16% over a 72-bar window. */
export const DRIFT = 0.0025;
export type Split = 'tune' | 'holdout' | 'all' | 'rolling';

function regimes(w: Tape, narrow: readonly string[], sinking: readonly string[]): Tape[] {
  return [
    w,
    mirror(w),
    reverse(w),
    drift(w, -DRIFT),
    drift(w, DRIFT),
    vReversal(w, 0.004),
    vReversal(w, -0.004),
    narrowRally(w, narrow, 0.006),
    narrowRally(w, sinking, -0.006),
    crash(w, 20, 0.12, 4),
  ];
}

export function windowsOf(split: Split, dev: Tape = loadDevTape()): Tape[] {
  if (split === 'rolling') {
    const out: Tape[] = [];
    for (let s = 0; s + WINDOW <= dev.bars.length; s += 8) out.push(cut(dev, s, WINDOW, `roll@${s}`));
    return out;
  }
  const out: Tape[] = [];
  if (split !== 'holdout') out.push(...regimes(cut(dev, TUNE_START, WINDOW, 'A'), ['FARTCOIN', 'WIF'], ['SOL', 'WETH']));
  if (split !== 'tune') {
    const b = cut(dev, HOLDOUT_START, WINDOW, 'B');
    out.push(...regimes(b, ['POPCAT', 'RAY'], ['JITOSOL', 'FARTCOIN']));
    // Two missing SOL hours (the 2% gap rule's worst case on 72 bars is one) and a missing RAY hour.
    out.push(withGaps(withGaps(b, 'SOL', [10, 40]), 'RAY', [55]));
  }
  return out;
}

export interface Row {
  label: string;
  bh: ReplayResult;
  me: ReplayResult;
  margin: bigint;
}

export function evaluate(windows: readonly Tape[], cfg: StrategyConfig, feeBps = 10): Row[] {
  return windows.map((w) => {
    const bh = replay(w, buyAndHold(), feeBps);
    const st = new RegimeTrendStrategy(cfg);
    const me = replay(w, (s, f) => st.decide(s, f), feeBps);
    return { label: w.label, bh, me, margin: me.netPnl - bh.netPnl };
  });
}

export interface Summary { windows: number; beat: number; meanMargin: number; worstMargin: number; meanPnl: number; worstDd: number; minTrades: number }

export function summarize(rows: readonly Row[]): Summary {
  const usd = (x: bigint): number => Number(x) / 1e6;
  const margins = rows.map((r) => usd(r.margin));
  return {
    windows: rows.length,
    beat: rows.filter((r) => r.margin > 0n).length,
    meanMargin: margins.reduce((a, b) => a + b, 0) / rows.length,
    worstMargin: Math.min(...margins),
    meanPnl: rows.reduce((a, r) => a + usd(r.me.netPnl), 0) / rows.length,
    worstDd: Math.max(...rows.map((r) => r.me.maxDrawdown)),
    minTrades: Math.min(...rows.map((r) => r.me.trades)),
  };
}

export function parseCfg(argv: readonly string[]): StrategyConfig {
  const patch: Record<string, number> = {};
  argv.forEach((a, i) => {
    if (a !== '--cfg') return;
    const [k, v] = argv[i + 1]!.split('=');
    if (!(k! in DEFAULT_CONFIG)) throw new Error(`unknown config key ${k}`);
    patch[k!] = Number(v);
  });
  return withConfig(patch as Partial<StrategyConfig>);
}

function fmt(x: bigint): string {
  return (Number(x) / 1e6).toFixed(2).padStart(9);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const split = (argv.includes('--split') ? argv[argv.indexOf('--split') + 1] : 'all') as Split;
  const cfg = parseCfg(argv);
  const rows = evaluate(windowsOf(split), cfg);
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ rows: rows.map((r) => ({ label: r.label, bh: Number(r.bh.netPnl) / 1e6, me: Number(r.me.netPnl) / 1e6, margin: Number(r.margin) / 1e6, dd: r.me.maxDrawdown, trades: r.me.trades })), summary: summarize(rows) }, null, 1));
  } else {
    console.log('window                     B&H USDC   bot USDC     margin    maxDD  trades  expo');
    for (const r of rows) {
      console.log(`${r.label.padEnd(24)} ${fmt(r.bh.netPnl)}  ${fmt(r.me.netPnl)}  ${fmt(r.margin)}  ${(r.me.maxDrawdown * 100).toFixed(2).padStart(6)}%  ${String(r.me.trades).padStart(6)}  ${r.me.exposure.toFixed(2)}`);
    }
    const s = summarize(rows);
    console.log(`\n${split}: beat B&H ${s.beat}/${s.windows}, mean margin ${s.meanMargin.toFixed(2)}, worst margin ${s.worstMargin.toFixed(2)}, mean PnL ${s.meanPnl.toFixed(2)}, worst DD ${(s.worstDd * 100).toFixed(2)}%, min trades ${s.minTrades}`);
  }
}
