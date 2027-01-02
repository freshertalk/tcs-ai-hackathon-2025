"use strict";
// The file a whole backup is written to (.dbk) and read from. docs/architecture/87-backup-and-move.md
//
//   OUTSIDE   16 bytes of name, the header (JSON, readable by anyone: when it was made, by which version, and the locked keys),
//             then numbered blocks of AES-256-GCM. The header and "this is the last block" are part of what each block's seal
//             covers: a changed, swapped, missing or cut block does not open.
//   INSIDE    gzip, and in it frames: one letter, a short description (JSON) and bytes. What each letter means: dump.js
//   LOCK      the owner's passphrase is used once, when it is set: a key pair is made; the server keeps the half that can only
//             LOCK, and the other half locked by the passphrase (scrypt). Both go into every file, so a file opens with the
//             passphrase alone, on any server, and the nightly backup needs nobody and stores no passphrase.
//
// Only Node's own crypto. Nothing here logs, and no error says more than that the file or the passphrase is wrong.

const fs = require("node:fs");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");

const MAGIC = Buffer.from("DRISHTIAI-CLONE\n", "latin1");
const FORMAT = 2; // 1 is the daily backup's (server/vault.js)
const BLOCK = 1 << 20;
const SCRYPT = { N: 1 << 16, r: 8, p: 1 };
const MAX_HEADER = 1 << 16;
const MAX_META = 1 << 22;
const MAX_BODY = 1 << 26; // a database record cannot be over 16 MB; files go in pieces
const LAST = 0x80000000;
const MIN_PASS = 12;

/** An error a person may read: `code` says which kind. */
const wrong = (/** @type {string} */ code, /** @type {string} */ message) => Object.assign(new Error(message), { code, status: 400 });
const b64 = (/** @type {Buffer} */ b) => b.toString("base64");
const from64 = (/** @type {unknown} */ s) => Buffer.from(String(s || ""), "base64");
/** @type {(pass: string, salt: Buffer, len: number, o: import("node:crypto").ScryptOptions) => Promise<Buffer>} */
const scrypt = /** @type {any} */ (promisify(/** @type {any} */ (crypto.scrypt)));
const derive = (/** @type {string} */ pass, /** @type {Buffer} */ salt) => scrypt(String(pass).normalize("NFKC"), salt, 32, { ...SCRYPT, maxmem: 256 * SCRYPT.N * SCRYPT.r });

function seal(/** @type {Buffer} */ key, /** @type {Buffer} */ plain, /** @type {string} */ about) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(about));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv: b64(iv), tag: b64(c.getAuthTag()), ct: b64(ct) };
}
function unseal(/** @type {Buffer} */ key, /** @type {Box} */ box, /** @type {string} */ about) {
  const d = crypto.createDecipheriv("aes-256-gcm", key, from64(box.iv), { authTagLength: 16 }).setAAD(Buffer.from(about));
  d.setAuthTag(from64(box.tag));
  return Buffer.concat([d.update(from64(box.ct)), d.final()]);
}

/** Made once, when the owner sets the passphrase: { pub, box }. The passphrase itself is not in it. */
async function makeLock(/** @type {string} */ pass) {
  if (String(pass || "").length < MIN_PASS) throw wrong("short", `The backup passphrase needs at least ${MIN_PASS} characters.`);
  const pair = crypto.generateKeyPairSync("x25519");
  const salt = crypto.randomBytes(16);
  const key = await derive(pass, salt);
  return { pub: b64(pair.publicKey.export({ type: "spki", format: "der" })), box: { salt: b64(salt), ...seal(key, pair.privateKey.export({ type: "pkcs8", format: "der" }), "drishtiai lock") } };
}

/** The opening half, from the passphrase; a wrong one is refused in plain words. */
async function openLock(/** @type {Lock} */ lock, /** @type {string} */ pass) {
  const key = await derive(String(pass || ""), from64(lock.box.salt));
  try {
    return crypto.createPrivateKey({ key: unseal(key, lock.box, "drishtiai lock"), format: "der", type: "pkcs8" });
  } catch (_) {
    throw wrong("passphrase", "That is not this backup's passphrase.");
  }
}

