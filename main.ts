// mkfn-sol_hourly3: a regime-gated hourly Solana bot for agent-fun/bars-replay/v1.
//
// The grader runs `node /bot/main.ts` with this repository at /bot and speaks the bars protocol on
// stdin/stdout (vendor/makefun-bars.ts, the kit's SDK, owns the wire). Each hourly batch goes to
// RegimeTrendStrategy (src/strategy.ts):
//   - it opens buy-and-hold's equal book on the first batch (the window starts cold), split in pieces
//     until the guardrail's 8 trades have filled (counted from this batch's fills);
//   - a slow, volatility-normalized market regime cuts the whole book in a sustained sell-off;
//   - a mild cross-sectional tilt reshapes the book inside the hello's caps;
//   - a drawdown guard ramps exposure down and latches flat far inside the 25% guardrail.
// Parameters and their walk-forward evidence: src/config.ts, RESEARCH.md.
//
// Determinism: no clock, environment or randomness is read, so the grader's two runs match byte for
// byte. Diagnostics go to stderr only.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';
import { DEFAULT_CONFIG } from './src/config.ts';
import { RegimeTrendStrategy } from './src/strategy.ts';

const strategy = new RegimeTrendStrategy(DEFAULT_CONFIG);
let faults = 0;
let sent = 0;

await runBars({
  onBatch(state, batch): OrderInput[] {
    try {
      const orders = strategy.decide(state, batch.fills);
      sent += orders.length;
      return orders;
    } catch (err) {
      // A crash would void the run; holding the book for one bar costs nothing the next can't fix.
      faults++;
      console.error(`batch ${state.seq}: strategy fault, holding: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  },
  onDone(state, done) {
    const capital = BigInt(state.hello.capital.quote_units);
    const pnl = BigInt(done.account.equity_quote_units) - capital;
    console.error(`done after ${done.seq} batches: net ${Number(pnl) / 1e6} USDC, ${sent} orders sent, ${faults} faults`);
  },
});
