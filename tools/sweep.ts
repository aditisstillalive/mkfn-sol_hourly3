// Coarse parameter sweep on the TUNE split only (the holdout is never swept). Prints the grid
// ranked by mean margin over buy-and-hold, with the worst window beside it, so a choice can be
// made from a flat, robust region rather than the single best cell.
//   node tools/sweep.ts [--grid name]

import { withConfig, type StrategyConfig } from '../src/config.ts';
import { evaluate, summarize, windowsOf } from './walkforward.ts';

type Grid = Record<string, number[]>;

const GRIDS: Record<string, Grid> = {
  spans: { fastSpan: [3, 6, 12], slowSpan: [12, 24, 48], marketOffGap: [0.5, 1, 1.5, 2], marketOnGap: [0, 0.5, 1] },
  crash: { fastSpan: [3, 6, 12], slowSpan: [24, 48], marketOffGap: [1, 1.5, 2, 2.5, 3], marketOnGap: [0, 0.5, 1], riskOffExposure: [0, 0.3, 0.5] },
  // Revision 3 (the review's round): tilt sign, redistribution, graded market ramp, band.
  book: { tiltStrength: [-0.5, -0.25, 0, 0.25, 0.5], redistribute: [0, 0.5, 1], marketRamp: [0, 1], bandBps: [250, 350, 800], assetOffGap: [1.5, 2.5] },
  ramp: { marketRampHi: [-0.5, -1, -1.5], marketRampLo: [-2, -2.5, -3], marketFloor: [0, 0.25, 0.5] },
  tilt: { tiltLookback: [6, 12, 24], tiltStrength: [0, 0.5, 1, 1.5], bandBps: [200, 300, 500, 800], assetOffGap: [1.5, 99] },
  gates: { assetOffGap: [1, 1.5, 2, 99], assetOnGap: [0, 0.5, 1], redistribute: [0, 0.5, 1], riskOffExposure: [0, 0.3] },
};

function* cells(grid: Grid): Generator<Partial<StrategyConfig>> {
  const keys = Object.keys(grid);
  const idx = keys.map(() => 0);
  for (;;) {
    yield Object.fromEntries(keys.map((k, i) => [k, grid[k]![idx[i]!]!])) as Partial<StrategyConfig>;
    let i = keys.length - 1;
    while (i >= 0 && ++idx[i]! === grid[keys[i]!]!.length) idx[i--] = 0;
    if (i < 0) return;
  }
}

const argv = process.argv.slice(2);
const name = argv.includes('--grid') ? argv[argv.indexOf('--grid') + 1]! : 'spans';
const base: Partial<StrategyConfig> = {};
argv.forEach((a, i) => {
  if (a === '--cfg') {
    const [k, v] = argv[i + 1]!.split('=');
    (base as Record<string, number>)[k!] = Number(v);
  }
});
const windows = windowsOf('tune');
const results = [];
for (const cell of cells(GRIDS[name]!)) {
  if ((cell.fastSpan ?? 0) >= (cell.slowSpan ?? Infinity)) continue;
  const s = summarize(evaluate(windows, withConfig({ ...base, ...cell })));
  results.push({ cell, s });
}
// --rank mean (default) | worst | blend (mean + worst: a cell must do well on average AND not lose
// badly in any one regime).
const rank = argv.includes('--rank') ? argv[argv.indexOf('--rank') + 1]! : 'mean';
const key = (s: (typeof results)[number]['s']): number => (rank === 'worst' ? s.worstMargin : rank === 'blend' ? s.meanMargin + s.worstMargin : s.meanMargin);
results.sort((a, b) => key(b.s) - key(a.s));
for (const { cell, s } of results.slice(0, Number(argv[argv.indexOf('--top') + 1] ?? 25) || 25)) {
  console.log(`${JSON.stringify(cell).padEnd(80)} beat ${s.beat}/${s.windows} mean ${s.meanMargin.toFixed(1).padStart(7)} worst ${s.worstMargin.toFixed(1).padStart(7)} dd ${(s.worstDd * 100).toFixed(1)}%`);
}
