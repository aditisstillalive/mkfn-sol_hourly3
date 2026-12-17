// Tape: the kit's dev bars loaded for research, cut into windows, and stress-transformed.
//
// Research only (never imported by main.ts). The kit directory defaults to the one make.fun's CLI
// unpacks; pass another with --kit.

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import type { Bar, HelloSymbol } from '../vendor/makefun-bars.ts';

export const DEFAULT_KIT = join(process.env.HOME ?? '.', '.makefun/kits/u-tidy-panda-57-1115-free-solana-e325f39e-kit');

export interface Tape {
  /** What this window is (for the reports). */
  label: string;
  symbols: HelloSymbol[];
  /** Bar close times, one per hour of the window. */
  times: number[];
  /** bars[k] holds the bars closing at times[k] (a symbol with a gap that hour is absent). */
  bars: Bar[][];
}

interface ManifestSymbol { symbol: string; mint: string; price_scale: number; qty_scale: number; file: string }

export function loadDevTape(kit = DEFAULT_KIT): Tape {
  const manifest = JSON.parse(readFileSync(join(kit, 'dataset/manifest.json'), 'utf8')) as { symbols: ManifestSymbol[] };
  const byTime = new Map<number, Bar[]>();
  const symbols: HelloSymbol[] = [];
  for (const m of manifest.symbols) {
    symbols.push({ symbol: m.symbol, mint: m.mint, price_scale: m.price_scale, qty_scale: m.qty_scale });
    const text = gunzipSync(readFileSync(join(kit, 'dataset', m.file))).toString('utf8');
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      const r = JSON.parse(line) as Bar & Record<string, unknown>;
      const bar: Bar = { symbol: m.symbol, t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, o_depth: r.o_depth, c_depth: r.c_depth };
      if (!byTime.has(r.t)) byTime.set(r.t, []);
      byTime.get(r.t)!.push(bar);
    }
  }
  const times = [...byTime.keys()].sort((a, b) => a - b);
  // Universe (code-unit) order inside every hour, as the harness sends them.
  const bars = times.map((t) => byTime.get(t)!.sort((a, b) => (a.symbol < b.symbol ? -1 : 1)));
  return { label: 'dev', symbols, times, bars };
}

/** Bars [start, start + length) of a tape. */
export function cut(tape: Tape, start: number, length: number, label?: string): Tape {
  return { ...tape, label: label ?? `${tape.label}[${start},${start + length})`, times: tape.times.slice(start, start + length), bars: tape.bars.slice(start, start + length) };
}

/**
 * Mirror: every price reflected through the symbol's first open in log space (p -> p0^2 / p), so a
 * sell-off becomes a rally of the same shape and size; h and l swap. Depths are kept. This is the
 * test that the regime filter keeps pace with buy-and-hold when the market rises.
 */
export function mirror(tape: Tape): Tape {
  const p0 = new Map<string, bigint>();
  for (const hour of tape.bars) for (const b of hour) if (!p0.has(b.symbol)) p0.set(b.symbol, BigInt(b.o));
  const flip = (sym: string, p: string): string => {
    const base = p0.get(sym)!;
    const v = (base * base) / BigInt(p);
    return (v > 0n ? v : 1n).toString();
  };
  const bars = tape.bars.map((hour) => hour.map((b): Bar => ({ ...b, o: flip(b.symbol, b.o), c: flip(b.symbol, b.c), h: flip(b.symbol, b.l), l: flip(b.symbol, b.h) })));
  return { ...tape, label: `${tape.label}:mirror`, bars };
}

/**
 * Reverse: the hours played backwards (o and c swapped, depths swapped), re-stamped forward in
 * time. Same moves, opposite order: a check that the result is not an artifact of one sequence.
 */
export function reverse(tape: Tape): Tape {
  const n = tape.bars.length;
  const bars = tape.bars.map((_h, k) => tape.bars[n - 1 - k]!.map((b): Bar => ({ ...b, t: tape.times[k]!, o: b.c, c: b.o, o_depth: b.c_depth, c_depth: b.o_depth })));
  return { ...tape, label: `${tape.label}:reverse`, bars };
}

/**
 * Reshape: lay a synthetic log-price path g(symbol, x) over the real hourly noise. Hour k's close
 * is multiplied by exp(g(symbol, k + 1)) and its open by exp(g(symbol, k + 1/2)); h and l take the
 * larger and smaller factor. Depths are kept, so costs stay the recorded ones.
 */
export function reshape(tape: Tape, label: string, g: (symbol: string, x: number) => number): Tape {
  const SCALE = 1_000_000_000n;
  const f = (sym: string, x: number): bigint => BigInt(Math.round(Math.exp(g(sym, x)) * 1e9));
  const m = (p: string, x: bigint): string => {
    const v = (BigInt(p) * x) / SCALE;
    return (v > 0n ? v : 1n).toString();
  };
  const bars = tape.bars.map((hour, k) =>
    hour.map((b): Bar => {
      const fc = f(b.symbol, k + 1);
      const fo = f(b.symbol, k + 0.5);
      return { ...b, o: m(b.o, fo), c: m(b.c, fc), h: m(b.h, fc > fo ? fc : fo), l: m(b.l, fc < fo ? fc : fo) };
    }),
  );
  return { ...tape, label: `${tape.label}:${label}`, bars };
}

/**
 * Drift: a steady trend of perHour (log) on every asset. A sustained sell-off (perHour < 0) is what
 * the market gate exists for, and the dev tape has none; a steady rally checks it stays out of the way.
 */
export function drift(tape: Tape, perHour: number): Tape {
  return reshape(tape, `drift${perHour > 0 ? '+' : ''}${(perHour * 100).toFixed(2)}%/h`, (_s, x) => perHour * x);
}

/** V-reversal: every asset falls perHour for the first half of the window, then recovers it all. */
export function vReversal(tape: Tape, perHour: number): Tape {
  const half = tape.bars.length / 2;
  return reshape(tape, `V${(perHour * 100).toFixed(2)}%/h`, (_s, x) => -perHour * (x <= half ? x : 2 * half - x));
}

/** Narrow trend: only the named assets drift perHour (a narrow rally, or sell-off when < 0); the rest keep their recorded path. */
export function narrowRally(tape: Tape, symbols: readonly string[], perHour: number): Tape {
  const set = new Set(symbols);
  return reshape(tape, `narrow(${symbols.join('+')})${perHour > 0 ? '+' : ''}${(perHour * 100).toFixed(2)}%/h`, (s, x) => (set.has(s) ? perHour * x : 0));
}

/** Crash: every asset drops `size` (log) linearly over `over` hours from hour `at`, and stays down. */
export function crash(tape: Tape, at: number, size: number, over: number): Tape {
  return reshape(tape, `crash${(size * 100).toFixed(0)}%@${at}`, (_s, x) => -size * Math.max(0, Math.min(1, (x - at) / over)));
}

/** Drop a symbol's bar at the given hours (the gap rule allows up to 2% missing per asset). */
export function withGaps(tape: Tape, symbol: string, hours: readonly number[]): Tape {
  const drop = new Set(hours);
  const bars = tape.bars.map((hour, k) => (drop.has(k) ? hour.filter((b) => b.symbol !== symbol) : hour));
  return { ...tape, label: `${tape.label}:gaps(${symbol})`, bars };
}
