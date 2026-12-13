#!/usr/bin/env bash
# REQ: trumpet_preview - Trumpet's preview adapter (TRUMPET_PREVIEW_COMMAND).
# Trumpet starts it in a fresh worktree of the PR's exact commit with HOST,
# PORT, TRUMPET_PREVIEW_BASE_PATH, TRUMPET_PREVIEW_COMMIT and a separate HOME.
# It borrows the ignored dependencies from the main checkout, keeps every
# database in the preview's own HOME, builds the client and runs the app in
# the foreground under the base path. stdout is discarded by Trumpet; the
# build output goes to stderr, which Trumpet keeps.
set -euo pipefail

work=$PWD
common=$(git -C "$work" rev-parse --path-format=absolute --git-common-dir)
main=$(dirname "$common")
home=${HOME:-$work/.tmp}

# Ignored inputs the build and the engines need, linked from the main checkout.
for item in node_modules vendor-native; do
    [[ -e $work/$item || ! -e $main/$item ]] || ln -s "$main/$item" "$work/$item"
done
mkdir -p "$work/data"
[[ -e $work/data/openings.json || ! -e $main/data/openings.json ]] ||
    ln -s "$main/data/openings.json" "$work/data/openings.json"

# The preview never touches production data.
mkdir -p "$home/data" "$home/logs"
export SESSIONS_DB=$home/data/sessions.db
export COACH_LOG_PATH=$home/logs/coach.jsonl

# The coach talks to the machine's local LLM proxy when one runs (it adds the
# real key itself; see ENVIRONMENT.md). Without it the coach uses the fake
# provider, so the preview still starts.
if (exec 3<>/dev/tcp/127.0.0.1/8787) 2>/dev/null; then
    export LLM_API_URL=http://127.0.0.1:8787/v1 LLM_MODEL=proxy LLM_API_KEY=local-proxy
fi

export BASE_PATH=${TRUMPET_PREVIEW_BASE_PATH:-/preview}
npm run build >&2
exec node server.js
