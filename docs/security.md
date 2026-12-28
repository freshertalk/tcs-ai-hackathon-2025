# Protecting vinaytiwari.org

How the site is protected against attacks, floods and malformed requests (5 Dec 2026). There are four layers. The
first two are in this repository and work by themselves after a deploy. The last two are switched on once on the
server or at Cloudflare, with the commands below.

## What is in place

| Threat | nginx (`stock-deploy --nginx`) | The app (`server/shield.js`, `server/app.js`) |
| --- | --- | --- |
| Floods from one address | 30 requests/s on public pages, 40/s on `/api`, 5/s on `/vdesk`; 100–200 open at once; excess gets 429 | 90 requests/min per anonymous address on `/api` (signed-in people counted per person); at most 48 open requests per address; stricter limits on sign-in and costly routes |
| Overload ("so many hits the site crashes") | — | When the server falls behind, visitors who are not signed in get a quick 503 "try again"; the owner keeps working; the health check always answers. pm2, the memory governor and the watchdog restart a stuck process |
| Slow-connection floods (slowloris) | Headers within 15 s, body within 30 s, idle sockets closed | Headers within 20 s, whole request within 2 min, idle kept-alive sockets closed after 5 s, at most 100 headers |
| CR/LF and other control characters (header splitting, log forging) | Refused with 400 | Refused with 400 (raw or %-encoded); logs strip them too; Node refuses CR/LF in header values |
| Request smuggling, malformed requests | nginx's parser | Answered 400 and closed |
| Path tricks (`..`, `%2e%2e`, backslashes) | Hidden files, backups, keys, logs and source maps never served | Refused as 404 |
| Forged Host header | — | Only `vinaytiwari.org`, `www.vinaytiwari.org` and this machine are answered (421 otherwise) |
| Unused methods (TRACE, CONNECT…) | 405 | 405 |
| Clickjacking, script injection (XSS) | Security headers on every public page: CSP, HSTS, no framing, nosniff, referrer and permissions policies | The same on pages the app serves; the private area and API keep their own stricter set; JSON-LD is escaped so no text can close its tag |
| Cross-site request forgery | — | State-changing requests need the site's header and the site's origin |
| Revealing software versions | `server_tokens off` | No `X-Powered-By` |
| Source code exposure | `.map` files refused | The deploy builds without source maps |

## On the server: once

You run these on the VPS, one line at a time.

### 1. Put nginx's new rules in place

The normal deploy does this by itself: it sees the old rules and updates them, with a test and an automatic roll-back.

```
stock-deploy
```

Or on its own:

```
stock-deploy --nginx-apply
```

Then check everything, including the new step 5 ("The shield is up"):

```
stock-deploy --doctor
```

### 2. Firewall: only SSH, HTTP and HTTPS from outside

First see what listens on the machine. Nothing but nginx (80, 443) and SSH (22) should listen on `0.0.0.0` or `[::]`.
MongoDB (27017) and the app (5100) must listen on `127.0.0.1` only.

```
sudo ss -tlnp
```

Then turn the firewall on. The first line keeps your SSH session working:

```
sudo ufw allow OpenSSH
```

```
sudo ufw allow 'Nginx Full'
```

```
sudo ufw enable
```

```
sudo ufw status verbose
```

If another app on this VPS is reached directly on its own port (not through nginx), allow that port too before
`ufw enable`, for example `sudo ufw allow 3000/tcp`.

### 3. Ban addresses that keep hitting the limits (fail2ban)

```
sudo apt-get install -y fail2ban
```

```
printf '[nginx-limit-req]\nenabled = true\nport = http,https\nlogpath = /var/log/nginx/error.log\nfindtime = 600\nmaxretry = 30\nbantime = 3600\n\n[sshd]\nenabled = true\n' | sudo tee /etc/fail2ban/jail.d/vinaytiwari.conf > /dev/null
```

```
sudo systemctl restart fail2ban
```

```
sudo fail2ban-client status
```

## Large DDoS attacks: Cloudflare (free plan)

No single server can absorb a large distributed attack: the traffic fills the network line before nginx or the app
ever sees it. That is what a network like Cloudflare is for. It sits in front of the site, absorbs the flood and hides
the server's address. The free plan includes unmetered DDoS protection.

The order matters. Step 1 must come before step 3. Behind Cloudflare, every visitor arrives from Cloudflare's few
addresses, so without step 1 the per-visitor limits would hold back everyone at once.

