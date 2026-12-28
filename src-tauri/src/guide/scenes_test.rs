//! Plays the recorded scenes (src-tauri/scenes/) through the why chains. What each one must say
//! was written from what was staged, before looking at what the chain said.

use super::scenes::{Scene, is_pid, load};
use super::why::{StopId, chain};
use super::words;
use crate::collector::record::EventKind;

/// Where the cause has to be named: the stop's target, and words it must contain.
enum At {
    /// A building stop on this role's process.
    Role(&'static str),
    Event,
    Destination,
}

struct Expect {
    scene: &'static str,
    at: At,
    says: &'static str,
    /// Words no stop may contain: the wrong cause.
    never: &'static [&'static str],
}

const EXPECT: &[Expect] = &[
    Expect { scene: "build", at: At::Event, says: "Part of a cargo build", never: &["no clearer cause"] },
    Expect { scene: "install", at: At::Event, says: "Part of an npm install", never: &["cargo", "no clearer cause"] },
    Expect { scene: "bystander", at: At::Role("recorder"), says: "Started by record_scenes", never: &["cargo", "build"] },
    Expect { scene: "runaway", at: At::Event, says: "CPU for 1", never: &["build", "no clearer cause"] },
    Expect { scene: "crash-quiet", at: At::Event, says: "No spike came before it", never: &["it was running at", "had grown"] },
    Expect { scene: "crash-busy", at: At::Event, says: "before, it was running at", never: &["No spike", "had grown"] },
    Expect { scene: "disk-full", at: At::Role("writer"), says: "scene-writer is writing", never: &["No app"] },
    Expect { scene: "many-tabs", at: At::Role("browser"), says: "other processes, it holds", never: &["build that", "a spike"] },
    Expect { scene: "talking", at: At::Destination, says: "Talking to Anthropic", never: &["Google"] },
    Expect { scene: "background", at: At::Role("service"), says: "no clearer cause", never: &["build that", "a spike"] },
];

fn read(name: &str) -> Scene {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("scenes").join(format!("{name}.json"));
    load(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{name}: {e}"))).unwrap()
}

#[test]
fn every_recorded_scene_names_the_right_cause() {
    for x in EXPECT {
        let s = read(x.scene);
        let stops = chain(&s.latest, &s.target, s.now_ms);
        let told: Vec<&str> = stops.iter().map(|t| t.text.as_str()).collect();
        let named = stops.iter().any(|t| {
            t.text.contains(x.says)
                && match x.at {
                    // The recorder isn't a staged process; its name is in the sentence.
                    At::Role("recorder") => t.target == "building",
                    At::Role(r) => is_pid(&t.id, s.roles[r]),
                    At::Event => t.target == "event",
                    At::Destination => t.target == "destination",
                }
        });
        assert!(named, "{} ({}) should say \"{}\", said {told:#?}", x.scene, s.what, x.says);
        for wrong in x.never {
            assert!(!told.iter().any(|t| t.contains(wrong)), "{} says \"{wrong}\": {told:#?}", x.scene);
        }
        // Every stop can be flown to: the building is there, the event is known.
        for t in &stops {
            match &t.id {
                StopId::Pid(p) => assert!(s.latest.records.contains_key(p), "{}: no building {p}", x.scene),
                StopId::Name(n) if t.target == "event" => assert!(s.latest.events.iter().any(|e| e.event_id == *n)),
                StopId::Name(_) => {}
            }
        }
    }
}

/// Every number a chain could rightly state about this scene, as the chain would word it.
fn measured(s: &Scene) -> Vec<String> {
    let l = &s.latest;
    let ago = |ms: u64| words::duration(s.now_ms.saturating_sub(ms) as f64 / 1000.0);
    let mut out = Vec::new();
    for r in l.records.values() {
        let block: Vec<_> = l.records.values().filter(|x| x.group_id == r.pid).collect();
        out.extend(r.memory_bytes.map(words::bytes));
        out.push(words::bytes(block.iter().filter_map(|x| x.memory_bytes).sum()));
        out.extend(r.cpu_percent.map(words::cpu));
        out.extend([r.disk_read_bytes_per_s, r.disk_write_bytes_per_s].into_iter().flatten().map(|b| words::rate(b as f64)));
        out.push(words::rate(block.iter().filter_map(|x| x.disk_write_bytes_per_s).sum::<u64>() as f64));
        out.extend(r.started_at_unix_s.map(|t| ago(t * 1000)));
        out.push(format!("{} other processes", block.len().saturating_sub(1)));
        out.push(format!("across {} processes", block.len()));
        out.push(r.name.clone());
        let sum: f64 = l.connections.iter().flat_map(|c| &c.connections).filter(|c| c.pid == r.pid).filter_map(|c| c.bytes_per_s).sum();
        out.push(words::rate(sum));
    }
    for c in l.connections.iter().flat_map(|c| &c.connections) {
        out.extend(c.bytes_per_s.map(words::rate));
    }
    for e in &l.events {
        out.push(ago(e.at_unix_ms));
        out.extend(l.events.iter().map(|o| words::duration(e.at_unix_ms.saturating_sub(o.at_unix_ms) as f64 / 1000.0)));
        match &e.kind {
            EventKind::Spike { value, sustained_s, .. } => {
                out.extend([words::cpu(*value as f32), words::bytes(*value as u64), words::duration(*sustained_s)]);
            }
            EventKind::DiskLow { disk_free_bytes } => out.push(words::bytes(*disk_free_bytes)),
            _ => {}
        }
    }
    out.sort_by_key(|p| std::cmp::Reverse(p.len()));
    out
}

#[test]
fn every_number_in_the_scenes_was_measured() {
    for x in EXPECT {
        let s = read(x.scene);
        let known = measured(&s);
        for t in chain(&s.latest, &s.target, s.now_ms) {
            let left = known.iter().filter(|k| !k.is_empty()).fold(t.text.clone(), |text, k| text.replace(k.as_str(), ""));
            assert!(!left.chars().any(|c| c.is_ascii_digit()), "{}: \"{}\" has a number nobody measured (left: \"{left}\")", x.scene, t.text);
        }
    }
}
