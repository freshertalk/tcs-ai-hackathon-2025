"use strict";
// Entry point:  node server/index.js
//
// Serves the API and, if `npm run build` has been run, the built site too, so
// one process is the whole deployment. During development run this alongside
// `npm start` — the React dev server forwards /api to it (src/setupProxy.js).
//
// Staying up (server/lifecycle.js, README → "Staying up"): a crash is written down and the
// process leaves at once so pm2 starts a clean one; a stop or restart closes properly within 8 s;
// a blocked event loop is logged. pm2 restarts it, the watchdog catches hangs, systemd reboots.

const path = require("path");
// an import, or the way back, that the owner asked for takes its place before anything is read, server/.env included (server/clone/apply.js)
require("./clone/apply").atStart(path.join(__dirname, "data"));
// server/.env first: MONGO_URI and the keys may live there (git-ignored)
const { loadEnv, badSettings } = require("./env");
loadEnv();
for (const { name, why } of badSettings()) console.warn(`[settings] ${name} ${why}. Its default is used where there is one: check server/.env.`);
const { createApp } = require("./app");
const { openDocs } = require("./docs");
const { SUPERADMIN_EMAIL, ADMIN_BASE } = require("./config");
const { installCrashHandlers, makeShutdown, watchStalls, stallCause } = require("./lifecycle");
const { hardenServer } = require("./shield");

const PORT = Number(process.env.PORT) || 5000;
// in production the app listens on 127.0.0.1 only (deploy/ecosystem.config.cjs): the world
// reaches it through nginx, so nobody can go round nginx or forge the forwarded address
const HOST = process.env.HOST || undefined;
const DATA_DIR = path.join(__dirname, "data");
const CRASH_FILE = path.join(DATA_DIR, "last-crash.json"); // shown by the site health check after the restart
const STOP_FILE = path.join(DATA_DIR, "last-stop.json"); // how the last process left (a restart for memory shows there)

// from the very first line: a crash is logged, written down, the database flushed (at most 1.5 s),
// and the process exits — pm2 starts a clean one instead of letting it run on in an unknown state
/** @type {(() => Promise<unknown>) | null} */ let flushDocs = null;
installCrashHandlers(/** @type {Parameters<typeof installCrashHandlers>[0]} */ ({ crashFile: CRASH_FILE, beforeExit: () => (flushDocs ? flushDocs() : null) }));
/** @type {ReturnType<typeof createApp>["supervisor"] | null} */ let supervisor = null; // set below: names the background job a blocked moment fell in
watchStalls(/** @type {Parameters<typeof watchStalls>[0]} */ (/** @type {unknown} */ ({
  during: () => (supervisor && supervisor.running ? supervisor.running.id : ""),
  namer: process.env.STALL_WATCH === "0" ? null : require("./stall-watch").nameStalls(),
  cause: stallCause(),
})));

