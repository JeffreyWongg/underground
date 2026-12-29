---
name: design-review
description: Check the Underground city, every panel and the share screenshot against docs/DESIGN-RULES.md, list each problem as a numbered issue with a screenshot, then fix them one by one. Use when asked for a design check or design review.
---

# Design review

1. Read docs/DESIGN-RULES.md in full, the `look` skill (`.claude/skills/look/SKILL.md`: the bar, and our own style) and `src/world/draw/theme.ts`.
2. Run the app (`npm run tauri dev`) with a real session and with the `tab-storm` fixture. Take screenshots of: the calm city, the storm, a focused building with the inspect panel, a why chain mid-tour, a notice, and an exported share screenshot.
3. Compare each screenshot against every rule: colours (one Alarm at a time), type and tabular numbers, corners, panels never covering the middle, motion (record a few seconds if needed), words, and every item on the "Don't" list. Then answer the questions in the `look` skill.
4. Write DESIGN-REVIEW.md as a numbered table: number, screen, problem, rule broken, screenshot file, lane (from AGENTS.md), status.
5. Fix problems in your own lane one at a time, re-screenshot each fix, commit and push it on its own (`small-commits` skill), and mark it done. List the rest for Jeffrey with their lane.
6. End with: how many problems found, how many fixed, what's left.
