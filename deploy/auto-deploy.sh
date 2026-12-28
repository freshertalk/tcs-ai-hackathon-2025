#!/usr/bin/env bash
# auto-deploy — this server brings itself up to date whenever main changes on GitHub, whoever pushed it and from
# wherever (a phone, the cloud, the laptop). Run every 2 minutes by cron:
#
#   stock-deploy --auto-on       switch it on        stock-deploy --auto-off   switch it off
#   stock-deploy --auto-status   what it sees now; changes nothing
#
# The server asks GitHub; GitHub never gets a key to this server.
#   - nothing new ............... silent
#   - Monday–Friday 8:30–15:45 IST  waits: a restart must never fall inside market hours, with positions open
#   - a new commit .............. runs stock-deploy (same steps, same lock, same safety as by hand)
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

  # IST is UTC + 5:30 exactly: worked out here, so it is right whatever time zone this server is set to.
  # Exchange holidays are not looked up: on one, an update simply waits until 15:45.
  local now ist day minute
  now="${AUTO_DEPLOY_NOW:-$(date +%s)}"
  ist=$((now + 19800))
  day=$(((ist / 86400 + 4) % 7)) # 0 = Sunday
  minute=$((ist % 86400 / 60))
  market() { [ "$day" -ge 1 ] && [ "$day" -le 5 ] && [ "$minute" -ge 510 ] && [ "$minute" -lt 945 ]; }

  if ! git fetch --quiet origin "$branch" 2> /dev/null; then
    [ "$status_only" = 1 ] && log "GitHub could not be reached"
    return 0
  fi
  local want have
  want="$(git rev-parse "origin/$branch")"
  have="$(cat "$record" 2> /dev/null || true)"
  # is what was last deployed the wanted commit, or newer?
  current() { [ -n "$have" ] && git merge-base --is-ancestor "$want" "$have" 2> /dev/null; }

  local tried="" times=0
  if [ -f "$state_dir/tried" ]; then read -r tried times < "$state_dir/tried" || true; fi
  case "$times" in '' | *[!0-9]*) times=0 ;; esac
  [ "$tried" = "$want" ] || times=0

  if [ "$status_only" = 1 ]; then
    if current; then log "up to date: $(git log -1 --format='%h %s' "$want")"
    elif [ "$times" -ge 2 ]; then log "FAILED twice, waiting for a newer commit: $(git log -1 --format='%h %s' "$want")"
    elif market; then log "waiting for 15:45 IST: $(git log -1 --format='%h %s' "$want")"
    else log "will be deployed within 2 minutes: $(git log -1 --format='%h %s' "$want")"; fi
    return 0
  fi

  current && return 0
  market && return 0
  [ "$times" -ge 2 ] && return 0
  # a deploy is running (by hand, or the last one of ours). An hour-old lock was left behind: stock-deploy clears it.
  if [ -d "$lock" ] && [ -z "$(find "$lock" -maxdepth 0 -mmin +60 2> /dev/null)" ]; then return 0; fi

  printf '%s %s\n' "$want" "$((times + 1))" > "$state_dir/tried"
  log "deploying $(git log -1 --format='%h %s' "$want")"
  bash "$app_dir/deploy/stock-deploy.sh" < /dev/null 2>&1 || true
  have="$(cat "$record" 2> /dev/null || true)"
  if current; then
    rm -f "$state_dir/tried"
    log "done"
  elif [ "$times" -ge 1 ]; then
    log "FAILED twice: left alone until a newer commit arrives, or run  stock-deploy  by hand"
  else
    log "FAILED: one more try in 2 minutes"
  fi
}

main "$@"; exit 0