async function main() {
  // MONGO_URI set → records live in MongoDB (database MONGO_DB, default "stock-trading");
  // otherwise in files under server/data/
  let docs;
  try {
    docs = await openDocs({ dir: DATA_DIR });
  } catch (err) {
    console.error(`\nCould not connect to MongoDB: ${err.message}\nCheck MONGO_URI (and that the database server is running), or unset it to use files.\n`);
    process.exit(1);
  }
  flushDocs = () => docs.close();
  const made = createApp({ docs: /** @type {InstanceType<typeof import("./docs").FileDocs>} */ (docs) });
  supervisor = made.supervisor || null;
  const { app, setupToken, holidays, nseHolidays, exchangeClock, recorder, optionRecorder, tradingLease } = made;

  const server = app.listen(PORT, /** @type {string} */ (HOST), () => {
    // fetch the exchanges' official holiday data now, then twice a day
    holidays.start();
    // NSE's own trading-holiday list, once a weekday after the 3:30 PM close (the trading-day rules read it). NSE_HOLIDAY_SYNC=off in
    // server/.env stops the automatic reads (the last good copy, else the built-in table, stays in use).
    if (nseHolidays && String(process.env.NSE_HOLIDAY_SYNC || "").toLowerCase() !== "off") nseHolidays.start();
    // exchange time: this server's clock checked against India's NIC time servers (and public ones) every 15 minutes
    if (exchangeClock) exchangeClock.start();
    console.log(`\nAPI ready on http://localhost:${PORT}`);
    console.log(`Admin area: ${ADMIN_BASE}   (superadmin: ${SUPERADMIN_EMAIL})`);
    if (setupToken) {
      console.log(
        "\nGoogle sign-in is not configured yet." +
          `\n  1. Open ${ADMIN_BASE} in the browser.` +
          "\n  2. Paste this one-time setup token, then your Google Client ID and Secret:" +
          `\n\n     ${setupToken}\n`
      );
    }
    // pm2 (wait_ready in deploy/ecosystem.config.cjs) counts the process as up from this moment.
    // 6 Dec 2026 (real-time rebuild, switch "warmup"): only after the warm start — what every page needs first is loaded (at most
    // 12 s, inside pm2's listen_timeout of 20 s); private pages wait for it meanwhile instead of being served cold. A missing
    // Zerodha login does not hold it: the owner is told, and the steps that need Zerodha run the moment the login completes.
    const say = () => {
      if (typeof process.send === "function") process.send("ready");
    };
    if (made.warmup) {
      /** @type {Promise<{ readyMs?: number, state: string, partial?: boolean }>} */ (made.warmup.start())
        .then((st) => console.log(`[warmup] ready in ${((st.readyMs || 0) / 1000).toFixed(1)} s (${st.state}${st.partial ? ", partial" : ""})`))
        .catch((err) => console.error(`[warmup] ${err && err.message ? err.message : err}`))
        .finally(() => {
          say();
          // the warm tier (switch "warmTier", off by default) starts after the warm start, when Zerodha is connected
          if (made.warmTier && made.flags && made.flags.on("warmTier") && made.market.mode() === "kite") made.warmTier.start().catch(() => {});
        });
    } else say();
  });

  // the HTTP server's own limits (server/shield.js, 5 Dec 2026): half-sent requests ("slowloris") time out, idle sockets
  // close, headers are capped, a malformed request is answered 400 and closed — the live streams are not affected
  hardenServer(server, /** @type {Parameters<typeof hardenServer>[1]} */ (/** @type {unknown} */ ({ maxConnections: Number(process.env.SHIELD_MAX_CONNECTIONS) || 4000 })));

  server.on("error", (err) => {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "EADDRINUSE") {
      console.error(
        [
          "",
          `Port ${PORT} is already in use — the API server is probably already running.`,
          "Close that terminal first, or start this one on another port:  PORT=5001 npm run server",
          "",
        ].join("\n")
      );
    } else {
      console.error(err);
    }
    process.exit(1);
  });

  // pm2 stop / restart, Ctrl+C: requests in flight finish, the live streams are closed after a
  // short grace, the last writes reach the database — and after 8 s it leaves regardless (pm2's
  // kill_timeout is 10 s), so a restart can never hang on a stuck connection
  // the market recorder first: the minutes read since its last save go to the database before it closes
  // and the trading lease (6 Dec 2026) is let go, so the server pm2 starts next takes over automatic orders at once
  // 6 Dec 2026: the guardians' and the flight deck's timers are stopped first (the flight deck saves its state), so nothing starts an
  // order round while the process is closing; the stops already at Zerodha stay there and the next process adopts them
  const stopIf = (/** @type {object | null | undefined} */ o, /** @type {string} */ fn = "stop") => () => o && typeof (/** @type {Record<string, unknown>} */ (o)[fn]) === "function" && /** @type {Record<string, () => unknown>} */ (o)[fn]();
  const shutdown = makeShutdown(/** @type {Parameters<typeof makeShutdown>[0]} */ (/** @type {unknown} */ ({
    server,
    closers: [stopIf(made.warmup), stopIf(made.warmTier), stopIf(made.riskGuardian), stopIf(made.exitGuard), stopIf(made.chatTrade), stopIf(made.flight), stopIf(made.trading, "stopSweeper"), () => recorder.stop(), () => optionRecorder.stop(), () => tradingLease && tradingLease.release(), () => docs.close()],
    stopFile: STOP_FILE,
  })));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  // pm2 on Windows sends a message instead of a signal
  process.on("message", (m) => {
    if (m === "shutdown") shutdown("shutdown message");
  });
}

main();
