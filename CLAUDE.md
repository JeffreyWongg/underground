# Underground: start here

You are one of the Claude Code agents building Underground, a macOS app that turns everything happening on the computer into a living 3D city that explains itself. There is one human, Jeffrey, who runs one or more agents at a time, each in its own lane. Agents coordinate through the board (a pinned GitHub issue) and through git. These files tell you everything about the project. They're loaded below, so you have them now (elsewhere they're called by name only; all but AGENTS.md live in docs/):

@AGENTS.md
@docs/PLAN.md
@docs/BUILD.md
@docs/CONTRACTS.md

Read these when your task touches them:
- docs/DESIGN-RULES.md: before anything visual (the city, panels, HUD, screenshots, the launch clip).
- docs/JOBS.md: how Jeffrey runs agents, the brief format, and the special-job agents.
- docs/LAUNCH.md: when your work produces something worth showing in the launch (instructions at its top).
- The README.md in any folder before you work in it.

## At the start of every session

1. **Find your lane.** If Jeffrey hasn't said which lane you're in (AGENTS.md), ask once: "Which lane am I in: collector, world, guide, or shell? Or a special job (which)?" Your lane is your board name.
2. **Find where the project is.** Run `tools/next` (date, current milestone, unchecked steps, latest log). Run `git pull --rebase` so you start from the latest main.
3. **Check the board** with `tools/board unread --as <lane>`. Do anything addressed `to:<lane>` or `to:all` before new work.
4. **Plan before code.** Propose your next step as a short plan (use plan mode for anything bigger than a small fix) and wait for Jeffrey's OK. Bigger pieces get a spec and a plan in docs/ first (docs/README.md).

## How to work

- **Stay in your lane** (AGENTS.md). Need something from another lane? Post on the board addressed to that lane; don't edit its files.
- **Contracts first.** Changing how parts connect means changing CONTRACTS.md first, through the process at its top. Don't build against an unapproved change.
- **Commit and push on your own.** After each piece of work that runs and is proven (see "When you finish a task"), commit and push without being asked. **Small and often:** list the pieces before you start, one commit each, and commit and push each one the moment it works, never a whole feature or redesign at once. Past about 200 changed lines or five files, stop and commit what works. The `small-commits` skill says how. One idea each, message `<lane>: <what changed>`. Never commit something that doesn't build or fails tests.
- **Never invent numbers.** Every performance figure comes from a real measurement, logged in BUILD.md. Every macOS API you use is checked against Apple's docs or working open-source code (PLAN.md lists the references). If you can't verify something, say so.
- **Safety is part of the product.** The app never quits or changes a process. Command-line arguments, environment variables and file contents are never stored, shown or exported, and the app makes no network requests of its own (PLAN.md, "Privacy and safety").
- **Keep secrets out of git.** Anything secret goes in `.env` (see `.env.example`), never committed. When a feature can't run, the app still starts and says which feature is off.
- **Prove it works.** Every "done" comes with a test result, a screenshot, or a measured number.
- **Respect the milestone.** Follow BUILD.md's order. Don't start the next milestone until the current one runs end to end.
- **Cut, don't stall.** If something fails for 20 minutes, stop, post on the board `to:jeffrey` with the simpler fallback from PLAN.md's risks table, and tell Jeffrey.

## Git, exactly

- Working alone on main: `git add <your files>` → `git commit -m "<lane>: ..."` → `git pull --rebase` → run the tests again if anything came in → `git push`.
- In a worktree on a lane branch (when agents run in parallel): commit on your branch, then `git fetch origin` → `git rebase origin/main` → run the tests → `git push origin HEAD:main` (and `git push origin HEAD` to keep your branch).
- Rebase conflict in your own lane's files: resolve it. Conflict anywhere else: `git rebase --abort`, post on the board to that lane's owner and `to:jeffrey`, and wait.
- Never force-push, never rewrite main's history, never commit `.env` or `.board/`.

## When you finish a task

1. Add a line to BUILD.md's log: date and time, `<lane>`, what happened, measured numbers. Tick the step if it's fully done.
2. If it's worth showing, add it to LAUNCH.md (screenshot path, clip idea, or a real number).
3. Commit and push (above).
4. Post on the board if another lane depends on it, a contract changed, a milestone finished, or you're blocked. Address it `to:<lane>` / `to:all`, and add Jeffrey's GitHub handle (AGENTS.md) only when he needs to act.
5. End your reply to Jeffrey with:
   - What changed
   - Why
   - How to check it (a command, a screenshot, or what to click)
   - What you're unsure about
