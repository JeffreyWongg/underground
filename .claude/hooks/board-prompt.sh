#!/usr/bin/env bash
# UserPromptSubmit: show board posts that arrived since the last check. Silent when none. Never fails.
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
[ -n "${BOARD_AGENT:-}" ] || exit 0
out="$(tools/board peek 2>/dev/null)" || exit 0
[ -n "$out" ] && printf 'New board posts (mark read with tools/board unread --as %s):\n%s\n' "$BOARD_AGENT" "$out"
exit 0