const shared = (/** @type {crypto.KeyObject} */ priv, /** @type {crypto.KeyObject} */ pub, /** @type {Buffer} */ salt) =>
  Buffer.from(crypto.hkdfSync("sha256", crypto.diffieHellman({ privateKey: priv, publicKey: pub }), salt, "drishtiai file key", 32));
const pubOf = (/** @type {string} */ s) => crypto.createPublicKey({ key: from64(s), format: "der", type: "spki" });

/** A fresh key for one file, and the header that lets the passphrase find it. */
function newFile(/** @type {Lock} */ lock, /** @type {Record<string, unknown>} */ about) {
  const once = crypto.generateKeyPairSync("x25519");
  const eph = once.publicKey.export({ type: "spki", format: "der" });
  const key = crypto.randomBytes(32);
  return { key, header: { app: "DrishtiAI", format: FORMAT, ...about, lock, eph: b64(eph), file: seal(shared(once.privateKey, pubOf(lock.pub), eph), key, "drishtiai file") } };
}

const nonce = (/** @type {number} */ n) => {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(n), 4);
  return iv;
};
const covers = (/** @type {Buffer} */ head, /** @type {boolean} */ last) => Buffer.concat([head, Buffer.from([last ? 1 : 0])]);

class Locker extends Transform {
  constructor(/** @type {Buffer} */ key, /** @type {Buffer} */ head) {
    super();
    this.key = key;
    this.head = head;
    /** @type {Buffer[]} */ this.parts = [];
    this.size = 0;
    this.n = 0;
  }
  _block(/** @type {Buffer} */ plain, /** @type {boolean} */ last) {
    const c = crypto.createCipheriv("aes-256-gcm", this.key, nonce(this.n)).setAAD(covers(this.head, last));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE((ct.length | (last ? LAST : 0)) >>> 0);
    this.n += 1;
    this.push(Buffer.concat([len, c.getAuthTag(), ct]));
  }
  /** @override */
  _transform(/** @type {Buffer} */ chunk, /** @type {BufferEncoding} */ _e, /** @type {() => void} */ done) {
    this.parts.push(chunk);
    this.size += chunk.length;
    if (this.size > BLOCK) {
      const all = Buffer.concat(this.parts);
      let at = 0;
      for (; all.length - at > BLOCK; at += BLOCK) this._block(all.subarray(at, at + BLOCK), false);
      this.parts = [Buffer.from(all.subarray(at))];
      this.size = all.length - at;
    }
    done();
  }
  /** @override */
  _flush(/** @type {() => void} */ done) {
    this._block(Buffer.concat(this.parts), true);
    done();
  }
}

class Opener extends Transform {
  constructor(/** @type {Buffer} */ key, /** @type {Buffer} */ head) {
    super();
    this.key = key;
    this.head = head;
    /** @type {Buffer} */ this.rest = Buffer.alloc(0);
    this.n = 0;
    this.last = false;
  }
  /** @override */
  _transform(/** @type {Buffer} */ chunk, /** @type {BufferEncoding} */ _e, /** @type {(err?: Error) => void} */ done) {
    this.rest = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    try {
      while (this.rest.length >= 20) {
        if (this.last) throw wrong("damaged", "");
        const word = this.rest.readUInt32BE(0);
        const len = (word & ~LAST) >>> 0;
        const last = word >= LAST;
        if (len > BLOCK) throw wrong("damaged", "");
        if (this.rest.length < 20 + len) break;
        const d = crypto.createDecipheriv("aes-256-gcm", this.key, nonce(this.n), { authTagLength: 16 }).setAAD(covers(this.head, last));
        d.setAuthTag(this.rest.subarray(4, 20));
        this.push(Buffer.concat([d.update(this.rest.subarray(20, 20 + len)), d.final()]));
        this.rest = this.rest.subarray(20 + len);
        this.n += 1;
        this.last = last;
      }
      if (this.last && this.rest.length) throw wrong("damaged", "");
      done();
    } catch (_) {
      done(DAMAGED());
    }
  }
  /** @override */
  _flush(/** @type {(err?: Error) => void} */ done) {
    done(this.last && !this.rest.length ? undefined : wrong("cut", "This backup file is incomplete: its end is missing. Nothing was changed."));
  }
}
const DAMAGED = () => wrong("damaged", "This backup file is damaged or was changed. Nothing was changed here.");

