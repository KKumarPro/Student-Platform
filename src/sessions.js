"use strict";

const crypto = require("crypto");
const env = require("./env");
const { asSystem } = require("./db");

/**
 * The cookie is "<session id>.<secret>". The secret is replaced every 15 minutes. When an old one
 * turns up after the browser has used the new one, two parties hold the cookie: the session ends.
 */
const NAME = env.production ? "__Host-school" : "school_session";
const COOKIE = { httpOnly: true, secure: env.production, sameSite: "strict", path: "/" };
const hash = (secret) => crypto.createHash("sha256").update(secret).digest("hex");
const same = (a, b) => Boolean(a && b) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const newSecret = () => crypto.randomBytes(32).toString("base64url");
const send = (res, id, secret) => res.cookie(NAME, `${id}.${secret}`, { ...COOKIE, maxAge: 7 * 24 * 3600_000 });
const clear = (res) => res.clearCookie(NAME, COOKIE);

const read = (req) => {
  const part = String(req.headers.cookie || "").split(";").map((p) => p.trim()).find((p) => p.startsWith(NAME + "="));
  const match = /^([0-9a-f-]{36})\.([\w-]{43})$/.exec(part?.slice(NAME.length + 1) || "");
  return match && { id: match[1], secret: match[2] };
};

const start = async (res, userId) => {
  const id = crypto.randomUUID();
  const secret = newSecret();
  await asSystem((q) => q("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '7 days')", [id, userId, hash(secret)]));
  res.removeHeader("Set-Cookie"); // signing in again first cleared the old one
  send(res, id, secret);
};

const end = async (req, res) => {
  const cookie = read(req);
  clear(res);
  if (cookie) await asSystem((q) => q("DELETE FROM sessions WHERE id = $1 AND $2 IN (token_hash, previous_hash)", [cookie.id, hash(cookie.secret)]));
};

/** What has to happen before the user may go on: "code", "password", "two_step", or null. */
const nextStep = (s) => {
  if (s.enabled_at && !s.code_ok) return "code";
  if (s.must_change) return "password";
  if (["owner", "admin"].includes(s.role) && !s.enabled_at && env.TWO_STEP_REQUIRED) return "two_step";
  return null;
};

/** The signed-in user, read from the database each time, so a paused account stops at once. */
const getUser = async (req, res) => {
  const cookie = read(req);
  if (!cookie) return null;
  return asSystem(async (q) => {
    const [s] = await q(`
      SELECT s.id AS session_id, s.token_hash, s.previous_hash, s.confirmed, s.code_ok, u.id, u.name, u.role, u.sign_in_id, u.school_id,
        sc.name AS school, c.must_change, t.enabled_at, u.active AND COALESCE(sc.active, TRUE) AS active,
        s.rotated_at < NOW() - INTERVAL '15 minutes' AS old, s.rotated_at > NOW() - INTERVAL '1 minute' AS fresh
      FROM sessions s JOIN users u ON u.id = s.user_id JOIN credentials c ON c.user_id = u.id
      LEFT JOIN schools sc ON sc.id = u.school_id LEFT JOIN two_factor t ON t.user_id = u.id AND t.enabled_at IS NOT NULL
      WHERE s.id = $1 AND s.expires_at > NOW() AND s.created_at > NOW() - INTERVAL '30 days'`, [cookie.id]);
    if (!s) return clear(res), null;

    const used = hash(cookie.secret);
    const rotate = async () => {
      const secret = newSecret();
      const saved = await q(`UPDATE sessions SET token_hash = $2, previous_hash = $3, confirmed = FALSE, rotated_at = NOW(), expires_at = NOW() + INTERVAL '7 days'
        WHERE id = $1 AND token_hash = $4 RETURNING id`, [s.session_id, hash(secret), used, s.token_hash]);
      if (saved.length) send(res, s.session_id, secret);
    };
    const current = same(used, s.token_hash);
    const late = !current && same(used, s.previous_hash) && (s.fresh || !s.confirmed);
    if (!s.active || (!current && !late)) {
      // A guess without a right secret must not end someone else's session
      if (!s.active || same(used, s.previous_hash)) await q("DELETE FROM sessions WHERE id = $1", [s.session_id]);
      return clear(res), null;
    }
    if (current && s.old) await rotate();
    else if (current && !s.confirmed) await q("UPDATE sessions SET confirmed = TRUE WHERE id = $1 AND token_hash = $2", [s.session_id, used]);
    else if (late && !s.fresh) await rotate();
    return {
      id: s.id, name: s.name, role: s.role, sign_in_id: s.sign_in_id, school_id: s.school_id, school: s.school,
      session_id: s.session_id, two_step: Boolean(s.enabled_at), next: nextStep(s),
    };
  });
};

module.exports = { start, end, getUser };
