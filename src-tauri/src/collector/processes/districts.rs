//! Which district and kind a process belongs to, from its app bundle name and executable path.
//! Rules live in tables here (PLAN.md Part 1, "Districts"). Children inherit their top-level
//! app's district; that happens in `mod.rs`, which knows the parent chain.

use crate::collector::record::{District, Kind};

/// App bundle names (the `X` in `X.app`), matched case-insensitively. First match wins.
/// Prefix matches (`"adobe "`) catch families.
const APPS: &[(&str, District)] = &[
    // Browsers
    ("google chrome", District::Browser),
    ("chromium", District::Browser),
    ("safari", District::Browser),
    ("firefox", District::Browser),
    ("arc", District::Browser),
    ("brave browser", District::Browser),
    ("microsoft edge", District::Browser),
    ("opera", District::Browser),
    ("vivaldi", District::Browser),
    ("orion", District::Browser),
    ("zen", District::Browser),
    ("dia", District::Browser),
    // Developer tools
    ("visual studio code", District::Dev),
    ("code", District::Dev),
    ("cursor", District::Dev),
    ("windsurf", District::Dev),
    ("zed", District::Dev),
    ("xcode", District::Dev),
    ("simulator", District::Dev),
    ("terminal", District::Dev),
    ("iterm", District::Dev),
    ("iterm2", District::Dev),
    ("ghostty", District::Dev),
    ("warp", District::Dev),
    ("alacritty", District::Dev),
    ("kitty", District::Dev),
    ("wezterm", District::Dev),
    ("docker", District::Dev),
    ("orbstack", District::Dev),
    ("intellij idea", District::Dev),
    ("pycharm", District::Dev),
    ("webstorm", District::Dev),
    ("goland", District::Dev),
    ("rustrover", District::Dev),
    ("android studio", District::Dev),
    ("sublime text", District::Dev),
    ("nova", District::Dev),
    ("tower", District::Dev),
    ("fork", District::Dev),
    ("github desktop", District::Dev),
    ("postman", District::Dev),
    ("tableplus", District::Dev),
    ("claude", District::Dev),
    // Creative
    ("figma", District::Creative),
    ("sketch", District::Creative),
    ("adobe ", District::Creative),
    ("blender", District::Creative),
    ("pixelmator", District::Creative),
    ("affinity", District::Creative),
    ("final cut pro", District::Creative),
    ("logic pro", District::Creative),
    ("garageband", District::Creative),
    ("davinci resolve", District::Creative),
    ("cinema 4d", District::Creative),
    ("procreate", District::Creative),
    ("motion", District::Creative),
    ("framer", District::Creative),
    // Communication
    ("slack", District::Communication),
    ("discord", District::Communication),
    ("messages", District::Communication),
    ("mail", District::Communication),
    ("zoom.us", District::Communication),
    ("microsoft teams", District::Communication),
    ("microsoft outlook", District::Communication),
    ("telegram", District::Communication),
    ("whatsapp", District::Communication),
    ("signal", District::Communication),
    ("facetime", District::Communication),
    ("spark", District::Communication),
    ("superhuman", District::Communication),
    ("mimestream", District::Communication),
    // Media
    ("music", District::Media),
    ("spotify", District::Media),
    ("photos", District::Media),
    ("quicktime player", District::Media),
    ("tv", District::Media),
    ("podcasts", District::Media),
    ("vlc", District::Media),
    ("iina", District::Media),
    ("books", District::Media),
];

/// Executable names of developer tools outside app bundles (kind `dev`, district `dev`).
const DEV_TOOLS: &[&str] = &[
    "node", "deno", "bun", "npm", "npx", "pnpm", "yarn", "tsc", "tsserver", "esbuild", "vite",
    "cargo", "rustc", "rust-analyzer", "rustup", "clippy-driver",
    "python", "python3", "pip", "pip3", "uv", "ruby", "bundle", "go", "gopls", "java", "gradle",
    "mvn", "kotlin", "swift", "swift-frontend", "swift-build", "sourcekit-lsp", "xcodebuild",
    "clang", "clang++", "ld", "make", "cmake", "ninja", "git", "gh",
    "docker", "dockerd", "containerd", "com.docker.backend", "com.docker.virtualization",
    "zsh", "bash", "fish", "sh", "tmux", "vim", "nvim", "claude",
];

/// The outermost `X.app` in a path, e.g. `Google Chrome` for a Chrome helper deep inside the bundle.
/// Also `X.app.bundle`: when an app updates itself while running, macOS reports its executable
/// from a code-signing clone (`/private/var/folders/…/code_sign_clone/…/Google Chrome.app.bundle/…`).
pub fn bundle_name(exe: &str) -> Option<&str> {
    let end = [".app/", ".app.bundle/"]
        .iter()
        .filter_map(|m| exe.find(m))
        .min()
        .or_else(|| exe.strip_suffix(".app").map(|s| s.len()))?;
    let start = exe[..end].rfind('/').map(|i| i + 1).unwrap_or(0);
    Some(&exe[start..end])
}

