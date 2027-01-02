#!/usr/bin/env bash
# stock-deploy — bring this server's copy of the site up to date, in one command.
#
#   stock-deploy            pull the latest code from GitHub and deploy whatever changed
#   stock-deploy --check    show what is waiting to be deployed; change nothing
#   stock-deploy --force    reinstall, rebuild and restart even if nothing changed
#   stock-deploy --doctor   check the wiring: pm2, the app's port, and whether the public address reaches the app
#   stock-deploy --nginx    print the nginx rules that pass /api and /vdesk to the app
#   stock-deploy --nginx-limits  print nginx's flood limits (they go in /etc/nginx/conf.d)
#   stock-deploy --nginx-speed   print how long browsers may keep the site's files (also /etc/nginx/conf.d)
#   stock-deploy --nginx-apply   put all of them in place safely: test, reload, check /api — and put every
#                                file back by itself if any step fails
#   stock-deploy --nginx-cloudflare  print nginx's lines for when the site is behind Cloudflare (the
#                                visitor's real address; needed before the switch, or the limits hit everyone)
#   stock-deploy --keepalive  check the three restart layers (pm2, reboot, watchdog); print what is missing
#   stock-deploy --auto-on   deploy by itself whenever main changes on GitHub (server code: not Mon–Fri 8:55 AM – 3:40 PM)
#   stock-deploy --auto-off  stop doing that · stock-deploy --auto-status  what it is waiting for
#   stock-deploy --report-key  a key for the read-only report (server/ops-report.js), shown once · --report-key-off
#   stock-deploy --import FILE [--check]  bring a whole backup in (the passphrase is asked); --check only looks at it
#   stock-deploy --new-server  what this machine still needs before the site can be moved to it
#   stock-deploy --help     this text
#
# What it does, in order, stopping at the first thing that fails:
#   1. pulls the branch from GitHub (fast-forward only: it never merges and never discards
#      work done on this server; npm's own rewrites of a lock file are put back)
#   2. installs packages, but only where a package file changed (or a folder is missing)
#   3. builds the site into a spare folder and swaps it in only when the build succeeded,
#      so a failed build leaves the running site exactly as it was
#   4. restarts the server (pm2) only when server code changed, then waits for it to answer
#
# One-time setup on the server (afterwards just type  stock-deploy  from anywhere):
#   cd ~/tcs-ai-hackathon-2025 && git pull && bash deploy/stock-deploy.sh --install
#
# It never touches server/.env, the database or server/data.

set -euo pipefail

