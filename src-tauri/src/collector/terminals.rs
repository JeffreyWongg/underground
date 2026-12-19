//! Which terminal session each process runs in: CONTRACTS.md's `terminal_id`, so each terminal
//! window or tab can become its own small house in the city (PLAN.md Part 1, "Terminals").
//!
//! A terminal app is one process for all its windows (Terminal, iTerm2, Ghostty...), so the app's
//! pid can't tell windows apart. What can: each window or tab starts its own child, usually
//! `login` or the shell. That child is the session's root, and its pid is the `terminal_id` of
//! everything under it (itself included). Editors' built-in terminals (VS Code, Cursor, Zed,
//! JetBrains IDEs) work the same way, except the editor starts plenty of other things too, so
//! there only a shell counts as a session root. Measured on Jeffrey's Mac: VS Code's terminals are
//! `Code Helper` → `/bin/zsh`.
//!
//! Something started from a terminal with `open` or as a daemon is reparented to launchd by macOS,
//! so it leaves the house. That's what macOS says, so it's what we show.

use std::collections::{HashMap, HashSet};

use super::districts::bundle_name;

/// Terminal apps (the `X` in `X.app`, lowercase): any child of theirs that lives outside the app
/// bundle starts a session.
const TERMINAL_APPS: &[&str] = &[
    "terminal", "iterm", "iterm2", "ghostty", "warp", "alacritty", "kitty", "wezterm", "hyper", "tabby", "rio",
];

/// Editors with a built-in terminal: only a shell started by them starts a session.
const EDITORS: &[&str] = &[
    "visual studio code", "visual studio code - insiders", "code", "cursor", "windsurf", "zed", "vscodium",
    "intellij idea", "intellij idea ce", "pycharm", "pycharm ce", "webstorm", "goland", "rustrover",
    "clion", "android studio",
];

/// Executable file names that are a login shell or the `login` that starts one.
const SHELLS: &[&str] = &["login", "zsh", "bash", "fish", "sh", "nu", "tcsh", "ksh", "dash", "xonsh", "elvish"];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Host {
    TerminalApp,
    Editor,
}

/// What this module needs to know about one process.
pub struct Node<'a> {
    pub pid: u32,
    pub ppid: u32,
    /// Executable path; empty when macOS won't say.
    pub exe: &'a str,
    /// Short name, used when the path is unreadable.
    pub name: &'a str,
}

fn host_of(exe: &str) -> Option<(Host, &str)> {
    let b = bundle_name(exe)?;
    let lower = b.to_ascii_lowercase();
    if TERMINAL_APPS.contains(&lower.as_str()) {
        Some((Host::TerminalApp, b))
    } else if EDITORS.contains(&lower.as_str()) {
        Some((Host::Editor, b))
    } else {
        None
    }
}

fn is_shell(n: &Node) -> bool {
    let file = n.exe.rsplit('/').next().filter(|f| !f.is_empty()).unwrap_or(n.name);
    SHELLS.contains(&file.trim_start_matches('-'))
}

