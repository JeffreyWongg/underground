// The last things that happened, in plain words, for the "Just now" list. Kept in memory
// only, and names only: never arguments or file contents.

import type { CityEvent, District, ProcessRecord } from "./contracts";

export interface LogLine {
  id: number;
  /** performance.now() / 1000. */
  at: number;
  text: string;
  /** Whose it is (its colour), or null for the whole Mac. */
  district: District | null;
  /** The building to open when it's clicked, if there is one. */
  pid: number | null;
  serious: boolean;
}

export const LOG_KEEP = 40;

const howLong = (s: number) => (s < 10 ? `${s.toFixed(1)} s` : s < 120 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

/** One line for a city event, or null for ones not worth a line. */
export function eventText(e: CityEvent, nameOf: (pid: number) => string | undefined): { text: string; serious: boolean } | null {
  const who = typeof e.pid === "number" ? nameOf(e.pid) : undefined;
  const ok = (text: string) => ({ text, serious: false });
  const bad = (text: string) => ({ text, serious: true });
  switch (e.type) {
    case "build_started":
      return ok(`${e.tool ?? "Build"} started`);
    case "build_finished": {
      const took = typeof e.duration_s === "number" ? ` in ${howLong(e.duration_s)}` : "";
      return typeof e.exit_status === "number" && e.exit_status !== 0 ? bad(`${e.tool ?? "Build"} failed${took}`) : ok(`${e.tool ?? "Build"} finished${took}`);
    }
    case "crash":
      return bad(`${e.process_name ?? "Something"} crashed`);
    case "spike":
      return ok(`${who ?? "Something"} is ${e.metric === "memory" ? "using a lot of memory" : "working hard"}`);
    case "container_up":
      return ok(`Container ${e.container_name ?? ""} started`.replace("  ", " "));
    case "container_down":
      return ok(`Container ${e.container_name ?? ""} stopped`.replace("  ", " "));
    case "memory_pressure_changed":
      return e.level === "critical" ? bad("Memory is nearly full") : ok(e.level === "warn" ? "Memory is getting tight" : "Memory is back to normal");
    case "disk_low":
      return bad("The disk is nearly full");
    case "battery_changed":
      return ok(`${e.on_charger ? "On the charger" : "On battery"}, ${e.battery_percent}%`);
    default:
      return null;
  }
}

/** Newest first, at most LOG_KEEP. The same line again in a row just counts up. */
export class CityLog {
  readonly lines: Array<LogLine & { times: number }> = [];
  private next = 1;
  /** Set while the city shows the past: lines are as old as they were then. */
  private stoppedAt: number | null = null;
  /** The clock `at` is on. */
  now = () => this.stoppedAt ?? performance.now() / 1000;

  /** Shows these lines (oldest first, `ago` in seconds) with the clock stopped. */
  showPast(lines: Array<Omit<LogLine, "id" | "at"> & { ago: number }>) {
    this.stoppedAt = null;
    this.lines.length = 0;
    for (const { ago, ...l } of lines) this.add(l, ago);
    this.stoppedAt = this.now();
  }

  /** Back to these lines, with the clock running. */
  resume(lines: Array<LogLine & { times: number }>) {
    this.stoppedAt = null;
    this.lines.splice(0, this.lines.length, ...lines);
  }

  add(line: Omit<LogLine, "id" | "at">, ago = 0) {
    const top = this.lines[0];
    const at = performance.now() / 1000 - ago;
    if (top && top.text === line.text) {
      top.times++;
      top.at = at;
      top.pid = line.pid;
      return;
    }
    this.lines.unshift({ ...line, id: this.next++, at, times: 1 });
    this.lines.length = Math.min(this.lines.length, LOG_KEEP);
  }

  started(p: ProcessRecord) {
    if (worthALine(p)) this.add({ text: `${p.name} opened`, district: p.district, pid: p.pid, serious: false });
  }

  quit(p: ProcessRecord) {
    this.gone.set(p.name, p.district);
    if (this.gone.size > 200) this.gone.delete(this.gone.keys().next().value!);
    if (worthALine(p)) this.add({ text: `${p.name} quit`, district: p.district, pid: null, serious: false });
  }

  private gone = new Map<string, District>();
  /** Whose district a process that just quit was in (crash reports arrive after the exit). */
  districtOf(name: string): District | null {
    return this.gone.get(name) ?? null;
  }
}

/** Apps opening and quitting are news. Their helpers, and macOS's own comings and goings, happen
 * all the time and would push everything else off the list. */
export const worthALine = (p: ProcessRecord) => p.group_id === p.pid && p.district !== "system";
