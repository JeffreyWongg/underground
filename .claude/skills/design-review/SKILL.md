---
name: design-review
description: Check the Underground city, every panel and the share screenshot against DESIGN-RULES.md, list each problem as a numbered issue with a screenshot, then fix them one by one. Use when asked for a design check or design review.
---

# Design review

1. Read DESIGN-RULES.md in full, and `src/world/theme.ts` if it exists.
2. Run the app (`npm run tauri dev`) with a real session and with the `chrome-storm` fixture. Take screenshots of: the calm city, the storm, a focused building with the inspect panel, the agent chat mid-answer, the confirmation dialog, the "agent is off" state, and an exported share screenshot.
3. Compare each screenshot against every rule: colours (one Alarm at a time), type and tabular numbers, corners, panels never covering the middle, motion (record a few seconds if needed), words, and every item on the "Don't" list.
4. Write DESIGN-REVIEW.md as a numbered table: number, screen, problem, rule broken, screenshot file, lane (from AGENTS.md), status.
5. Fix problems in your own lane one at a time, re-screenshot each fix, and mark it done. List the rest for Jeffrey with their lane.
6. End with: how many problems found, how many fixed, what's left.
