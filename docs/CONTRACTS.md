# How the parts talk (Underground)

The data formats between the Rust side, which reads the Mac, and the city that draws it.

Field names are snake_case on both sides (the frontend reads the same names; no camelCase conversion). Units are always in the field name or written next to it. Any value the OS won't give us is `null`, never a guess.

## Process record

The shape every process has in snapshots, deltas, history frames and tool results.

```json
{
  "pid": 412,
  "ppid": 1,
  "name": "Google Chrome Helper (Renderer)",
  "exe_path": "/Applications/Google Chrome.app/Contents/Frameworks/...",
  "kind": "app | system | dev | restricted",
  "district": "browser | dev | creative | communication | media | system | other",
  "group_id": 380,
  "terminal_id": null,
  "container_id": null,
  "cpu_percent": 23.5,
  "memory_bytes": 482344960,
  "threads": 19,
  "disk_read_bytes_per_s": 0,
  "disk_write_bytes_per_s": 12288,
  "started_at_unix_s": 1766035200,
  "restricted": false
}
```

- `cpu_percent`: percent of one core (can exceed 100, like Activity Monitor).
- `group_id`: the PID whose block this building sits on (usually the top-level app ancestor). The collector decides it.
- `terminal_id`: PID of the terminal app window's process this belongs to, or `null`. `container_id`: Docker container ID, or `null`.
- **Never in this record:** command-line arguments, environment variables.

## Events (Rust -> frontend)

Sent with Tauri's event system.

**`snapshot`**: once at start, and on `resync`.
```json
{ "tick": 0, "at_unix_ms": 1766035200000, "processes": [ /* process records */ ] }
```

**`delta`**: every tick that something changed.
```json
{ "tick": 42, "at_unix_ms": 1766035204200,
  "spawned": [ /* full process records */ ],
  "exited": [ 412, 977 ],
  "updated": [ { "pid": 380, "cpu_percent": 61.2, "memory_bytes": 901234688 } ] }
```
`updated` entries carry `pid` plus only the fields that changed. On a tick gap the frontend calls `resync`.

**`connections`**: about once a second.
```json
{ "at_unix_ms": 1766035205000,
  "destinations": [ { "destination_id": "AS15169", "org": "Google", "country_code": "US",
                      "bearing_deg": 210 } ],
  "connections": [ { "pid": 380, "destination_id": "AS15169", "remote_ip": "142.250.69.206",
                     "remote_port": 443, "protocol": "tcp", "bytes_per_s": 52000 } ] }
```
- `destination_id`: the ASN when known, else `"CC:<country>"`, else `"local"` (private addresses) or `"unknown"`.
- `bearing_deg` (0 = north, clockwise): direction from the home city (a setting, default Toronto) to the destination. `null` when unknown.
- `bytes_per_s`: `null` when traffic data isn't available.

**`vitals`**: about once a second.
```json
{ "at_unix_ms": 1766035205000,
  "cpu_cores": [ { "kind": "efficiency", "percent": 12.5 }, { "kind": "performance", "percent": 88.0 } ],
  "cpu_temp_c": 61.0, "gpu_temp_c": 54.0, "fan_rpm": [ 2400 ],
  "cpu_power_w": 8.2, "gpu_power_w": 1.1,
  "memory_used_bytes": 12884901888, "memory_total_bytes": 17179869184,
  "memory_pressure": "normal | warn | critical",
  "battery_percent": 74, "on_charger": false,
  "disk_free_bytes": 48318382080, "disk_total_bytes": 494384795648 }
```
- `cpu_cores`: every core in macOS's order (on Apple Silicon, efficiency cores first), with `kind` (`"performance" | "efficiency"`) and `percent` (0–100, that core's busy share since the last `vitals`). `null` if macOS won't say. Intel Macs report every core as `performance`.

The world falls back to CPU load for weather when temperatures are `null`, and to full daylight when battery is `null` (desktop Macs).

**`city_event`**: whenever something happens. Common envelope, then type-specific fields.
```json
{ "event_id": "e183", "at_unix_ms": 1766035206000, "type": "build_started", "pid": 5121, ... }
```

