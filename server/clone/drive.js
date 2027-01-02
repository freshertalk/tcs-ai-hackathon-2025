"use strict";
// The owner's Google Drive, for the nightly copy. docs/architecture/87-backup-and-move.md
//
// Google's own permission (OAuth) with the site's own Google client. The smallest one first ("drive.file": only what this app makes, and the
// folder the owner picks for it); the wide one only when the owner presses for it after the first was refused. Nothing here deletes or
// overwrites anything in Drive, except the small folder of its own test. The key Google gives is stored locked and never shown or logged.

const fs = require("node:fs");
const { sleep } = require("../heal");

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/drive/v3";
const UP = "https://www.googleapis.com/upload/drive/v3/files";
const SMALL = "https://www.googleapis.com/auth/drive.file";
const WIDE = "https://www.googleapis.com/auth/drive";
const FOLDER = "application/vnd.google-apps.folder";
const PIECE = 8 << 20; // a whole number of 256 KB, as Google asks
const SAY = /** @type {Record<string, string>} */ ({
  again: "Google ended the permission. Connect Google Drive again.",
  folder: "The app may not write into that folder, or it is not there any more.",
  full: "Google Drive is full.",
  api: "The Google Drive API is not switched on in the site's Google Cloud project.",
  line: "Google Drive could not be reached.",
});
const fail = (/** @type {string} */ code, /** @type {string} */ detail = "") => Object.assign(new Error(SAY[code] + (detail ? ` (${detail})` : "")), { code: `drive_${code}`, status: 409 });

