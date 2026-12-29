import { describe, expect, it } from "vitest";
import type { Connections } from "../../app/data/contracts";
import { destKey, summarise } from "./netPlan";

describe("who the Mac talks to", () => {
  it("one cloud per organisation", () => {
    expect(destKey({ destination_id: "AS15169", org: "Google LLC" })).toBe(destKey({ destination_id: "AS396982", org: "Google LLC" }));
    expect(destKey({ destination_id: "AS14618", org: "Amazon.com, Inc." })).toBe("amazon com");
    expect(destKey({ destination_id: "CC:FR", org: null })).toBe("CC:FR");
  });

  it("summarises connections into one cloud per company", () => {
    const c: Connections = {
      at_unix_ms: 0,
      destinations: [
        { destination_id: "AS15169", org: "Google LLC", country_code: "US", bearing_deg: 259 },
        { destination_id: "AS396982", org: "Google LLC", country_code: "US", bearing_deg: 259 },
        { destination_id: "local", org: null, country_code: null, bearing_deg: null },
        { destination_id: "AS1", org: "Tiny Co", country_code: "SG", bearing_deg: null },
      ],
      connections: [
        { pid: 1, destination_id: "AS15169", remote_ip: "192.0.2.1", remote_port: 443, protocol: "tcp", bytes_per_s: 1000 },
        { pid: 1, destination_id: "AS396982", remote_ip: "192.0.2.2", remote_port: 443, protocol: "tcp", bytes_per_s: 500 },
        { pid: 2, destination_id: "AS15169", remote_ip: "192.0.2.1", remote_port: 443, protocol: "udp", bytes_per_s: null },
        { pid: 3, destination_id: "local", remote_ip: "192.168.1.2", remote_port: 53, protocol: "udp", bytes_per_s: 10 },
        { pid: 3, destination_id: "AS1", remote_ip: "192.0.2.9", remote_port: 443, protocol: "tcp", bytes_per_s: 10 },
      ],
    };
    const dests = summarise(c);
    // Local traffic gets no cloud; a company in a country we can't place still does.
    expect([...dests.keys()]).toEqual(["google", "tiny"]);
    expect(dests.get("google")).toMatchObject({ connections: 3, bytesPerS: 1500 });
  });
});
