#!/usr/bin/env bash
# auto-deploy — this server brings itself up to date whenever main changes on GitHub, whoever pushed it and from
# wherever (a phone, the cloud, the laptop). Run every 2 minutes by cron:
#
#   stock-deploy --auto-on       switch it on        stock-deploy --auto-off   switch it off
#   stock-deploy --auto-status   what it sees now; changes nothing
#
# The server asks GitHub; GitHub never gets a key to this server.
#   - nothing new ............... silent
#   - a new commit .............. runs stock-deploy (same steps, same lock, same safety as by hand)
#   - … that restarts the server, Mon–Fri 8:55 AM – 3:40 PM IST: waits until 3:40 PM (30 Dec 2026: a restart cuts the live
#     prices, the guards and the recorder for some seconds, each time). It goes live at once all the same when the Deploy
#     button is pressed, or when the newest commit's message has a line of its own that says:  Deploy: now
#     The site's files alone restart nothing: they go live at any hour.
#   - it failed ................. tried once more, then left alone until a newer commit arrives
# A failed build leaves the running site as it was. stock-deploy typed by hand works at any hour, as before.

set -uo pipefail

main() {
  local app_dir state_dir branch record lock status_only=0
  app_dir="$(dirname "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")")"
  state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/stock-auto-deploy"
  branch="${STOCK_DEPLOY_BRANCH:-main}"
  record="$app_dir/.git/stock-deploy-last"
  lock="$app_dir/.git/stock-deploy.lock"
  [ "${1:-}" = "--status" ] && status_only=1
  mkdir -p "$state_dir"
  cd "$app_dir" || return 0
  export GIT_TERMINAL_PROMPT=0

  log() { printf '%s [auto-deploy] %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$1"; }

  # how it stands, for the Deploy button in the app (server/deploy-request.js): a word, then a line of text
  tell() { [ "$status_only" = 1 ] || printf '%s\n%s\n' "$1" "${2:-}" > "$app_dir/.git/auto-deploy-state" 2> /dev/null || true; }

  if ! git fetch --quiet origin "$branch" 2> /dev/null; then
    tell offline "GitHub could not be reached"
    [ "$status_only" = 1 ] && log "GitHub could not be reached"
    return 0
  fi
  local want have
  want="$(git rev-parse "origin/$branch")"
  have="$(cat "$record" 2> /dev/null || true)"
  # is what was last deployed the wanted commit, or newer?
  current() { [ -n "$have" ] && git merge-base --is-ancestor "$want" "$have" 2> /dev/null; }

  # in the market's hours, and the server's own code (or how it is run) changed since the last deploy? The tests under server/
  # restart nothing. What changed is unknown: it counts as the server's.
  holds() {
    [ -n "$have" ] || return 1
    local day hm files
    read -r day hm < <(TZ=IST-5:30 date -d "@${AUTO_DEPLOY_NOW:-$(date +%s)}" '+%u %H%M')
    [ "$day" -le 5 ] && [ "$hm" -ge 855 ] 2> /dev/null && [ "$hm" -lt 1540 ] || return 1
    if grep -qiE '^deploy: *now[[:space:]]*$' <<< "$(git log -1 --format=%B "$want")"; then return 1; fi
    files="$(git -c core.quotePath=false diff --name-only "$have" "$want" 2> /dev/null)" || return 0
    [ -n "$(grep -E '^(server|deploy)/' <<< "$files" | grep -Ev '^server/test/')" ]
  }

  local tried="" times=0
  if [ -f "$state_dir/tried" ]; then read -r tried times < "$state_dir/tried" || true; fi
  case "$times" in '' | *[!0-9]*) times=0 ;; esac
  [ "$tried" = "$want" ] || times=0

  if [ "$status_only" = 1 ]; then
    if current; then log "up to date: $(git log -1 --format='%h %s' "$want")"
    elif [ "$times" -ge 2 ]; then log "FAILED twice, waiting for a newer commit: $(git log -1 --format='%h %s' "$want")"
    elif holds; then log "goes live at 3:40 PM (server code changed), or now with  stock-deploy: $(git log -1 --format='%h %s' "$want")"
    else log "will be deployed within 2 minutes: $(git log -1 --format='%h %s' "$want")"; fi
    return 0
  fi

  local title asked="$app_dir/.git/auto-deploy-request" why
  title="$(git log -1 --format='%h %s' "$want")"
  if current; then
    rm -f "$asked"
    tell current "$title"
    return 0
  fi
  # the button was pressed: a commit given up on is tried again (the note is taken away only when a deploy starts)
  [ -e "$asked" ] && times=0
  if [ "$times" -ge 2 ]; then
    touch "$app_dir/.git/auto-deploy-state" 2> /dev/null || true # keeps the reason that is written there
    return 0
  fi
  if [ ! -e "$asked" ] && holds; then
    tell waiting "$title goes live at 3:40 PM (server code changed); press Deploy to do it now"
    return 0
  fi
  # a deploy is running (by hand, or the last one of ours). An hour-old lock was left behind: stock-deploy clears it.
  if [ -d "$lock" ] && [ -z "$(find "$lock" -maxdepth 0 -mmin +60 2> /dev/null)" ]; then return 0; fi

  printf '%s %s\n' "$want" "$((times + 1))" > "$state_dir/tried"
  rm -f "$asked"
  tell waiting "$title"
  log "deploying $title"
  bash "$app_dir/deploy/stock-deploy.sh" < /dev/null 2>&1 | tee "$state_dir/last.log" || true
  why="$(sed 's/\x1b\[[0-9;]*m//g' "$state_dir/last.log" 2> /dev/null | grep -A2 'stock-deploy stopped:' | tr -s '\n ' ' ' | cut -c1-240 || true)"
  # a failed build says "see above": the line above that names the cause goes along
  [ -z "$why" ] || why="$why$(sed 's/\x1b\[[0-9;]*m//g' "$state_dir/last.log" 2> /dev/null | grep -E '^OVER|Failed to compile|Module not found|Syntax error|npm error|No space left|heap out of memory|not possible to fast-forward' | head -n 3 | tr -s '\n ' ' ' | cut -c1-200 || true)"
  have="$(cat "$record" 2> /dev/null || true)"
  if current; then
    rm -f "$state_dir/tried"
    tell current "$title"
    log "done"
  elif [ "$times" -ge 1 ]; then
    tell failed "$title. $why"
    log "FAILED twice: left alone until a newer commit arrives, or run  stock-deploy  by hand"
  else
    tell retrying "$title. $why"
    log "FAILED: one more try in 2 minutes"
  fi
}

main "$@"; exit 0
