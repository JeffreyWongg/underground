#!/usr/bin/env bash
# SessionStart: where the project is, other agents in flight, unread board posts. Never fails the session.
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
tools/next 2>/dev/null
if git rev-parse --git-dir >/dev/null 2>&1; then
  n="$(git worktree list 2>/dev/null | wc -l | tr -d ' ')"
  [ "${n:-1}" -gt 1 ] && { echo "Other worktrees (other agents may be working in other lanes):"; git worktree list; }
fi
if [ -n "${BOARD_AGENT:-}" ]; then
  out="$(tools/board unread 2>&1)" || out="(board unreachable: $(printf '%s' "$out" | head -n 1)). Run tools/board unread --as $BOARD_AGENT later."
  echo "Board (you are: $BOARD_AGENT)."
  if [ -n "$out" ]; then echo "Unread posts:"; echo "$out"; else echo "No unread posts."; fi
else
  echo "Board: BOARD_AGENT isn't set. Find your lane (CLAUDE.md), then run: tools/board unread --as <lane>"
fi
echo "Rules: CLAUDE.md. Plan before code; when a task is proven, log it, commit, push, and post if another lane depends on it."
exit 0
