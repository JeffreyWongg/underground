//! Docker containers (PLAN.md Part 1, "City events"): if Docker is running, list its running
//! containers and send `container_up` / `container_down` as they come and go.
//!
//! We ask Docker's local Engine API, `GET /containers/json` (running containers only), over its
//! unix socket: `$DOCKER_HOST` when it is a `unix://` path, else Docker Desktop's
//! `~/.docker/run/docker.sock`, else `/var/run/docker.sock`. Checked on Jeffrey's Mac: Docker
//! Desktop 4.51 (Engine 28.5.2, API 1.51), `/var/run/docker.sock` links to the Desktop socket.
//! Plain HTTP/1.0, so the answer is never chunked and the connection closes when it's sent.
//!
//! We read only `Id`, `Names` and `Image`. The container's command, environment and labels are
//! never read or kept.
//!
//! On a Mac, Docker Desktop runs containers inside a Linux virtual machine, so their processes are
//! not Mac processes: `container_id` on process records stays `null` there.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

use serde_json::Value;

use crate::collector::record::EventKind;

/// How often the background thread asks Docker.
pub const POLL: Duration = Duration::from_secs(2);
const TIMEOUT: Duration = Duration::from_secs(2);
/// A list of containers is small; refuse anything absurd.
const MAX_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Container {
    /// The short id (12 characters), as `docker ps` shows it.
    pub id: String,
    pub name: String,
    pub image: String,
}

/// Where Docker's socket is, or `None` if there's no candidate on disk.
pub fn socket_path() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(h) = std::env::var("DOCKER_HOST")
        && let Some(p) = h.strip_prefix("unix://")
    {
        candidates.push(PathBuf::from(p));
    }
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(PathBuf::from(home).join(".docker/run/docker.sock"));
    }
    candidates.push(PathBuf::from("/var/run/docker.sock"));
    candidates.into_iter().find(|p| p.exists())
}

/// Running containers, or an error saying why Docker couldn't be asked.
pub fn list(socket: &std::path::Path) -> Result<Vec<Container>, String> {
    let mut s = UnixStream::connect(socket).map_err(|e| format!("can't reach Docker ({e})"))?;
    s.set_read_timeout(Some(TIMEOUT)).map_err(|e| e.to_string())?;
    s.set_write_timeout(Some(TIMEOUT)).map_err(|e| e.to_string())?;
    s.write_all(b"GET /containers/json HTTP/1.0\r\nHost: docker\r\n\r\n").map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    s.take(MAX_BYTES).read_to_end(&mut buf).map_err(|e| format!("Docker didn't answer ({e})"))?;
    let text = String::from_utf8_lossy(&buf);
    let (head, body) = text.split_once("\r\n\r\n").ok_or("Docker's answer was cut short")?;
    let status = head.split_whitespace().nth(1).unwrap_or("");
    if status != "200" {
        return Err(format!("Docker answered {status}"));
    }
    parse(body)
}

/// Reads `Id`, `Names` and `Image` from a `/containers/json` answer.
pub fn parse(body: &str) -> Result<Vec<Container>, String> {
    let v: Value = serde_json::from_str(body).map_err(|e| format!("Docker's answer isn't JSON ({e})"))?;
    let arr = v.as_array().ok_or("Docker's answer isn't a list")?;
    Ok(arr
        .iter()
        .filter_map(|c| {
            let id: String = c.get("Id")?.as_str()?.chars().take(12).collect();
            let name = c
                .get("Names")
                .and_then(Value::as_array)
                .and_then(|n| n.first())
                .and_then(Value::as_str)
                .map(|n| n.trim_start_matches('/').to_string())
                .unwrap_or_else(|| id.clone());
            let image = c.get("Image").and_then(Value::as_str).unwrap_or("").to_string();
            (!id.is_empty()).then_some(Container { id, name, image })
        })
        .collect())
}

/// Asks Docker every `POLL` on its own thread (so a slow Docker never delays a tick) and hands
/// the answers to the collector. `None` means Docker isn't reachable right now.
pub struct DockerWatcher {
    rx: mpsc::Receiver<Option<Vec<Container>>>,
}

