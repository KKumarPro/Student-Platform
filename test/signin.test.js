"use strict";

// Signing in, sessions, and ending access.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, NEW, sys, as, db, call, get, post, login, enter } = require("./setup");

test("a made-up ID and a wrong password get the same answer after the same work", async () => {
  const wrong = await login({ sign_in_id: A.s2.sign_in_id, password: "wrong" });
  const unknown = await login({ sign_in_id: "AAA-22222", password: "wrong" });
  assert.deepEqual([wrong.status, wrong.data], [401, unknown.data]);
  assert.equal(unknown.status, 401);
  // Taken in turns, so that a busy moment of the computer slows both down alike
  const runs = { real: [], fake: [] };
  const ids = { real: A.s2.sign_in_id, fake: "AAA-33333" };
  for (let i = 0; i < 25; i++) for (const kind of i % 2 ? ["real", "fake"] : ["fake", "real"]) {
    if (i % 8 === 0) await sys("DELETE FROM rate_limits");
    const from = performance.now();
    assert.equal((await login({ sign_in_id: ids[kind], password: "wrong" })).status, 401);
    runs[kind].push(performance.now() - from);
  }
  const middle = (list) => list.sort((a, b) => a - b)[12];
  const [real, fake] = [middle(runs.real), middle(runs.fake)];
  if (process.env.SHOW_TIMES) console.log(`real ${real.toFixed(1)} ms, made up ${fake.toFixed(1)} ms`);
  assert.ok(Math.max(real, fake) / Math.min(real, fake) < 1.3, `real ${real.toFixed(1)} ms, made up ${fake.toFixed(1)} ms`);
});

test("sign-in IDs are random and guessing is stopped", async () => {
  const ids = [A.s1, A.s2, A.s3, A.t1].map((p) => p.sign_in_id);
  for (const id of ids) assert.match(id, /^AAA-[2-9A-HJ-NP-Z]{5}$/);
  let last;
  for (let i = 0; i < 11; i++) last = await login({ sign_in_id: "AAA-44444", password: `try ${i}` });
  assert.equal(last.status, 429);
});

test("the first password must be changed before anything opens", async () => {
  const cookie = (await login(A.s2)).cookie;
  assert.equal((await get("/api/auth/me", cookie)).data.next, "password");
  assert.equal((await get(`/api/people/${A.s2.id}`, cookie)).status, 403);
  const change = (password) => post("/api/auth/password", cookie, { current: A.s2.password, password });
  for (const weak of ["short", "password1", "Second2026!", A.s2.password]) assert.equal((await change(weak)).status, 400, weak);
  assert.equal((await change("purple tractor sings")).status, 200);
  assert.equal((await get(`/api/people/${A.s2.id}`, cookie)).status, 200);
});

test("owners and school admins need a second step, and a code works once", async () => {
  const card = (await post(`/api/schools/${B.id}/people`, T.owner, { role: "admin", name: "New Head" })).data;
  const first = (await login(card)).cookie;
  await post("/api/auth/password", first, { current: card.password, password: NEW });
  assert.equal((await get("/api/auth/me", first)).data.next, "two_step");
  assert.equal((await get(`/api/schools/${B.id}`, first)).status, 403);

  const cookie = (await login(T.ownerCard)).cookie;
  assert.equal((await get("/api/auth/me", cookie)).data.next, "code");
  assert.equal((await get("/api/schools", cookie)).status, 403);
  assert.equal((await post("/api/auth/password", cookie, { current: NEW, password: "other words entirely 9" })).status, 403);
  assert.equal((await post("/api/auth/two-step/start", cookie)).status, 400); // can't replace the app without a code
  assert.equal((await post("/api/auth/code", cookie, { code: "000000" })).status, 400);
  assert.equal((await post("/api/auth/code", cookie, { code: T.ownerCard.recovery[0] })).status, 200);
  assert.equal((await get("/api/schools", cookie)).status, 200);
  const again = (await login(T.ownerCard)).cookie;
  assert.equal((await post("/api/auth/code", again, { code: T.ownerCard.recovery[0] })).status, 400);
});

test("pausing an account or a school ends access at once", async () => {
  const pause = (path, as, active) => call("PATCH", path, { as, body: { active } });
  const student = await enter(B.s2);
  assert.equal((await pause(`/api/people/${B.s2.id}`, B.admin, false)).status, 200);
  assert.equal((await get(`/api/people/${B.s2.id}`, student)).status, 401);
  assert.deepEqual((await login(B.s2)).data, (await login({ sign_in_id: "BBB-22222", password: "x" })).data);
  await pause(`/api/people/${B.s2.id}`, B.admin, true);
  assert.equal((await login(B.s2)).status, 200);

  await pause(`/api/schools/${B.id}`, T.owner, false);
  for (const who of [B.admin, B.teacher, B.student]) assert.equal((await get("/api/auth/me", who)).data, null);
  assert.equal((await get("/api/auth/me", A.student)).data.name, "First Student");
  await pause(`/api/schools/${B.id}`, T.owner, true);
});

test("a password reset signs the person out and is written down, like every opened profile", async () => {
  const student = await enter(A.s3);
  const reset = await post(`/api/people/${A.s3.id}/reset`, A.admin);
  assert.equal(reset.status, 200);
  assert.equal((await get("/api/auth/me", student)).data, null);
  assert.equal((await login(A.s3)).status, 401);
  assert.equal((await login(reset.data)).status, 200);
  await get(`/api/people/${A.s1.id}`, A.teacher);
  const log = (await get(`/api/schools/${A.id}/activity`, A.admin)).data;
  assert.ok(log.some((l) => l.action === "Reset a password" && l.target === "Third Student" && l.actor_name === "Head Person"));
  assert.ok(log.some((l) => l.action === "Opened a student's profile" && l.actor_name === "Teacher One" && l.target === "First Student"));
  assert.ok(!JSON.stringify(log).includes(reset.data.password));
});

test("other sites can't act for someone, and a copied old cookie ends the session", async () => {
  assert.equal((await call("POST", "/api/auth/logout", { as: A.student, headers: { "X-Requested-With": "" } })).status, 403);
  const { headers } = await login({ sign_in_id: A.s1.sign_in_id, password: NEW });
  assert.match(headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  const old = headers.get("set-cookie").split(";")[0];
  await sys("UPDATE sessions SET rotated_at = NOW() - INTERVAL '20 minutes' WHERE id = $1", [old.split("=")[1].split(".")[0]]);
  const fresh = (await get("/api/auth/me", old)).cookie;
  assert.notEqual(fresh, old);
  assert.equal((await get("/api/auth/me", fresh)).data.name, "First Student");
  await sys("UPDATE sessions SET rotated_at = NOW() - INTERVAL '5 minutes' WHERE id = $1", [old.split("=")[1].split(".")[0]]);
  assert.equal((await get("/api/auth/me", old)).data, null);
  assert.equal((await get("/api/auth/me", fresh)).data, null);
});
