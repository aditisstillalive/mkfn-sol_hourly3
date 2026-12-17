// Pins tools/replay.ts to the kit grader: on the full dev window the research replay must land
// within a small tolerance of what `makefun grade-local` reported for the same bots.
//   node tools/check-replay.ts [--kit <dir>]

import { DEFAULT_CONFIG } from '../src/config.ts';
import { RegimeTrendStrategy } from '../src/strategy.ts';
import { buyAndHold, replay } from './replay.ts';
import { DEFAULT_KIT, loadDevTape } from './tape.ts';

// grade-local --driver process on the kit's dev window (net_pnl_quote_units).
const GRADER = {
  buyAndHold: -869_338_396n,
  // The current DEFAULT_CONFIG as grade-local scored it (revision 3); re-pin with --pin <grader value>
  // when the strategy changes. Pass 1 (336060d) scored -402002041, revision 2 (067e7f0) -860459706.
  strategy: BigInt(process.argv.includes('--pin') ? process.argv[process.argv.indexOf('--pin') + 1]! : '-862089229'),
};
const TOLERANCE = 2_000_000n; // 2 USDC on 10,000: truncation order in pooled fills

const kitArg = process.argv.indexOf('--kit');
const tape = loadDevTape(kitArg > 0 ? process.argv[kitArg + 1] : DEFAULT_KIT);
const bh = replay(tape, buyAndHold());
const st = new RegimeTrendStrategy(DEFAULT_CONFIG);
const mine = replay(tape, (s, f) => st.decide(s, f));

let ok = true;
for (const [name, got, want] of [['buy-and-hold', bh.netPnl, GRADER.buyAndHold], ['strategy', mine.netPnl, GRADER.strategy]] as const) {
  const diff = got - want;
  const pass = (diff < 0n ? -diff : diff) <= TOLERANCE;
  ok &&= pass;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name.padEnd(13)} replay ${got} grader ${want} diff ${diff}`);
}
process.exit(ok ? 0 : 1);
