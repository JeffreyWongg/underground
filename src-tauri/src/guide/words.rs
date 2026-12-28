//! Numbers in the words the panels use (src/ui/format.ts, DESIGN-RULES "Words"), so a why chain
//! and the inspect panel never disagree on how a number reads.

pub fn bytes(b: u64) -> String {
    let b = b as f64;
    const G: f64 = 1024.0 * 1024.0 * 1024.0;
    const M: f64 = 1024.0 * 1024.0;
    if b >= G {
        format!("{:.1} GB", b / G)
    } else if b >= M {
        format!("{} MB", (b / M).round())
    } else {
        format!("{} KB", (b / 1024.0).round().max(1.0))
    }
}

pub fn rate(b: f64) -> String {
    format!("{}/s", bytes(b.max(0.0) as u64))
}

/// Percent of one core, the way Activity Monitor shows it.
pub fn cpu(p: f32) -> String {
    if p >= 100.0 {
        format!("{}% CPU (about {:.1} cores)", p.round(), p / 100.0)
    } else if p < 10.0 {
        format!("{p:.1}% CPU")
    } else {
        format!("{}% CPU", p.round())
    }
}

/// A length of time in words: "12 seconds", "1 minute", "4 minutes", "2 hours", "3 days".
pub fn duration(s: f64) -> String {
    let s = s.max(0.0);
    let plural = |n: u64, unit: &str| if n == 1 { format!("1 {unit}") } else { format!("{n} {unit}s") };
    if s < 60.0 {
        return plural((s.round() as u64).max(1), "second");
    }
    let m = (s / 60.0).floor() as u64;
    if m < 60 {
        return plural(m, "minute");
    }
    let h = m / 60;
    if h < 48 {
        return plural(h, "hour");
    }
    plural(h / 24, "day")
}

/// A build tool's run in words: "cargo build", "npm install", "vite build".
pub fn build(tool: &str) -> String {
    match tool {
        "npm" | "pnpm" | "yarn" | "bun" => format!("{tool} install"),
        t if t.ends_with("build") => t.to_string(),
        t => format!("{t} build"),
    }
}

/// The same with its article: "a cargo build", "an npm install".
pub fn a_build(tool: &str) -> String {
    let an = matches!(tool, "npm" | "xcodebuild");
    format!("{} {}", if an { "an" } else { "a" }, build(tool))
}

/// Starts a sentence with it.
pub fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_and_installs_read_naturally() {
        assert_eq!(a_build("cargo"), "a cargo build");
        assert_eq!(a_build("npm"), "an npm install");
        assert_eq!(a_build("vite build"), "a vite build");
        assert_eq!(a_build("xcodebuild"), "an xcodebuild");
        assert_eq!(capital(&a_build("npm")), "An npm install");
    }

    #[test]
    fn reads_like_the_panel() {
        assert_eq!(bytes(9 * 1024 * 1024 * 1024 + 200 * 1024 * 1024), "9.2 GB");
        assert_eq!(bytes(340 * 1024 * 1024), "340 MB");
        assert_eq!(bytes(10), "1 KB");
        assert_eq!(cpu(340.0), "340% CPU (about 3.4 cores)");
        assert_eq!(cpu(4.25), "4.2% CPU");
        assert_eq!(cpu(23.5), "24% CPU");
        assert_eq!(rate(52_000.0), "51 KB/s");
    }

    #[test]
    fn durations_in_words() {
        assert_eq!(duration(0.2), "1 second");
        assert_eq!(duration(12.4), "12 seconds");
        assert_eq!(duration(61.0), "1 minute");
        assert_eq!(duration(4.0 * 60.0 + 59.0), "4 minutes");
        assert_eq!(duration(3.0 * 3600.0 + 100.0), "3 hours");
        assert_eq!(duration(3.0 * 86400.0), "3 days");
    }
}