/** A folder's id from its link or the id itself; "" when it is neither. */
function folderId(/** @type {unknown} */ s) {
  const m = /^(?:https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?id=))?([\w-]{10,80})(?:[?#&].*)?$/.exec(String(s || "").trim());
  return m ? m[1] : "";
}

class Drive {
  /**
   * @param {{ client: () => { id: string, secret: string }, key: () => string, fetchImpl?: typeof fetch, now?: () => number, pause?: (ms: number) => Promise<unknown> }} o
   *   client: the site's Google client; key: the refresh token, opened
   */
  constructor({ client, key, fetchImpl = fetch, now = Date.now, pause = sleep }) {
    this.client = client;
    this.key = key;
    this.fetch = fetchImpl;
    this.now = now;
    this.pause = pause;
    /** @type {{ key: string, token: string, until: number } | null} */ this._t = null;
  }

  /** Where the owner says yes. `folder`: shown in Google's picker, so that the smallest permission reaches it. */
  authUrl(/** @type {{ redirect: string, state: string, account?: string, folder?: string, wide?: boolean }} */ { redirect, state, account = "", folder = "", wide = false }) {
    const q = new URLSearchParams({ client_id: this.client().id, redirect_uri: redirect, response_type: "code", scope: wide ? WIDE : SMALL, access_type: "offline", prompt: "consent", state });
    if (account) q.set("login_hint", account);
    if (!wide && folder) {
      q.set("trigger_onepick", "true");
      q.set("allow_folder_selection", "true");
      q.set("file_ids", folder);
    }
    return `${AUTH}?${q}`;
  }

  async _form(/** @type {string} */ url, /** @type {Record<string, string>} */ body) {
    /** @type {Response} */ let r;
    try {
      r = await this.fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(20000) });
    } catch (_) {
      throw fail("line");
    }
    const j = /** @type {any} */ (await r.json().catch(() => ({})));
    if (!r.ok) throw r.status >= 500 ? fail("line", String(r.status)) : fail("again", String(j.error || r.status).slice(0, 60));
    return j;
  }

  /** The code Google sent back → the lasting key and what was allowed. */
  async exchange(/** @type {string} */ code, /** @type {string} */ redirect) {
    const c = this.client();
    const j = await this._form(TOKEN, { code, client_id: c.id, client_secret: c.secret, redirect_uri: redirect, grant_type: "authorization_code" });
    const scopes = String(j.scope || "").split(" ");
    if (!j.refresh_token || !(scopes.includes(SMALL) || scopes.includes(WIDE))) throw fail("again", "Google gave no lasting permission for Drive");
    this._t = { key: j.refresh_token, token: j.access_token, until: this.now() + (Number(j.expires_in) || 3600) * 1000 - 120000 };
    return { key: String(j.refresh_token), wide: scopes.includes(WIDE) };
  }

  async _token() {
    const key = this.key();
    if (!key) throw fail("again");
    if (this._t && this._t.key === key && this._t.until > this.now()) return this._t.token;
    const c = this.client();
    const j = await this._form(TOKEN, { refresh_token: key, client_id: c.id, client_secret: c.secret, grant_type: "refresh_token" });
    this._t = { key, token: String(j.access_token), until: this.now() + (Number(j.expires_in) || 3600) * 1000 - 120000 };
    return this._t.token;
  }

  /** One request; what went wrong comes in our words. `raw`: the answer itself, whatever its status. */
  async _ask(/** @type {string} */ url, /** @type {any} */ o = {}, { raw = false, ms = 30000 } = {}) {
    for (let n = 0; ; n += 1) {
      const token = await this._token();
      /** @type {Response} */ let r;
      try {
        r = await this.fetch(url, { ...o, headers: { ...(o.headers || {}), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(ms) });
      } catch (_) {
        throw fail("line");
      }
      if (r.status === 401 && !n) {
        this._t = null;
        continue;
      }
      if (raw && r.status !== 401 && r.status !== 403) return r;
      if (r.ok) return r;
      const j = /** @type {any} */ (await r.json().catch(() => ({})));
      const why = String((j.error && ((j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.status)) || r.status);
      if (r.status === 401) throw fail("again");
      if (/storageQuota|teamDriveFileLimit/i.test(why)) throw fail("full");
      if (/accessNotConfigured|SERVICE_DISABLED/i.test(why)) throw fail("api");
      if (r.status >= 500 || r.status === 429 || /rateLimit/i.test(why)) throw fail("line", why);
      throw fail("folder", why);
    }
  }
  async _json(/** @type {string} */ path, /** @type {any} */ body = null) {
    const r = await this._ask(`${API}${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    return /** @type {any} */ (await r.json());
  }

  /** Whose Drive it is, and the room left (null: no limit told). */
  async about() {
    const j = await this._json("/about?fields=user(emailAddress),storageQuota(limit,usage)");
    const q = j.storageQuota || {};
    return { email: String((j.user && j.user.emailAddress) || "").toLowerCase(), free: q.limit ? Math.max(0, Number(q.limit) - Number(q.usage || 0)) : null };
  }

  _folder(/** @type {string} */ name, /** @type {string} */ parent) {
    return this._json("/files?fields=id", { name, mimeType: FOLDER, parents: [parent] }).then((j) => String(j.id));
  }

  /** May the app really make something inside that folder? Makes a small folder there and removes it again. */
  async test(/** @type {string} */ parent) {
    const id = await this._folder("DrishtiAI connection test", parent);
    await this._ask(`${API}/files/${id}`, { method: "DELETE" });
  }

  /** The folder of one day: the one remembered while it is still there, one of that name, or a new one. Never a second with one name. */
  async day(/** @type {string} */ parent, /** @type {string} */ name, /** @type {string} */ known = "") {
    if (known) {
      const r = await this._ask(`${API}/files/${known}?fields=id,trashed,parents`, {}, { raw: true });
      const j = r.ok ? /** @type {any} */ (await r.json()) : null;
      if (j && !j.trashed && (j.parents || []).includes(parent)) return known;
    }
    const q = `name = '${name}' and '${parent}' in parents and mimeType = '${FOLDER}' and trashed = false`;
    const j = await this._json(`/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1&orderBy=createdTime`);
    return j.files && j.files[0] ? String(j.files[0].id) : this._folder(name, parent);
  }

  /** Is this very file there already (a run that stopped after the last piece)? */
  async find(/** @type {string} */ parent, /** @type {string} */ name) {
    const q = `name = '${name}' and '${parent}' in parents and trashed = false`;
    const j = await this._json(`/files?q=${encodeURIComponent(q)}&fields=files(id,size,md5Checksum)&pageSize=5`);
    return /** @type {{ id: string, size: string, md5Checksum: string }[]} */ (j.files || []);
  }

  /**
   * Sends one file from the disk in pieces, and goes on where Google says it stopped. `session`: an earlier run's address.
   * Done only when Google's own checksum and size are the file's.
   * @param {{ file: string, name: string, parent: string, size: number, md5: string, session?: string, onSession?: (url: string) => void, onBytes?: (n: number) => void, stop?: () => void }} o
   */
  async upload({ file, name, parent, size, md5, session = "", onSession = () => {}, onBytes = () => {}, stop = () => {} }) {
    const same = (/** @type {any} */ f) => f && f.md5Checksum === md5 && Number(f.size) === size;
    const there = (await this.find(parent, name)).find(same);
    if (there) return String(there.id);
    const begin = async () => {
      const r = await this._ask(`${UP}?uploadType=resumable&fields=id,size,md5Checksum`, { method: "POST", headers: { "Content-Type": "application/json", "X-Upload-Content-Length": String(size), "X-Upload-Content-Type": "application/octet-stream" }, body: JSON.stringify({ name, parents: [parent] }) });
      const url = String(r.headers.get("location") || "");
      if (!url.startsWith("https://www.googleapis.com/")) throw fail("line", "no upload address");
      onSession(url);
      return url;
    };
    let url = session || (await begin());
    let at = session ? -1 : 0; // -1: ask how far it is
    let misses = 0;
    const fh = await fs.promises.open(file, "r");
    try {
      for (;;) {
        stop();
        const n = at < 0 ? 0 : Math.min(PIECE, size - at);
        const buf = Buffer.alloc(n);
        if (n) await fh.read(buf, 0, n, at);
        /** @type {Response | null} */ let r = null;
        try {
          r = await this._ask(url, { method: "PUT", headers: { "Content-Range": at < 0 ? `bytes */${size}` : `bytes ${at}-${at + n - 1}/${size}` }, body: n ? buf : undefined }, { raw: true, ms: 180000 });
        } catch (err) {
          if (err.code !== "drive_line") throw err;
        }
        if (r && (r.status === 200 || r.status === 201)) {
          const j = await r.json();
          if (!same(j)) throw fail("line", "the checksum Google reports is not the file's");
          onBytes(size);
          return String(/** @type {any} */ (j).id);
        }
        if (r && r.status === 308) {
          const m = /bytes=0-(\d+)/.exec(r.headers.get("range") || "");
          const next = m ? Number(m[1]) + 1 : 0;
          if (next > at) misses = 0;
          at = next;
          onBytes(at);
          continue;
        }
        misses += 1;
        if (misses > 5) throw fail("line", r ? String(r.status) : "");
        if (r && (r.status === 404 || r.status === 410)) {
          url = await begin(); // Google forgot this upload: from the start
          at = 0;
        } else {
          await this.pause(1000 * 2 ** misses);
          at = -1;
        }
      }
    } finally {
      await fh.close();
    }
  }

  /** The nightly files the app can see, newest first. */
  async list() {
    const q = "name contains 'drishtiai-full-' and trashed = false";
    const j = await this._json(`/files?q=${encodeURIComponent(q)}&fields=files(id,name,size,createdTime)&pageSize=60&orderBy=createdTime desc`);
    return /** @type {{ id: string, name: string, size: string }[]} */ (j.files || []).filter((f) => /^drishtiai-full-[\d-]+\.dbk$/.test(f.name)).map((f) => ({ id: f.id, name: f.name, bytes: Number(f.size) }));
  }

  async download(/** @type {string} */ id, /** @type {string} */ to, /** @type {(n: number) => void} */ onBytes = () => {}) {
    const r = await this._ask(`${API}/files/${encodeURIComponent(id)}?alt=media`, {}, { ms: 30 * 60000 });
    const out = fs.createWriteStream(to, { mode: 0o600 });
    let n = 0;
    try {
      for await (const c of /** @type {any} */ (r.body)) {
        n += c.length;
        onBytes(n);
        if (!out.write(c)) await new Promise((res) => out.once("drain", () => res(undefined)));
      }
      await new Promise((res, no) => out.on("error", no).end(() => res(undefined)));
    } catch (_) {
      out.destroy();
      fs.rmSync(to, { force: true });
      throw fail("line");
    }
  }

  /** Withdraws the permission at Google; the caller forgets the key whatever Google says. */
  async revoke() {
    const key = this.key();
    this._t = null;
    if (key) await this._form(REVOKE, { token: key }).catch(() => {});
  }
}

module.exports = { Drive, folderId, WIDE, SMALL };
