//! The AI agent (PLAN.md Part 3). Lane: agent.

use serde::Serialize;

/// The `feature_off` event payload (CONTRACTS.md).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FeatureOff {
    pub feature: &'static str,
    pub message: &'static str,
}

/// Returns `Some(FeatureOff)` when there is no usable API key, so the app runs without one.
pub fn key_status(key: Option<&str>) -> Option<FeatureOff> {
    match key.map(str::trim) {
        Some(k) if !k.is_empty() => None,
        _ => Some(FeatureOff {
            feature: "agent",
            message: "No API key set, so the agent is off.",
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_key_turns_agent_off() {
        assert_eq!(key_status(None).unwrap().feature, "agent");
        assert!(key_status(Some("   ")).is_some());
    }

    #[test]
    fn key_keeps_agent_on() {
        assert!(key_status(Some("sk-test")).is_none());
    }
}
