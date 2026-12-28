//! CONTRACTS.md shapes the collector emits. Field names are the contract's (snake_case).
//! Never in here: command-line arguments, environment variables.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    App,
    System,
    Dev,
    Restricted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum District {
    Browser,
    Dev,
    Creative,
    Communication,
    Media,
    System,
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize)]
pub struct ProcessRecord {
    pub pid: u32,
    pub ppid: u32,
    pub name: String,
    pub exe_path: String,
    pub kind: Kind,
    pub district: District,
    pub group_id: u32,
    pub terminal_id: Option<u32>,
    pub container_id: Option<String>,
    pub cpu_percent: Option<f32>,
    pub memory_bytes: Option<u64>,
    pub threads: Option<u32>,
    pub disk_read_bytes_per_s: Option<u64>,
    pub disk_write_bytes_per_s: Option<u64>,
    /// `null` when macOS won't say (root-owned and sandboxed processes, without admin rights).
    pub started_at_unix_s: Option<u64>,
    pub restricted: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub tick: u64,
    pub at_unix_ms: u64,
    pub processes: Vec<ProcessRecord>,
}

/// `pid` plus only the fields that changed.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ProcessUpdate {
    pub pid: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_percent: Option<Option<f32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory_bytes: Option<Option<u64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disk_read_bytes_per_s: Option<Option<u64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disk_write_bytes_per_s: Option<Option<u64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restricted: Option<bool>,
}

impl ProcessUpdate {
    pub fn is_empty(&self) -> bool {
        self.cpu_percent.is_none()
            && self.memory_bytes.is_none()
            && self.disk_read_bytes_per_s.is_none()
            && self.disk_write_bytes_per_s.is_none()
            && self.restricted.is_none()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Delta {
    pub tick: u64,
    pub at_unix_ms: u64,
    pub spawned: Vec<ProcessRecord>,
    pub exited: Vec<u32>,
    pub updated: Vec<ProcessUpdate>,
}

impl Delta {
    pub fn is_empty(&self) -> bool {
        self.spawned.is_empty() && self.exited.is_empty() && self.updated.is_empty()
    }
}

/// CONTRACTS.md `city_event`: the common envelope, then the type's own fields.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CityEvent {
    pub event_id: String,
    pub at_unix_ms: u64,
    #[serde(flatten)]
    pub kind: EventKind,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EventKind {
    BuildStarted { pid: u32, tool: String, group_id: u32, terminal_id: Option<u32> },
    BuildFinished { pid: u32, tool: String, duration_s: f64, exit_status: Option<i32> },
    /// `pid` is `null` when the crash couldn't be matched to a building seen in the last
    /// `crashes` window.
    Crash { process_name: String, pid: Option<u32>, report_path: String },
    /// `metric` is "cpu" or "memory"; `value` is percent of one core or bytes.
    Spike { pid: u32, metric: &'static str, value: f64, sustained_s: f64 },
    ContainerUp { container_id: String, container_name: String, image: String },
    ContainerDown { container_id: String, container_name: String, image: String },
    MemoryPressureChanged { level: &'static str },
    DiskLow { disk_free_bytes: u64 },
    BatteryChanged { battery_percent: f32, on_charger: bool },
}

/// CONTRACTS.md `feature_off`: something can't run.
#[derive(Debug, Clone, Serialize)]
pub struct FeatureOff {
    pub feature: &'static str,
    pub message: String,
}

impl CityEvent {
    /// The building this event happened to, if any.
    pub fn pid(&self) -> Option<u32> {
        match &self.kind {
            EventKind::BuildStarted { pid, .. } | EventKind::BuildFinished { pid, .. } => Some(*pid),
            EventKind::Crash { pid, .. } => *pid,
            EventKind::Spike { pid, .. } => Some(*pid),
            EventKind::ContainerUp { .. }
            | EventKind::ContainerDown { .. }
            | EventKind::MemoryPressureChanged { .. }
            | EventKind::DiskLow { .. }
            | EventKind::BatteryChanged { .. } => None,
        }
    }
}

/// CONTRACTS.md `vitals`, about once a second. Fields not read yet (temperatures, fans, power:
/// SMC and IOReport, later in M3) are `null`; the world already falls back when they are.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Vitals {
    pub at_unix_ms: u64,
    pub cpu_cores: Option<Vec<super::cores::CoreLoad>>,
    pub cpu_temp_c: Option<f32>,
    pub gpu_temp_c: Option<f32>,
    pub fan_rpm: Option<Vec<u32>>,
    pub cpu_power_w: Option<f32>,
    pub gpu_power_w: Option<f32>,
    pub memory_used_bytes: Option<u64>,
    pub memory_total_bytes: Option<u64>,
    pub memory_pressure: Option<String>,
    pub battery_percent: Option<f32>,
    pub on_charger: Option<bool>,
    pub disk_free_bytes: Option<u64>,
    pub disk_total_bytes: Option<u64>,
}

#[cfg(test)]
mod tests {
    #[test]
    fn city_events_match_the_contract_shape() {
        let e = CityEvent { event_id: "b1".into(), at_unix_ms: 5, kind: EventKind::BuildFinished { pid: 9, tool: "cargo".into(), duration_s: 12.5, exit_status: None } };
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            serde_json::json!({ "event_id": "b1", "at_unix_ms": 5, "type": "build_finished", "pid": 9, "tool": "cargo", "duration_s": 12.5, "exit_status": null })
        );
    }

    use super::*;

    #[test]
    fn update_serializes_only_changed_fields() {
        let u = ProcessUpdate { pid: 7, cpu_percent: Some(Some(12.5)), memory_bytes: Some(None), ..Default::default() };
        assert_eq!(serde_json::to_string(&u).unwrap(), r#"{"pid":7,"cpu_percent":12.5,"memory_bytes":null}"#);
    }

    #[test]
    fn enums_are_lowercase() {
        assert_eq!(serde_json::to_string(&District::Communication).unwrap(), r#""communication""#);
        assert_eq!(serde_json::to_string(&Kind::Restricted).unwrap(), r#""restricted""#);
    }
}
