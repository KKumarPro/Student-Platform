"use strict";

const crypto = require("crypto");
const path = require("path");
const env = require("./env");
const schema = require("./schema");

// ── Drivers ──────────────────────────────────────────────────────────────────
const openPostgres = () => {
  const { Pool } = require("pg");
  const url = new URL(env.DATABASE_URL);
  url.searchParams.delete("sslmode"); // would override the line below
  const here = url.hostname === "127.0.0.1"; // a database on this computer needs no encryption on the way
  const pool = new Pool({
    connectionString: url.toString(), ssl: here ? false : { rejectUnauthorized: true }, max: 5,
    connectionTimeoutMillis: 10_000, query_timeout: 15_000, idleTimeoutMillis: 10_000,
  });
  pool.on("error", (err) => console.error("[db] idle connection dropped:", err.message));
  return {
    connect: async () => {
      const client = await pool.connect();
      return { query: (...a) => client.query(...a), exec: (sql) => client.query(sql), release: (broken) => client.release(broken) };
    },
    close: () => pool.end(),
  };
};

/** Postgres inside this process. It has one connection, so everyone waits for their turn. */
const openLocal = () => {
  const { PGlite } = require("@electric-sql/pglite");
  const db = env.DATA_DIR === "memory" ? new PGlite() : new PGlite(path.join(env.DATA_DIR, "db"));
  let last = db.waitReady;
  return {
    connect: async () => {
      let release;
      const before = last;
      last = new Promise((resolve) => (release = resolve));
      await before;
      return { query: (...a) => db.query(...a), exec: (sql) => db.exec(sql), release };
    },
    close: () => db.close(),
  };
};

const driver = env.local ? openLocal() : openPostgres();

const transaction = async (begin, work) => {
  const client = await driver.connect();
  let broken;
  const q = async (text, params = []) => (await client.query(text, params)).rows;
  try {
    await client.query("BEGIN");
    await begin(q);
    const result = await work(q);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch((e) => (broken = e)); // a connection in an unknown state is closed
    throw err;
  } finally {
    client.release(broken);
  }
};

// ── The two ways to query ────────────────────────────────────────────────────
/**
 * Work for a signed-in user. Everything in `work` runs as the database role school_app, which
 * sees only the rows that the rules in schema.js allow this user.
 */
const asUser = (user, work) => transaction(async (q) => {
  await q("SELECT set_config('app.user_id', $1, TRUE), set_config('app.role', $2, TRUE), set_config('app.school_id', $3, TRUE)",
    [user.id, user.role, user.school_id || ""]);
  await q("SET LOCAL ROLE school_app");
}, work);

/** Full access. Only for signing in, sessions and setting up, where there is no user yet. */
const asSystem = (work) => transaction(async () => {}, work);

// ── Start ────────────────────────────────────────────────────────────────────
/** Stops the app when a table is not protected. Weaker checks are never used instead. */
const checkProtection = async (q) => {
  const open = await q(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity`);
  if (open.length) throw new Error(`Tables without privacy rules: ${open.map((r) => r.relname).join(", ")}`);
  const [role] = await q("SELECT rolsuper OR rolbypassrls AS strong FROM pg_roles WHERE rolname = 'school_app'");
  if (!role || role.strong) throw new Error("The database role school_app is missing or has too many rights.");
};

/** The tables and content of this version. Online the app starts many times a day, and building the rules again would block everyone. */
const VERSION = `version ${crypto.createHash("sha256").update(schema + JSON.stringify(require("./content"))).digest("hex")}`;
const isCurrent = async (q) => (await q("SELECT obj_description(to_regclass('public.schools')) AS version"))[0].version === VERSION;

let started = null;
/** Sets up the database once. Until it succeeds, no request is answered. */
const init = () => (started ||= (async () => {
  if (await asSystem(isCurrent)) return asSystem(checkProtection);
  const client = await driver.connect();
  try {
    await client.exec(schema);
  } catch (err) {
    await client.exec("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await asSystem(checkProtection);
  await asSystem(require("./practice").addContent);
  await asSystem((q) => q(`COMMENT ON TABLE schools IS '${VERSION}'`));
})().catch((err) => {
  started = null;
  throw err;
}));

module.exports = { init, asUser, asSystem, checkProtection, close: () => driver.close() };
