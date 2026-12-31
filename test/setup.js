"use strict";

// The real app on an in-memory database. Two schools, every role, and attempts to reach what isn't theirs.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || ""; // set only by scripts/test-postgres.js
process.env.APP_SECRET = "only for the tests, only for the tests";
process.env.DATA_DIR = "memory";
process.env.NODE_ENV = "test";
process.env.DEMO_WITHOUT_TWO_STEP = "";
delete process.env.VERCEL;

const { before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const db = require("../src/db");
const people = require("../src/people");
const { codeAt, currentStep } = require("../src/utils/totp");

let server, base;
const A = {}, B = {};
const T = { A, B }; // the owner is added when it is ready
const sys = (sql, params) => db.asSystem((q) => q(sql, params));

const call = async (method, path, { as, body, headers } = {}) => {
  const response = await fetch(base + path, {
    method, body: body && JSON.stringify(body),
    headers: { "X-Requested-With": "school-platform", ...(as && { cookie: as }), ...(body && { "Content-Type": "application/json" }), ...headers },
  });
  const cookie = (response.headers.get("set-cookie") || "").split(";")[0];
  return { status: response.status, data: await response.json().catch(() => null), cookie, headers: response.headers };
};
const get = (path, as) => call("GET", path, { as });
const post = (path, as, body = {}) => call("POST", path, { as, body });
const login = (card) => post("/api/auth/login", undefined, { sign_in_id: card.sign_in_id, password: card.password });

const fromBase32 = (text) => {
  const bits = [...text].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
};
const NEW = "copper lantern Walrus 58";
/** Signs in for the first time: new password, then two-step for owners and admins. Returns the cookie. */
const enter = async (card) => {
  const as = (await login(card)).cookie;
  assert.equal((await post("/api/auth/password", as, { current: card.password, password: NEW })).status, 200);
  card.password = NEW;
  if ((await get("/api/auth/me", as)).data.next === "two_step") {
    const { secret } = (await post("/api/auth/two-step/start", as)).data;
    card.secret = fromBase32(secret);
    card.recovery = (await post("/api/auth/two-step/enable", as, { code: codeAt(card.secret, currentStep()) })).data.recovery_codes;
  }
  assert.equal((await get("/api/auth/me", as)).data.next, null);
  return as;
};

const build = async (into, code) => {
  const made = await post("/api/schools", T.owner, { name: `School ${code}`, code, admin_name: "Head Person" });
  assert.equal(made.status, 201);
  into.id = made.data.school.id;
  into.adminCard = made.data.card;
  into.admin = await enter(into.adminCard);
  const url = `/api/schools/${into.id}`;
  const add = async (body) => (await post(`${url}/people`, into.admin, body)).data;
  into.secA = (await post(`${url}/sections`, into.admin, { grade: 8, name: "a" })).data.id;
  into.secB = (await post(`${url}/sections`, into.admin, { grade: 8, name: "B" })).data.id;
  into.s1 = await add({ role: "student", name: "First Student", section_id: into.secA, roll_no: 1 });
  into.s2 = await add({ role: "student", name: "Second Student", section_id: into.secA, roll_no: 2 });
  into.s3 = await add({ role: "student", name: "Third Student", section_id: into.secB, roll_no: 1 });
  into.t1 = await add({ role: "teacher", name: "Teacher One" });
  into.t2 = await add({ role: "teacher", name: "Teacher Two" });
  await call("PUT", `/api/people/${into.t1.id}/teaching`, { as: into.admin, body: { items: [{ section_id: into.secA, subject: "Maths" }] } });
  await call("PUT", `/api/people/${into.t2.id}/teaching`, { as: into.admin, body: { items: [{ section_id: into.secB, subject: "Science" }] } });
  into.student = await enter(into.s1);
  into.teacher = await enter(into.t1);
};

before(async () => {
  await db.init();
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  T.ownerCard = await people.createOwner("The Owner");
  T.owner = await enter(T.ownerCard);
  await build(A, "AAA");
  await build(B, "BBB");
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await db.close();
});
beforeEach(() => sys("DELETE FROM rate_limits"));

// The signed-in users as the database sees them
const dbUser = {
  student: () => ({ id: A.s1.id, role: "student", school_id: A.id }),
  teacher: () => ({ id: A.t1.id, role: "teacher", school_id: A.id }),
  admin: () => ({ id: A.adminCard.id, role: "admin", school_id: A.id }),
  owner: () => ({ id: T.ownerCard.id, role: "owner", school_id: null }),
};
const as = (who, sql, params) => db.asUser(dbUser[who](), (q) => q(sql, params));


/** Both schools want to approve everything first. Without this a teacher publishes most work alone. */
const strict = () => sys("UPDATE schools SET approvals = '{syllabus,questions,tests,marks,exams}'");

module.exports = { base: () => base, strict, T, A, B, NEW, sys, as, db, call, get, post, login, enter };
