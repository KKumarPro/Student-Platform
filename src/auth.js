"use strict";

const crypto = require("crypto");
const express = require("express");
const QRCode = require("qrcode");
const env = require("./env");
const { asSystem } = require("./db");
const { fail } = require("./errors");
const limits = require("./limits");
const sessions = require("./sessions");
const { toBase32, findStep } = require("./utils/totp");
const { hashPassword, verifyPassword, checkNewPassword } = require("./passwords");

const router = express.Router();
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

// ── Two-step secrets are stored encrypted ────────────────────────────────────
const key = crypto.createHash("sha256").update("two-step:" + env.APP_SECRET).digest();
const encrypt = (bytes) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
};
const decrypt = (text) => {
  const all = Buffer.from(text, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, all.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(all.subarray(12, 28));
  return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]);
};

const requireSession = async (req, res, next) => {
  req.user = await sessions.getUser(req, res);
  if (!req.user) throw fail(401, "Please sign in.");
  next();
};
/** For everything except the sign-in steps themselves. */
const requireUser = (req, res, next) => requireSession(req, res, (err) => {
  if (err) return next(err);
  if (req.user.next) throw fail(403, "Finish signing in first.");
  next();
});
const requireNext = (...steps) => (req, _res, next) => {
  if (!steps.includes(req.user.next)) throw fail(400, "This step is not needed now.");
  next();
};

const describe = (user) => ({
  id: user.id, name: user.name, role: user.role, sign_in_id: user.sign_in_id,
  school: user.school, school_id: user.school_id, two_step: user.two_step, next: user.next,
});

// ── Signing in ───────────────────────────────────────────────────────────────
router.post("/login", async (req, res) => {
  const id = String(req.body?.sign_in_id ?? "").trim().toUpperCase().slice(0, 40);
  const password = String(req.body?.password ?? "").slice(0, 200);
  if (!id || !password) throw fail(400, "Enter your sign-in ID and password.");
  await limits.hit(`ip:${req.ip}`, 300, 15); // a whole computer room shares one address
  await limits.hit(`login:${sha(id)}`, 10, 15);
  const [user] = await asSystem((q) => q(`
    SELECT u.id, c.password, u.active AND COALESCE(s.active, TRUE) AS active
    FROM users u JOIN credentials c ON c.user_id = u.id LEFT JOIN schools s ON s.id = u.school_id WHERE u.sign_in_id = $1`, [id]));
  // The same work, time and answer whether the ID is unknown, paused or the password is wrong
  const ok = await verifyPassword(password, user?.password);
  if (!ok || !user.active) throw fail(401, "That sign-in ID or password is not right.");
  await limits.reset(`login:${sha(id)}`);
  await sessions.end(req, res);
  await asSystem((q) => q("UPDATE users SET last_sign_in = CURRENT_DATE WHERE id = $1", [user.id]));
  await sessions.start(res, user.id);
  res.json({ ok: true });
});
router.post("/logout", async (req, res) => {
  await sessions.end(req, res);
  res.json({ ok: true });
});
router.get("/me", async (req, res) => {
  const user = await sessions.getUser(req, res);
  res.json(user ? describe(user) : null);
});

// ── Password ─────────────────────────────────────────────────────────────────
router.post("/password", requireSession, async (req, res) => {
  const { user } = req;
  if (user.next === "code") throw fail(403, "Finish signing in first.");
  await limits.hit(`password:${user.id}`, 10, 15);
  const [saved] = await asSystem((q) => q("SELECT password FROM credentials WHERE user_id = $1", [user.id]));
  if (!(await verifyPassword(String(req.body?.current ?? "").slice(0, 200), saved.password))) throw fail(400, "Your present password is not right.", "current");
  const password = req.body?.password;
  checkNewPassword(password, user);
  if (await verifyPassword(password, saved.password)) throw fail(400, "Choose a password that is different from the present one.", "password");
  const hash = await hashPassword(password);
  await asSystem(async (q) => {
    await q("UPDATE credentials SET password = $2, must_change = FALSE WHERE user_id = $1", [user.id, hash]);
    await q("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [user.id, user.session_id]);
  });
  res.json({ ok: true });
});

// ── Two-step sign-in ─────────────────────────────────────────────────────────
/** Accepts a code from the app, or a recovery code. Each one works once. */
const useCode = (userId, input) => asSystem(async (q) => {
  const code = String(input ?? "").replace(/[\s-]/g, "").toUpperCase();
  const [row] = await q("SELECT secret FROM two_factor WHERE user_id = $1", [userId]);
  if (!row) return false;
  if (/^\d{6}$/.test(code)) {
    const step = findStep(decrypt(row.secret), code);
    return step !== null && (await q("UPDATE two_factor SET last_step = $2 WHERE user_id = $1 AND last_step < $2 RETURNING user_id", [userId, step])).length > 0;
  }
  if (!/^[A-Z2-7]{10}$/.test(code)) return false;
  return (await q(`UPDATE two_factor SET recovery_codes = array_remove(recovery_codes, $2)
    WHERE user_id = $1 AND $2 = ANY(recovery_codes) RETURNING user_id`, [userId, sha(code)])).length > 0;
});

router.post("/code", requireSession, requireNext("code"), async (req, res) => {
  await limits.hit(`code:${req.user.id}`, 6, 15);
  if (!(await useCode(req.user.id, req.body?.code))) throw fail(400, "That code is not right, or it was already used.", "code");
  await limits.reset(`code:${req.user.id}`);
  await asSystem((q) => q("UPDATE sessions SET code_ok = TRUE WHERE id = $1", [req.user.session_id]));
  res.json({ ok: true });
});
router.post("/two-step/start", requireSession, requireNext("two_step"), async (req, res) => {
  const secret = crypto.randomBytes(20);
  await asSystem((q) => q(`INSERT INTO two_factor (user_id, secret) VALUES ($1, $2)
    ON CONFLICT (user_id) DO UPDATE SET secret = $2, last_step = 0 WHERE two_factor.enabled_at IS NULL`, [req.user.id, encrypt(secret)]));
  const text = toBase32(secret);
  const uri = `otpauth://totp/${encodeURIComponent(`Ami-Bridge:${req.user.sign_in_id}`)}?secret=${text}&issuer=Ami-Bridge`;
  res.json({ secret: text, qr: await QRCode.toDataURL(uri, { margin: 2, width: 220 }) });
});
router.post("/two-step/enable", requireSession, requireNext("two_step"), async (req, res) => {
  await limits.hit(`code:${req.user.id}`, 6, 15);
  if (!/^\s*(\d\s*){6}$/.test(String(req.body?.code)) || !(await useCode(req.user.id, req.body.code))) throw fail(400, "That code is not right. Use the newest one in your app.", "code");
  await limits.reset(`code:${req.user.id}`);
  const codes = Array.from({ length: 10 }, () => toBase32(crypto.randomBytes(7)).slice(0, 10));
  await asSystem(async (q) => {
    await q("UPDATE two_factor SET enabled_at = NOW(), recovery_codes = $2 WHERE user_id = $1", [req.user.id, codes.map(sha)]);
    await q("UPDATE sessions SET code_ok = TRUE WHERE id = $1", [req.user.session_id]);
    await q("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [req.user.id, req.user.session_id]);
  });
  res.json({ recovery_codes: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) }); // shown only this once
});

module.exports = { router, requireUser };
