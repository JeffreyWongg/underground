# agent/: the AI agent

Lane: agent. Spec: PLAN.md Part 3. Contracts: agent tools, `agent_message`, `focus_camera`, `confirm_request`, `feature_off` (CONTRACTS.md).

Lives here: the LLM loop (streaming, tool calling) called from Rust, tool implementations that read the collector's latest state, the privacy filter, the confirmation flow for `request_quit_process`, and `evals/` (20 recorded questions with expected tool calls).

Rules:
- The API key comes from `.env` in development and the Keychain in the built app. It never reaches the webview.
- Every tool result passes through the privacy filter (no arguments, env vars or file contents). The filter has tests.
- The agent answers about the machine only from tool results, calls `focus_camera` for every process it mentions, and says when it isn't sure what a process is.
- `request_quit_process` never acts by itself.