/// `terminal_id` for every process that runs in a terminal session; absent for the rest.
pub fn terminal_ids(nodes: &[Node]) -> HashMap<u32, u32> {
    let by_pid: HashMap<u32, &Node> = nodes.iter().map(|n| (n.pid, n)).collect();

    // A process starts a session when its parent is a terminal host and it isn't part of that
    // host's own app bundle (helpers, renderers).
    let is_root = |n: &Node| -> bool {
        let Some(parent) = by_pid.get(&n.ppid) else { return false };
        let Some((host, bundle)) = host_of(parent.exe) else { return false };
        if bundle_name(n.exe) == Some(bundle) {
            return false;
        }
        match host {
            Host::TerminalApp => true,
            Host::Editor => is_shell(n),
        }
    };
    let roots: HashSet<u32> = nodes.iter().filter(|n| is_root(n)).map(|n| n.pid).collect();

    let mut out = HashMap::new();
    for n in nodes {
        // Walk up to a session root; stop at launchd. Bounded in case of a cycle.
        let mut cur = n.pid;
        for _ in 0..64 {
            if roots.contains(&cur) {
                out.insert(n.pid, cur);
                break;
            }
            match by_pid.get(&cur) {
                Some(c) if c.ppid > 1 && c.ppid != cur => cur = c.ppid,
                _ => break,
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(pid: u32, ppid: u32, exe: &'static str) -> Node<'static> {
        Node { pid, ppid, exe, name: exe.rsplit('/').next().unwrap() }
    }

    const TERMINAL: &str = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";
    const CODE: &str = "/Applications/Visual Studio Code.app/Contents/MacOS/Electron";
    const CODE_HELPER: &str =
        "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper";

    #[test]
    fn each_terminal_window_is_its_own_session() {
        let nodes = [
            n(1, 0, "/sbin/launchd"),
            n(200, 1, TERMINAL),
            n(201, 200, "/usr/bin/login"),
            n(202, 201, "/bin/zsh"),
            n(203, 202, "/Users/j/.cargo/bin/cargo"),
            n(204, 203, "/Users/j/.rustup/toolchains/stable/bin/rustc"),
            n(211, 200, "/usr/bin/login"),
            n(212, 211, "/bin/zsh"),
        ];
        let ids = terminal_ids(&nodes);
        assert_eq!(ids.get(&204), Some(&201), "a build inside the first window");
        assert_eq!(ids.get(&202), Some(&201));
        assert_eq!(ids.get(&201), Some(&201), "the session root belongs to its own house");
        assert_eq!(ids.get(&212), Some(&211), "the second window is a different house");
        assert_eq!(ids.get(&200), None, "the terminal app itself isn't in a house");
        assert_eq!(ids.get(&1), None);
    }

    #[test]
    fn editor_terminals_count_but_its_other_children_do_not() {
        let nodes = [
            n(100, 1, CODE),
            n(101, 100, CODE_HELPER),
            n(102, 101, "/bin/zsh"),
            n(103, 102, "/usr/local/bin/node"),
            n(104, 101, "/Users/j/.vscode/extensions/rust-analyzer/server/rust-analyzer"),
            n(105, 104, "/Users/j/.cargo/bin/cargo"),
        ];
        let ids = terminal_ids(&nodes);
        assert_eq!(ids.get(&103), Some(&102), "node started in VS Code's terminal");
        assert_eq!(ids.get(&104), None, "an extension's language server isn't a terminal");
        assert_eq!(ids.get(&105), None, "nor is what it starts");
        assert_eq!(ids.get(&101), None, "the editor's own helpers aren't either");
    }

    #[test]
    fn terminal_helpers_inside_the_bundle_are_not_sessions() {
        let nodes = [
            n(300, 1, "/Applications/Ghostty.app/Contents/MacOS/ghostty"),
            n(301, 300, "/Applications/Ghostty.app/Contents/MacOS/helper"),
            n(302, 300, "/bin/zsh"),
        ];
        let ids = terminal_ids(&nodes);
        assert_eq!(ids.get(&301), None);
        assert_eq!(ids.get(&302), Some(&302));
    }

    #[test]
    fn unreadable_login_still_starts_a_session() {
        // login is setuid root; if its path is unreadable, its short name is enough.
        let nodes = [n(200, 1, TERMINAL), Node { pid: 201, ppid: 200, exe: "", name: "login" }, n(202, 201, "/bin/zsh")];
        assert_eq!(terminal_ids(&nodes).get(&202), Some(&201));
    }

    #[test]
    fn reparented_processes_leave_the_house() {
        let nodes = [n(200, 1, TERMINAL), n(201, 200, "/bin/zsh"), n(250, 1, "/usr/local/bin/some-daemon")];
        assert_eq!(terminal_ids(&nodes).get(&250), None);
    }
}
