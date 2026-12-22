# guide/: why chains and notices

Lane: guide. Spec: PLAN.md Part 3. Contracts: `why_chain`, `notice`, watch wording (CONTRACTS.md).

Lives here: building why chains from the collector's latest state (parent chain, recent city events, measured activity), the templates that word each stop and each notice, the rate limit for notices, and the recorded scenes that check a chain names the right cause.

Rules:
- No language model and no network. Everything is rules and templates over data the collector measured.
- A template only states numbers that come from a field the collector sent. When the cause isn't clear, the chain says so instead of guessing.
- Never use command-line arguments, environment variables or file contents.
- Notices never shame the user for what they run.
