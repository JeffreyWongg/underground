import { describe, expect, it } from "vitest";
import { CityLog, eventText, LOG_KEEP } from "./cityLog";
import type { CityEvent, ProcessRecord } from "./contracts";

const ev = (e: object) => ({ event_id: "e", at_unix_ms: 0, ...e }) as CityEvent;
const text = (e: object) => eventText(ev(e), (pid) => (pid === 1 ? "node" : undefined))?.text;

describe("the recent list", () => {
  it("says what happened in plain words", () => {
    expect(text({ type: "build_finished", tool: "cargo", duration_s: 4.21, exit_status: null })).toBe("cargo finished in 4.2 s");
    expect(text({ type: "build_finished", tool: "npm", duration_s: 40, exit_status: 1 })).toBe("npm failed in 40 s");
    expect(text({ type: "spike", pid: 1, metric: "cpu" })).toBe("node is working hard");
    expect(text({ type: "crash", process_name: "Notes" })).toBe("Notes crashed");
    expect(text({ type: "something_new" })).toBeUndefined();
  });

  it("counts repeats and forgets old lines", () => {
    const log = new CityLog();
    for (let i = 0; i < 3; i++) log.add({ text: "mdworker opened", district: "system", pid: i, serious: false });
    expect(log.lines).toHaveLength(1);
    expect(log.lines[0].times).toBe(3);
    for (let i = 0; i < 100; i++) log.add({ text: `line ${i}`, district: null, pid: null, serious: false });
    expect(log.lines).toHaveLength(LOG_KEEP);
    expect(log.lines[0].text).toBe("line 99");
  });

  it("mentions apps, not their helpers or macOS's own processes", () => {
    const log = new CityLog();
    const p = (pid: number, group_id: number, district: string) => ({ pid, group_id, district, name: `p${pid}` }) as ProcessRecord;
    for (const q of [p(1, 1, "browser"), p(2, 1, "browser"), p(3, 3, "system")]) {
      log.started(q);
      log.quit(q);
    }
    expect(log.lines.map((l) => l.text)).toEqual(["p1 quit", "p1 opened"]);
    // A helper's district is still known, for a crash report that comes after it.
    expect(log.districtOf("p2")).toBe("browser");
  });

  it("gives long builds in minutes", () => {
    const done = (duration_s: number) => eventText({ event_id: "e", at_unix_ms: 0, type: "build_finished", tool: "cargo", duration_s }, () => undefined)!.text;
    expect([done(4.21), done(75), done(3642)]).toEqual(["cargo finished in 4.2 s", "cargo finished in 75 s", "cargo finished in 61 min"]);
  });
});