fn app_district(bundle: &str) -> Option<District> {
    let b = bundle.to_ascii_lowercase();
    APPS.iter()
        .find(|(name, _)| if name.ends_with(' ') { b.starts_with(name) } else { b == *name })
        .map(|(_, d)| *d)
}

fn is_system_path(exe: &str) -> bool {
    ["/System/", "/usr/", "/sbin/", "/bin/", "/Library/Apple/", "/Library/Developer/CommandLineTools/"]
        .iter()
        .any(|p| exe.starts_with(p))
}

/// Apple's own apps live under /System/Applications; everything else with a known bundle is the user's.
fn is_user_app(exe: &str) -> bool {
    !is_system_path(exe) || exe.starts_with("/System/Applications/")
}

/// Kind and district from what we can see of one process on its own.
/// `exe` is empty when unreadable. `is_root` = owned by uid 0.
pub fn classify(exe: &str, name: &str, is_root: bool) -> (Kind, District) {
    if let Some(d) = bundle_name(exe).and_then(app_district) {
        let kind = if is_user_app(exe) { Kind::App } else { Kind::System };
        return (kind, d);
    }
    let file = exe.rsplit('/').next().filter(|f| !f.is_empty()).unwrap_or(name);
    if DEV_TOOLS.contains(&file) {
        return (Kind::Dev, District::Dev);
    }
    // An unreadable path (empty) counts as system: in practice it's kernel_task and friends.
    if exe.is_empty() || is_system_path(exe) || is_root {
        return (Kind::System, District::System);
    }
    (Kind::App, District::Other)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_outermost_bundle() {
        assert_eq!(
            bundle_name("/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)"),
            Some("Google Chrome")
        );
        assert_eq!(bundle_name("/usr/libexec/logd"), None);
        assert_eq!(
            bundle_name("/private/var/folders/ab/xyz/X/com.google.Chrome.code_sign_clone/code_sign_clone.abc123/Google Chrome.app.bundle/Contents/MacOS/Google Chrome"),
            Some("Google Chrome")
        );
    }

    #[test]
    fn apps_land_in_their_district() {
        let c = |p: &str| classify(p, "", false);
        assert_eq!(c("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"), (Kind::App, District::Browser));
        assert_eq!(c("/Applications/Safari.app/Contents/MacOS/Safari"), (Kind::App, District::Browser));
        assert_eq!(c("/Applications/Visual Studio Code.app/Contents/MacOS/Electron"), (Kind::App, District::Dev));
        assert_eq!(c("/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"), (Kind::App, District::Dev));
        assert_eq!(c("/Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app/Contents/MacOS/Adobe Photoshop 2026"), (Kind::App, District::Creative));
        assert_eq!(c("/System/Applications/Messages.app/Contents/MacOS/Messages"), (Kind::App, District::Communication));
        assert_eq!(c("/Applications/Spotify.app/Contents/MacOS/Spotify"), (Kind::App, District::Media));
        assert_eq!(c("/Applications/Raycast.app/Contents/MacOS/Raycast"), (Kind::App, District::Other));
        // Chrome mid-update runs from a code-signing clone in the user's temp folder.
        assert_eq!(c("/private/var/folders/ab/xyz/X/com.google.Chrome.code_sign_clone/code_sign_clone.abc123/Google Chrome.app.bundle/Contents/MacOS/Google Chrome"), (Kind::App, District::Browser));
    }

    #[test]
    fn similar_names_do_not_collide() {
        // "arc" must not match "Archive Utility"; "code" must not match "Xcode" (Xcode has its own rule).
        assert_eq!(classify("/System/Library/CoreServices/Applications/Archive Utility.app/Contents/MacOS/Archive Utility", "", false).1, District::System);
        assert_eq!(classify("/Applications/Xcode.app/Contents/MacOS/Xcode", "", false).1, District::Dev);
    }

    #[test]
    fn tools_and_system() {
        assert_eq!(classify("/opt/homebrew/bin/node", "node", false), (Kind::Dev, District::Dev));
        assert_eq!(classify("/bin/zsh", "zsh", false), (Kind::Dev, District::Dev));
        assert_eq!(classify("/usr/libexec/logd", "logd", true), (Kind::System, District::System));
        assert_eq!(classify("/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder", "Finder", false), (Kind::System, District::System));
        assert_eq!(classify("", "kernel_task", true), (Kind::System, District::System));
    }
}
