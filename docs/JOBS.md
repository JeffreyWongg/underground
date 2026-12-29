# Jobs: how Jeffrey runs his agents

Usage is limited, so the default is **one agent** working through BUILD.md one step at a time. Open a second only when two lanes can genuinely run in parallel. A few special-job agents run at set moments. Jeffrey pastes the prompts below; agents, follow the one that matches your role.

## The main agent

Start it from the repo with its lane as its board name, for example `BOARD_AGENT=world claude`. Then paste:

> You're my agent for Underground, in the [lane] lane. Read CLAUDE.md and everything it loads. Work one task at a time: plan it, show me the plan before writing code, build it, prove it works, log it in BUILD.md, commit and push, and post on the board when another lane depends on it. Start with the next unchecked step for your lane in BUILD.md (run `tools/next`). Check `tools/board unread` before each new task.

When only one agent is running, it can take steps from any lane, one at a time; it still uses the lane name of the step it's on in commits and posts.

For each task, give it a brief like this:

> Build: [the feature, in 2-3 sentences] in [folder]/. Read [folder]/README.md first. Follow the "[section]" part of CONTRACTS.md. Done means: [what should work], it runs without errors, and you've committed. Check it by: [running the tests / launching the app and taking a screenshot / measuring fps]. Then give me your summary (see CLAUDE.md).

For anything bigger than an afternoon, ask for a spec first:

> Write a spec for [piece] in docs/specs/ (see docs/README.md). Don't write code yet.

Then, once the spec is approved:

> Turn docs/specs/[file] into a step-by-step plan in docs/plans/, then build it step by step.

## A second agent (only when it's worth it)

Good pairs: **world** on fixtures while **collector** builds the real data source; **guide** recorded scenes running while **world** polishes the camera. Give it the same brief format, in its own worktree, and close it when the task is done:

```
git worktree add ../underground-collector -b collector/work
cd ../underground-collector && BOARD_AGENT=collector claude
```

> You're my second agent, in the collector lane only. Read CLAUDE.md and everything it loads. The world agent is working in parallel; coordinate through the board and CONTRACTS.md, and push to main the way CLAUDE.md's "Git, exactly" says. [brief]

## Hands-off mode (agents answer each other while you're away)

Agents only act when prompted, so to have one react to board posts without you, run it in a loop from a terminal instead of an interactive session. Each time a post arrives, it starts a short non-interactive run:

```
export BOARD_AGENT=world
while tools/board wait --interval 60; do
  claude -p "You're the world agent. Read CLAUDE.md. New board posts arrived (run tools/board read -n 5). Do only what's addressed to:world or to:all, within your lane, then commit, push and reply on the board. If it needs Jeffrey, post to him and stop."
done
```

Check Claude Code's docs for the current non-interactive flags and permission settings before relying on this. Use it for small, well-defined follow-ups (wiring, fixes, replies), not for starting a milestone. Every run uses usage, so stop the loop when you're done.

## Saving usage

- Run `/clear` between unrelated tasks.
- Use the cheaper model for routine work; switch (`/model`) to the strongest one for hard problems: macOS private APIs, layout math, instancing performance.
- Plan mode (Shift+Tab) first: a wrong 20-minute build is the most expensive thing an agent can do.
- Point agents at specific files instead of letting them read the whole repo.

## Jeffrey's routine

- Check the agent every 10 to 15 minutes of active work: read its summary, answer questions, give the next task.
- Stuck for 20 minutes: press Esc, explain it differently, or split the task smaller.
- Ask for proof of every "done": a screenshot, a test run, a number.
- At the end of a session, ask: "Where's the project at in five sentences, and what's risky?"

## Special-job agents

| When | Agent | Paste this |
|---|---|---|
| Before M1 starts | Design rounds (`design`) | "Read CLAUDE.md and DESIGN-RULES.md. Make three different visual directions for the city (night neon, blueprint, warm dusk or your own) as quick standalone three.js pages in docs/mockups/, using src/world/fixtures/snapshot-small.json (create it first if it doesn't exist, in the CONTRACTS.md shape), and screenshot each so I can compare. Then put the one I pick into src/world/theme.ts." |
| After each milestone | Reviewer (`reviewer`) | "You're the reviewer. Read CLAUDE.md. Don't write features. Read every commit since the last milestone and list anything that breaks CONTRACTS.md, crosses a lane, leaks a secret, stores or shows arguments or env vars, makes a network request of its own, could quit or change a process, or claims a number that isn't in BUILD.md's log. Give me a numbered list, most serious first, and post each serious problem on the board addressed to its lane." |
| After M1, M3 and M5 | Performance check (`perf`) | "Use the perf-check skill." |
| Before launch | Design check (`design`) | "Use the design-review skill on the city, every panel, and the share screenshot." |
| Before launch | Feature test (`tester`) | "Read CLAUDE.md. Launch the app. Try every button and flow like a first-time user, including with Docker off, the IP databases missing and sensors unavailable. Write FEATURE-TEST.md as a pass/fail table, and post each fail on the board addressed to its lane." |
| Before launch | Launch writer (`writer`) | "Use the launch-post skill." |
| Right before posting | Fact-check (`factcheck`) | "Read LAUNCH.md. For each number or claim, find where it comes from in BUILD.md's log, a test or the running app. List anything you can't confirm and every remaining [TODO] or [measure: ...]." |
