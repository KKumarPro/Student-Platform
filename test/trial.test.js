"use strict";

// What a real school needs: deleting for good, weekly numbers, backups, and the same protection of pages online.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, db, call, get, login } = require("./setup");
const { dump, restore, pack, unpack } = require("../src/backup");
const KEY = "a key that is only for this test, nothing else";
const erase = (id, who, name) => call("DELETE", `/api/people/${id}`, { as: who, body: { name } });

test("only staff of the school can delete, only a paused account, and only with the name", async () => {
  await sys("INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct) SELECT $1, $2, MIN(id), today(), 0, TRUE FROM questions", [A.id, A.s2.id]);
  for (const who of [A.student, A.teacher, B.admin]) assert.equal((await erase(A.s2.id, who, "Second Student")).status, 404);
  for (const who of ["student", "teacher"]) assert.equal((await as(who, "SELECT delete_person($1) AS r", [A.s2.id]))[0].r, null);
  assert.equal((await as("admin", "SELECT delete_person($1) AS r", [B.s2.id]))[0].r, null);
  assert.equal((await as("admin", "SELECT delete_person($1) AS r", [A.s2.id]))[0].r, false); // still active
  assert.equal((await erase(A.s2.id, A.admin, "Second Student")).status, 409);
  assert.equal((await erase(A.adminCard.id, A.admin, "Head Person")).status, 404);
  assert.equal((await as("owner", "SELECT delete_person($1) AS r", [T.ownerCard.id]))[0].r, null);

  assert.equal((await call("PATCH", `/api/people/${A.s2.id}`, { as: A.admin, body: { active: false } })).status, 200);
  assert.equal((await erase(A.s2.id, A.admin, "Someone Else")).status, 400);
  assert.equal((await erase(A.s2.id, A.admin, "second student")).status, 200);
  assert.equal((await login(A.s2)).status, 401);
  for (const [table, column] of [["users", "id"], ["credentials", "user_id"], ["enrolments", "student_id"], ["practice_answers", "student_id"]]) {
    assert.equal((await sys(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [A.s2.id])).length, 0, table);
  }
  assert.equal((await sys("SELECT 1 FROM activity_log WHERE school_id = $1 AND target ILIKE '%second student%'", [A.id])).length, 0);
  assert.equal((await sys("SELECT 1 FROM activity_log WHERE school_id = $1 AND action = 'Deleted an account for good'", [A.id])).length, 1);
});

test("weekly numbers are only for staff of the school", async () => {
  await sys("INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct) SELECT $1, $2, id, today() - 8, 0, TRUE FROM questions ORDER BY id LIMIT 3", [A.id, A.s1.id]);
  for (const who of [A.student, A.teacher, B.admin]) assert.equal((await get(`/api/schools/${A.id}/usage`, who)).status, 404);
  const weeks = (await get(`/api/schools/${A.id}/usage`, A.admin)).data;
  assert.deepEqual(weeks.map((w) => [w.practised, w.answers]), [[0, 0], [1, 3], [0, 0], [0, 0]]);
  assert.deepEqual((await get(`/api/schools/${B.id}/usage`, T.owner)).data.map((w) => w.answers), [0, 0, 0, 0]);
});

test("the version is noted, and an unprotected table still stops the start", async () => {
  const [{ version }] = await sys("SELECT obj_description('schools'::regclass) AS version");
  assert.match(version, /^version [0-9a-f]{64}$/);
  await sys("ALTER TABLE schools DISABLE ROW LEVEL SECURITY");
  await assert.rejects(db.asSystem(db.checkProtection), /without privacy rules: schools/);
  await sys("ALTER TABLE schools ENABLE ROW LEVEL SECURITY");
});

test("pages online get the same protection as here", async () => {
  const online = require("../vercel.json").headers[0].headers;
  const { headers } = await get("/api/auth/me");
  for (const { key, value } of online) if (key !== "Strict-Transport-Security") assert.equal(headers.get(key), value, key);
});

test("a backup brings everything back, and only its key opens it", async () => {
  const before = await dump();
  const file = pack(before, KEY);
  assert.ok(!file.includes("First Student"));
  assert.throws(() => unpack(file, `${KEY}x`), /can't be opened/);
  const damaged = Buffer.from(file);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => unpack(damaged, KEY), /can't be opened/);
  assert.throws(() => pack(before, "short"), /at least 32/);
  await assert.rejects(restore(before), /already has people/);

  await sys("DELETE FROM schools");
  await sys("DELETE FROM users");
  await sys("DELETE FROM questions");
  await restore(unpack(file, KEY));
  const back = await dump();
  const plain = (d) => Object.fromEntries(d.tables.map((t) => [t.name, t.chunks.flatMap((c) => JSON.parse(c)).map((r) => JSON.stringify(r)).sort()]));
  assert.deepEqual(plain(back), plain(before));
  assert.equal((await get(`/api/people/${A.s1.id}`, A.student)).status, 401); // signed out by the restore
  assert.equal((await login(A.s1)).status, 200);
  await sys("INSERT INTO questions (key, lesson, text, options) SELECT 'after-restore', lesson, 'New', options FROM questions WHERE lesson IS NOT NULL LIMIT 1"); // numbers go on where they were
});