/**
 * Writes one file. `write(put)` is called with put(letter, about, bytes?) and waits where the disk is slower.
 * Resolves with { bytes, sha256, md5, blocks } of the finished file; a failed one leaves nothing behind.
 */
async function writeFile(/** @type {string} */ file, /** @type {Lock} */ lock, /** @type {Record<string, unknown>} */ about, /** @type {(put: Put) => Promise<void>} */ write, /** @type {{ signal?: AbortSignal }} */ { signal } = {}) {
  const { key, header } = newFile(lock, about);
  const head = Buffer.from(JSON.stringify(header));
  const tmp = `${file}.tmp`;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(head.length);
  const front = Buffer.concat([MAGIC, len, head]);
  const sha = crypto.createHash("sha256").update(front);
  const md5 = crypto.createHash("md5").update(front); // what Google Drive tells of a file it holds
  let bytes = front.length;
  const count = new Transform({
    transform(chunk, _e, done) {
      sha.update(chunk);
      md5.update(chunk);
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  const sink = fs.createWriteStream(tmp, { mode: 0o600 });
  sink.write(front);
  const gz = zlib.createGzip({ level: 6 });
  const locker = new Locker(key, head);
  /** @type {Error | null} */ let broken = null;
  const flow = pipeline(gz, locker, count, sink, { signal });
  flow.catch((/** @type {Error} */ err) => {
    broken = err;
  });
  // small records are joined first: handed to the packer one by one they took many times longer than reading them
  /** @type {Buffer[]} */ let parts = [];
  let waiting = 0;
  /** @type {(() => void) | null} */ let go = null;
  const wake = () => go && go();
  gz.on("drain", wake);
  flow.catch(wake);
  const push = async () => {
    const all = Buffer.concat(parts);
    parts = [];
    waiting = 0;
    if (!gz.write(all) && !broken) await new Promise((/** @type {(v?: undefined) => void} */ r) => (go = () => r()));
    go = null;
  };
  const put = async (/** @type {string} */ letter, /** @type {unknown} */ what, /** @type {Buffer | null} */ body = null) => {
    if (broken) throw broken;
    const meta = Buffer.from(JSON.stringify(what === undefined ? null : what));
    const h = Buffer.alloc(9);
    h.write(letter, 0, 1, "latin1");
    h.writeUInt32BE(meta.length, 1);
    h.writeUInt32BE(body ? body.length : 0, 5);
    parts.push(h, meta);
    if (body && body.length) parts.push(body);
    waiting += 9 + meta.length + (body ? body.length : 0);
    if (waiting >= 1 << 18) await push();
  };
  try {
    await write(put);
    if (waiting) await push();
    if (broken) throw broken;
    gz.end();
    await flow;
    fs.renameSync(tmp, file);
    return { bytes, sha256: sha.digest("hex"), md5: md5.digest("hex"), blocks: locker.n };
  } catch (err) {
    const why = broken || err;
    gz.destroy();
    sink.destroy();
    await flow.catch(() => {});
    if (!sink.closed) await new Promise((r) => sink.once("close", () => r(undefined))); // it may still be making the file
    fs.rmSync(tmp, { force: true });
    throw why;
  }
}

/** The part anybody can read: when, which version. Says so when it is no such file. */
function readHeader(/** @type {string} */ file) {
  const fd = fs.openSync(file, "r");
  try {
    const front = Buffer.alloc(MAGIC.length + 4);
    fs.readSync(fd, front, 0, front.length, 0);
    const len = front.readUInt32BE(MAGIC.length);
    if (!front.subarray(0, MAGIC.length).equals(MAGIC) || len > MAX_HEADER) throw wrong("kind", "This is not a DrishtiAI database backup (a .dbk file).");
    const head = Buffer.alloc(len);
    if (fs.readSync(fd, head, 0, len, front.length) < len) throw wrong("cut", "This backup file is incomplete. Nothing was changed.");
    /** @type {any} */ let header;
    try {
      header = JSON.parse(head.toString("utf8"));
    } catch (_) {
      throw DAMAGED();
    }
    if (!header || !header.lock || !header.lock.box || !header.file) throw DAMAGED();
    if (!(header.format <= FORMAT)) throw wrong("newer", "This backup was made by a newer version of DrishtiAI. Update this server first.");
    return { header, head, start: front.length + len };
  } finally {
    fs.closeSync(fd);
  }
}

/** Is the file the one that was written? Its bytes against the sum kept when it was made; needs no passphrase. */
async function sumOf(/** @type {string} */ file) {
  const sha = crypto.createHash("sha256");
  for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20 })) sha.update(c);
  return sha.digest("hex");
}

