import { describe, expect, it } from "vitest";
import { newDraft, toLabel, toRule } from "./watches";

describe("watch form", () => {
  it("makes the docs/CONTRACTS.md example", () => {
    const d = newDraft("upload");
    expect(toLabel(d)).toBe("Anything uploads more than 100 MB in 10 minutes");
    expect(toRule(d)).toEqual({
      metric: "upload_bytes_total",
      scope: { pid: null, process_name: null, district: null, destination_id: null },
      op: ">",
      value: 104857600,
      window_s: 600,
      event_type: null,
    });
  });

  it("says each kind as a sentence", () => {
    expect(toLabel({ ...newDraft("cpu", "Notes"), window_s: null })).toBe("Notes goes over 100% CPU");
    expect(toLabel(newDraft("cpu"))).toBe("Anything averages more than 100% CPU for 5 minutes");
    expect(toLabel({ ...newDraft("build"), amount: 1 })).toBe("A build takes longer than 1 minute");
    expect(toLabel(newDraft("battery"))).toBe("The battery drops below 20%");
    expect(toLabel(newDraft("event", "Notes"))).toBe("Notes crashes");
  });

  it("battery is below, events carry only their type, and an app only counts where it fits", () => {
    expect(toRule(newDraft("battery", "Notes"))).toMatchObject({ op: "<", value: 20, scope: { process_name: null } });
    expect(toRule({ ...newDraft("event", "Notes"), event: "disk_low" })).toMatchObject({ value: null, event_type: "disk_low", scope: { process_name: null } });
    expect(toRule(newDraft("build"))).toMatchObject({ value: 300, window_s: null });
  });
});
