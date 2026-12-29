#!/usr/bin/env node
// Generates the world fixtures in the CONTRACTS.md shapes. Deterministic: same output every run.
// Run: node src/world/fixtures/generate.mjs
//
// Single snapshots (snapshot-*.json) are a bare `snapshot` event payload.
// Sequences (calm.json, tab-storm.json) are:
//   { description, snapshot, timeline: [ { at_offset_ms, event: "delta" | "city_event", payload } ] }
// where `payload` is exactly the CONTRACTS.md event payload.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = dirname(fileURLToPath(import.meta.url));
const T0_MS = 1766035200000; // fixed start time so files are stable
const MB = 1024 * 1024;

function rng(seed) {
  // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Catalog: top-level apps with their helpers. mem in MB, cpu in % of one core.
// `scale` = how many of a helper to add per unit of the size factor.
// ---------------------------------------------------------------------------
const APP = (district, name, bundle, mem, cpu, kids = []) => ({ district, name, bundle, mem, cpu, kids });
const KID = (name, count, mem, cpu, exe) => ({ name, count, mem, cpu, exe });

const APPS = [
  APP("browser", "Google Chrome", "Google Chrome", 420, 4, [
    KID("Google Chrome Helper (Renderer)", 14, 160, 1.5),
    KID("Google Chrome Helper (GPU)", 1, 320, 6),
    KID("Google Chrome Helper", 4, 45, 0.3),
  ]),
  APP("browser", "Safari", "Safari", 210, 1.5, [
    KID("com.apple.WebKit.WebContent", 6, 120, 0.8, "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent"),
    KID("com.apple.WebKit.Networking", 1, 40, 0.4, "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking"),
    KID("com.apple.WebKit.GPU", 1, 60, 1, "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU"),
  ]),
  APP("dev", "Code", "Visual Studio Code", 380, 3, [
    KID("Code Helper (Renderer)", 4, 260, 2),
    KID("Code Helper (Plugin)", 3, 180, 1.2),
    KID("Code Helper (GPU)", 1, 120, 1.5),
    KID("rust-analyzer", 1, 900, 4, "/Users/dev/.vscode/extensions/rust-lang.rust-analyzer/server/rust-analyzer"),
  ]),
  APP("dev", "Xcode", "Xcode", 700, 1, [KID("SourceKitService", 1, 400, 0.5), KID("XCBBuildService", 1, 150, 0.2)]),
  APP("dev", "Docker Desktop", "Docker", 200, 1, [KID("com.docker.backend", 1, 140, 1.2), KID("com.docker.virtualization", 1, 2100, 6)]),
  APP("creative", "Figma", "Figma", 340, 2, [KID("Figma Helper (Renderer)", 3, 420, 3), KID("Figma Helper (GPU)", 1, 230, 4)]),
  APP("creative", "Pixelmator Pro", "Pixelmator Pro", 520, 0.5),
  APP("creative", "Blender", "Blender", 880, 0.8),
  APP("communication", "Slack", "Slack", 260, 1.2, [KID("Slack Helper (Renderer)", 3, 210, 1), KID("Slack Helper (GPU)", 1, 110, 0.8), KID("Slack Helper", 1, 40, 0.2)]),
  APP("communication", "Discord", "Discord", 210, 0.9, [KID("Discord Helper (Renderer)", 2, 240, 1.4), KID("Discord Helper (GPU)", 1, 90, 0.6)]),
  APP("communication", "Messages", "Messages", 140, 0.3),
  APP("communication", "Mail", "Mail", 190, 0.4, [KID("com.apple.MailServiceAgent", 1, 30, 0.1)]),
  APP("communication", "zoom.us", "zoom.us", 310, 2.5, [KID("caphost", 1, 60, 0.5)]),
  APP("media", "Music", "Music", 230, 1.8, [KID("AMPLibraryAgent", 1, 40, 0.2)]),
  APP("media", "Spotify", "Spotify", 290, 2.2, [KID("Spotify Helper (Renderer)", 2, 180, 1), KID("Spotify Helper (GPU)", 1, 90, 0.8)]),
  APP("media", "Photos", "Photos", 330, 0.3, [KID("photoanalysisd", 1, 210, 0.4, "/System/Library/PrivateFrameworks/PhotoAnalysis.framework/Versions/A/Support/photoanalysisd")]),
  APP("media", "QuickTime Player", "QuickTime Player", 110, 0.2),
  APP("other", "1Password", "1Password", 260, 0.6, [KID("1Password Helper", 1, 60, 0.2)]),
  APP("other", "Raycast", "Raycast", 180, 0.5),
  APP("other", "Notion", "Notion", 300, 0.7, [KID("Notion Helper (Renderer)", 2, 200, 0.6)]),
  APP("other", "Obsidian", "Obsidian", 230, 0.4, [KID("Obsidian Helper (Renderer)", 1, 170, 0.3)]),
  APP("other", "Rectangle", "Rectangle", 45, 0.1),
];

// System daemons: [name, mem MB, cpu %, instances, restricted]
const DAEMONS = [
  ["kernel_task", 3500, 9, 1, true], ["WindowServer", 520, 12, 1, false], ["mds", 90, 1, 1, true],
  ["mds_stores", 310, 3, 1, true], ["mdworker_shared", 22, 0.4, 6, false], ["Finder", 180, 0.3, 1, false],
  ["Dock", 110, 0.4, 1, false], ["SystemUIServer", 40, 0.1, 1, false], ["ControlCenter", 70, 0.3, 1, false],
  ["NotificationCenter", 90, 0.2, 1, false], ["coreaudiod", 35, 1.1, 1, true], ["bluetoothd", 28, 0.6, 1, true],
  ["cfprefsd", 9, 0.1, 3, false], ["distnoted", 7, 0.1, 2, false], ["trustd", 22, 0.2, 2, false],
  ["logd", 48, 0.8, 1, true], ["syslogd", 12, 0.1, 1, true], ["configd", 14, 0.2, 1, true],
  ["powerd", 8, 0.1, 1, true], ["opendirectoryd", 30, 0.1, 1, true], ["notifyd", 6, 0.2, 1, true],
  ["UserEventAgent", 18, 0.1, 2, false], ["loginwindow", 60, 0.1, 1, false], ["airportd", 24, 0.3, 1, true],
  ["sharingd", 40, 0.2, 1, false], ["rapportd", 22, 0.1, 1, false], ["nsurlsessiond", 26, 0.2, 2, false],
  ["cloudd", 55, 0.3, 1, false], ["bird", 38, 0.2, 1, false], ["softwareupdated", 30, 0.1, 1, true],
  ["spotlightknowledged", 45, 0.2, 1, false], ["corespotlightd", 50, 0.3, 1, false], ["siriactionsd", 30, 0.1, 1, false],
  ["locationd", 26, 0.2, 1, true], ["symptomsd", 20, 0.1, 1, true], ["mediaremoted", 16, 0.1, 1, false],
  ["backupd", 34, 0.1, 1, true], ["fseventsd", 20, 0.6, 1, true], ["diskarbitrationd", 10, 0.1, 1, true],
  ["securityd", 18, 0.2, 1, true], ["tccd", 14, 0.1, 2, false], ["secd", 22, 0.1, 1, false],
  ["accountsd", 28, 0.1, 1, false], ["usernoted", 18, 0.1, 1, false], ["lsd", 16, 0.1, 2, false],
  ["runningboardd", 22, 0.3, 1, true], ["thermalmonitord", 8, 0.1, 1, true], ["hidd", 16, 0.4, 1, true],
  ["contextstored", 20, 0.1, 1, false], ["remindd", 30, 0.1, 1, false], ["CalendarAgent", 40, 0.1, 1, false],
];

const LARGE_EXTRA_DAEMONS = [
  "com.apple.dock.extra", "AirPlayXPCHelper", "AppSSODaemon", "ContinuityCaptureAgent", "CoreLocationAgent",
  "IMDPersistenceAgent", "ManagedClient", "PerfPowerServices", "ReportCrash", "ScreenTimeAgent", "SafariBookmarksSyncAgent",
  "TextInputMenuAgent", "ViewBridgeAuxiliary", "WiFiAgent", "akd", "amfid", "appleaccountd", "apsd", "assistantd",
  "biomed", "callservicesd", "cdpd", "colorsync.displayservices", "commerce", "containermanagerd", "coreduetd",
  "corekdld", "ctkd", "dasd", "deleted", "dmd", "duetexpertd", "familycircled", "fileproviderd", "findmydeviced",
  "followupd", "gamecontrollerd", "homed", "iconservicesagent", "identityservicesd", "imagent", "intelligenceplatformd",
  "kernelmanagerd", "keyboardservicesd", "knowledge-agent", "mapspushd", "mobileassetd", "networkserviceproxy",
  "nehelper", "parsecd", "pboard", "pkd", "progressd", "searchpartyd", "sharedfilelistd", "siriknowledged",
  "suggestd", "swcd", "sysmond", "talagent", "translationd", "triald", "universalaccessd", "usbd", "watchdogd",
  "weatherd", "wifip2pd", "xpcproxy",
];

const TERMINALS = [
  ["Terminal", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", [["zsh", 6, 0], ["node", 140, 2.5], ["zsh", 6, 0]]],
  ["Ghostty", "/Applications/Ghostty.app/Contents/MacOS/ghostty", [["zsh", 6, 0], ["cargo", 60, 0.5], ["zsh", 6, 0], ["vim", 14, 0.1]]],
];

const CONTAINERS = [
  ["3f9c2a1b7d4e", "postgres", 120, 0.8],
  ["8a7b6c5d4e3f", "redis-server", 30, 0.4],
  ["1d2e3f4a5b6c", "node", 160, 1.5],
];

// ---------------------------------------------------------------------------


// Thread counts shaped like a real Mac's (measured 2026-12-18 with the collector on Jeffrey's M2,
// 337 readable processes): most daemons have under 5 threads, a few dozen have 12-35, a handful more.
function daemonThreads(r) {
  const x = r();
  if (x < 0.59) return 2 + Math.floor(r() * 3);
  if (x < 0.71) return 5 + Math.floor(r() * 7);
  if (x < 0.88) return 12 + Math.floor(r() * 8);
  if (x < 0.96) return 20 + Math.floor(r() * 15);
  if (x < 0.99) return 35 + Math.floor(r() * 35);
  return 70 + Math.floor(r() * 60);
}

function buildCity({ seed, size, browserOnlyMain = false }) {
  const r = rng(seed);
  const jitter = (v, amt = 0.35) => v * (1 + (r() * 2 - 1) * amt);
  const procs = [];
  let nextPid = 2;
  const startBase = Math.floor(T0_MS / 1000) - 6 * 3600;

  const add = (rec) => {
    const p = {
      pid: rec.pid ?? nextPid,
      ppid: rec.ppid ?? 1,
      name: rec.name,
      exe_path: rec.exe_path,
      kind: rec.kind,
      district: rec.district,
      group_id: rec.group_id ?? rec.pid ?? nextPid,
      terminal_id: rec.terminal_id ?? null,
      container_id: rec.container_id ?? null,
      cpu_percent: rec.restricted ? null : round1(Math.max(0, jitter(rec.cpu, 0.8))),
      memory_bytes: rec.restricted && rec.name !== "kernel_task" ? null : Math.round(jitter(rec.mem) * MB),
      threads: rec.restricted ? null : Math.max(1, Math.round(jitter(rec.threads ?? daemonThreads(r), 0.3))),
      disk_read_bytes_per_s: rec.restricted ? null : r() < 0.2 ? Math.round(r() * 200000) : 0,
      disk_write_bytes_per_s: rec.restricted ? null : r() < 0.2 ? Math.round(r() * 120000) : 0,
      started_at_unix_s: rec.started ?? startBase + Math.round(r() * 3600),
      restricted: !!rec.restricted,
    };
    if (rec.pid == null) nextPid += 1 + Math.floor(r() * 40);
    procs.push(p);
    return p;
  };

  add({ pid: 0, ppid: 0, group_id: 0, name: "kernel_task", exe_path: "", kind: "restricted", district: "system", mem: 3500, cpu: 9, restricted: true, started: startBase - 60 });
  add({ pid: 1, ppid: 0, group_id: 1, name: "launchd", exe_path: "/sbin/launchd", kind: "system", district: "system", mem: 18, cpu: 0.2, started: startBase - 60 });

  for (const [name, mem, cpu, n, restricted] of DAEMONS) {
    if (name === "kernel_task") continue;
    const count = Math.max(1, Math.round(n * (name === "mdworker_shared" || name === "cfprefsd" ? size * size : size)));
    for (let i = 0; i < count; i++) {
      add({ name, exe_path: `/usr/libexec/${name}`, kind: restricted ? "restricted" : "system", district: "system", mem, cpu, restricted, started: startBase + Math.round(r() * 600) });
    }
  }
  if (size > 2) {
    const extra = Math.round(LARGE_EXTRA_DAEMONS.length * (size - 1));
    for (let i = 0; i < extra; i++) {
      const name = LARGE_EXTRA_DAEMONS[i % LARGE_EXTRA_DAEMONS.length];
      add({ name, exe_path: `/System/Library/PrivateFrameworks/${name}`, kind: "system", district: "system", mem: 8 + r() * 40, cpu: r() * 0.3, started: startBase + Math.round(r() * 1200) });
    }
  }

  for (const app of APPS) {
    const exe = `/Applications/${app.bundle}.app/Contents/MacOS/${app.name}`;
    const root = add({ name: app.name, exe_path: exe, kind: "app", district: app.district, mem: app.mem, cpu: app.cpu, threads: 30 + Math.round(r() * r() * 90) });
    root.group_id = root.pid;
    for (const kid of app.kids) {
      let count = Math.max(1, Math.round(kid.count * (kid.count > 2 ? size : 1)));
      if (browserOnlyMain && app.district === "browser") count = app.name !== "Google Chrome" ? 0 : kid.name.includes("Renderer") ? 2 : 1;
      for (let i = 0; i < count; i++) {
        add({
          name: kid.name,
          exe_path: kid.exe ?? `/Applications/${app.bundle}.app/Contents/Frameworks/${kid.name}.app/Contents/MacOS/${kid.name}`,
          kind: "app", district: app.district, mem: kid.mem, cpu: kid.cpu, ppid: root.pid, group_id: root.pid, threads: 8 + Math.round(r() * 24),
        });
      }
    }
    if (browserOnlyMain && app.name === "Safari") {
      // tab-storm starts with Chrome only: remove Safari again.
      const idx = procs.indexOf(root);
      procs.splice(idx, 1);
    }
  }

  const termCount = size > 2 ? 4 : 2;
  for (let t = 0; t < termCount; t++) {
    const [name, exe, shells] = TERMINALS[t % TERMINALS.length];
    const term = add({ name, exe_path: exe, kind: "app", district: "dev", mem: 90, cpu: 0.4 });
    term.group_id = term.pid;
    term.terminal_id = term.pid;
    let parent = term.pid;
    for (const [sname, smem, scpu] of shells) {
      const kind = sname === "zsh" || sname === "vim" ? "system" : "dev";
      const exePath = sname === "zsh" ? "/bin/zsh" : sname === "vim" ? "/usr/bin/vim" : `/opt/homebrew/bin/${sname}`;
      const s = add({ name: sname, exe_path: exePath, kind, district: "dev", mem: smem, cpu: scpu, ppid: parent, group_id: term.pid, terminal_id: term.pid });
      parent = sname === "zsh" ? s.pid : parent;
    }
  }

  const docker = procs.find((p) => p.name === "com.docker.backend");
  for (const [id, name, mem, cpu] of CONTAINERS) {
    add({ name, exe_path: `/usr/local/bin/${name}`, kind: "dev", district: "dev", mem, cpu, ppid: docker.pid, group_id: docker.group_id, container_id: id });
  }

  // Fill toward the target count with more renderers and workers, spread over districts.
  return { procs, r, add, nextPid: () => nextPid };
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function snapshotOf(procs) {
  return { tick: 0, at_unix_ms: T0_MS, processes: procs };
}

function padTo(city, target) {
  const fillers = [
    ["browser", "Google Chrome", "Google Chrome Helper (Renderer)", 140, 1],
    ["system", "launchd", "mdworker_shared", 20, 0.3],
    ["communication", "Slack", "Slack Helper (Renderer)", 150, 0.6],
    ["dev", "Code", "Code Helper (Plugin)", 120, 0.8],
    ["system", "launchd", "com.apple.WebKit.WebContent", 90, 0.4],
    ["media", "Spotify", "Spotify Helper (Renderer)", 110, 0.5],
    ["creative", "Figma", "Figma Helper (Renderer)", 300, 1.2],
  ];
  let i = 0;
  while (city.procs.length < target) {
    const [district, rootName, name, mem, cpu] = fillers[i++ % fillers.length];
    const root = city.procs.find((p) => p.name === rootName);
    const exe = root.kind === "app" ? `${root.exe_path.replace(/\/MacOS\/.*$/, "")}/Frameworks/${name}` : `/usr/libexec/${name}`;
    city.add({ name, exe_path: exe, kind: root.kind === "app" ? "app" : "system", district, mem, cpu, ppid: root.pid, group_id: root.group_id });
  }
}

// ---------------------------------------------------------------------------
// Sequences
// ---------------------------------------------------------------------------

const TICK_MS = 200;

function cloneProcs(procs) {
  return new Map(procs.map((p) => [p.pid, { ...p }]));
}

/** Gentle activity: CPU random walk, slow memory drift, mdworkers coming and going. */
function calmSequence(city, seconds) {
  const r = city.r;
  const live = cloneProcs(city.procs);
  const timeline = [];
  let pid = city.nextPid() + 100;
  const busy = [...live.values()].filter((p) => !p.restricted);
  const launchd = 1;
  for (let tick = 1; tick <= (seconds * 1000) / TICK_MS; tick++) {
    const updated = [];
    const spawned = [];
    const exited = [];
    for (let k = 0; k < 18; k++) {
      const p = busy[Math.floor(r() * busy.length)];
      if (!live.has(p.pid)) continue;
      const base = p.cpu_percent ?? 0;
      // occasional bursts so a few buildings flare and settle
      // mostly idle, now and then one process works hard for a moment
      const next = r() < 0.012 ? 25 + r() * 90 : Math.max(0, base * 0.8 + r() * 0.3 * (p.district === "browser" ? 1.5 : 1));
      const change = { pid: p.pid, cpu_percent: round1(next) };
      if (r() < 0.25 && p.memory_bytes != null) {
        p.memory_bytes = Math.max(MB, Math.round(p.memory_bytes * (1 + (r() - 0.48) * 0.04)));
        change.memory_bytes = p.memory_bytes;
      }
      p.cpu_percent = change.cpu_percent;
      updated.push(change);
    }
    // bursts settle within a couple of seconds
    for (const p of busy) {
      if (live.has(p.pid) && (p.cpu_percent ?? 0) > 8 && !updated.some((u) => u.pid === p.pid)) {
        p.cpu_percent = round1(p.cpu_percent * 0.82);
        updated.push({ pid: p.pid, cpu_percent: p.cpu_percent });
      }
    }
    if (tick % 15 === 0) {
      if (r() < 0.6) {
        const w = {
          pid: pid, ppid: launchd, name: "mdworker_shared", exe_path: "/System/Library/Frameworks/CoreServices.framework/Frameworks/Metadata.framework/Versions/A/Support/mdworker_shared",
          kind: "system", district: "system", group_id: pid, terminal_id: null, container_id: null, cpu_percent: round1(5 + r() * 20),
          memory_bytes: Math.round((12 + r() * 20) * MB), threads: 4, disk_read_bytes_per_s: Math.round(r() * 400000), disk_write_bytes_per_s: 0,
          started_at_unix_s: Math.floor((T0_MS + tick * TICK_MS) / 1000), restricted: false,
        };
        pid += 7;
        live.set(w.pid, w);
        busy.push(w);
        spawned.push({ ...w });
      } else {
        const workers = [...live.values()].filter((p) => p.name === "mdworker_shared");
        if (workers.length > 2) {
          const w = workers[Math.floor(r() * workers.length)];
          live.delete(w.pid);
          exited.push(w.pid);
        }
      }
    }
    timeline.push({
      at_offset_ms: tick * TICK_MS,
      event: "delta",
      payload: { tick, at_unix_ms: T0_MS + tick * TICK_MS, spawned, exited, updated },
    });
  }
  return timeline;
}

/** Browser grows from 5 to 60 processes over ~40 s; memory pressure goes to warn, then critical. */
function tabStormSequence(city) {
  const r = city.r;
  const chrome = city.procs.find((p) => p.name === "Google Chrome");
  const timeline = [];
  let pid = city.nextPid() + 500;
  let browserCount = city.procs.filter((p) => p.district === "browser").length;
  let chromeMem = chrome.memory_bytes;
  const renderers = [];
  let tick = 0;
  let eventN = 1;
  const quietTicks = 15; // 3 s of calm first
  for (; tick < quietTicks; tick++) {
    timeline.push({ at_offset_ms: (tick + 1) * TICK_MS, event: "delta", payload: { tick: tick + 1, at_unix_ms: T0_MS + (tick + 1) * TICK_MS, spawned: [], exited: [], updated: [] } });
  }
  let warned = false;
  let critical = false;
  // Worded as the guide does (src-tauri/src/guide/notices.rs), from this fixture's own numbers.
  const helpers = city.procs.filter((p) => p.group_id === chrome.pid && p.pid !== chrome.pid);
  const memoryNotice = (lead, severity) => {
    const all = [...helpers, ...renderers];
    const sum = chromeMem + all.reduce((a, p) => a + (p.memory_bytes ?? 0), 0);
    timeline.push({
      at_offset_ms: tick * TICK_MS, event: "notice",
      payload: { notice_id: `n${severity}`, at_unix_ms: T0_MS + tick * TICK_MS, source: "event", watch_id: null,
                 text: `${lead} Google Chrome is using ${(sum / 1024 ** 3).toFixed(1)} GB across ${all.length + 1} processes.`,
                 focus: { target: "building", id: chrome.pid }, severity },
    });
  };
  while (browserCount < 60) {
    tick++;
    const spawned = [];
    const updated = [];
    // 1 to 3 new tabs every other tick
    if (tick % 2 === 0) {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n && browserCount < 60; i++) {
        const rec = {
          pid, ppid: chrome.pid, name: "Google Chrome Helper (Renderer)",
          exe_path: "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)",
          kind: "app", district: "browser", group_id: chrome.pid, terminal_id: null, container_id: null,
          cpu_percent: round1(40 + r() * 60), memory_bytes: Math.round((60 + r() * 80) * MB), threads: 18,
          disk_read_bytes_per_s: 0, disk_write_bytes_per_s: 0, started_at_unix_s: Math.floor((T0_MS + tick * TICK_MS) / 1000), restricted: false,
        };
        pid += 3;
        browserCount++;
        renderers.push({ ...rec });
        spawned.push(rec);
      }
    }
    // pages finish loading: CPU settles, memory grows
    for (const rp of renderers) {
      if (r() < 0.3) {
        rp.cpu_percent = round1(Math.max(0.5, rp.cpu_percent * 0.6));
        rp.memory_bytes = Math.min(Math.round(rp.memory_bytes * (1.05 + r() * 0.08)), 900 * MB);
        updated.push({ pid: rp.pid, cpu_percent: rp.cpu_percent, memory_bytes: rp.memory_bytes });
      }
    }
    chromeMem += Math.round(8 * MB);
    updated.push({ pid: chrome.pid, cpu_percent: round1(30 + r() * 50), memory_bytes: chromeMem });
    timeline.push({ at_offset_ms: tick * TICK_MS, event: "delta", payload: { tick, at_unix_ms: T0_MS + tick * TICK_MS, spawned, exited: [], updated } });

    if (!warned && browserCount >= 30) {
      warned = true;
      timeline.push({ at_offset_ms: tick * TICK_MS, event: "city_event", payload: { event_id: `e${eventN++}`, at_unix_ms: T0_MS + tick * TICK_MS, type: "memory_pressure_changed", level: "warn" } });
      memoryNotice("Memory's getting tight.", "warn");
    }
    if (!critical && browserCount >= 55) {
      critical = true;
      timeline.push({ at_offset_ms: tick * TICK_MS, event: "city_event", payload: { event_id: `e${eventN++}`, at_unix_ms: T0_MS + tick * TICK_MS, type: "memory_pressure_changed", level: "critical" } });
      memoryNotice("Memory's nearly full.", "serious");
    }
  }
  // 5 s of the storm settling
  for (let i = 0; i < 25; i++) {
    tick++;
    const updated = renderers.filter(() => r() < 0.2).map((rp) => ({ pid: rp.pid, cpu_percent: round1(r() * 3) }));
    timeline.push({ at_offset_ms: tick * TICK_MS, event: "delta", payload: { tick, at_unix_ms: T0_MS + tick * TICK_MS, spawned: [], exited: [], updated } });
  }
  return timeline;
}

// ---------------------------------------------------------------------------

function write(name, data) {
  const path = join(OUT, name);
  writeFileSync(path, JSON.stringify(data) + "\n");
  const n = data.processes?.length ?? data.snapshot?.processes.length;
  console.log(`${name}: ${n} processes${data.timeline ? `, ${data.timeline.length} timeline entries` : ""}`);
}

const small = buildCity({ seed: 7, size: 1 });
padTo(small, 150);
write("snapshot-small.json", snapshotOf(small.procs));

const large = buildCity({ seed: 11, size: 3 });
padTo(large, 1000);
write("snapshot-large.json", snapshotOf(large.procs));

const calm = buildCity({ seed: 7, size: 1 });
padTo(calm, 150);
write("calm.json", {
  description: "snapshot-small plus 60 s of everyday activity: CPU wandering, Spotlight workers coming and going.",
  snapshot: snapshotOf(calm.procs),
  timeline: calmSequence(calm, 60),
});

/** A cargo build in Terminal (rustc workers come and go, CPU busy) that succeeds after ~12 s, then
 * a `cargo test` that fails (exit status 101) so the failure flag can be seen. */
function buildSequence(city) {
  const r = city.r;
  const term = city.procs.find((p) => p.name === "Terminal");
  const shell = city.procs.find((p) => p.ppid === term.pid) ?? term;
  const timeline = [];
  let tick = 0;
  let pid = city.nextPid() + 500;
  let eid = 0;
  const at = (ms) => T0_MS + ms;
  const proc = (name, exe, ppid, mem, cpu, threads) => ({
    pid: pid++, ppid, name, exe_path: exe, kind: "dev", district: term.district, group_id: term.pid,
    terminal_id: null, container_id: null, cpu_percent: cpu, memory_bytes: Math.round(mem * MB), threads,
    disk_read_bytes_per_s: 0, disk_write_bytes_per_s: Math.round(r() * 2e6), started_at_unix_s: null, restricted: false,
  });
  const delta = (ms, change) => timeline.push({ at_offset_ms: ms, event: "delta", payload: { tick: ++tick, at_unix_ms: at(ms), spawned: [], exited: [], updated: [], ...change } });
  const event = (ms, type, fields) => timeline.push({ at_offset_ms: ms, event: "city_event", payload: { event_id: `e${++eid}`, at_unix_ms: at(ms), type, ...fields } });

  const runBuild = (startMs, lengthMs, tool, exitStatus) => {
    const cargo = proc("cargo", "/Users/demo/.rustup/toolchains/stable-aarch64-apple-darwin/bin/cargo", shell.pid, 60, 4, 12);
    cargo.started_at_unix_s = Math.floor(at(startMs) / 1000);
    delta(startMs, { spawned: [cargo] });
    event(startMs + 10, "build_started", { pid: cargo.pid, tool, group_id: term.pid, terminal_id: null });
    let live = [];
    for (let ms = startMs + 400; ms < startMs + lengthMs; ms += 400) {
      const spawned = [];
      const exited = [];
      // rustc workers: up to 6 at once, each a few seconds of heavy CPU
      if (live.length < 6 && r() < 0.6) {
        const w = proc("rustc", "/Users/demo/.rustup/toolchains/stable-aarch64-apple-darwin/bin/rustc", cargo.pid, 120 + r() * 600, 95 + r() * 5, 2);
        spawned.push(w);
        live.push({ pid: w.pid, until: ms + 1500 + r() * 4000 });
      }
      for (const w of live) if (w.until <= ms) exited.push(w.pid);
      live = live.filter((w) => w.until > ms);
      const updated = live.filter((w) => !spawned.some((s) => s.pid === w.pid)).map((w) => ({ pid: w.pid, cpu_percent: round1(80 + r() * 20) }));
      delta(ms, { spawned, exited, updated });
    }
    const end = startMs + lengthMs;
    delta(end, { exited: [...live.map((w) => w.pid), cargo.pid] });
    event(end + 10, "build_finished", { pid: cargo.pid, tool, duration_s: lengthMs / 1000, exit_status: exitStatus });
  };
  runBuild(1500, 12000, "cargo", 0);
  runBuild(19000, 6000, "cargo", 101);
  return timeline;
}

// Crashes (M2): two apps hang at full CPU for a moment, exit, and a crash report follows
// ~0.3 s later (measured on a real crash: 0.16-0.37 s), matched to the building.
function crashSequence(city, lengthS) {
  const timeline = [];
  let tick = 0;
  let eid = 0;
  const at = (ms) => T0_MS + ms;
  const delta = (ms, change) => timeline.push({ at_offset_ms: ms, event: "delta", payload: { tick: ++tick, at_unix_ms: at(ms), spawned: [], exited: [], updated: [], ...change } });
  const tallest = (district) =>
    city.procs.filter((p) => p.district === district && p.pid === p.group_id).sort((a, b) => b.memory_bytes - a.memory_bytes)[0];
  const crash = (ms, victim) => {
    delta(ms, { updated: [{ pid: victim.pid, cpu_percent: 99.8 }] });
    delta(ms + 1500, { updated: [{ pid: victim.pid, cpu_percent: 100.0 }] });
    delta(ms + 2500, { exited: [victim.pid] });
    timeline.push({
      at_offset_ms: ms + 2800, event: "city_event",
      payload: { event_id: `c${++eid}`, at_unix_ms: at(ms + 2800), type: "crash", process_name: victim.name, pid: victim.pid,
                 report_path: `/Users/demo/Library/Logs/DiagnosticReports/${victim.name}-2026-12-19-120000.ips` },
    });
    timeline.push({
      at_offset_ms: ms + 2800, event: "notice",
      payload: { notice_id: `nc${eid}`, at_unix_ms: at(ms + 2800), source: "event", watch_id: null, text: `${victim.name} crashed.`,
                 focus: { target: "event", id: `c${eid}` }, severity: "warn" },
    });
  };
  crash(1500, tallest("creative") ?? tallest("other"));
  crash(12000, tallest("media") ?? tallest("communication"));
  delta(lengthS * 1000, {});
  return timeline;
}

// Docker (M2): containers come up as compounds, one more joins, one stops. On a Mac the
// containers' processes live in Docker Desktop's Linux VM, so (unlike the other fixtures) none
// of them are buildings here.
function containersSequence(lengthS) {
  const timeline = [];
  let eid = 0;
  const at = (ms) => T0_MS + ms;
  const ev = (ms, type, [id, name, image]) =>
    timeline.push({ at_offset_ms: ms, event: "city_event",
      payload: { event_id: `d${++eid}`, at_unix_ms: at(ms), type, container_id: id, container_name: name, image } });
  const db = ["3f9c2a1b7d4e", "test-db", "pgvector/pgvector:pg16"];
  const cache = ["8a7b6c5d4e3f", "cache", "redis:7"];
  const api = ["1d2e3f4a5b6c", "api", "node:22-alpine"];
  ev(1500, "container_up", db);
  ev(3000, "container_up", cache);
  ev(9000, "container_up", api);
  ev(20000, "container_down", cache);
  timeline.push({ at_offset_ms: lengthS * 1000, event: "delta", payload: { tick: 1, at_unix_ms: at(lengthS * 1000), spawned: [], exited: [], updated: [] } });
  return timeline;
}

// Weather (M3): one vitals a second. The battery drains from 100% to 8% off the charger (the sun
// sets), the charger goes back in at 34 s (dawn); the CPU heats from 55 to 97 °C and cools; memory
// pressure goes warn at 12 s, critical at 20 s, normal at 34 s; the disk fills from 9% free to 1%.
function weatherSequence(lengthS) {
  const timeline = [];
  let eid = 0;
  const at = (ms) => T0_MS + ms;
  const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
  const total = 494384795648;
  let pressure = "normal";
  for (let s = 0; s <= lengthS; s++) {
    const charging = s >= 34;
    const battery = charging ? Math.round(lerp(8, 12, (s - 34) / 6)) : Math.round(lerp(100, 8, s / 30));
    const temp = s < 22 ? lerp(55, 97, (s - 4) / 14) : lerp(97, 58, (s - 22) / 10);
    const level = s >= 34 ? "normal" : s >= 20 ? "critical" : s >= 12 ? "warn" : "normal";
    if (level !== pressure) {
      pressure = level;
      timeline.push({ at_offset_ms: s * 1000, event: "city_event", payload: { event_id: `v${++eid}`, at_unix_ms: at(s * 1000), type: "memory_pressure_changed", level } });
    }
    timeline.push({
      at_offset_ms: s * 1000, event: "vitals",
      payload: {
        at_unix_ms: at(s * 1000), cpu_cores: null, cpu_temp_c: round1(temp), gpu_temp_c: round1(temp - 12), fan_rpm: [],
        cpu_power_w: round1(lerp(1, 21, (temp - 55) / 42)), gpu_power_w: 0.1,
        memory_used_bytes: Math.round(lerp(9, 15.6, s / 20) * 1024 ** 3), memory_total_bytes: 16 * 1024 ** 3, memory_pressure: level,
        battery_percent: battery, on_charger: charging,
        disk_free_bytes: Math.round(total * lerp(0.09, 0.01, s / 28)), disk_total_bytes: total,
      },
    });
  }
  timeline.push({ at_offset_ms: lengthS * 1000, event: "delta", payload: { tick: 1, at_unix_ms: at(lengthS * 1000), spawned: [], exited: [], updated: [] } });
  return timeline;
}

// Busy roads (M3): connections once a second to 11 destinations plus the local network, with
// traffic that comes and goes: a big download in the browser district (8-20 s), an upload from
// the dev district (25-35 s), a destination that appears (15 s) and one that goes away (40 s).
// Bearings are computed from Toronto to the same country positions the collector uses
// (Natural Earth label points, src-tauri/src/collector/net/countries.rs). Addresses are documentation ranges.
const COUNTRY_POS = { US: [39.5385, -97.4826], CA: [60.3243, -101.9107], IE: [53.0787, -7.7986], DE: [50.9617, 9.6783], JP: [36.1425, 138.4422] };
function bearingFromToronto(cc) {
  const rad = Math.PI / 180;
  const [la1, lo1] = [43.65 * rad, -79.38 * rad];
  const [la2, lo2] = COUNTRY_POS[cc].map((v) => v * rad);
  const y = Math.sin(lo2 - lo1) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(lo2 - lo1);
  return round1(((Math.atan2(y, x) / rad) + 360) % 360);
}
const ROAD_DESTS = [
  ["AS15169", "Google LLC", "US"], ["AS14618", "Amazon.com, Inc.", "US"], ["AS13335", "Cloudflare, Inc.", "US"],
  ["AS714", "Apple Inc.", "US"], ["AS8075", "Microsoft Corporation", "US"], ["AS32934", "Facebook, Inc.", "US"],
  ["AS36459", "GitHub, Inc.", "US"], ["AS16509", "Amazon.com, Inc.", "IE"], ["AS24940", "Hetzner Online GmbH", "DE"],
  ["AS2516", "KDDI CORPORATION", "JP"], ["AS54113", "Fastly, Inc.", "CA"],
];
function roadsSequence(city, lengthS) {
  const r = city.r;
  const timeline = [];
  const roots = (d) => city.procs.filter((p) => p.district === d && !p.restricted).slice(0, 4);
  const plan = {
    browser: ["AS15169", "AS13335", "AS32934", "AS14618", "AS54113"],
    communication: ["AS8075", "AS16509", "AS13335"],
    dev: ["AS36459", "AS24940", "AS14618"],
    media: ["AS714", "AS2516", "AS54113"],
    creative: ["AS14618", "AS714"],
    system: ["AS714", "local"],
    other: ["AS15169", "local"],
  };
  const socks = [];
  let n = 0;
  for (const [district, dests] of Object.entries(plan)) {
    for (const p of roots(district)) {
      for (const d of dests) {
        if (r() < 0.35) continue;
        n++;
        const ip = d === "local" ? `192.168.1.${10 + (n % 200)}` : [`192.0.2.`, `198.51.100.`, `203.0.113.`][n % 3] + (1 + (n * 7) % 250);
        socks.push({ pid: p.pid, district, destination_id: d, remote_ip: ip, remote_port: d === "local" ? 5353 : 443, protocol: r() < 0.85 ? "tcp" : "udp", base: r() * 20000 });
      }
    }
  }
  const download = socks.find((c) => c.district === "browser" && c.destination_id === "AS15169") ?? socks[0];
  const upload = socks.find((c) => c.district === "dev" && c.destination_id === "AS36459") ?? socks[1];
  for (let s = 0; s <= lengthS; s++) {
    const live = socks.filter((c) => !(c.destination_id === "AS2516" && s < 15) && !(c.destination_id === "AS24940" && s >= 40));
    const connections = live.map((c) => {
      let b = c.base * (0.5 + r());
      if (c === download && s >= 8 && s < 20) b = 6e6 * (0.9 + 0.2 * r());
      if (c === upload && s >= 25 && s < 35) b = 2e6 * (0.9 + 0.2 * r());
      if (r() < 0.3) b = 0;
      return { pid: c.pid, destination_id: c.destination_id, remote_ip: c.remote_ip, remote_port: c.remote_port, protocol: c.protocol, bytes_per_s: s === 0 ? null : Math.round(b) };
    });
    const used = new Set(connections.map((c) => c.destination_id));
    const destinations = [
      ...ROAD_DESTS.filter(([id]) => used.has(id)).map(([id, org, cc]) => ({ destination_id: id, org, country_code: cc, bearing_deg: bearingFromToronto(cc) })),
      ...(used.has("local") ? [{ destination_id: "local", org: null, country_code: null, bearing_deg: null }] : []),
    ];
    timeline.push({ at_offset_ms: s * 1000, event: "connections", payload: { at_unix_ms: T0_MS + s * 1000, destinations, connections } });
  }
  timeline.push({ at_offset_ms: lengthS * 1000, event: "delta", payload: { tick: 1, at_unix_ms: T0_MS + lengthS * 1000, spawned: [], exited: [], updated: [] } });
  return timeline;
}

// Spikes, births and deaths, disk (M2): one app pins the CPU (spike after 10 s, as the collector
// does), another grows past 2 GB (memory spike), one writes hard in bursts (heavy writes shake the
// ground), one reads steadily, and short-lived workers come and go downtown.
function activitySequence(city, lengthS) {
  const r = city.r;
  const timeline = [];
  let tick = 0;
  let eid = 0;
  let pid = city.nextPid() + 700;
  const at = (ms) => T0_MS + ms;
  const top = (district) =>
    city.procs.filter((p) => p.district === district && p.pid === p.group_id && !p.restricted).sort((a, b) => b.memory_bytes - a.memory_bytes)[0];
  const hog = top("dev") ?? top("other");
  const grower = top("creative") ?? top("communication");
  const writer = top("media") ?? top("other");
  const reader = top("browser") ?? top("other");
  const memStart = grower.memory_bytes;
  const workers = [];
  for (let ms = TICK_MS; ms <= lengthS * 1000; ms += TICK_MS) {
    const updated = [];
    const spawned = [];
    const exited = [];
    const events = [];
    // CPU hog from 2 s to 30 s.
    if (ms >= 2000 && ms < 30000) updated.push({ pid: hog.pid, cpu_percent: round1(130 + r() * 40) });
    if (ms === 30000) updated.push({ pid: hog.pid, cpu_percent: 4.2 });
    if (ms === 12000) events.push({ type: "spike", pid: hog.pid, metric: "cpu", value: 151.3, sustained_s: 10 });
    // Memory: grows to 2.6 GB between 2 s and 8 s, crossing 2 GB around 6.5 s.
    if (ms >= 2000 && ms <= 8000 && ms % 400 === 0) {
      const k = (ms - 2000) / 6000;
      updated.push({ pid: grower.pid, memory_bytes: Math.round(memStart + (2600 * MB - memStart) * k) });
    }
    if (ms === 16600) events.push({ type: "spike", pid: grower.pid, metric: "memory", value: 2600 * MB, sustained_s: 10 });
    // Disk: heavy write bursts at 4-10 s and 22-26 s; a steady reader.
    const heavy = (ms >= 4000 && ms < 10000) || (ms >= 22000 && ms < 26000);
    if (ms % 1000 === 0) {
      updated.push({ pid: writer.pid, disk_write_bytes_per_s: heavy ? Math.round((60 + r() * 40) * MB) : Math.round(r() * 200e3) });
      updated.push({ pid: reader.pid, disk_read_bytes_per_s: Math.round((4 + r() * 4) * MB) });
    }
    // Workers: one every 2.4 s from 1 s on, each lives about 5 s.
    if (ms >= 1000 && ms % 2400 === 1000 % 2400) {
      const w = {
        pid: pid++, ppid: 1, name: "mdworker_shared", exe_path: "/System/Library/Frameworks/CoreServices.framework/Frameworks/Metadata.framework/Versions/A/Support/mdworker_shared",
        kind: "system", district: "system", group_id: 0, terminal_id: null, container_id: null, cpu_percent: round1(5 + r() * 20),
        memory_bytes: Math.round((8 + r() * 30) * MB), threads: 3, disk_read_bytes_per_s: Math.round(r() * 600e3), disk_write_bytes_per_s: 0,
        started_at_unix_s: Math.floor(at(ms) / 1000), restricted: false,
      };
      w.group_id = w.pid;
      spawned.push(w);
      workers.push({ pid: w.pid, until: ms + 4000 + r() * 2000 });
    }
    for (const w of workers) if (w.until <= ms && w.until > ms - TICK_MS) exited.push(w.pid);
    if (updated.length || spawned.length || exited.length)
      timeline.push({ at_offset_ms: ms, event: "delta", payload: { tick: ++tick, at_unix_ms: at(ms), spawned, exited, updated } });
    for (const e of events)
      timeline.push({ at_offset_ms: ms + 10, event: "city_event", payload: { event_id: `s${++eid}`, at_unix_ms: at(ms + 10), ...e } });
  }
  return timeline;
}

// Performance runs (M1 step 6): busy cities at the two sizes PLAN.md asks about.
const busy500 = buildCity({ seed: 13, size: 2 });
padTo(busy500, 500);
write("busy-500.json", {
  description: "500 processes with 60 s of everyday activity (for fps measurements).",
  snapshot: snapshotOf(busy500.procs),
  timeline: calmSequence(busy500, 60),
});

const busy1000 = buildCity({ seed: 11, size: 3 });
padTo(busy1000, 1000);
write("busy-1000.json", {
  description: "snapshot-large plus 60 s of everyday activity (for fps measurements).",
  snapshot: snapshotOf(busy1000.procs),
  timeline: calmSequence(busy1000, 60),
});

const buildCityFx = buildCity({ seed: 7, size: 1 });
padTo(buildCityFx, 150);
write("build.json", {
  description: "snapshot-small, then a 12 s cargo build in Terminal (rustc workers, busy CPU) that succeeds, then a 6 s one that fails (exit status 101).",
  snapshot: snapshotOf(buildCityFx.procs),
  timeline: buildSequence(buildCityFx),
});

const crashCity = buildCity({ seed: 5, size: 1 });
padTo(crashCity, 150);
write("crash.json", {
  description: "snapshot-small, then two apps freeze at full CPU, exit and leave a crash report (crash event ~0.3 s after the exit).",
  snapshot: snapshotOf(crashCity.procs),
  timeline: crashSequence(crashCity, 40),
});

const dockerCity = buildCity({ seed: 13, size: 1 });
dockerCity.procs = dockerCity.procs.filter((p) => p.container_id == null);
padTo(dockerCity, 150);
write("containers.json", {
  description: "snapshot-small (no container processes, as on a Mac), then three Docker containers come up as compounds and one stops.",
  snapshot: snapshotOf(dockerCity.procs),
  timeline: containersSequence(30),
});

const weatherCity = buildCity({ seed: 17, size: 1 });
padTo(weatherCity, 150);
write("weather.json", {
  description: "snapshot-small, then 42 s of vitals: the battery drains (sunset) and the charger goes back in (dawn), the CPU heats up and cools, memory pressure floods the streets, the disk fills and the ground cracks.",
  snapshot: snapshotOf(weatherCity.procs),
  timeline: weatherSequence(42),
});

const roadsCity = buildCity({ seed: 23, size: 1 });
padTo(roadsCity, 150);
write("roads-busy.json", {
  description: "snapshot-small, then 45 s of connections to 11 companies in 5 countries plus the local network: a 6 MB/s download in the browser district, a 2 MB/s upload from the dev district, one destination appearing and one going away.",
  snapshot: snapshotOf(roadsCity.procs),
  timeline: roadsSequence(roadsCity, 45),
});

const activityCity = buildCity({ seed: 9, size: 1 });
padTo(activityCity, 150);
write("activity.json", {
  description: "snapshot-small, then a CPU spike, a memory spike (grows past 2 GB), heavy disk-write bursts, a steady reader, and short-lived workers born and dying downtown.",
  snapshot: snapshotOf(activityCity.procs),
  timeline: activitySequence(activityCity, 40),
});

const storm = buildCity({ seed: 21, size: 1, browserOnlyMain: true });
storm.procs = storm.procs.filter((p) => p.district !== "browser" || p.group_id === storm.procs.find((q) => q.name === "Google Chrome").pid);
write("tab-storm.json", {
  description: "Browser district grows from 5 to 60 processes; memory pressure goes to warn at 30, critical at 55.",
  snapshot: snapshotOf(storm.procs),
  timeline: tabStormSequence(storm),
});
