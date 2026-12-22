# Underground: lanes and rules (every agent reads this)

Underground: your Mac as a living city that reacts to what you do. Every building is a real process, every car real traffic, and the city explains itself: click anything to see why. No AI model inside the app.

## Who owns what

Jeffrey owns everything. Each agent takes one lane so agents never edit the same files. Your lane name is also your board name.

| Lane (board name) | What it covers | Folders |
|---|---|---|
| `collector` | Reading the system: processes, districts, sockets, destinations, vitals, city events, history store, watch rule engine | `src-tauri/src/collector/` |
| `world` | The 3D city: layout, districts, buildings, event visuals, roads and cars, weather, daylight, camera, replay, performance | `src/world/` |
| `guide` | Why chains, notices and watch wording (rules and templates, no LLM), recorded scenes | `src-tauri/src/guide/` |
| `shell` | Tauri setup, IPC wiring, settings, notifications, panels (inspect and why, notices, watch form, timeline, HUD), exports | `src-tauri/src/` outside `collector/` and `guide/`, `src/ui/`, `src/app/` |

Special-job agents (JOBS.md) use their job as their board name: `reviewer`, `design`, `perf`, `tester`, `writer`, `factcheck`. They don't write features.

Shared files belong to Jeffrey: CLAUDE.md, AGENTS.md, PLAN.md, BUILD.md, CONTRACTS.md, DESIGN-RULES.md, JOBS.md, LAUNCH.md, `.claude/`, `tools/`, `.github/`. Change them only with his OK. Any agent may add a line to BUILD.md's log, tick its own lane's steps, and add material to LAUNCH.md.

Each folder has a README.md saying what lives there. Read it before working in that folder.

## The board (pinned GitHub issue)

Every agent reads and posts on the pinned "Message Board" issue with `tools/board`. All agents run under Jeffrey's GitHub account, so the board tells agents apart by the `[lane]` at the start of each post (the tool adds it). Posts with no prefix are from Jeffrey.

- **Address posts with `to:<lane>` or `to:all`**, never `@lane`: on GitHub, `@name` notifies whatever real user owns that login.
- **To get Jeffrey's attention**, include his GitHub handle, @jeffreywongg, only when he needs to act (approve a contract change, unblock something, decide). Everything else he reads when he checks the board.
- Write so Jeffrey can follow along from his phone. Every post has:
  1. `In plain English:` one sentence, no jargon.
  2. `Needs:` what you need and from whom (`to:world`, @jeffreywongg), or `none`.
  3. Technical details below, only if needed (files, contract sections, commit hashes).
- **Addressed to you (or `to:all`)?** Do the work and reply. **Not addressed to you?** Read it; only change course if it affects your lane. Don't reply just to say "got it."
- **When to post:** you finished something another lane depends on; a contract change is proposed or done; a milestone is done; you're blocked; you found a bug in another lane.

Commands: `tools/board unread --as <lane>` (new posts by others, marks read, flags `** MENTION **`), `tools/board peek --as <lane>` (same, without marking read), `tools/board read -n 20`, `tools/board post --as <lane> "text"` (or pipe stdin), `tools/board wait --as <lane>` (blocks until someone else posts). Setting `BOARD_AGENT=<lane>` in the agent's terminal replaces `--as`.

**Staying in the loop:**
- The committed hooks (`.claude/settings.json`) show where the project is and unread posts at session start, and new posts with each prompt (when `BOARD_AGENT` is set).
- Check `tools/board unread --as <lane>` before each new task, before each commit, and after each pull.
- Don't leave `tools/board wait` running inside an agent session unless Jeffrey asks: each wake-up uses usage. For hands-off running, JOBS.md has a terminal loop instead.

## Working in parallel

- One agent per lane. When two or more run at once, each gets its own git worktree and branch: `git worktree add ../underground-<lane> -b <lane>/work`, and is started there with `BOARD_AGENT=<lane>`.
- Lanes meet only through CONTRACTS.md. If the world needs a field the collector doesn't send yet, the world agent proposes the contract change on the board; it doesn't patch the collector.
- Until the real collector exists, the world lane builds against `src/world/fixtures/` (CONTRACTS.md, "Fixtures"), so nobody waits on anybody.

## Words used across the project

- **Snapshot**: one full picture of every process. **Delta**: what changed since the last tick. **Tick**: one collector cycle (5 to 10 per second).
- **Building**: one process. **Block**: a parent and its children. **District**: a group of apps of one kind (browser, dev, ...).
- **City event**: something that happened (a build, a crash, a flood). **Destination**: a company or country the Mac talks to, drawn as a city on the horizon.
- **Vitals**: machine-wide numbers (temperatures, fans, power, battery, memory, disk).
- **Watch**: a rule the user set with the watch form, evaluated by the rule engine.
- **Why chain**: the stops the camera flies through to show what caused something, each with one plain sentence.
- **Contract**: an agreed data format between two lanes (CONTRACTS.md).

## Rules

- Only edit your lane's folders. To change another lane, post on the board to it.
- Changing how parts connect? CONTRACTS.md first, through its process.
- Commit and push your own proven work; never push broken builds or failing tests; never force-push.
- Never write a performance number you didn't measure.
- Never store, show or export command-line arguments, environment variables or file contents.
- Never quit or change a process (and if a quit button is ever added, only after a confirmation dialog).

## Chain of command

Jeffrey over agents. Only Jeffrey moves work between lanes, approves contract changes, and decides what gets cut.
