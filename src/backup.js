"use strict";

// Everything in the database as one encrypted file, and back into an empty database.
const crypto = require("crypto");
const zlib = require("zlib");
const { asSystem } = require("./db");

const MARK = Buffer.from("SCHOOL1\n");
const LEFT_OUT = ["sessions", "rate_limits"]; // everyone signs in again
const CHUNK = 1000, CHUNKS = { pictures: 20 }; // rows in one piece

const keyFrom = (secret, salt) => {
  if (String(secret ?? "").length < 32) throw new Error("BACKUP_KEY must be a private random value of at least 32 characters.");
  return crypto.scryptSync(secret, salt, 32);
};
const pack = (data, secret) => {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(secret, salt), iv);
  // In pieces with a zero byte between them: all pictures together would be too long for one text
  const { tables, ...rest } = data;
  const pieces = [JSON.stringify({ ...rest, tables: tables.map(({ chunks, ...t }) => ({ ...t, pieces: chunks.length })) }), ...tables.flatMap((t) => t.chunks)];
  const body = Buffer.concat([cipher.update(zlib.gzipSync(Buffer.concat(pieces.flatMap((p, i) => (i ? [Buffer.from([0]), Buffer.from(p)] : [Buffer.from(p)]))))), cipher.final()]);
  return Buffer.concat([MARK, salt, iv, cipher.getAuthTag(), body]);
};
const unpack = (file, secret) => {
  if (!file.subarray(0, 8).equals(MARK)) throw new Error("This is not a backup of the school platform.");
  const key = keyFrom(secret, file.subarray(8, 24));
  try {
    const open = crypto.createDecipheriv("aes-256-gcm", key, file.subarray(24, 36));
    open.setAuthTag(file.subarray(36, 52));
    const all = zlib.gunzipSync(Buffer.concat([open.update(file.subarray(52)), open.final()])), pieces = [];
    for (let from = 0; from <= all.length;) { const to = all.indexOf(0, from); const end = to < 0 ? all.length : to; pieces.push(all.subarray(from, end).toString()); from = end + 1; }
    const data = JSON.parse(pieces[0]);
    let next = 1;
    return { ...data, tables: data.tables.map(({ pieces: n, ...t }) => (t.chunks ? t : { ...t, chunks: pieces.slice(next, next += n) })) }; // an older backup has the rows in its first piece
  } catch {
    throw new Error("The backup can't be opened: the BACKUP_KEY is a different one, or the file is damaged.");
  }
};

/** Tables in an order in which each comes after the ones it points to. */
const tablesInOrder = async (q) => {
  const names = (await q("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).map((r) => r.name);
  const links = await q(`SELECT c.relname AS name, p.relname AS needs FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid
    WHERE k.contype = 'f' AND c.relnamespace = 'public'::regnamespace AND k.conrelid <> k.confrelid`);
  const sorted = [];
  while (sorted.length < names.length) {
    const next = names.filter((n) => !sorted.includes(n) && links.every((l) => l.name !== n || sorted.includes(l.needs)));
    if (!next.length) throw new Error("The tables point to each other in a circle, so they can't be copied in order.");
    sorted.push(...next);
  }
  return sorted.filter((n) => !LEFT_OUT.includes(n));
};
const count = async (q, name) => (await q(`SELECT COUNT(*)::int AS n FROM "${name}"`))[0].n;

/** Every table at the same moment. Rows stay the text that Postgres wrote, so no value changes on the way. */
const dump = () => asSystem(async (q) => {
  await q("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
  const tables = [];
  for (const name of await tablesInOrder(q)) {
    const columns = (await q("SELECT attname AS name FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum", [name])).map((c) => c.name);
    const chunks = (await q(`SELECT json_agg(r.t)::text AS rows FROM (SELECT t, (ROW_NUMBER() OVER () - 1) / ${CHUNKS[name] ?? CHUNK} AS part FROM "${name}" t) r GROUP BY r.part`)).map((c) => c.rows);
    tables.push({ name, columns, chunks, count: await count(q, name) });
  }
  return { made_at: new Date().toISOString(), tables };
});

/** Only into a database without people. All or nothing. Returns the number of rows of each table. */
const restore = (data) => asSystem(async (q) => {
  if (await count(q, "users")) throw new Error("This database already has people. A backup goes only into a new, empty database.");
  const known = await tablesInOrder(q);
  const missing = data.tables.filter((t) => !known.includes(t.name) && t.count);
  if (missing.length) throw new Error(`This version of the platform has no table ${missing.map((t) => t.name).join(", ")}.`);
  for (const name of [...known].reverse()) await q(`DELETE FROM "${name}"`); // the shared lessons and questions of a new database
  for (const { name, columns, chunks } of data.tables) {
    const list = columns.map((c) => `"${c}"`).join(", ");
    for (const rows of chunks) await q(`INSERT INTO "${name}" (${list}) OVERRIDING SYSTEM VALUE SELECT ${list} FROM json_populate_recordset(NULL::"${name}", $1::json)`, [rows]);
  }
  for (const c of await q("SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND is_identity = 'YES'")) {
    await q(`SELECT setval(pg_get_serial_sequence($1, $2), (SELECT COALESCE(MAX("${c.c}"), 0) + 1 FROM "${c.t}"), FALSE)`, [c.t, c.c]);
  }
  const counts = {};
  for (const t of data.tables) {
    counts[t.name] = known.includes(t.name) ? await count(q, t.name) : 0;
    if (counts[t.name] !== t.count) throw new Error(`${t.name}: ${counts[t.name]} of ${t.count} rows came back. Nothing was changed.`);
  }
  await q("COMMENT ON TABLE schools IS NULL"); // so the next start adds shared content that is newer than the backup
  return counts;
});

module.exports = { dump, restore, pack, unpack };
