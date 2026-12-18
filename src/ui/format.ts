// Numbers with units people know (DESIGN-RULES "Words").

export function formatBytes(b: number | null): string {
  if (b == null) return "unknown";
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  if (b >= 1024 ** 2) return `${Math.round(b / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(b / 1024))} KB`;
}

export function formatCpu(p: number | null): string {
  if (p == null) return "unknown";
  if (p >= 100) return `${Math.round(p)}% CPU (about ${(p / 100).toFixed(1)} cores)`;
  return `${p < 10 ? p.toFixed(1) : Math.round(p)}% CPU`;
}
