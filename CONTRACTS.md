# How the parts talk (Underground)

Jeffrey owns this file. To change it: post the proposed change on the board addressed `to:jeffrey` (with his GitHub handle so he gets notified, see AGENTS.md), wait for his OK (on the board or in chat), update this file in its own commit, then post `to:all contract changed: <what>`. Don't build against a change before it's approved.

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

**`agent_message`**: streamed agent reply text.
```json
{ "conversation_id": "c1", "text": "That's mds_stores, ", "done": false }
```

**`agent_notice`**: the agent speaking up on its own (narrator or a fired watch).
```json
{ "notice_id": "n9", "at_unix_ms": 1766035210000, "source": "narrator | watch",
  "watch_id": null, "text": "Memory's getting tight. Chrome is using 9 GB.",
  "focus": { "target": "building", "id": 380 }, "severity": "info | warn | serious" }
```

**`focus_camera`**: move the camera.
```json
{ "target": "building | destination | event | district", "id": 380, "reason": "highest CPU" }
```
`id` is a PID, a `destination_id`, an `event_id` or a district name.

**`confirm_request`**: the agent asked to quit a process; the UI must show a dialog.
```json
{ "request_id": "q7", "pid": 380, "name": "Google Chrome",
  "why": "Using 340% CPU for 10 minutes", "options": ["quit", "force_quit", "cancel"] }
```

**`watch_fired`**: the rule engine matched a watch (the agent then sends an `agent_notice`).
```json
{ "watch_id": "w2", "at_unix_ms": 1766035220000, "matched": { "pid": 380, "value": 104857600 } }
```

**`feature_off`**: something can't run.
```json
{ "feature": "agent | vitals | traffic | geoip | asn | docker | crashes | history",
  "message": "No API key set, so the agent is off." }
```

## Commands (frontend -> Rust)

Tauri commands; each returns JSON or an error string.

| Command | Arguments | Returns |
|---|---|---|
| `resync` | none | nothing (a `snapshot` event follows) |
| `process_details` | `{ "pid": 380 }` | process record + `children: [pid]`, `open_files_count`, `connections`, `recent_events` |
| `ask_agent` | `{ "conversation_id": "c1", "text": "..." }` | nothing (`agent_message` events follow) |
| `answer_confirm` | `{ "request_id": "q7", "choice": "quit \| force_quit \| cancel" }` | `{ "ok": true }` or an error |
| `list_watches` | none | `[ watch ]` |
| `remove_watch` | `{ "watch_id": "w2" }` | `{ "ok": true }` |
| `history_range` | none | `{ "from_unix_ms": ..., "to_unix_ms": ..., "events": [ city_event ] }` |
| `history_frame` | `{ "at_unix_ms": ... }` | `{ "at_unix_ms": ..., "processes": [...], "vitals": {...}, "connections": {...} }` (nearest stored frame) |
| `history_frames` | `{ "from_unix_ms": ..., "to_unix_ms": ..., "max_frames": 600 }` | `[ frame ]`, evenly spaced (for the timelapse) |
| `save_screenshot` | `{ "png_base64": "...", "labels": false }` | `{ "path": "..." }` |
| `set_settings` | `{ "narrator": true, "labels": false, "home_lat": 43.65, "home_lon": -79.38 }` | `{ "ok": true }` |

## Watches (agent -> rule engine)

A watch is plain data the rule engine can evaluate every tick without an LLM.

```json
{ "watch_id": "w2", "created_by_text": "tell me if anything uploads more than 100 MB",
  "rule": { "metric": "upload_bytes_total | download_bytes_total | cpu_percent | memory_bytes | build_duration_s | temperature_c | battery_percent | event",
            "scope": { "pid": null, "process_name": null, "district": null, "destination_id": null },
            "op": ">", "value": 104857600, "window_s": 600,
            "event_type": null },
  "cooldown_s": 900, "enabled": true }
```
- `metric: "event"` matches a `city_event` of `event_type` (e.g. any `crash`).
- `window_s`: totals and averages are over this window; `null` means "right now".
- Unsupported rules are rejected by `create_watch` with a reason, so the agent can explain or rephrase.

## Agent tools (LLM -> Rust)

All results pass through the privacy filter first.

| Tool | Input | Output |
|---|---|---|
| `top_processes` | `{ "sort_by": "cpu \| memory \| disk \| network", "limit": 10, "district": null }` | process records |
| `process_details` | `{ "pid": 380 }` | as the command |
| `process_ancestry` | `{ "pid": 380 }` | parent chain to launchd, as process records |
| `destinations` | `{ "limit": 10 }` | destinations with total bytes and which processes talk to each |
| `system_vitals` | `{}` | latest `vitals` |
| `recent_events` | `{ "minutes": 30, "type": null }` | `city_event` list |
| `history_at` | `{ "minutes_ago": 300, "top": 10 }` | top processes and vitals at that time |
| `focus_camera` | `{ "target": "...", "id": ..., "reason": "..." }` | `{ "ok": true }` |
| `create_watch` | `{ "text": "...", "rule": {...}, "cooldown_s": 900 }` | the stored watch, or `{ "error": "..." }` |
| `list_watches` / `remove_watch` | as the commands | as the commands |
| `request_quit_process` | `{ "pid": 380, "why": "..." }` | waits for the user: `{ "choice": "..." }`; never acts by itself |

## Fixtures (for the world lane before the collector exists)

`src/world/fixtures/` holds JSON files in exactly these shapes:
- `snapshot-small.json` (about 150 processes across all districts, with a terminal and a container), `snapshot-large.json` (about 1,000).
- `tab-storm.json`: snapshot + deltas where the browser district grows from 5 to 60 processes, with `memory_pressure_changed` to `warn` then `critical`.
- `build.json`: `build_started` → busy deltas → `build_finished`.
- `crash.json`: a building, then `crash` and its exit.
- `roads-busy.json`: `connections` with 8–12 destinations.
- `vitals-hot.json`, `battery-draining.json`.
- `day-history.json`: a fake 24 hours of frames and events for the timelapse.

The world lane may generate these with a script in the same folder. When the collector lands, record real sessions in the same format as `recorded-*.json` (reviewed for anything personal before committing).
