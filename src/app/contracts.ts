// TypeScript shapes of CONTRACTS.md. Field names match the Rust side exactly (snake_case).

export type District = "browser" | "dev" | "creative" | "communication" | "media" | "system" | "other";
export const DISTRICTS: District[] = ["system", "browser", "dev", "creative", "communication", "media", "other"];

export type ProcessKind = "app" | "system" | "dev" | "restricted";

export interface ProcessRecord {
  pid: number;
  ppid: number;
  name: string;
  exe_path: string;
  kind: ProcessKind;
  district: District;
  group_id: number;
  terminal_id: number | null;
  container_id: string | null;
  cpu_percent: number | null;
  memory_bytes: number | null;
  threads: number | null;
  disk_read_bytes_per_s: number | null;
  disk_write_bytes_per_s: number | null;
  /** `null` when macOS won't say (root-owned and sandboxed processes, without admin rights). */
  started_at_unix_s: number | null;
  restricted: boolean;
}

export interface Snapshot {
  tick: number;
  at_unix_ms: number;
  processes: ProcessRecord[];
}

export type ProcessUpdate = { pid: number } & Partial<Omit<ProcessRecord, "pid">>;

export interface Delta {
  tick: number;
  at_unix_ms: number;
  spawned: ProcessRecord[];
  exited: number[];
  updated: ProcessUpdate[];
}

export type MemoryPressure = "normal" | "warn" | "critical";

/** Common envelope; type-specific fields vary. Unknown types are ignored, never an error. */
export interface CityEvent {
  event_id: string;
  at_unix_ms: number;
  type: string;
  [key: string]: unknown;
}