main() {
  local self app_dir branch mode
  self="$(readlink -f "${BASH_SOURCE[0]}")"
  app_dir="$(dirname "$(dirname "$self")")"
  branch="${STOCK_DEPLOY_BRANCH:-main}"
  mode="deploy"

  local B="" G="" R="" Y="" N=""
  if [ -t 1 ]; then
    B=$'\033[1m' G=$'\033[32m' R=$'\033[31m' Y=$'\033[33m' N=$'\033[0m'
  fi
  say() { printf '\n%s==> %s%s\n' "$B" "$1" "$N"; }
  note() { printf '    %s\n' "$1"; }
  die() {
    printf '\n%sstock-deploy stopped:%s %b\n' "$R" "$N" "$1" >&2
    exit 1
  }

  case "${1:-}" in
    "") ;;
    --check) mode="check" ;;
    --force) mode="force" ;;
    --install) mode="install" ;;
    --doctor) mode="doctor" ;;
    --nginx) mode="nginx" ;;
    --nginx-limits) mode="limits" ;;
    --nginx-speed) mode="speed" ;;
    --nginx-apply) mode="nginx-apply" ;;
    --nginx-cloudflare) mode="cloudflare" ;;
    --keepalive) mode="keepalive" ;;
    --auto-on) mode="auto-on" ;;
    --auto-off) mode="auto-off" ;;
    --report-key) mode="report-key" ;;
    --report-key-off) mode="report-key-off" ;;
    --auto-status) mode="auto-status" ;;
    --import) mode="import" ;;
    --new-server) mode="new-server" ;;
    -h | --help)
      sed -n '2,33p' "$self" | sed 's/^# \{0,1\}//'
      return 0
      ;;
    *) die "unknown option '$1'. Try: stock-deploy --help" ;;
  esac

  # ---- one-time: make "stock-deploy" a command. A small launcher is written (not a link), so
  # it works whatever file permissions git gave this script.
  if [ "$mode" = "install" ]; then
    local dir launcher=""
    for dir in "$HOME/.local/bin" "$HOME/bin"; do
      case ":$PATH:" in
        *":$dir:"*) if [ -d "$dir" ] && [ -w "$dir" ]; then launcher="$dir/stock-deploy"; break; fi ;;
      esac
    done
    local body
    body="$(printf '#!/bin/sh\n# written by: bash %s --install\nexec bash "%s" "$@"\n' "$self" "$self")"
    if [ -n "$launcher" ]; then
      printf '%s\n' "$body" > "$launcher"
      chmod 755 "$launcher"
    else
      launcher="/usr/local/bin/stock-deploy"
      if [ -w "/usr/local/bin" ]; then
        printf '%s\n' "$body" > "$launcher"
        chmod 755 "$launcher"
      else
        note "Writing $launcher needs administrator rights (sudo will ask for your password)."
        printf '%s\n' "$body" | sudo tee "$launcher" > /dev/null || die "could not write $launcher. Instead, add this line to ~/.bashrc:\n    alias stock-deploy='bash $self'"
        sudo chmod 755 "$launcher"
      fi
    fi
    printf '%sInstalled:%s %s\n' "$G" "$N" "$launcher"
    note "From now on, deploy with:  stock-deploy"
    return 0
  fi

  local called_from="$PWD"
  cd "$app_dir"
  [ -d .git ] || die "$app_dir is not a git checkout."
  local need
  for need in git node npm; do
    command -v "$need" > /dev/null || die "'$need' is not installed or not on the PATH."
  done

  # ---- names and addresses come from the pm2 process file, so there is one place to change them
  local app port origin host
  read_config() {
    app="$(node -p "require('./deploy/ecosystem.config.cjs').apps[0].name" 2> /dev/null || echo vinaytiwari)"
    port="$(node -p "require('./deploy/ecosystem.config.cjs').apps[0].env.PORT" 2> /dev/null || echo 5100)"
    origin="${STOCK_DEPLOY_ORIGIN:-$(node -p "require('./deploy/ecosystem.config.cjs').apps[0].env.PUBLIC_ORIGIN" 2> /dev/null || echo "")}"
    host="${origin#*://}"
    host="${host%%/*}"
  }
  read_config

  # What answers at an address: "json" (the app), "html" (a page — so not the app), "down"
  # (nothing answered) or "other". An API address that comes back as a page is the tell-tale of
  # a web server handing out the site's files instead of passing the request to the app.
  probe() {
    node -e '
      const u = process.argv[1];
      const lib = u.startsWith("https:") ? require("https") : require("http");
      const done = (x) => { console.log(x); process.exit(0); };
      const req = lib.get(u, { timeout: 8000, headers: { accept: "application/json" } }, (r) => {
        const t = String(r.headers["content-type"] || "");
        r.resume();
        done(/json/i.test(t) ? "json" : /html/i.test(t) ? "html" : "other");
      });
      req.on("timeout", () => { req.destroy(); done("down"); });
      req.on("error", () => done("down"));
    ' "$1" 2> /dev/null || echo down
  }

  # The lines nginx needs so that /api and /vdesk reach the app while it goes on serving the
  # site's files itself. Printed, never written: you decide where they go.
  nginx_rules() {
    local var="${app//[^A-Za-z0-9_]/_}"
    sed "s/__PORT__/$port/g; s/__APP__/$app/g; s/__VAR__/$var/g; s/__HOST__/${host:-your-domain}/g" << 'NGINX'
# __HOST__ — the private area (/vdesk) and everything under /api run in the Node app
# (pm2: __APP__, port __PORT__). nginx keeps serving the site's own files.
# Printed by:  stock-deploy --nginx
#
# Use: save this as /etc/nginx/snippets/__APP__-app.conf, then inside the site's
# "server { … listen 443 ssl … }" block add, above its "location / {" line:
#     include snippets/__APP__-app.conf;
# The "expires" line below needs the map printed by  stock-deploy --nginx-speed
# (save it as /etc/nginx/conf.d/__APP__-speed.conf). stock-deploy --nginx-apply does all of this.
#
# The proxy_pass lines have NO path after the port: the address is passed on unchanged.
# (With a trailing slash nginx would strip "/api/" and the app would not recognise it.)

# ---- shield v1 (5 Dec 2026): what every request to this site meets first. The app has the same
# rules again (server/shield.js), so they hold even if this file is missing.
# Slow-connection floods ("slowloris"): a visitor that sends its request a byte at a time is cut off.
server_tokens off;
client_header_timeout 15s;
client_body_timeout 30s;
send_timeout 30s;
keepalive_timeout 30s;
reset_timedout_connection on;
client_header_buffer_size 4k;
large_client_header_buffers 4 16k;
# Only the methods the site uses; CR, LF, NUL and other control characters in the address (header
# splitting, log forging) are refused before anything reads them.
if ($request_method !~ ^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$) {
    return 405;
}
if ($request_uri ~* "%0[0-9a-f]|%1[0-9a-f]|%7f") {
    return 400;
}
# Hidden files, backups, keys, logs and source maps are never served (/.well-known stays for Certbot).
location ~ /\.(?!well-known/) {
    return 404;
}
location ~* \.(?:env|git|svn|sql|sqlite|db|bak|old|orig|swp|tmp|ini|log|sh|conf|cfg|ya?ml|toml|lock|pem|key|crt|p12|map)$ {
    return 404;
}
# guard v2 (28 Dec 2026)
# The same control characters encoded twice (%250d%250a), and Unicode's own line breaks (NEL, LS, PS).
if ($request_uri ~* "%25(0[0-9a-f]|1[0-9a-f]|7f)|%c2%85|%e2%80%a[89]") {
    return 400;
}
# What scanners ask for. This site has no PHP, ASP, JSP or CGI, no WordPress and no source folders: such an
# address is answered "not found" at once, never with the home page (so a scanner learns nothing, and the
# refusals are counted against its address).
location ~* \.(?:php\d?|phtml|aspx?|ashx|jspx?|cgi|cfm|action)(?:/|$) {
    return 404;
}
location ~* ^/(?:wp-|wordpress|xmlrpc|phpmyadmin|pma/|mysql|cgi-bin|vendor/|node_modules/|server/|src/|deploy/|scripts/|docs/|actuator|solr|owa/|autodiscover|telescope|_profiler|config/|backup|package(?:-lock)?\.json) {
    return 404;
}
# A script, style or picture of the build that does not exist is "not found", never the home page in its place.
location ^~ /static/ {
    try_files $uri =404;
}
# end of guard v2
# Every address: at most 30 requests a second per visitor (a page and its pictures load in a burst),
# and at most 100 open at once. /api and /vdesk below have their own, wider limits.
limit_req zone=__APP___site burst=120 nodelay;
limit_conn __APP___conn 100;
# The public pages' security headers: HTTPS only, never framed, no guessing of file types, scripts and
# styles only from this site (and Google's fonts and analytics). The app sends its own for /api and /vdesk.
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "geolocation=(), microphone=(), camera=(), payment=(), usb=()" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header X-Permitted-Cross-Domain-Policies "none" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com; media-src 'self'; manifest-src 'self'; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests" always;
# ---- end of shield

# ---- speed v1 (6 Dec 2026): phones and tablets on a slow line. The private area's scripts come to a few megabytes;
# sent uncompressed they could take longer than the browser waits for them (two minutes) and the page stayed blank.
# Text (scripts, styles, the app's JSON answers) now goes compressed, usually a quarter of the size; the build leaves a
# ready-compressed copy (.gz) beside each file, which nginx sends as it is. Live streams (text/event-stream) are not in
# the list, so they are never held back. Files under /static/ carry a fingerprint of their content in their names (a new
# build gives new names), so browsers may keep them a year; everything else is sent as before.
gzip on;
gzip_vary on;
gzip_proxied any;
gzip_comp_level 5;
gzip_min_length 1024;
gzip_types text/plain text/css text/xml text/javascript application/javascript application/json application/xml application/manifest+json image/svg+xml;
gzip_static on;
expires $__VAR___static_cache;
# ---- end of speed

location ^~ /api/ {
    proxy_pass http://127.0.0.1:__PORT__;
    proxy_connect_timeout 5s;
    # the app sends its own headers here; only HTTPS-only is added (an add_header in a location also
    # stops the public pages' policy above from reaching the app's pages)
    proxy_hide_header Strict-Transport-Security;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;      # live prices and order updates are streams: pass them on at once
    proxy_read_timeout 1h;    # a stream stays open; research and AI answers can take minutes
    client_max_body_size 8m;  # a tradebook CSV for the journal can be a few megabytes
    # flood limits (see stock-deploy --nginx-limits), wide enough for the terminal open in several
    # tabs: each tab opens a burst of reads when it loads and keeps two or three live streams open
    # (over HTTP/2 every open stream counts as a connection here)
    limit_req zone=__APP___api burst=400 nodelay;
    limit_conn __APP___conn 200;
}
# guard v2: sign-in has a small budget of its own (3 a second per visitor): guessing passwords or codes through
# many requests is cut off here, before the app's own counts
location ^~ /api/auth/ {
    proxy_pass http://127.0.0.1:__PORT__;
    proxy_connect_timeout 5s;
    proxy_hide_header Strict-Transport-Security;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_read_timeout 60s;
    client_max_body_size 64k;
    limit_req zone=__APP___auth burst=30 nodelay;
    limit_conn __APP___conn 40;
}
# the private area's page file is served only at its own address, never by its file name
location = /admin.html {
    return 404;
}
location = /vdesk {
    limit_req zone=__APP___pages burst=30 nodelay;
    proxy_pass http://127.0.0.1:__PORT__;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 5s;
    proxy_read_timeout 60s;
    proxy_hide_header Strict-Transport-Security;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
}
location ^~ /vdesk/ {
    limit_req zone=__APP___pages burst=30 nodelay;
    proxy_pass http://127.0.0.1:__PORT__;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 5s;
    proxy_read_timeout 60s;
    proxy_hide_header Strict-Transport-Security;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
}
NGINX
  }
  # The private area moved from /me to /avp (28 Nov 2026) and then to /vdesk (29 Nov 2026). nginx passes to the app only the paths named in its rules file, so a
  # rules file written before the move would answer /vdesk with the public page. True when such an old file is installed.
  # The marks a rules file carries once it has the shield and speed v1. The rules print them as "# ---- shield v1 (…)" and
  # "# ---- speed v1 (…)"; 6 Dec 2026: the checks looked for "# shield v1" / "# speed v1", which those lines never contain, so
  # a deploy always thought the rules were old, and --nginx-apply refused its own rules. Both spellings are accepted now.
  local SHIELD_MARK='^#( -+)? shield v1' SPEED_MARK='^#( -+)? speed v1'
  nginx_outdated() {
    local rules="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}/snippets/${app}-app.conf"
    [ -s "$rules" ] && grep -qF 'location ^~ /api/' "$rules" 2> /dev/null && ! grep -qF 'location ^~ /vdesk/' "$rules" 2> /dev/null
  }
  # 5 Dec 2026: likewise a rules file written before the shield (timeouts, CR/LF and method rules, the public pages' security
  # headers, the per-visitor limit on every address) is brought up to date by the normal deploy.
  nginx_unshielded() {
    local rules="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}/snippets/${app}-app.conf"
    [ -s "$rules" ] && grep -qF 'location ^~ /api/' "$rules" 2> /dev/null && ! grep -qE "$SHIELD_MARK" "$rules" 2> /dev/null
  }
  # 6 Dec 2026: and a rules file written before "speed v1" (scripts sent compressed, /static/ kept by browsers) — without it
  # the private area could stay blank on a phone or tablet on a slow line.
  nginx_slow() {
    local rules="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}/snippets/${app}-app.conf"
    [ -s "$rules" ] && grep -qF 'location ^~ /api/' "$rules" 2> /dev/null && ! grep -qE "$SPEED_MARK" "$rules" 2> /dev/null
  }
  # 7 Dec 2026: and a keep-time map written before "fresh v1" (pages and fixed-name files asked for again every time)
  nginx_stale_map() {
    local ngx="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}"
    local rules="$ngx/snippets/${app}-app.conf" speed="$ngx/conf.d/${app}-speed.conf"
    [ -s "$rules" ] && grep -qE "$SPEED_MARK" "$rules" 2> /dev/null && [ -s "$speed" ] && ! grep -qF '# fresh v1' "$speed" 2> /dev/null
  }
  # 28 Dec 2026: and a rules file written before "guard v2" (scanner addresses refused, twice-encoded control characters,
  # sign-in's own budget)
  nginx_unguarded() {
    local rules="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}/snippets/${app}-app.conf"
    [ -s "$rules" ] && grep -qE "$SHIELD_MARK" "$rules" 2> /dev/null && ! grep -qF '# guard v2' "$rules" 2> /dev/null
  }
  # ...and the normal deploy brings it up to date by itself, through --nginx-apply (which tests, reloads, checks, and puts
  # every file back if any step fails).
  nginx_refresh() {
    if nginx_outdated; then
      say "nginx still passes the old private address: updating its rules"
    elif nginx_unshielded; then
      say "nginx's rules predate the shield (timeouts, CR/LF rules, security headers): updating them"
    elif nginx_slow; then
      say "nginx sends the site's scripts uncompressed (slow on phones): updating its rules"
    elif nginx_unguarded; then
      say "nginx's rules predate guard v2 (scanner addresses, sign-in's own limit): updating them"
    elif nginx_stale_map; then
      say "browsers may keep old copies of the site's pages: updating nginx's keep-time map"
    else
      return 0
    fi
    if ! bash "$self" --nginx-apply; then
      note "${Y}nginx keeps its old rules (the site runs as before). Try again:  stock-deploy --nginx-apply${N}"
    fi
  }
  # nginx's flood limits: per visitor address, requests a second and open connections. These
  # lines belong in nginx's http section, which reads every file in /etc/nginx/conf.d.
  nginx_limits() {
    sed "s/__APP__/$app/g" << 'NGINX'
# Flood limits for __APP__, per visitor address. Printed by:  stock-deploy --nginx-limits
# Save as /etc/nginx/conf.d/__APP__-limits.conf (nginx reads that folder in its http section).
limit_req_zone $binary_remote_addr zone=__APP___api:10m rate=40r/s;
limit_req_zone $binary_remote_addr zone=__APP___pages:10m rate=5r/s;
limit_req_zone $binary_remote_addr zone=__APP___site:10m rate=30r/s;
limit_req_zone $binary_remote_addr zone=__APP___auth:10m rate=3r/s;
limit_conn_zone $binary_remote_addr zone=__APP___conn:10m;
limit_req_status 429;
limit_conn_status 429;
NGINX
  }
  # speed v1 (6 Dec 2026): how long browsers may keep the site's files. Also an http-section file (conf.d); the rules'
  # "expires" line reads the value it sets.
  nginx_speed() {
    local var="${app//[^A-Za-z0-9_]/_}"
    sed "s/__APP__/$app/g; s/__VAR__/$var/g" << 'NGINX'
# How long browsers may keep __APP__'s files (speed v1). Printed by:  stock-deploy --nginx-speed
# Save as /etc/nginx/conf.d/__APP__-speed.conf (nginx reads that folder in its http section).
# Only /static/ is kept a year: the build names those files by a fingerprint of their content, so a new build has
# new names. "off" leaves everything else (pages, /api, /vdesk) exactly as nginx and the app send it.
map $uri $__VAR___static_cache {
    default off;
    ~^/static/ 1y;
    # fresh v1 (7 Dec 2026): pages and the few files with fixed names are asked for again every time ("epoch" = no-cache:
    # a quick "not changed" when nothing did), so no browser ever needs its cache cleared by hand after a deploy — an old
    # copy of a page would name scripts the new build no longer has
    ~\.html$ epoch;
    /live-worker.js epoch;
    /manifest.json epoch;
}
NGINX
  }
  # Behind Cloudflare (optional, 5 Dec 2026): every request then comes from one of Cloudflare's few addresses, so nginx must
  # read the visitor's own address from Cloudflare's header — or the per-visitor limits above would hold back everyone at
  # once. Only Cloudflare's published ranges are trusted for that header. Fetched fresh from Cloudflare each time.
  nginx_cloudflare() {
    local v4 v6 list
    command -v curl > /dev/null || die "curl is not installed."
    v4="$(curl -fsS --max-time 15 https://www.cloudflare.com/ips-v4)" || die "Cloudflare's address list could not be fetched. Nothing was printed."
    v6="$(curl -fsS --max-time 15 https://www.cloudflare.com/ips-v6)" || die "Cloudflare's address list could not be fetched. Nothing was printed."
    list="$(printf '%s\n%s\n' "$v4" "$v6" | tr -d '\r' | grep -E '^[0-9a-fA-F:.]+/[0-9]{1,3}$' || true)"
    [ "$(printf '%s\n' "$list" | grep -c .)" -ge 10 ] || die "Cloudflare's address list looks wrong (too short). Nothing was printed."
    printf '# The visitor'"'"'s real address when the site is behind Cloudflare. Printed by: stock-deploy --nginx-cloudflare (%s)\n' "$(date -u +%F)"
    printf '# Save as /etc/nginx/conf.d/cloudflare-realip.conf, test (sudo nginx -t), reload. Re-run now and then: the list changes.\n'
    printf '%s\n' "$list" | sed 's/^/set_real_ip_from /; s/$/;/'
    printf 'real_ip_header CF-Connecting-IP;\n'
  }
  if [ "$mode" = "nginx" ]; then
    nginx_rules
    return 0
  fi
  if [ "$mode" = "limits" ]; then
    nginx_limits
    return 0
  fi
  if [ "$mode" = "speed" ]; then
    nginx_speed
    return 0
  fi
  if [ "$mode" = "cloudflare" ]; then
    nginx_cloudflare
    return 0
  fi

  # ---- stock-deploy --keepalive: are all three restart layers in place? (read-only)
  #   pm2 restarts the app when it crashes or grows too big · systemd starts pm2 again after a
  #   reboot · the watchdog restarts the app when it hangs (README → "Staying up")
  if [ "$mode" = "keepalive" ]; then
    say "Checking what keeps the site up"
    local todo=0 pm2bin nodebin
    pm2bin="$(command -v pm2 || true)"
    nodebin="$(command -v node || true)"
    if [ -z "$pm2bin" ]; then
      note "1. pm2 ............................... ${R}not installed${N}  (npm i -g pm2)"
      return 1
    fi
    if pm2 describe "$app" > /dev/null 2>&1; then
      note "1. pm2 runs $app ................ ${G}yes${N} (restarts it on a crash or above its memory limit)"
    else
      note "1. pm2 runs $app ................ ${R}NO${N} — start it:  stock-deploy --force"
      todo=1
    fi
    if systemctl is-enabled "pm2-$(id -un)" > /dev/null 2>&1; then
      note "2. pm2 starts again after a reboot ... ${G}yes${N} (systemd: pm2-$(id -un))"
    else
      note "2. pm2 starts again after a reboot ... ${R}NO${N} — run this, then copy and run the sudo line it prints:"
      note "       pm2 startup systemd -u $(id -un) --hp $HOME"
      note "   and afterwards:  pm2 save"
      todo=1
    fi
    if crontab -l 2> /dev/null | grep -q "deploy/watchdog.sh"; then
      note "3. The watchdog runs every minute .... ${G}yes${N} (log: ~/.pm2/logs/watchdog.log)"
    else
      note "3. The watchdog runs every minute .... ${R}NO${N} — add it with this one line:"
      note "       ( crontab -l 2>/dev/null | grep -v deploy/watchdog.sh; echo \"* * * * * PATH=$(dirname "$pm2bin"):$(dirname "${nodebin:-/usr/bin/node}"):/usr/bin:/bin bash $app_dir/deploy/watchdog.sh >> $HOME/.pm2/logs/watchdog.log 2>&1\" ) | crontab -"
      todo=1
    fi
    if pm2 ls 2> /dev/null | grep -q "pm2-logrotate"; then
      note "4. Logs are rotated .................. ${G}yes${N} (pm2-logrotate)"
    else
      note "4. Logs are rotated .................. ${Y}no${N} — optional but wise:"
      note "       pm2 install pm2-logrotate && pm2 set pm2-logrotate:max_size 10M && pm2 set pm2-logrotate:retain 14 && pm2 set pm2-logrotate:compress true"
    fi
    bash "$app_dir/deploy/watchdog.sh" --status 2> /dev/null | sed 's/^/    /' || true
    if [ "$todo" = 0 ]; then printf '\n%s    All three layers are in place.%s\n' "$G" "$N"; fi
    return "$todo"
  fi

  # ---- stock-deploy --auto-on / --auto-off / --auto-status: deploy/auto-deploy.sh, every 2 minutes by cron.
  # Only its own line in the crontab is ever touched; the watchdog's and any other stay as they are.
  case "$mode" in
    auto-on | auto-off)
      command -v crontab > /dev/null || die "cron is not installed on this server (sudo apt install cron)."
      local jobs pm2dir
      jobs="$(crontab -l 2> /dev/null | grep -v 'deploy/auto-deploy\.sh' || true)"
      if [ "$mode" = "auto-on" ]; then
        command -v pm2 > /dev/null || die "pm2 is not on the PATH here, so the timer could not restart the app."
        pm2dir="$(dirname "$(command -v pm2)")"
        mkdir -p "$HOME/.pm2/logs"
        jobs="${jobs:+$jobs$'\n'}*/2 * * * * PATH=$pm2dir:$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin bash $app_dir/deploy/auto-deploy.sh >> $HOME/.pm2/logs/auto-deploy.log 2>&1"
      fi
      printf '%s\n' "$jobs" | crontab - || die "the timer could not be saved (crontab)."
      if [ "$mode" = "auto-on" ]; then
        rm -f "${XDG_STATE_HOME:-$HOME/.local/state}/stock-auto-deploy/tried" # switching it on is also "try again"
        say "${G}Automatic deploys are ON${N}"
        note "Whatever reaches $branch on GitHub is deployed within minutes; what restarts the server waits for 3:40 PM on weekdays (deploy/auto-deploy.sh)."
        note "Log: ~/.pm2/logs/auto-deploy.log · switch off: stock-deploy --auto-off"
        bash "$app_dir/deploy/auto-deploy.sh" --status | sed 's/^/    /'
      else
        say "Automatic deploys are OFF. Deploy by hand with:  stock-deploy"
      fi
      return 0
      ;;
    report-key)
      local key
      key="$(node server/ops-report.js new)" || die "the key could not be made."
      say "The read-only report's key (shown this once; a key made earlier no longer works)"
      note "$key"
      note "Paste it only into the secure card Claude shows. It reads health and forecast accuracy; it cannot trade or change anything."
      return 0
      ;;
    report-key-off)
      node server/ops-report.js off
      say "The read-only report is OFF"
      return 0
      ;;
    auto-status)
      if crontab -l 2> /dev/null | grep -q 'deploy/auto-deploy\.sh'; then note "Automatic deploys: ${G}ON${N}"; else note "Automatic deploys: ${R}OFF${N} (switch on: stock-deploy --auto-on)"; fi
      bash "$app_dir/deploy/auto-deploy.sh" --status | sed 's/^/    /'
      return 0
      ;;
  esac

  # What to do when the public address does not reach the app. It looks at how far the nginx
  # side has got and prints only the lines still needed, ready to copy — no editor required.
  nginx_help() {
    local ngx="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}"
    local rules="$ngx/snippets/${app}-app.conf"
    local files file="" name have_rules=0 have_line=0
    files="$(grep -Rls "$host" "$ngx/sites-enabled" "$ngx/conf.d" 2> /dev/null || true)"
    if [ -n "$files" ] && [ "$(printf '%s\n' "$files" | wc -l)" -eq 1 ]; then file="$files"; fi
    # a rules file counts only when it really holds the /api pass-through (an empty or cut-off file —
    # say from a "stock-deploy --nginx | sudo tee" whose first half printed nothing — does not)
    if [ -s "$rules" ] && grep -qF 'location ^~ /api/' "$rules" 2> /dev/null; then have_rules=1; fi
    if [ -n "$file" ] && grep -q "snippets/${app}-app.conf" "$file" 2> /dev/null; then have_line=1; fi

    note "nginx is serving this site's files itself and answers /api with the site's own page,"
    note "so nothing under /api (sign-in included) reaches the app. The app is fine. nginx needs"
    note "two things: the pass-through rules, and one line in the site's file that switches them on."
    note ""
    if [ "$have_rules" = 1 ]; then note "  the rules file ($rules) ...... ${G}there${N}"; else note "  the rules file ($rules) ...... ${R}missing${N}"; fi
    if [ -z "$file" ]; then
      note "  the site's nginx file ...... ${Y}not identified${N}"
    elif [ "$have_line" = 1 ]; then
      note "  the line in $file ...... ${G}there${N}"
    else
      note "  the line in $file ...... ${R}missing${N}"
    fi
    note ""

    if [ -z "$file" ]; then
      note "Find the file that holds this site:"
      note "    sudo grep -Rl \"$host\" $ngx/sites-enabled $ngx/conf.d"
      note "Write the rules:"
      note "    sudo mkdir -p $ngx/snippets && stock-deploy --nginx | sudo tee $rules > /dev/null"
      note "In that file, inside the block with \"listen 443\", add this line after the server_name line:"
      note "    include snippets/${app}-app.conf;"
      note "Then:"
      note "    sudo nginx -t && sudo systemctl reload nginx"
      note "    stock-deploy --doctor"
      return 0
    fi

    name="$(basename "$file")"
    # printed for sed exactly as it must be typed: the backslash keeps the line's indent
    local add='/^[[:space:]]*server_name[[:space:]]/a\    include snippets/'"${app}"'-app.conf;'
    if [ "$have_rules" = 1 ] && [ "$have_line" = 1 ]; then
      note "Both are in place, so nginx has not taken them up yet (or its test fails). Run:"
      note ""
      note "    sudo nginx -t && sudo systemctl reload nginx"
      note "    stock-deploy --doctor"
      note ""
      note "If that still says NO, another nginx file is answering for this address:"
      note "    sudo nginx -T 2>/dev/null | grep -n \"server_name\|listen\""
      return 0
    fi
    note "Copy these lines one at a time (the first asks for your sudo password):"
    note ""
    if [ "$have_rules" = 0 ]; then
      note "    stock-deploy --nginx-limits | sudo tee $ngx/conf.d/${app}-limits.conf > /dev/null"
      note "    stock-deploy --nginx-speed | sudo tee $ngx/conf.d/${app}-speed.conf > /dev/null"
      note "    sudo mkdir -p $ngx/snippets && stock-deploy --nginx | sudo tee $rules > /dev/null"
    fi
    if [ "$have_line" = 0 ]; then
      note "    cp $file ~/$name.before && sudo sed -i --follow-symlinks '$add' $file"
    fi
    note "    sudo nginx -t && sudo systemctl reload nginx"
    note "    stock-deploy --doctor"
    note ""
    if [ "$have_line" = 0 ]; then
      note "If the nginx test prints an error instead of \"test is successful\", put the file back"
      note "(nothing is reloaded when the test fails, so the site keeps running as it is):"
      note "    sudo cp ~/$name.before $file"
    fi
  }

  # After a deploy: does the address people use actually reach the app?
  public_check() {
    [ -n "$origin" ] || return 0
    case "$(probe "$origin/api/auth/status")" in
      json) note "$origin reaches the app" ;;
      html)
        printf '\n%s    Careful: %s/api does NOT reach the app.%s\n' "$Y" "$origin" "$N"
        note "Signing in will bounce to the home page until this is fixed."
        if [ "$(probe "http://127.0.0.1:${port}/api/auth/status")" = "json" ]; then
          note "The app itself answers on port $port: only nginx's pass-through is missing."
          note "Fix it in one step (it tests, reloads, checks — and puts everything back if any step fails):"
          note "    stock-deploy --nginx-apply"
          note ""
          nginx_help
        else
          note "The app does not answer on port $port either. See why:  pm2 logs $app --lines 60"
        fi
        ;;
      *) note "(could not check $origin from this machine; open it in a browser)" ;;
    esac
  }

  # ---- stock-deploy --nginx-apply: the nginx side put in place safely, in one step.
  # Writes the flood limits and the pass-through rules from this script (never from a pipe that may
  # print nothing), adds the one include line to the site's file if it is missing, tests nginx,
  # reloads it, and checks that the public /api answers as the app. If any step fails, every file
  # it touched is put back as it was and nginx is reloaded on the old files — the site keeps running.
  if [ "$mode" = "nginx-apply" ]; then
    say "Putting nginx's rules for $app in place"
    command -v nginx > /dev/null || die "nginx is not installed on this machine."
    local ngx="${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}"
    local rules="$ngx/snippets/${app}-app.conf" limits="$ngx/conf.d/${app}-limits.conf" speed="$ngx/conf.d/${app}-speed.conf"
    local tmp site="" files other_zone="" other_map="" f var="${app//[^A-Za-z0-9_]/_}"
    tmp="$(mktemp -d)"
    nginx_rules > "$tmp/rules"
    nginx_limits > "$tmp/limits"
    nginx_speed > "$tmp/speed"
    grep -qF 'location ^~ /api/' "$tmp/rules" && grep -qF "zone=${app}_api" "$tmp/rules" && grep -qF "zone=${app}_api:" "$tmp/limits" &&
      grep -qE "$SHIELD_MARK" "$tmp/rules" && grep -qF '# guard v2' "$tmp/rules" && grep -qF "zone=${app}_auth:" "$tmp/limits" && grep -qE "$SPEED_MARK" "$tmp/rules" && grep -qF "\$${var}_static_cache" "$tmp/rules" && grep -qF "map \$uri \$${var}_static_cache" "$tmp/speed" && grep -qF '# fresh v1' "$tmp/speed" ||
      die "the rules this script prints look wrong, so nothing was changed. Please report this."
    # 6 Dec 2026: ready-compressed copies (.gz) need nginx's gzip_static module; without it that one line is left out
    # (the files are then compressed as they are sent)
    if ! nginx -V 2>&1 | grep -qF -- '--with-http_gzip_static_module'; then
      sed -i '/^gzip_static[[:space:]]/d' "$tmp/rules"
      note "left out ............... gzip_static (this nginx has no gzip_static module)"
    fi

    # the site's own file: the one (in sites-enabled or conf.d) that names this host
    if [ -n "$host" ]; then
      files="$(grep -Rls "$host" "$ngx/sites-enabled" "$ngx/conf.d" 2> /dev/null | grep -v "${app}-limits.conf" || true)"
      if [ -n "$files" ] && [ "$(printf '%s\n' "$files" | wc -l)" -eq 1 ]; then site="$(readlink -f "$files")"; fi
    fi
    [ -n "$site" ] || die "the nginx file for '${host:-this site}' could not be identified (none or several name it).\n    Find it with:  grep -Rl \"$host\" $ngx/sites-enabled $ngx/conf.d\n    then follow:   stock-deploy --doctor"
    note "the site's file ........ $site"

    # 5 Dec 2026: a setting the site's own file already makes (a timeout, server_tokens…) is left to that file — nginx refuses
    # the same setting twice in one block, and the whole update would then be put back
    local d
    for d in server_tokens client_header_timeout client_body_timeout send_timeout keepalive_timeout reset_timedout_connection client_header_buffer_size large_client_header_buffers \
      gzip gzip_vary gzip_proxied gzip_comp_level gzip_min_length gzip_types gzip_static expires; do
      if grep -Eq "^[[:space:]]*${d}[[:space:]]" "$site" 2> /dev/null; then
        sed -i "/^${d}[[:space:]]/d" "$tmp/rules"
        note "kept the site's own .... $d"
      fi
    done

    # the zones may already be defined in another file (written by hand earlier): then that one is kept
    other_zone="$(grep -Rls "zone=${app}_api:" "$ngx/conf.d" "$ngx/nginx.conf" 2> /dev/null | grep -vF "$limits" || true)"
    # ...and line by line (5 Dec 2026): a zone or status line another file already has is left out of ours, so a zone added
    # later (the public pages' "site" zone) still arrives when the older ones were written by hand
    if [ -n "$other_zone" ]; then
      local line key keep="$tmp/limits.keep"
      : > "$keep"
      while IFS= read -r line; do
        key=""
        case "$line" in
          limit_req_zone* | limit_conn_zone*) key="zone=$(printf '%s' "$line" | sed -n 's/.*zone=\([A-Za-z0-9_]*\):.*/\1/p'):" ;;
          limit_req_status* | limit_conn_status*) key="${line%% *}" ;;
        esac
        if [ -n "$key" ] && grep -RlsE "^[[:space:]]*limit_[a-z_]+[[:space:]].*${key}|^[[:space:]]*${key}[[:space:]]" "$ngx/conf.d" "$ngx/nginx.conf" 2> /dev/null | grep -vqF "$limits"; then
          continue
        fi
        printf '%s\n' "$line" >> "$keep"
      done < "$tmp/limits"
      if grep -Eq '^limit_' "$keep"; then
        cp "$keep" "$tmp/limits"
        other_zone="" # what is left (the new zones) is written to our own file
      fi
    fi

    # the browsers' keep-time map may already be defined by hand in another file: then that one is kept (nginx refuses
    # the same variable twice)
    other_map="$(grep -Rls "map[[:space:]].*\$${var}_static_cache" "$ngx/conf.d" "$ngx/nginx.conf" 2> /dev/null | grep -vF "$speed" || true)"

    # keep a copy of everything this may touch
    mkdir -p "$tmp/before"
    for f in "$rules" "$limits" "$speed" "$site"; do
      if [ -f "$f" ]; then sudo cp -p "$f" "$tmp/before/$(printf '%s' "$f" | tr '/' '_')" || die "could not read $f (sudo)."; fi
    done
    restore() {
      local g
      for g in "$rules" "$limits" "$speed" "$site"; do
        local saved="$tmp/before/$(printf '%s' "$g" | tr '/' '_')"
        if [ -f "$saved" ]; then sudo cp -p "$saved" "$g"; else sudo rm -f "$g"; fi
      done
      sudo nginx -t > /dev/null 2>&1 && sudo systemctl reload nginx > /dev/null 2>&1 || true
      note "Every file was put back as it was; nginx runs on the old files."
    }

    # write the files
    sudo mkdir -p "$ngx/snippets" "$ngx/conf.d"
    sudo install -m 644 "$tmp/rules" "$rules" || die "could not write $rules."
    if [ -n "$other_zone" ]; then
      note "the flood limits ....... already defined in $other_zone (kept)"
      # a copy of the same zones in our own file would make nginx refuse both: ours goes
      if [ -f "$tmp/before/$(printf '%s' "$limits" | tr '/' '_')" ]; then sudo rm -f "$limits"; fi
    else
      sudo install -m 644 "$tmp/limits" "$limits" || { restore; die "could not write $limits."; }
      note "the flood limits ....... $limits"
    fi
    if [ -n "$other_map" ]; then
      note "the keep-time map ...... already defined in $other_map (kept)"
      if [ -f "$tmp/before/$(printf '%s' "$speed" | tr '/' '_')" ]; then sudo rm -f "$speed"; fi
    else
      sudo install -m 644 "$tmp/speed" "$speed" || { restore; die "could not write $speed."; }
      note "the keep-time map ...... $speed"
    fi
    note "the pass-through rules . $rules"
    if grep -qF "snippets/${app}-app.conf" "$site"; then
      note "the include line ....... already in $(basename "$site")"
    else
      sudo sed -i "/^[[:space:]]*server_name[[:space:]]/a\\    include snippets/${app}-app.conf;" "$site" || { restore; die "could not add the include line to $site."; }
      note "the include line ....... added to $(basename "$site")"
    fi

    # test, reload, check
    if ! sudo nginx -t > "$tmp/test" 2>&1; then
      printf '\n%snginx refused the new files:%s\n' "$R" "$N"
      sed 's/^/    /' "$tmp/test"
      restore
      exit 1
    fi
    sudo systemctl reload nginx || { restore; die "nginx would not reload."; }
    sleep 2
    if [ -n "$origin" ]; then
      case "$(probe "$origin/api/auth/status")" in
        json) printf '\n%s    Done: %s/api reaches the app again.%s\n' "$G" "$origin" "$N" ;;
        html)
          printf '\n%sStill not reaching the app: %s/api answers with a page.%s\n' "$R" "$origin" "$N"
          note "Another nginx file may answer for this address:  sudo nginx -T 2>/dev/null | grep -n \"server_name\\|listen\""
          restore
          exit 1
          ;;
        *) note "nginx took the new files. Could not check $origin from here: open $origin/api/auth/status in a browser — it must show JSON." ;;
      esac
    fi
    rm -rf "$tmp"
    return 0
  fi

  # ---- stock-deploy --doctor: read-only checks, in the order a request travels backwards
  if [ "$mode" = "doctor" ]; then
    say "Checking how the site is wired up"
    local bad=0 seen
    if ! command -v pm2 > /dev/null; then
      note "1. pm2 ................................ ${R}not installed${N}  (npm i -g pm2)"
      bad=1
    elif pm2 describe "$app" > /dev/null 2>&1; then
      note "1. The app is registered with pm2 ..... ${G}yes${N} ($app)"
    else
      note "1. The app is registered with pm2 ..... ${R}NO${N}"
      note "   Start it:  stock-deploy --force"
      bad=1
    fi
    seen="$(probe "http://127.0.0.1:${port}/api/auth/status")"
    if [ "$seen" = "json" ]; then
      note "2. The app answers on port $port ....... ${G}yes${N}"
    else
      note "2. The app answers on port $port ....... ${R}NO${N} ($seen)"
      note "   See why:  pm2 logs $app --lines 50"
      bad=1
    fi
    if [ -z "$origin" ]; then
      note "3. No public address is set in deploy/ecosystem.config.cjs: skipped."
    else
      seen="$(probe "$origin/api/auth/status")"
      case "$seen" in
        json) note "3. $origin/api reaches the app ... ${G}yes${N}" ;;
        html)
          note "3. $origin/api reaches the app ... ${R}NO${N}"
          note ""
          nginx_help
          bad=1
          ;;
        *)
          note "3. $origin/api ... ${Y}no answer from this machine${N} ($seen)"
          note "   If the site opens in a browser, check there:  $origin/api/auth/status  should show JSON, not a page."
          ;;
      esac
    fi
    # 4. does it stay up? (21 Nov 2026: pm2's memory limit restarted it every minute and nginx answered 502 meanwhile)
    if command -v pm2 > /dev/null && pm2 describe "$app" > /dev/null 2>&1; then
      local facts=""
      facts="$(pm2 jlist 2> /dev/null | node -e '
        let s = "";
        process.stdin.on("data", (d) => (s += d)).on("end", () => {
          try {
            const a = JSON.parse(s.slice(Math.max(0, s.search(/\[\s*[{\]]/)))).find((p) => p.name === process.argv[1]);
            if (!a) return;
            const e = a.pm2_env || {};
            const up = e.pm_uptime ? Math.round((Date.now() - e.pm_uptime) / 1000) : -1;
            const mem = a.monit ? Math.round(a.monit.memory / 1048576) : -1;
            const lim = e.max_memory_restart ? Math.round(e.max_memory_restart / 1048576) : 0;
            console.log([e.restart_time || 0, up, mem, lim].join(" "));
          } catch (_) {}
        });' "$app" 2> /dev/null || true)"
      if [ -n "$facts" ]; then
        local restarts up mem lim memrs=0 pm2log="${PM2_HOME:-$HOME/.pm2}/pm2.log"
        read -r restarts up mem lim <<< "$facts"
        if [ -f "$pm2log" ]; then memrs="$(tail -n 20000 "$pm2log" | grep -c "max-memory-restart" || true)"; fi
        note "4. It stays up ......................... up ${up} s, using ${mem} MB (limit ${lim} MB), pm2 restarts so far: ${restarts}"
        if [ "${memrs:-0}" -gt 0 ]; then
          note "   ${Y}pm2 restarted it for memory ${memrs} time(s)${N} (counted in ${pm2log})"
        fi
        if [ "$up" -ge 0 ] && [ "$up" -lt 120 ] && [ "$restarts" -gt 5 ]; then
          note "   ${R}it restarted less than 2 minutes ago${N} — see why:  pm2 logs $app --err --lines 80 --nostream"
          bad=1
        fi
      fi
    fi
    if command -v free > /dev/null; then
      note "   This machine's memory: $(free -m | awk '/^Mem:/ {print $2 " MB in all, " $7 " MB available"}')"
    fi
    # 5. the shield (5 Dec 2026): the public home page carries the security headers, and an address with CR/LF is refused
    if [ -n "$origin" ]; then
      local shield_seen
      shield_seen="$(node -e '
        const base = process.argv[1];
        const lib = base.startsWith("https:") ? require("https") : require("http");
        const ask = (p) => new Promise((res) => {
          const r = lib.get(base + p, { timeout: 8000 }, (x) => { x.resume(); res(x); });
          r.on("timeout", () => { r.destroy(); res(null); });
          r.on("error", () => res(null));
        });
        (async () => {
          const home = await ask("/");
          if (!home) return console.log("down");
          const h = home.headers;
          const missing = ["content-security-policy", "strict-transport-security", "x-frame-options", "x-content-type-options"].filter((k) => !h[k]);
          const crlf = await ask("/%0d%0aX-Test:%201");
          const map = await ask("/static/js/main.js.map");
          const out = [];
          if (missing.length) out.push("missing headers: " + missing.join(", "));
          if (crlf && crlf.statusCode !== 400) out.push("an address with CR/LF was answered " + crlf.statusCode);
          if (h.server && /\d/.test(h.server)) out.push("nginx tells its version (" + h.server + ")");
          if (map && map.statusCode === 200) out.push("source maps are served");
          console.log(out.length ? out.join("; ") : "ok");
        })();
      ' "$origin" 2> /dev/null || echo down)"
      case "$shield_seen" in
        ok) note "5. The shield is up (headers, CR/LF) ... ${G}yes${N}" ;;
        down) note "5. The shield ... ${Y}could not check $origin from here${N}" ;;
        *)
          note "5. The shield is up (headers, CR/LF) ... ${R}NO${N}: $shield_seen"
          note "   Put nginx's rules in place:  stock-deploy --nginx-apply"
          note "   (if the headers are still missing after that, the site's own \"location /\" has add_header lines of its own;"
          note "   see docs/security.md → \"If the doctor says the headers are missing\")"
          bad=1
          ;;
      esac
    fi
    if [ "$bad" = 0 ]; then
      printf '\n%s    Everything is wired up.%s\n' "$G" "$N"
      return 0
    fi
    return 1
  fi

  # ---- stock-deploy --import FILE [--check]: a whole backup brought onto this server (server/clone/cli.js). The change-over is
  # done while the app starts, so that nothing writes meanwhile; until then the data in use is not touched.
  if [ "$mode" = "import" ]; then
    local wanted="" only="" a code=0 state
    for a in "${@:2}"; do
      case "$a" in --check) only="--check" ;; *) wanted="$a" ;; esac
    done
    [ -n "$wanted" ] || die "which file? For example:  stock-deploy --import ~/drishtiai-full-2027-01-02-230000.dbk"
    case "$wanted" in /*) ;; *) wanted="$called_from/$wanted" ;; esac
    node server/clone/cli.js "$wanted" $only || code=$?
    if [ "$code" != 3 ]; then return "$code"; fi
    say "Changing over: the app starts again"
    if pm2 describe "$app" > /dev/null 2>&1; then
      pm2 restart "$app" > /dev/null || die "pm2 could not restart $app. See:  pm2 logs $app --lines 50"
    else
      pm2 start deploy/ecosystem.config.cjs > /dev/null || die "pm2 could not start $app. See:  pm2 logs $app --lines 50"
    fi
    local i=0
    while [ "$i" -lt 90 ] && [ "$(probe "http://127.0.0.1:${port}/api/auth/status")" != "json" ]; do
      sleep 2
      i=$((i + 1))
    done
    state="$(node server/clone/cli.js --state)"
    case "$state" in
      *'"state":"done"'*)
        note "${G}The backup is in use.${N} This server is in standby: it sends no automatic order, stop or message."
        note "Next: sign in at $origin/vdesk, look around, then press  Make this server live  on the Data & backups card."
        note "To undo it: the same card, Go back to the data before the import."
        return 0
        ;;
    esac
    die "the change-over did not finish; the data from before is in use. See:  pm2 logs $app --lines 50"
  fi

  # ---- stock-deploy --new-server: what a machine still needs before the site is moved to it. It looks, and sets up only the
  # clock (with root's right); everything else is printed, one thing per line, in the order to do it in.
  if [ "$mode" = "new-server" ]; then
    local left=0 x mem disk ip4 named
    say "Is this machine ready to take the site over?"
    good() { note "$1 ${G}yes${N}${2:+ ($2)}"; }
    miss() {
      note "$1 ${R}NO${N}"
      note "       $2"
      left=$((left + 1))
    }
    x="$(node -p 'process.versions.node.split(".")[0]' 2> /dev/null || echo 0)"
    if [ "$x" -ge 22 ]; then good "1.  Node.js 22 or newer" "$(node --version)"; else miss "1.  Node.js 22 or newer" "install it from nodejs.org or nodesource"; fi
    for x in git npm pm2 nginx certbot; do
      if command -v "$x" > /dev/null 2>&1 || [ -x "/usr/sbin/$x" ]; then good "2.  $x is installed"; else
        case "$x" in pm2) miss "2.  pm2 is installed" "sudo npm i -g pm2" ;; npm) miss "2.  npm is installed" "it comes with Node.js" ;; *) miss "2.  $x is installed" "sudo apt install $x" ;; esac
      fi
    done
    mem="$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo 2> /dev/null || echo 0)"
    if [ "$mem" -ge 3800 ]; then good "3.  At least 4 GB of memory" "$mem MB"; else miss "3.  At least 4 GB of memory" "this machine has $mem MB; the evening learning needs up to 2 GB for the app alone"; fi
    disk="$(df -Pm "$app_dir" | awk 'NR==2 {print $4}')"
    if [ "$disk" -ge 15000 ]; then good "4.  At least 15 GB free on the disk" "$((disk / 1024)) GB"; else miss "4.  At least 15 GB free on the disk" "only $((disk / 1024)) GB are free"; fi
    if [ "$(timedatectl show -p NTPSynchronized --value 2> /dev/null || true)" = "yes" ]; then
      good "5.  The clock is kept right"
    elif [ "$(id -u)" = 0 ] && timedatectl set-ntp true 2> /dev/null; then
      note "5.  The clock is kept right ${G}switched on now${N} (look again in a minute)"
    else
      miss "5.  The clock is kept right" "sudo timedatectl set-ntp true      (a wrong clock breaks sign-in and every order time)"
    fi
    if [ -s server/.env ] && grep -q '^ *\(export \)\{0,1\}MONGO_URI=' server/.env; then
      if node server/db-check.js > /dev/null 2>&1; then good "6.  MongoDB answers"; else miss "6.  MongoDB answers" "start it, or put MONGO_URI in server/.env right; then:  npm run db:check"; fi
    else
      miss "6.  MongoDB answers" "install MongoDB 7, and write MONGO_URI=... in server/.env (the example: server/.env.example)"
    fi
    if pm2 describe "$app" > /dev/null 2>&1 && [ "$(probe "http://127.0.0.1:${port}/api/auth/status")" = "json" ]; then good "7.  The app runs and answers"; else miss "7.  The app runs and answers" "stock-deploy --force"; fi
    # the database and the app must be reachable from this machine alone
    x="$(ss -ltnH 2> /dev/null | awk '{print $4}' | grep -E ":(27017|${port})\$" | grep -vE '^(127\.|\[::1\])' || true)"
    if [ -z "$x" ]; then good "8.  The database and the app are closed to the internet"; else miss "8.  The database and the app are closed to the internet" "they listen on $(printf '%s' "$x" | tr '\n' ' '): bind MongoDB to 127.0.0.1 (/etc/mongod.conf) and keep HOST at 127.0.0.1"; fi
    if command -v ufw > /dev/null 2>&1 && ufw status 2> /dev/null | grep -q '^Status: active'; then good "9.  The firewall is on"; else miss "9.  The firewall is on" "sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable      (needs sudo to be seen here)"; fi
    if [ -s "${STOCK_DEPLOY_NGINX_DIR:-/etc/nginx}/snippets/${app}-app.conf" ]; then good "10. nginx has the site's rules and flood limits"; else miss "10. nginx has the site's rules and flood limits" "make the site's nginx file, then:  stock-deploy --nginx-apply"; fi
    ip4="$(hostname -I 2> /dev/null | tr ' ' '\n' | grep -E '^[0-9.]+$' | grep -vE '^(10\.|127\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' | head -n 1 || true)"
    named="$(getent ahostsv4 "$host" 2> /dev/null | awk 'NR==1 {print $1}' || true)"
    if [ -n "$ip4" ] && [ "$named" = "$ip4" ]; then good "11. $host points here" "$ip4"; else miss "11. $host points here" "it points to ${named:-nothing}; this machine is ${ip4:-not known}. Change the DNS A record on moving day, not before"; fi
    if [ -d "/etc/letsencrypt/live/$host" ]; then good "12. The HTTPS certificate is there"; else miss "12. The HTTPS certificate is there" "after the DNS points here:  sudo certbot --nginx -d $host      (needs sudo to be seen here)"; fi
    if systemctl is-enabled "pm2-$(id -un)" > /dev/null 2>&1 && crontab -l 2> /dev/null | grep -q 'deploy/watchdog\.sh'; then good "13. It starts again by itself"; else miss "13. It starts again by itself" "stock-deploy --keepalive   prints the lines"; fi
    if crontab -l 2> /dev/null | grep -q 'deploy/auto-deploy\.sh'; then good "14. New versions deploy by themselves"; else miss "14. New versions deploy by themselves" "stock-deploy --auto-on"; fi
    case "$(node server/clone/cli.js --state 2> /dev/null || true)" in
      *'"standby":""'*) note "15. Standby: no. On a new server import the backup first:  stock-deploy --import FILE --check" ;;
      *) note "15. Standby: ${Y}yes${N}. Press  Make this server live  on the Data & backups card when the old server is stopped." ;;
    esac
    note ""
    note "Only you can do these:"
    note "  - Kite developer console: enter ${ip4:-the address of this machine} as the app's IP address, or Zerodha refuses the orders."
    note "  - Sign in to Zerodha on this server (each day, as always)."
    note "  - If the domain's name changes too: the new redirect addresses in the Google console and in the Kite console, and the"
    note "    WhatsApp webhook. PUBLIC_ORIGIN in deploy/ecosystem.config.cjs is the name this server uses."
    note "  - The guide, step by step: docs/moving-to-another-server.md"
    if [ "$left" = 0 ]; then printf '\n%s    Nothing is missing on this machine.%s\n' "$G" "$N"; else printf '\n%s    %s thing(s) to do, listed above with their command.%s\n' "$Y" "$left" "$N"; fi
    return 0
  fi

  # ---- one deploy at a time. Since 5 Dec 2026 the lock records which process holds it, so a lock left behind by a run that
  # was cut off (the SSH window closed, the machine restarted) is cleared by the next run by itself. A run that is still
  # going is never disturbed.
  local lock="$app_dir/.git/stock-deploy.lock"
  # true while the run that took the lock is still going
  lock_holder_alive() {
    local pid="" list
    if [ -f "$lock/pid" ]; then
      pid="$(head -n 1 "$lock/pid" 2> /dev/null | tr -cd '0-9')"
      [ -n "$pid" ] && [ "$pid" != "$$" ] || return 1
      kill -0 "$pid" 2> /dev/null || return 1
      # that number may belong to another program by now: only a stock-deploy counts
      if [ -r "/proc/$pid/cmdline" ] && ! tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q "stock-deploy"; then return 1; fi
      return 0
    fi
    # a lock without its holder written down (made by an older copy of this script, or a run stopped in the very first
    # instant): it is alive only while another stock-deploy runs
    if command -v pgrep > /dev/null; then
      list="$(mktemp)"
      pgrep -f 'stock-deploy' > "$list" 2> /dev/null || true
      if grep -vx "$$" "$list" | grep -q .; then
        rm -f "$list"
        return 0
      fi
      rm -f "$list"
      return 1
    fi
    # no way to look at the running programs: only a lock older than three hours counts as left behind
    [ -z "$(find "$lock" -maxdepth 0 -mmin +180 2> /dev/null)" ]
  }
  if ! mkdir "$lock" 2> /dev/null; then
    if lock_holder_alive; then
      die "another stock-deploy is running (since $(date -r "$lock" '+%H:%M' 2> /dev/null || echo earlier)). Let it finish.\n    If you are sure none is running, remove the marker:  rm -rf '$lock'"
    fi
    note "${Y}A deploy that was cut off had left its lock behind: cleared.${N}"
    rm -rf "$lock"
    mkdir "$lock" 2> /dev/null || die "another stock-deploy started just now. Let it finish."
  fi
  printf '%s\n' "$$" > "$lock/pid"
  # shellcheck disable=SC2064
  trap "rm -rf '$lock' 2> /dev/null || true" EXIT
  trap 'exit 130' INT TERM
  # the SSH window closing (HUP) also ends the run properly, lock removed (this is how the lock used to be left behind)
  trap 'exit 129' HUP

  local started=$SECONDS
  local record="$app_dir/.git/stock-deploy-last" # the commit the last successful run deployed

  # ---- 1. the code
  say "Checking GitHub ($branch)"
  local cur
  cur="$(git rev-parse --abbrev-ref HEAD)"
  [ "$cur" = "$branch" ] || die "this folder is on branch '$cur', not '$branch'. Switch back with:\n    git checkout $branch"
  git fetch --quiet origin "$branch" || die "GitHub could not be reached (git fetch failed). Nothing was changed."

  local before remote last
  before="$(git rev-parse HEAD)"
  remote="$(git rev-parse "origin/$branch")"
  last="$(cat "$record" 2> /dev/null || true)"
  if [ -n "$last" ] && ! git cat-file -e "${last}^{commit}" 2> /dev/null; then last=""; fi

  local waiting
  waiting="$(git log --oneline "${before}..${remote}" 2> /dev/null || true)"

  if [ "$mode" = "check" ]; then
    note "On this server:  $(git log -1 --format='%h %s' "$before")"
    if [ -n "$last" ]; then note "Last deployed:   $(git log -1 --format='%h %s' "$last")"; else note "Last deployed:   not yet by this command — the first run does everything once"; fi
    if [ -n "$waiting" ]; then
      note "Waiting on GitHub:"
      printf '%s\n' "$waiting" | sed 's/^/      /'
    else
      note "Nothing new on GitHub."
    fi
    local held
    held="$(git status --porcelain --untracked-files=no)"
    if [ -n "$held" ]; then
      note "Files changed on this server (lock files are put back by a deploy; anything else stops it):"
      printf '%s\n' "$held" | sed 's/^/      /'
    fi
    note "Nothing was changed. Deploy with:  stock-deploy"
    return 0
  fi

  # files changed on this server: npm's rewrites of a lock file are put back; anything else is yours
  local dirty line file other=""
  dirty="$(git status --porcelain --untracked-files=no)"
  if [ -n "$dirty" ]; then
    while IFS= read -r line; do
      file="${line:3}"
      case "$file" in
        package-lock.json | server/package-lock.json)
          git checkout -- "$file"
          note "put back $file (npm had rewritten it)"
          ;;
        *) other+="      $line"$'\n' ;;
      esac
    done <<< "$dirty"
    if [ -n "$other" ]; then
      die "these files were changed on this server, and the update would run into them:\n${other}    Keep the changes aside:  git stash\n    Or drop them:            git checkout -- <file>\n    Then run stock-deploy again. Nothing was changed."
    fi
  fi

  if [ "$before" != "$remote" ]; then
    git merge --quiet --ff-only "origin/$branch" || die "this server has commits that are not on GitHub, so the update cannot simply be added on top.\n    See them with:  git log origin/$branch..HEAD --oneline"
    note "updated $(git rev-parse --short "$before") → $(git rev-parse --short HEAD)"
  else
    note "the code is already the latest ($(git rev-parse --short HEAD))"
  fi
  local head
  head="$(git rev-parse HEAD)"

  # this script itself changed: hand over to the new one, which carries on from here
  if [ "$before" != "$head" ] && [ -z "${STOCK_DEPLOY_HANDOVER:-}" ] && ! git diff --quiet "$before" "$head" -- deploy/stock-deploy.sh; then
    note "stock-deploy itself was updated — continuing with the new version"
    rmdir "$lock" 2> /dev/null || true
    trap - EXIT
    STOCK_DEPLOY_HANDOVER=1 exec bash "$self" "$@"
  fi

  # ---- what this update needs
  local changed="" full=0
  if [ "$mode" = "force" ] || [ -z "$last" ]; then
    full=1
  else
    changed="$(git diff --name-only "$last" "$head")"
  fi
  has() { printf '%s\n' "$changed" | grep -Eq "$1"; }

  local site_pkgs=0 api_pkgs=0 build=0 restart=0 fresh_config=0
  if [ "$full" = 1 ]; then
    site_pkgs=1 api_pkgs=1 build=1 restart=1
  else
    if has '^(package\.json|package-lock\.json|\.npmrc)$'; then site_pkgs=1; fi
    if has '^server/package(-lock)?\.json$'; then api_pkgs=1; fi
    if has '^(src/|public/|scripts/|package\.json$|package-lock\.json$|\.npmrc$|\.env)'; then build=1; fi
    if printf '%s\n' "$changed" | grep -E '^server/' | grep -Evq '^server/(test/|\.env\.example$)'; then restart=1; fi
    if has '^deploy/ecosystem\.config\.cjs$'; then restart=1 fresh_config=1; fi
  fi
  # whatever is simply missing is put right, changed or not
  if [ ! -f build/index.html ]; then build=1 restart=1; fi # the server only serves a site that existed when it started
  if [ "$build" = 1 ] && [ ! -e node_modules/.bin/react-scripts ]; then site_pkgs=1; fi
  if [ ! -d server/node_modules ]; then api_pkgs=1; fi
  if [ "$api_pkgs" = 1 ]; then restart=1; fi

  read_config

  if [ "$site_pkgs$api_pkgs$build$restart" = "0000" ]; then
    printf '%s\n' "$head" > "$record"
    say "Nothing to rebuild"
    if [ -n "$last" ] && [ "$last" != "$head" ]; then
      note "The update changed only files the running site does not use (docs, tests)."
    else
      note "This server already runs the latest code: $(git log -1 --format='%h %s' "$head")"
    fi
    note "To rebuild and restart anyway:  stock-deploy --force"
    nginx_refresh
    public_check
    return 0
  fi

  # ---- 2. packages
  if [ "$site_pkgs" = 1 ]; then
    say "Installing the site's packages"
    npm ci --no-audit --no-fund || die "npm ci failed. The running site was not touched."
  fi
  if [ "$api_pkgs" = 1 ]; then
    say "Installing the server's packages"
    npm run server:install || die "installing the server's packages failed. The server was not restarted."
  fi
  git checkout -- package-lock.json server/package-lock.json 2> /dev/null || true # leave the checkout clean

  # ---- 3. the site, built aside and swapped in whole
  if [ "$build" = 1 ]; then
    say "Building the site"
    rm -rf build.next
    # no source maps (5 Dec 2026): they would hand anyone the site's readable source, the private area's included
    if ! CI=false GENERATE_SOURCEMAP=false BUILD_PATH=build.next npm run build; then
      rm -rf build.next
      die "the build failed (see above). The running site was not touched, and the server was not restarted."
    fi
    [ -f build.next/index.html ] || die "the build ended without an index.html. The running site was not touched."
    rm -rf build.old
    if [ -d build ]; then mv build build.old; fi
    mv build.next build
    rm -rf build.old
    note "the new site is in place"
  fi

  # ---- 4. the server
  if [ "$restart" = 1 ]; then
    say "Restarting the server (pm2: $app)"
    command -v pm2 > /dev/null || die "pm2 is not installed or not on the PATH (npm i -g pm2). The new code is in place but the old server is still running."
    if pm2 describe "$app" > /dev/null 2>&1; then
      if [ "$fresh_config" = 1 ]; then
        # the process file changed: start it afresh so its settings apply
        pm2 delete "$app" > /dev/null
        pm2 start deploy/ecosystem.config.cjs > /dev/null || die "pm2 could not start $app. See:  pm2 logs $app --lines 50"
      else
        pm2 restart "$app" > /dev/null || die "pm2 could not restart $app. See:  pm2 logs $app --lines 50"
      fi
    else
      pm2 start deploy/ecosystem.config.cjs > /dev/null || die "pm2 could not start $app. See:  pm2 logs $app --lines 50"
    fi
    pm2 save > /dev/null 2>&1 || true

    local up=0 try
    for try in $(seq 1 30); do
      if node -e "require('http').get('http://127.0.0.1:${port}/', (r) => process.exit(r.statusCode < 500 ? 0 : 1)).on('error', () => process.exit(1))" 2> /dev/null; then
        up=1
        break
      fi
      sleep 1
    done
    [ "$up" = 1 ] || die "the server did not answer on port $port within 30 seconds.\n    See why:  pm2 logs $app --lines 50"
    note "the server is answering on port $port (after ${try}s)"
  else
    note "The server was not restarted: only the site's files changed, and it serves them from disk."
  fi

  # ---- done
  printf '%s\n' "$head" > "$record"
  say "${G}Deployed${N}${B} $(git log -1 --format='%h %s' "$head")"
  if [ -n "$last" ] && [ "$last" != "$head" ]; then
    git log --oneline "${last}..${head}" | head -n 12 | sed 's/^/      /'
  fi
  local did=""
  [ "$site_pkgs" = 1 ] && did+="site packages · "
  [ "$api_pkgs" = 1 ] && did+="server packages · "
  [ "$build" = 1 ] && did+="site built · "
  [ "$restart" = 1 ] && did+="server restarted · "
  note "${did}$((SECONDS - started)) seconds${origin:+ · $origin}"
  if [ "$restart" = 1 ]; then note "${Y}The Zerodha live stream reconnects by itself; an open terminal page may need a refresh.${N}"; fi
  nginx_refresh
  public_check
}

main "$@"; exit