/**
 * Every frame of a file, in order: { letter, what, body }. Frames come as they are opened: what is done with them counts only once the
 * last one has come, because only then is the file known to be whole.
 * @param {string} file
 * @param {string} pass
 * @param {{ maxBytes?: number, onBytes?: (n: number) => void }} [o]  maxBytes: unpacked, a stop for a file that swells without end
 */
async function* readFrames(file, pass, { maxBytes = 64 * 2 ** 30, onBytes } = {}) {
  const { header, head, start } = readHeader(file);
  const priv = await openLock(header.lock, pass);
  /** @type {Buffer} */ let key;
  try {
    key = unseal(shared(priv, pubOf(header.eph), from64(header.eph)), header.file, "drishtiai file");
  } catch (_) {
    throw DAMAGED();
  }
  const src = fs.createReadStream(file, { start, highWaterMark: 1 << 20 });
  const gun = zlib.createGunzip();
  /** @type {Error | null} */ let broken = null;
  let read = start;
  const flow = pipeline(
    src,
    new Transform({
      transform(c, _e, done) {
        read += c.length;
        if (onBytes) onBytes(read);
        done(null, c);
      },
    }),
    new Opener(key, head),
    gun,
  );
  flow.catch((err) => {
    broken = err;
  });
  /** @type {Buffer[]} */ let parts = [];
  let have = 0;
  let total = 0;
  const take = (/** @type {number} */ n) => {
    if (have < n) return null;
    if (parts.length > 1 && parts[0].length < n) parts = [Buffer.concat(parts)];
    const first = parts[0];
    const out = first.subarray(0, n);
    parts[0] = first.subarray(n);
    if (!parts[0].length) parts.shift();
    have -= n;
    return out;
  };
  /** @type {{ letter: string, meta: number, body: number } | null} */ let h = null;
  try {
    for await (const chunk of gun) {
      parts.push(chunk);
      have += chunk.length;
      total += chunk.length;
      if (total > maxBytes) throw wrong("big", "This backup unpacks to more than this server has room for.");
      for (;;) {
        if (!h) {
          const b = take(9);
          if (!b) break;
          h = { letter: b.toString("latin1", 0, 1), meta: b.readUInt32BE(1), body: b.readUInt32BE(5) };
          if (h.meta > MAX_META || h.body > MAX_BODY) throw DAMAGED();
        }
        const all = take(h.meta + h.body);
        if (!all) break;
        const f = { letter: h.letter, what: JSON.parse(all.toString("utf8", 0, h.meta)), body: all.subarray(h.meta) };
        h = null;
        yield f;
      }
    }
    await flow;
    if (h || have) throw DAMAGED();
  } catch (err) {
    src.destroy();
    const ours = (/** @type {any} */ x) => Boolean(x && ["damaged", "cut", "big"].includes(x.code));
    const e = /** @type {any} */ (ours(err) ? err : broken || err);
    if (ours(e)) throw e;
    throw e && (/^Z_|ERR_STREAM_PREMATURE/.test(String(e.code)) || e instanceof SyntaxError) ? DAMAGED() : e;
  } finally {
    src.destroy();
    gun.destroy();
  }
}

module.exports = { FORMAT, MIN_PASS, makeLock, openLock, writeFile, readHeader, readFrames, sumOf, wrong };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ iv: string, tag: string, ct: string, salt?: string }} Box */
/** @typedef {{ pub: string, box: Box }} Lock */
/** @typedef {(letter: string, what: unknown, body?: Buffer | null) => Promise<void>} Put */
/** @typedef {{ letter: string, what: any, body: Buffer }} Frame */
