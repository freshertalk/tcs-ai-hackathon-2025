# Moving DrishtiAI to another server

For the owner. No programming is needed: you copy a line, press Enter, and compare with "You see". Do the moving itself **on a weekend, or after
3:40 PM with no open position**. Everything up to step 7 can be done days before; the old server goes on working meanwhile.

**What comes along in the backup file:** every record, everything learned, the files, the settings, the saved keys and passwords.
**What cannot come along** (nobody can copy it): the address of the new server, DNS, the HTTPS certificate, the Kite developer console, today's
Zerodha sign-in. Steps 3, 7, 8 and 9 are about these.

| Part | Time |
|---|---|
| Preparing the new server (steps 1 to 4) | one to two hours, once, on any day |
| Making a backup | measured 36 seconds for 1.24 million records (363 MB file) |
| Bringing it in, every record compared | measured 51 seconds for the same file |
| The change-over while the app starts | under a second, and about half a minute until the site answers |
| DNS reaching everybody | minutes to a few hours; your DNS company decides |

The times were measured on a 4-core test machine with made-up data. Your own file's size is on the card, and copying it between servers
depends on the line.

## Before the day

### 1. Have a backup and its passphrase
On the old server's site: **/vdesk → Settings → Data & backups → Backup Database**, then **Test** on the new line.
You see: *This backup is whole and opens*, and a tick before each line. Without the passphrase the file cannot be opened by anybody.

### 2. Rent the server
Ubuntu 24.04, 4 processors, 8 GB of memory, 100 GB of disk, in India when you can. Note its address (four numbers with dots).

### 3. Install what it needs
Sign in to it in a terminal (`ssh` and the name and address the company gave you). Then:

```
sudo apt update && sudo apt install -y git nginx certbot python3-certbot-nginx cron
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm install -g pm2
```

MongoDB: follow "Install MongoDB Community Edition on Ubuntu" on mongodb.com, the same major version as on the old server or newer
(the live one is 8.0). Then `sudo systemctl enable --now mongod`.

### 4. Bring the code and start it empty

```
cd ~ && git clone https://github.com/freshertalk/tcs-ai-hackathon-2025.git
cd tcs-ai-hackathon-2025
printf 'MONGO_URI=mongodb://127.0.0.1:27017\n' > server/.env && chmod 600 server/.env
bash deploy/stock-deploy.sh --install
stock-deploy --force
```

If the database has a user and a password, they stand in `MONGO_URI`. You see at the end: the app answers.

### 5. Ask the server what is missing

```
stock-deploy --new-server
```

You see a list with **yes** or **NO**, and under each NO the line that puts it right. DNS and the certificate stay NO until step 7.
Also run `stock-deploy --keepalive` and `stock-deploy --auto-on`, as it says.

## On the day

### 6. The last backup, and the old server steps back
On the old site, with no position and no order open:
1. **Backup Database**, wait until it is listed as *checked*, and **Download** it (or leave it in Google Drive).
2. **Moving to another server → Retire this server.** You see a band on every page: *Standby: this copy is not live.* From now on it sends no
   automatic order, stop or message. An exit you press there still works.

Nothing you save on the old site after this backup comes along.

### 7. Bring it in on the new server
Copy the file there (from your own computer: `scp drishtiai-full-….dbk name@address:~/`). Then look at it first, and bring it in:

```
stock-deploy --import ~/drishtiai-full-….dbk --check
stock-deploy --import ~/drishtiai-full-….dbk
```

It asks for the passphrase (nothing shows while you type) and for the word IMPORT. You see a tick before **Records, Files, Indexes, Saved keys
and passwords, One moment**, then *The backup is in use. This server is in standby.* If a line has a cross, nothing was changed: make a new
backup and try again.

Then point the domain's DNS **A record** to the new address. When `stock-deploy --new-server` says yes at 11:

```
sudo certbot --nginx -d vinaytiwari.org -d www.vinaytiwari.org
stock-deploy --nginx-apply
stock-deploy --doctor
```

certbot needs a site file for the domain in `/etc/nginx/sites-available`; `deploy/nginx.conf.example` is one to start from.

### 8. Kite
In the Kite developer console, your app: put the **new server's address** in place of the old one. Zerodha refuses orders from any other.
Then sign in to Zerodha on the new site, as every morning.

### 9. Look, then go live
On the new site look at the Journal, Positions, the watchlist, loans and the record pages: they are as they were. On **Data & backups** the
list above **Make this server live** has the clone check, Zerodha, the clock and the address. Press it only when the old server is retired or
switched off. **Trading stays as it was in the backup; you turn it on yourself.**

Then press **Save to Google Drive** once. If it says that Google ended the permission, press **Connect Google Drive**.

### 10. Afterwards
Leave the old server retired for a week, then cancel it. On the new one, press **Remove the old data** on the card when you are content.

## If something is wrong

- **Go back on the new server:** the card, *Go back to the data before the import*.
- **Go back to the old server:** point DNS and the Kite console to it again, press **Retire this server** on the new one first, and then
  **Make this server live** on the old one.
- **Never two live servers at once.** Each would act on the same Zerodha account, and the second exit of a closed position opens a new one.

## If the domain's name changes too
Google Cloud console (the sign-in client): add `https://NEW/api/auth/google/callback`. Kite developer console: the new redirect address, shown on
the Zerodha page. Meta: the WhatsApp webhook. And `PUBLIC_ORIGIN` in `deploy/ecosystem.config.cjs`.
