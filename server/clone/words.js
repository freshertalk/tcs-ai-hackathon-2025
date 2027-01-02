"use strict";
// What the card of the whole backup says (src/admin/CloneCard.jsx): kept here, so that the pages do not carry it.
module.exports = {
  truth: "A file that is only on this server is lost with the server: download one, or connect Google Drive. Without the passphrase nobody can open it, and nobody can find the passphrase again: write it down, outside this server and outside Google Drive.",
  pass: "Set once, at least 12 characters. It locks every whole backup and is asked for when one is opened. It is kept nowhere, not even here: write it down. A new one counts for new backups; older files keep the one they were made with.",
  upload: "One file holds everything: records, learning, files, settings and keys. Nothing is changed until you have seen what is in it and typed IMPORT.",
  check: "Reads the whole file and changes nothing. What is in it, and what stands in the way here, is shown next.",
  test: "Brings the whole backup in beside the present data, compares every record with the file, and removes it again. Nothing in use is touched.",
  import: "Everything here is replaced by the backup, after every record has been compared. The server then starts again, in standby. The data from before is kept until you remove it.",
  back: "The data from before the import is used again. What was saved since the import is put aside. The server starts again and stays in standby: if it is the one you trade from, press Make this server live.",
  forget: "This cannot be taken back.",
  live: "Only one server may be live: two would both send orders to one Zerodha account. Go on only when the other server is retired or switched off, and this server's address is entered in the Kite developer console. Trading stays as it is; you turn it on yourself.",
  retire: "This server then sends no automatic order, stop, message or copy; positions are no longer looked after from here. Do it when another server takes over and nothing is open. Exits you press still work, and you can make it live again.",
  wide: "With the small permission the app may not write into your folder. The wider one lets this server see and change the whole Google Drive of that account; Google may show a warning about an unverified app. The app itself goes on using only the Backup folder.",
  steps: [
    "Google Cloud console, the project of this site's Google sign-in: switch on the Google Drive API and the Google Picker API.",
    "There, OAuth consent screen: publishing status In production. While it is Testing, Google ends the permission after 7 days.",
    "Here: set the account and the folder, then Connect Google Drive and press Allow on Google's page.",
    "Set the backup passphrase and write it down.",
  ],
  cannot: [
    "On the new server, once: stock-deploy --new-server lists what is missing; stock-deploy --import FILE brings the backup in. The guide is docs/moving-to-another-server.md.",
    "Zerodha takes orders only from the address entered in the Kite developer console: enter the new server's.",
    "Sign in to Zerodha again on the new server.",
    "The domain's DNS has to point to the new address, and a new HTTPS certificate is made there.",
    "If the domain's name changes too: Google sign-in, the Kite redirect address and the WhatsApp webhook need the new one.",
    "nginx, pm2, the automatic deploy, the firewall and the clock belong to the server and are in no backup.",
  ],
};
