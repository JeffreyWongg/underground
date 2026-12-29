// TypeScript shapes of docs/CONTRACTS.md. Field names match the Rust side exactly (snake_case).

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

/** `history_range`: what the city can be rewound to. Null and empty when nothing is saved yet. */
export interface HistoryRange {
  from_unix_ms: number | null;
  to_unix_ms: number | null;
  /** Between these the Mac slept or the app was closed. */
  saved: Array<[from: number, to: number]>;
  events: CityEvent[];
}

/** `history_frame`: the city at one saved moment. */
export interface HistoryFrame {
  at_unix_ms: number;
  processes: ProcessRecord[];
  vitals: Vitals | null;
  connections: Connections;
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

/** A company or country the Mac talks to (`connections.destinations`). */
export interface Destination {
  /** `AS<number>`, else `CC:<country>`, else `local` or `unknown`. */
  destination_id: string;
  org: string | null;
  country_code: string | null;
  /** 0 = north, clockwise, from the home city. null when unknown. */
  bearing_deg: number | null;
}

/** One remote socket (`connections.connections`). */
export interface Connection {
  pid: number;
  destination_id: string;
  remote_ip: string;
  remote_port: number;
  protocol: "tcp" | "udp";
  /** In + out; null when traffic data isn't available. */
  bytes_per_s: number | null;
}

/** `connections`, about once a second. */
export interface Connections {
  at_unix_ms: number;
  destinations: Destination[];
  connections: Connection[];
}

/** `process_details` command result (docs/CONTRACTS.md, "Commands"). */
export interface ProcessDetails extends ProcessRecord {
  children: number[];
  /** Open file descriptors; null when macOS won't say. */
  open_files_count: number | null;
  /** This process's sockets from the newest `connections`; null before the first one. */
  connections: Connection[] | null;
  recent_events: CityEvent[];
}

/** One stop of a why chain (docs/CONTRACTS.md "Why chains"). */
export interface WhyStop {
  target: "building" | "destination" | "event" | "district";
  /** A PID for buildings; a destination_id, event_id or district name otherwise. */
  id: number | string;
  text: string;
}

export interface WhyChain {
  stops: WhyStop[];
}

/** docs/CONTRACTS.md `notice`: the city speaking up on its own. */
export interface Notice {
  notice_id: string;
  at_unix_ms: number;
  source: "event" | "watch";
  watch_id: string | null;
  text: string;
  focus: { target: WhyStop["target"]; id: number | string } | null;
  severity: "info" | "warn" | "serious";
}

/** docs/CONTRACTS.md "Watches": a rule the engine checks every tick. */
export interface WatchRule {
  metric:
    | "upload_bytes_total"
    | "download_bytes_total"
    | "cpu_percent"
    | "memory_bytes"
    | "build_duration_s"
    | "temperature_c"
    | "battery_percent"
    | "event";
  scope: { pid: number | null; process_name: string | null; district: District | null; destination_id: string | null };
  op: ">" | "<";
  value: number | null;
  window_s: number | null;
  event_type: string | null;
}

export interface Watch {
  watch_id: string;
  label: string;
  rule: WatchRule;
  cooldown_s: number;
  enabled: boolean;
}