| `type` | Extra fields |
|---|---|
| `build_started` | `pid`, `tool` (e.g. `"cargo"`), `terminal_id` or `group_id` |
| `build_finished` | `pid`, `tool`, `duration_s`, `exit_status` (`null` if unreadable) |
| `crash` | `process_name`, `pid` (`null` if it wasn't matched to a live building), `report_path` |
| `container_up` / `container_down` | `container_id`, `container_name`, `image` |
| `spike` | `pid`, `metric` (`"cpu" \| "memory"`), `value`, `sustained_s` |
| `memory_pressure_changed` | `level` (`"normal" \| "warn" \| "critical"`) |
| `disk_low` | `disk_free_bytes` |
| `battery_changed` | `battery_percent`, `on_charger` (sent on 5% steps and on plug/unplug) |

Unknown `type` values are ignored by the frontend, never an error.

**`notice`**: the city speaking up on its own (a notable event or a fired watch), worded by a template.
```json
{ "notice_id": "n9", "at_unix_ms": 1766035210000, "source": "event | watch",
  "watch_id": null, "text": "Memory's getting tight. Chrome is using 9 GB.",
  "focus": { "target": "building", "id": 380 }, "severity": "info | warn | serious" }
```
`focus` uses the same targets as a why-chain stop (below), or `null`.

**`watch_fired`**: the rule engine matched a watch (a `notice` with `source: "watch"` follows).
```json
{ "watch_id": "w2", "at_unix_ms": 1766035220000, "matched": { "pid": 380, "value": 104857600 } }
```

**`feature_off`**: something can't run.
```json
{ "feature": "vitals | traffic | geoip | asn | docker | crashes | history",
  "message": "Docker isn't running, so containers aren't shown as compounds." }
```

## Commands (frontend -> Rust)

Tauri commands; each returns JSON or an error string.

| Command | Arguments | Returns |
|---|---|---|
| `resync` | none | nothing (a `snapshot` event follows) |
| `process_details` | `{ "pid": 380 }` | process record + `children: [pid]`, `open_files_count`, `connections`, `recent_events` |
| `why_chain` | `{ "target": "building \| event", "id": 380 }` | `{ "stops": [ stop ] }` (see "Why chains"); an empty list when nothing is known |
| `create_watch` | `{ "label": "...", "rule": {...}, "cooldown_s": 900 }` | the stored watch, or an error saying why the rule isn't supported |
| `list_watches` | none | `[ watch ]` |
| `remove_watch` | `{ "watch_id": "w2" }` | `{ "ok": true }` |
| `history_range` | none | `{ "from_unix_ms": ..., "to_unix_ms": ..., "saved": [ [from, to] ], "events": [ city_event ] }`: `saved` is the stretches there is something for, between them the Mac slept or the app was closed; `null` and empty when nothing is saved yet |
| `history_frame` | `{ "at_unix_ms": ... }` | `{ "at_unix_ms": ..., "processes": [...], "vitals": {...}, "connections": {...} }` (nearest stored frame) |
| `history_frames` | `{ "from_unix_ms": ..., "to_unix_ms": ..., "max_frames": 600 }` | `[ frame ]`, evenly spaced (for the timelapse) |
| `wipe_history` | none | `{ "ok": true }`; deletes everything saved, for good. Recording goes on from empty. The app asks first |
| `save_screenshot` | `{ "png_base64": "...", "labels": false }` | `{ "path": "..." }`, a new file in Pictures/Underground |
| `save_clip` | `{ "mp4_base64": "...", "labels": false }` | the same, for a clip |
| `show_in_finder` | `{ "path": "..." }` | nothing; only files from the two above |
| `set_settings` | `{ "notices": true, "labels": false, "home_lat": 43.65, "home_lon": -79.38 }` | `{ "ok": true }` |

## Watches (watch form -> rule engine)

A watch is plain data the rule engine evaluates every tick. The user makes it with the watch form; `label` is the form's plain-English summary.

```json
{ "watch_id": "w2", "label": "Anything uploads more than 100 MB in 10 minutes",
  "rule": { "metric": "upload_bytes_total | download_bytes_total | cpu_percent | memory_bytes | build_duration_s | temperature_c | battery_percent | event",
            "scope": { "pid": null, "process_name": null, "district": null, "destination_id": null },
            "op": ">", "value": 104857600, "window_s": 600,
            "event_type": null },
  "cooldown_s": 900, "enabled": true }
```
- `metric: "event"` matches a `city_event` of `event_type` (e.g. any `crash`).
- `window_s`: totals and averages are over this window; `null` means "right now".
- Unsupported rules are rejected by `create_watch` with a reason the form can show.

## Why chains (guide -> UI)

`why_chain` returns stops in order, nearest cause first. The UI flies the camera to each stop's target and shows its text. Every number in `text` comes from a field the collector sent; templates never guess.

```json
{ "stops": [
  { "target": "building", "id": 5121, "text": "cargo build, started 12 seconds ago" },
  { "target": "building", "id": 411, "text": "Started from Terminal (window 2)" },
  { "target": "event", "id": "b17", "text": "A build started 3 seconds before the fan sped up" } ] }
```
- `target`: `building | destination | event | district`; `id` is a PID, a `destination_id`, an `event_id` or a district name.

## Fixtures

`src/world/fixtures/` holds JSON files in exactly these shapes:
- `snapshot-small.json` (about 150 processes across all districts, with a terminal and a container), `snapshot-large.json` (about 1,000).
- `tab-storm.json`: snapshot + deltas where the browser district grows from 5 to 60 processes, with `memory_pressure_changed` to `warn` then `critical`.
- `build.json`: `build_started` → busy deltas → `build_finished`.
- `crash.json`: a building, then `crash` and its exit.
- `roads-busy.json`: `connections` with 8–12 destinations.
- `weather.json`: `vitals` with heat, a draining battery, memory pressure and a filling disk.

`generate.mjs` in the same folder makes them. Real sessions are recorded in the same format as `recorded-*.json` (reviewed for anything personal before committing).
