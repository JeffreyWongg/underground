// Dev-only performance run (M1 step 6, the perf-check skill). Started by running the app with
// UNDERGROUND_PERF=1. It plays each source in turn, lets the city settle, then records every
// frame time and the tick-to-frame delay for a fixed window, and prints the results through the
// `perf_report` command (they appear on the app's stderr). Nothing here runs in a normal launch.

import { invoke, isTauri } from "@tauri-apps/api/core";

/** Filled by the scene (world/PerfProbe) while `active`. */
export const perfSink = {
  active: false,
  frameMs: [] as number[],
  latencyMs: [] as number[],
};

export const PERF_SETTLE_S = 12;
export const PERF_MEASURE_S = 30;

export async function perfMode(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>("perf_mode").catch(() => false);
}

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

/** Average fps, 1%-low fps (fps of the slowest 1% of frames) and the slowest frame. */
export function summarizeFrames(frameMs: number[]) {
  const total = frameMs.reduce((a, b) => a + b, 0);
  const sorted = [...frameMs].sort((a, b) => b - a);
  const worst1 = sorted.slice(0, Math.max(1, Math.floor(sorted.length / 100)));
  const worstAvg = worst1.reduce((a, b) => a + b, 0) / worst1.length;
  return {
    frames: frameMs.length,
    avg_fps: frameMs.length ? (1000 * frameMs.length) / total : NaN,
    low1_fps: 1000 / worstAvg,
    max_frame_ms: sorted[0] ?? NaN,
  };
}

export function summarizeLatency(ms: number[]) {
  const s = [...ms].sort((a, b) => a - b);
  return { samples: s.length, median_ms: pct(s, 50), p95_ms: pct(s, 95) };
}

export async function runPerf<S extends string>(sources: S[], setSource: (s: S) => void, count: () => number) {
  const report = (text: string) => invoke("perf_report", { text }).catch(() => {});
  await report(`perf run: settle ${PERF_SETTLE_S}s, measure ${PERF_MEASURE_S}s per source; dpr ${window.devicePixelRatio}, canvas ${window.innerWidth}x${window.innerHeight}`);
  for (const source of sources) {
    setSource(source);
    await sleep(PERF_SETTLE_S);
    perfSink.frameMs = [];
    perfSink.latencyMs = [];
    perfSink.active = true;
    await sleep(PERF_MEASURE_S);
    perfSink.active = false;
    const f = summarizeFrames(perfSink.frameMs);
    const l = summarizeLatency(perfSink.latencyMs);
    await report(
      `perf ${source}: ${count()} processes, ${f.frames} frames, avg ${f.avg_fps.toFixed(1)} fps, 1% low ${f.low1_fps.toFixed(1)} fps, slowest frame ${f.max_frame_ms.toFixed(1)} ms` +
        // Fixtures carry made-up timestamps, so the delay only means something live.
        (source === "live" && l.samples ? `; tick-to-frame median ${l.median_ms.toFixed(0)} ms, p95 ${l.p95_ms.toFixed(0)} ms (${l.samples} ticks)` : ""),
    );
  }
  await report("perf done");
}
