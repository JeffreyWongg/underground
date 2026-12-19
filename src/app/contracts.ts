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

export type CoreKind = "performance" | "efficiency";

export interface CoreLoad {
  kind: CoreKind;
  /** 0..100: this core's busy share since the last `vitals`. */
  percent: number;
}

/** `vitals`, about once a second. Anything not read yet, or that macOS won't give, is null. */
export interface Vitals {
  at_unix_ms: number;
  cpu_cores: CoreLoad[] | null;
  cpu_temp_c: number | null;
  gpu_temp_c: number | null;
  fan_rpm: number[] | null;
  cpu_power_w: number | null;
  gpu_power_w: number | null;
  memory_used_bytes: number | null;
  memory_total_bytes: number | null;
  memory_pressure: MemoryPressure | null;
  battery_percent: number | null;
  on_charger: boolean | null;
  disk_free_bytes: number | null;
  disk_total_bytes: number | null;
}

/** `process_details` command result (CONTRACTS.md, "Commands"). */
export interface ProcessDetails extends ProcessRecord {
  children: number[];
  /** Open file descriptors; null when macOS won't say. */
  open_files_count: number | null;
  /** null until sockets are read (M3). */
  connections: unknown[] | null;
  recent_events: CityEvent[];
}
