#!/usr/bin/env bash
# Automatic "wrap-up" for short Claude sessions. Wired up in .claude/settings.json.
#
#   start  (SessionStart) – move a fresh session onto the shared `dev` branch, so every
#                           session continues where the last one stopped.
#   stop   (Stop)         – after each reply, push any new commits on `dev` to origin.
#   end    (SessionEnd)   – on /clear or exit, commit anything left uncommitted as a WIP
#                           commit on `dev`, then push it.
#
# Safety rails — this script must never surprise anyone:
#   * It only ever pushes the branch named `dev`. Never main, never anything else.
#     (A push to main is live on the web and starts a Codemagic build — that stays a
#     human decision, see CLAUDE.md.)
#   * `start` only switches branches when the working tree is clean AND the current
#     branch holds no commits that origin/dev lacks — so it can't strand or hide work.
#   * On a push conflict it merges origin/dev once; if that conflicts it aborts the
#     merge and leaves everything as it was, and says so.
#   * Every failure is reported, never fatal: a hook error must not break a session.
set -u
BRANCH=dev
MODE="${1:-}"
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" 2>/dev/null || exit 0
git rev-parse --git-dir >/dev/null 2>&1 || exit 0

say() {  # one-line message shown to the user (and, for start, to Claude)
  local msg=${1//\\/\\\\}; msg=${msg//\"/\\\"}
  if [ "$MODE" = start ]; then
    printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}\n' "$msg" "$msg"
  else
    printf '{"systemMessage":"%s"}\n' "$msg"
  fi
}

current() { git symbolic-ref --short -q HEAD; }
dirty()   { [ -n "$(git status --porcelain)" ]; }

push_dev() {
  [ "$(current)" = "$BRANCH" ] || return 0
  git fetch -q origin "$BRANCH" 2>/dev/null
  if git rev-parse -q --verify "origin/$BRANCH" >/dev/null &&
     [ "$(git rev-list --count "origin/$BRANCH..HEAD")" = 0 ]; then
    return 0                                   # nothing new to push
  fi
  local i
  for i in 1 2 3; do
    git push -q -u origin "$BRANCH" 2>/dev/null && { say "Auto-saved: pushed $BRANCH to GitHub."; return 0; }
    git fetch -q origin "$BRANCH" 2>/dev/null
    if git rev-parse -q --verify "origin/$BRANCH" >/dev/null &&
       ! git merge-base --is-ancestor "origin/$BRANCH" HEAD; then
      if ! git merge -q --no-edit "origin/$BRANCH" >/dev/null 2>&1; then
        git merge --abort 2>/dev/null
        say "Auto-save could NOT push $BRANCH: another session changed the same lines. Your commits are safe locally; ask Claude to merge origin/$BRANCH."
        return 0
      fi
    fi
    sleep $((i * 2))
  done
  say "Auto-save could not push $BRANCH (network?). Commits are local only."
}

case "$MODE" in
  start)
    git remote get-url origin >/dev/null 2>&1 || exit 0
    git fetch -q origin 2>/dev/null
    # The repo's default branch (main, master, …) — what dev is created from.
    git remote set-head origin -a >/dev/null 2>&1
    BASE=$(git symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null); BASE=${BASE:-origin/main}
    if ! git rev-parse -q --verify "origin/$BRANCH" >/dev/null; then
      # First session in this repo since the workflow was adopted: create dev.
      git rev-parse -q --verify "$BASE" >/dev/null || exit 0
      git push -q origin "$BASE:refs/heads/$BRANCH" 2>/dev/null && git fetch -q origin "$BRANCH" 2>/dev/null ||
        { say "Couldn't create the shared '$BRANCH' branch on GitHub; staying on '$(current)'."; exit 0; }
    fi
    cur=$(current)
    if [ "$cur" = "$BRANCH" ]; then
      # Catch up with what other sessions pushed, if that's a clean fast-forward.
      git merge -q --ff-only "origin/$BRANCH" 2>/dev/null
      say "On the shared '$BRANCH' branch (up to date with origin). Commit as you go; pushes to $BRANCH are automatic."
    elif dirty; then
      say "Stayed on '$cur': uncommitted changes. The shared work branch is '$BRANCH'."
    elif [ "$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 1)" != 0 ] &&
         [ "$(git rev-list --count "$BASE..HEAD" 2>/dev/null || echo 1)" != 0 ]; then
      say "Stayed on '$cur': it has commits that '$BRANCH' lacks. Merge them into '$BRANCH' when ready."
    else
      git checkout -q -B "$BRANCH" "origin/$BRANCH" 2>/dev/null &&
        say "Switched from '$cur' to the shared '$BRANCH' branch, so this session continues the last one. Work, commit and push here; landing on ${BASE#origin/} still needs the user's OK."
    fi
    ;;
  stop)
    push_dev
    ;;
  end)
    if [ "$(current)" = "$BRANCH" ] && dirty; then
      git add -A && git commit -q -m "WIP: auto-save at session end

Uncommitted changes captured automatically by .claude/hooks/autosave.sh." 2>/dev/null
    fi
    push_dev
    ;;
esac
exit 0