impl DockerWatcher {
    pub fn start() -> Self {
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("docker".into())
            .spawn(move || {
                loop {
                    let r = socket_path().and_then(|p| list(&p).ok());
                    if tx.send(r).is_err() {
                        return; // the collector is gone
                    }
                    std::thread::sleep(POLL);
                }
            })
            .expect("spawn docker thread");
        Self { rx }
    }

    /// The newest answer since the last call, if any.
    pub fn poll(&self) -> Option<Option<Vec<Container>>> {
        self.rx.try_iter().last()
    }
}

/// Turns successive container lists into `container_up` / `container_down` events.
#[derive(Default)]
pub struct Containers {
    known: BTreeMap<String, Container>,
}

impl Containers {
    /// `now`: the newest list (`None` when Docker isn't reachable: every known container is down).
    pub fn update(&mut self, now: Option<Vec<Container>>) -> Vec<EventKind> {
        let now: BTreeMap<String, Container> = now.unwrap_or_default().into_iter().map(|c| (c.id.clone(), c)).collect();
        let mut out = Vec::new();
        for (id, c) in &self.known {
            if !now.contains_key(id) {
                out.push(down(c));
            }
        }
        for (id, c) in &now {
            if !self.known.contains_key(id) {
                out.push(up(c));
            }
        }
        self.known = now;
        out
    }

    /// `container_up` for every container running now (after a snapshot, which starts the
    /// frontend from scratch).
    pub fn announce_all(&self) -> Vec<EventKind> {
        self.known.values().map(up).collect()
    }
}

fn up(c: &Container) -> EventKind {
    EventKind::ContainerUp { container_id: c.id.clone(), container_name: c.name.clone(), image: c.image.clone() }
}

fn down(c: &Container) -> EventKind {
    EventKind::ContainerDown { container_id: c.id.clone(), container_name: c.name.clone(), image: c.image.clone() }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shape of a real `/containers/json` entry (Engine API 1.51), trimmed; Command and Labels are
    // there in the real answer and must be ignored.
    const BODY: &str = r#"[{"Id":"addce723a2b3f00d5e1c0ffee","Names":["/test-db"],"Image":"pgvector/pgvector:pg16",
        "Command":"docker-entrypoint.sh postgres --secret","Labels":{"k":"v"},"State":"running"},
        {"Id":"0123456789abcdef","Names":[],"Image":"alpine"}]"#;

    #[test]
    fn reads_id_name_and_image_only() {
        let cs = parse(BODY).unwrap();
        assert_eq!(cs[0], Container { id: "addce723a2b3".into(), name: "test-db".into(), image: "pgvector/pgvector:pg16".into() });
        assert_eq!(cs[1].name, "0123456789ab", "no name: falls back to the short id");
        let json = serde_json::to_string(&up(&cs[0])).unwrap();
        assert!(!json.contains("secret") && !json.contains("entrypoint"), "{json}");
    }

    #[test]
    fn ups_and_downs_follow_the_list() {
        let a = Container { id: "a".into(), name: "web".into(), image: "nginx".into() };
        let b = Container { id: "b".into(), name: "db".into(), image: "postgres".into() };
        let mut c = Containers::default();
        let ev = c.update(Some(vec![a.clone()]));
        assert!(matches!(&ev[..], [EventKind::ContainerUp { container_id, .. }] if container_id == "a"));
        assert!(c.update(Some(vec![a.clone()])).is_empty(), "nothing changed");
        let ev = c.update(Some(vec![b.clone()]));
        assert_eq!(ev.len(), 2);
        assert!(matches!(&ev[0], EventKind::ContainerDown { container_id, .. } if container_id == "a"));
        assert!(matches!(&ev[1], EventKind::ContainerUp { container_id, .. } if container_id == "b"));
        assert_eq!(c.announce_all().len(), 1);
        let ev = c.update(None);
        assert!(matches!(&ev[..], [EventKind::ContainerDown { container_id, .. }] if container_id == "b"), "Docker quit");
    }

    #[test]
    fn events_serialize_in_the_contract_shape() {
        let c = Container { id: "a".into(), name: "web".into(), image: "nginx".into() };
        let v = serde_json::to_value(up(&c)).unwrap();
        assert_eq!(v["type"], "container_up");
        assert_eq!(v["container_id"], "a");
        assert_eq!(v["container_name"], "web");
        assert_eq!(v["image"], "nginx");
        assert_eq!(serde_json::to_value(down(&c)).unwrap()["type"], "container_down");
    }
}