1. Teach nginx to read the visitor's real address from Cloudflare:

   ```
   stock-deploy --nginx-cloudflare | sudo tee /etc/nginx/conf.d/cloudflare-realip.conf > /dev/null
   ```

   ```
   sudo nginx -t && sudo systemctl reload nginx
   ```

2. Create a free account at cloudflare.com and add the site `vinaytiwari.org`. Cloudflare copies the DNS records.
3. At your domain registrar, change the nameservers to the two Cloudflare gives you.
4. In Cloudflare: SSL/TLS → mode **Full (strict)**; turn on **Always Use HTTPS**; keep the orange cloud (proxied) on
   the `vinaytiwari.org` and `www` records. If an attack comes, Security → **Under Attack Mode** puts every visitor
   through a check.
5. Re-run step 1 every few months: Cloudflare's address list changes now and then.

Optional, after the switch: let only Cloudflare reach ports 80 and 443, so the server's own address cannot be attacked
directly. Do this only once the site works through Cloudflare. Ask me for the exact commands then; they depend on
whether other sites on this VPS are behind Cloudflare too.

## If the doctor says the headers are missing

nginx adds headers in a block only when that block has no `add_header` lines of its own. If the site's own
`location / { … }` in `/etc/nginx/sites-enabled/vinaytiwari.org.conf` has an `add_header` line (for caching, say),
the shield's headers do not reach the pages it serves. Show the block with:

```
sudo grep -n "add_header\|location" /etc/nginx/sites-enabled/vinaytiwari.org.conf
```

Then send me the output and I will give you the exact lines to add.

## Settings

All optional, in `server/.env` (see `server/.env.example`): `ALLOWED_HOSTS`, `SHIELD_LAG_MS`, `SHIELD_HARD_LAG_MS`,
`SHIELD_MAX_INFLIGHT`, `SHIELD_PER_ADDRESS`, `SHIELD_MAX_CONNECTIONS`, `RATE_ANON_PER_MIN`, `RATE_USER_PER_MIN`.
`SHIELD=off` switches the app's guard off, but only use it to rule the guard out while looking for a fault.

## Review of 28 December 2026

A full review of the public page, the private area and the server. No way in was found. What was tightened:

| Area | Before | Now |
| --- | --- | --- |
| Private pages (`/vdesk`) | Only framing was refused | A full content policy: only this site's own scripts run, nothing inline, pages talk only to this site, forms post only here |
| API answers | Same loose policy | Nothing in an answer can run, load or submit, and no other site may load it |
| CR/LF | Raw and encoded once were refused | Also encoded twice (`%250d%250a`) and Unicode's own line breaks |
| Scanner addresses (`/wp-login.php`, `/package.json`, `/server/…`) | nginx answered with the home page | "Not found" at once (guard v2 in nginx's rules) |
| Sign-in flood | Shared the API's limit | Its own limit in nginx: 3 a second per visitor |
| Signing out | Cleared the cookie in that browser only | That session is ended on the server; a copied cookie is useless |
| Lock-out by a stranger | Many wrong passwords locked the emailed code too | The emailed code keeps working for the real person |
| Changed password | An older reset link still worked | Older reset links, invites and codes stop working |
| IPv6 visitors | Each address counted alone | Counted by network (/64), so limits cannot be dodged |
| News sources | A private address written in IPv6 form passed the check | Refused; a feed larger than 4 MB is cut off |
| Sign-in trail | Wrong picture answers could push real records out | At most three lines per visitor per ten minutes |
| Libraries | Known faults in the database driver, `ws`, `jspdf`, `react-router`, `dompurify`, `uuid` | Updated to the fixed versions |

nginx's part (scanner addresses, sign-in's own limit) arrives with the next deploy if the deploy may use `sudo`;
otherwise run once on the server: `stock-deploy --nginx-apply`.

### Phishing

The site cannot stop someone copying its look on another address, but these make a copy useless or easy to spot:

- The site is HTTPS only, cannot be framed by another site, and its forms post only to itself.
- Sign-in links in mail are always built from the site's own saved address, never from the request.
- For mail sent in the site's name, the domain's DNS needs three records (set where the domain is registered):
  SPF (`v=spf1 include:<your mail provider> -all`), DKIM (the key your mail provider gives), and DMARC
  (`_dmarc` TXT: `v=DMARC1; p=quarantine; rua=mailto:<your address>`; move to `p=reject` after two quiet weeks).
- Turn on two-step verification on the Google account used to sign in, on Hostinger, and on the domain registrar.
