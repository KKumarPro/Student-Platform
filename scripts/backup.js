"use strict";

// npm run backup             saves an encrypted copy in .data/backups, and tries it out
// npm run restore -- <file>  puts a copy into the new, empty database of DATABASE_URL
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const { fork } = require("child_process");
const DIR = path.join(__dirname, "..", ".data", "backups");
const KEEP_DAYS = 30; // someone who was deleted is gone from the backups after this time
const [task, file] = process.argv.slice(2);

const tryOut = (name) => new Promise((resolve, reject) => {
  fork(__filename, ["check", name], { env: { ...process.env, DATABASE_URL: "", DATA_DIR: "memory", NODE_ENV: "development", VERCEL: "" } })
    .on("exit", (code) => (code ? reject(new Error("The copy could not be restored. Don't rely on it.")) : resolve()));
});

(async () => {
  if (!["save", "check", "restore"].includes(task) || (task !== "save" && !file)) throw new Error("Use: npm run backup, or npm run restore -- <file>");
  if ((process.env.BACKUP_KEY || "").length < 32) throw new Error("BACKUP_KEY must be a private random value of at least 32 characters. See .env.example.");
  const db = require("../src/db");
  const { dump, restore, pack, unpack } = require("../src/backup");
  const data = task === "save" ? null : unpack(fs.readFileSync(file), process.env.BACKUP_KEY); // before anything is touched
  await db.init();
  if (task === "save") {
    const made = await dump();
    fs.mkdirSync(DIR, { recursive: true });
    const name = path.join(DIR, `school-${made.made_at.slice(0, 19).replace(/:/g, "-")}.backup`);
    fs.writeFileSync(name, pack(made, process.env.BACKUP_KEY));
    await db.close();
    await tryOut(name);
    const old = fs.readdirSync(DIR).filter((f) => /^school-[\dT-]+\.backup$/.test(f) && Date.now() - fs.statSync(path.join(DIR, f)).mtimeMs > KEEP_DAYS * 864e5);
    for (const f of old) fs.unlinkSync(path.join(DIR, f));
    console.log(`Saved: ${name}${old.length ? `\nDeleted ${old.length} older than ${KEEP_DAYS} days.` : ""}`);
  } else {
    const counts = await restore(data);
    await db.close();
    console.log(`${task === "check" ? "Tried out" : "Restored"}: ${counts.schools} schools, ${counts.users} people, ${counts.practice_answers} answers, from ${data.made_at}`);
  }
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
