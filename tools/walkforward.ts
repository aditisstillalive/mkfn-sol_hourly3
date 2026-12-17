// Walk-forward report: the strategy against buy-and-hold on every 72-bar window of a fixed split.
//
// The split was fixed before any tuning (RESEARCH.md):
//   tune     windows starting at bars 0, 8, 16, 24 of the dev tape, their mirrors (a rally of the
//            same shape), and each with a steady -/+0.25%/h drift laid over it (a sustained
//            sell-off and rally, which the dev tape lacks), so a parameter that only helps one way
//            shows up as a loss the other way;
//   holdout  windows starting at 40, 48, 56, 64, their mirrors, reversals and drifted copies, and a
//            gap-injected copy: scored once per revision, never swept.
// The final window is 72 forward bars with no warm-up, so every window here is 72 bars, cold.
//
//   node tools/walkforward.ts [--split tune|holdout|all] [--cfg key=value ...] [--trace] [--json]

import { DEFAULT_CONFIG, withConfig, type StrategyConfig } from '../src/config.ts';
import { RegimeTrendStrategy } from '../src/strategy.ts';
import { buyAndHold, replay, type ReplayResult } from './replay.ts';
import { cut, drift, loadDevTape, mirror, reverse, withGaps, type Tape } from './tape.ts';

export const WINDOW = 72;
export const TUNE_STARTS = [0, 8, 16, 24];
export const HOLDOUT_STARTS = [40, 48, 56, 64];
/** The stress trend laid over real noise: 0.25%/h is about 16% over a 72-bar window. */
export const DRIFT = 0.0025;

export function windowsOf(split: 'tune' | 'holdout' | 'all', dev: Tape = loadDevTape()): Tape[] {
  const out: Tape[] = [];
  if (split !== 'holdout') {
    for (const s of TUNE_STARTS) {
      const w = cut(dev, s, WINDOW, `tune@${s}`);
      out.push(w, mirror(w), drift(w, -DRIFT), drift(w, DRIFT));
    }
  }
  if (split !== 'tune') {
    for (const s of HOLDOUT_STARTS) {
      const w = cut(dev, s, WINDOW, `hold@${s}`);
      out.push(w, mirror(w), reverse(w), drift(w, -DRIFT), drift(mirror(w), DRIFT));
    }
    // Two missing SOL hours (the 2% gap rule's worst case on 72 bars is one) and a missing RAY hour.
    out.push(withGaps(withGaps(cut(dev, 64, WINDOW, 'hold@64'), 'SOL', [10, 40]), 'RAY', [55]));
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
    const me = replay(w, (s) => st.decide(s), feeBps);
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
  const split = (argv.includes('--split') ? argv[argv.indexOf('--split') + 1] : 'all') as 'tune' | 'holdout' | 'all';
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
