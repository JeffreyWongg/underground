// Numbers with units people know (DESIGN-RULES "Words").

export function formatBytes(b: number | null): string {
  if (b == null) return "unknown";
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  if (b >= 1024 ** 2) return `${Math.round(b / 1024 ** 2)} MB`;
  return b <= 0 ? "0 KB" : `${Math.max(1, Math.round(b / 1024))} KB`;
}

export function formatCpu(p: number | null): string {
  if (p == null) return "unknown";
  if (p >= 100) return `${Math.round(p)}% CPU (about ${(p / 100).toFixed(1)} cores)`;
  return `${p < 10 ? p.toFixed(1) : Math.round(p)}% CPU`;
}

/** A length of time in plain words: "12 s", "4 min", "2 h 13 min", "3 days". */
export function formatDuration(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "unknown";
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

/** Bytes per second, or "idle" under 1 KB/s. */
export function formatRate(b: number | null): string {
  if (b == null) return "unknown";
  if (b < 1024) return "idle";
  return `${formatBytes(b)}/s`;
}
