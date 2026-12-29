---
name: small-commits
description: How to split work into small commits and push them as you go. Use at the start of any task that will change more than one file, and whenever uncommitted changes are piling up.
---

# Small commits, often

Jeffrey has asked for this several times. He follows the project through its commits, so one giant commit hides the work and can't be undone in parts.

**Before you start:** list the pieces, one line each. Each line is a commit. If a line has "and" in it, it's probably two.

**While you work,** commit and push as soon as a piece runs and its tests pass:

- One idea per commit: one fix, one new file with its test, one screen, one doc update.
- Look at `git diff --stat` before starting the next piece. Around 200 changed lines, or five files, means stop and commit what works.
- Never start a second piece with the first one uncommitted.
- Found an unrelated bug? Its fix is its own commit.
- Docs, screenshots and the docs/BUILD.md log line go in their own commits, not at the end of a big one.

**A redesign or big rewrite** is where this goes wrong. Build the new thing beside the old one in small commits (colours, then a new file with tests, then the next), and switch over in a last small commit that also deletes the old code. The app must build at every commit.

**Never** commit something that doesn't build or fails tests just to commit more often, and never pad: splitting one idea into meaningless parts doesn't help either.

Message: `<lane>: <what changed>`, in plain words. Git steps are in CLAUDE.md, "Git, exactly".
