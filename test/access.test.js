"use strict";

// Every role tries to reach what is not theirs: by request, and directly in the database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, NEW, sys, as, db, call, get, post, login, enter } = require("./setup");

test("without signing in nothing answers", async () => {
  for (const path of ["/api/schools", `/api/schools/${A.id}`, `/api/people/${A.s1.id}`, "/api/my/sections", "/api/activity"]) {
    assert.equal((await get(path)).status, 401, path);
  }
  assert.equal((await get("/api/auth/me")).data, null);
});

test("a student opens only their own profile", async () => {
  assert.equal((await get(`/api/people/${A.s1.id}`, A.student)).data.name, "First Student");
  const missing = await get("/api/people/00000000-0000-4000-8000-000000000000", A.student);
  for (const other of [A.s2.id, A.s3.id, A.t1.id, A.adminCard.id, B.s1.id, T.ownerCard.id]) {
    const r = await get(`/api/people/${other}`, A.student);
    assert.deepEqual([r.status, r.data], [404, missing.data]); // can't tell "not yours" from "not there"
  }
});

test("a teacher opens only students of the sections they teach", async () => {
  assert.equal((await get(`/api/people/${A.s2.id}`, A.teacher)).status, 200);
  assert.equal((await get(`/api/my/sections/${A.secA}/students`, A.teacher)).data.students.length, 2);
  for (const other of [A.s3.id, B.s1.id, A.t2.id]) assert.equal((await get(`/api/people/${other}`, A.teacher)).status, 404);
  for (const other of [A.secB, B.secA]) assert.equal((await get(`/api/my/sections/${other}/students`, A.teacher)).status, 404);
  assert.deepEqual((await get("/api/my/sections", A.teacher)).data.map((s) => s.id), [A.secA]);
});

test("students and teachers can't use any school admin or owner request", async () => {
  const school = `/api/schools/${A.id}`;
  const requests = [
    ["GET", "/api/schools"], ["POST", "/api/schools", { name: "X", code: "XX", admin_name: "X" }], ["PATCH", school, { active: false }], ["GET", school],
    ["POST", `${school}/sections`, { grade: 1, name: "A" }], ["DELETE", `${school}/sections/${A.secB}`], ["GET", `${school}/people`],
    ["POST", `${school}/people`, { role: "student", name: "X", section_id: A.secA }], ["GET", `${school}/activity`], ["GET", "/api/activity"],
    ["PATCH", `/api/people/${A.s2.id}`, { name: "Hacked" }], ["POST", `/api/people/${A.s2.id}/reset`, {}], ["PUT", `/api/people/${A.t1.id}/teaching`, { items: [] }],
  ];
  for (const who of [A.student, A.teacher]) for (const [method, path, body] of requests) {
    assert.equal((await call(method, path, { as: who, body })).status, 404, `${method} ${path}`);
  }
  assert.equal((await get("/api/my/sections", A.student)).status, 404);
});

test("a school admin reaches nothing of another school", async () => {
  const other = `/api/schools/${B.id}`;
  for (const [method, path, body] of [
    ["GET", other], ["GET", `${other}/people`], ["GET", `${other}/activity`], ["POST", `${other}/sections`, { grade: 1, name: "A" }],
    ["POST", `${other}/people`, { role: "teacher", name: "X" }], ["GET", `/api/people/${B.s1.id}`], ["PATCH", `/api/people/${B.s1.id}`, { name: "X" }],
    ["POST", `/api/people/${B.s1.id}/reset`, {}], ["DELETE", `/api/schools/${A.id}/sections/${B.secA}`], ["GET", "/api/schools"], ["PATCH", `/api/schools/${A.id}`, { active: false }],
  ]) assert.equal((await call(method, path, { as: A.admin, body })).status, 404, `${method} ${path}`);
  // A section of the other school, smuggled into an allowed request
  assert.equal((await call("PATCH", `/api/people/${A.s1.id}`, { as: A.admin, body: { section_id: B.secA } })).status, 400);
  assert.equal((await call("PUT", `/api/people/${A.t1.id}/teaching`, { as: A.admin, body: { items: [{ section_id: B.secA, subject: "Maths" }] } })).status, 400);
  assert.equal((await get(`/api/my/sections/${A.secA}/students`, A.teacher)).status, 200); // the refused change left everything as it was
  assert.ok(!JSON.stringify((await get(`/api/schools/${A.id}/activity`, A.admin)).data).includes("BBB"));
});

test("a school admin can't make or change other admins", async () => {
  assert.equal((await post(`/api/schools/${A.id}/people`, A.admin, { role: "admin", name: "X" })).status, 400);
  assert.equal((await post(`/api/schools/${A.id}/people`, T.owner, { role: "owner", name: "X" })).status, 400);
  const second = (await post(`/api/schools/${A.id}/people`, T.owner, { role: "admin", name: "Second Head" })).data;
  for (const id of [second.id, A.adminCard.id, T.ownerCard.id]) {
    assert.equal((await post(`/api/people/${id}/reset`, A.admin)).status, 404);
    assert.equal((await call("PATCH", `/api/people/${id}`, { as: A.admin, body: { active: false } })).status, 404);
  }
});

test("the database itself shows a student and a teacher only their own rows", async () => {
  const names = async (who) => (await as(who, "SELECT name FROM users ORDER BY name")).map((r) => r.name);
  assert.deepEqual(await names("student"), ["First Student"]);
  assert.deepEqual(await names("teacher"), ["First Student", "Second Student", "Teacher One"]);
  for (const who of ["student", "teacher"]) {
    assert.deepEqual((await as(who, "SELECT id FROM sections")).map((r) => r.id), [A.secA]);
    assert.equal((await as(who, "SELECT 1 FROM classes")).length, 1);
    assert.deepEqual((await as(who, "SELECT id FROM schools")).map((r) => r.id), [A.id]);
    assert.equal((await as(who, "SELECT 1 FROM activity_log")).length, 0);
  }
  assert.equal((await as("student", "SELECT 1 FROM enrolments")).length, 1);
  assert.equal((await as("student", "SELECT 1 FROM teaching")).length, 0);
  assert.equal((await as("teacher", "SELECT 1 FROM enrolments")).length, 2);
  assert.equal((await as("teacher", "SELECT 1 FROM teaching")).length, 1);
  for (const table of ["users", "enrolments", "teaching", "sections", "classes", "activity_log", "school_years"]) {
    assert.equal((await as("admin", `SELECT 1 FROM ${table} WHERE school_id IS DISTINCT FROM $1`, [A.id])).length, 0, table);
  }
  assert.deepEqual((await as("admin", "SELECT id FROM schools")).map((r) => r.id), [A.id]);
});

test("the database refuses wrong changes, even if the app let them through", async () => {
  const denied = (who, sql, params) => assert.rejects(as(who, sql, params), /permission denied|row-level security|not allowed|foreign key/, `${who}: ${sql}`);
  for (const who of ["student", "teacher", "admin", "owner"]) {
    for (const table of ["credentials", "sessions", "two_factor", "rate_limits"]) await denied(who, `SELECT * FROM ${table}`);
    await denied(who, "UPDATE users SET role = 'owner', school_id = NULL");
    await denied(who, "DELETE FROM users");
    await denied(who, "UPDATE activity_log SET action = 'x'");
    await denied(who, "DELETE FROM activity_log");
    await denied(who, "INSERT INTO activity_log (school_id, actor_id, actor_name, actor_role, action) VALUES ($1, $2, 'x', 'admin', 'x')", [A.id, A.s2.id]);
    await denied(who, "INSERT INTO users (role, name, sign_in_id) VALUES ('owner', 'x', 'OWN-XXXXX')");
  }
  for (const who of ["student", "teacher"]) {
    assert.equal((await as(who, "UPDATE users SET name = 'x' RETURNING id")).length, 0);
    assert.equal((await as(who, "UPDATE enrolments SET roll_no = 9 RETURNING student_id")).length, 0);
    assert.equal((await as(who, "DELETE FROM teaching RETURNING teacher_id")).length, 0);
    assert.equal((await as(who, "UPDATE schools SET name = 'x' RETURNING id")).length, 0);
    await denied(who, "INSERT INTO teaching (school_id, teacher_id, year_id, section_id, subject) SELECT school_id, $1, id, $2, 'Maths' FROM school_years", [A.t1.id, A.secB]);
    await denied(who, "SELECT set_first_password($1, 'x')", [A.s2.id]);
  }
  await denied("admin", "SELECT set_first_password($1, 'x')", [B.s1.id]);
  await denied("admin", "SELECT set_first_password($1, 'x')", [A.adminCard.id]);
  await denied("admin", "INSERT INTO users (school_id, role, name, sign_in_id) VALUES ($1, 'student', 'x', 'X-1')", [B.id]);
  await denied("admin", "INSERT INTO users (school_id, role, name, sign_in_id) VALUES ($1, 'admin', 'x', 'X-1')", [A.id]);
  assert.equal((await as("admin", "UPDATE users SET name = 'x' WHERE school_id = $1 RETURNING id", [B.id])).length, 0);
  assert.equal((await as("admin", "UPDATE schools SET active = FALSE RETURNING id")).length, 0);
  // Even with full rights a student can't be put into a section of another school
  await assert.rejects(sys("UPDATE enrolments SET section_id = $1 WHERE student_id = $2", [B.secA, A.s1.id]), /foreign key/);
});

test("the app does not start when a table has no privacy rules", async () => {
  await db.asSystem((q) => db.checkProtection(q));
  await assert.rejects(db.asSystem(async (q) => {
    await q("CREATE TABLE forgotten (id INT)");
    await db.checkProtection(q);
  }), /forgotten/);
  await assert.rejects(db.asSystem(async (q) => {
    await q("ALTER ROLE school_app BYPASSRLS");
    await db.checkProtection(q);
  }), /too many rights/);
});

test("a teacher loses access when a student moves or the section is taken away", async () => {
  await call("PATCH", `/api/people/${A.s1.id}`, { as: A.admin, body: { section_id: A.secB, roll_no: 7 } });
  assert.equal((await get(`/api/people/${A.s1.id}`, A.teacher)).status, 404);
  await call("PATCH", `/api/people/${A.s1.id}`, { as: A.admin, body: { section_id: A.secA, roll_no: 1 } });
  await call("PUT", `/api/people/${A.t1.id}/teaching`, { as: A.admin, body: { items: [] } });
  assert.equal((await get(`/api/people/${A.s1.id}`, A.teacher)).status, 404);
  await call("PUT", `/api/people/${A.t1.id}/teaching`, { as: A.admin, body: { items: [{ section_id: A.secA, subject: "Maths" }] } });
  assert.equal((await get(`/api/people/${A.s1.id}`, A.teacher)).status, 200);
});

test("wrong input is refused with a clear answer", async () => {
  const url = `/api/schools/${A.id}`;
  for (const [path, body, status, field] of [
    [`${url}/people`, { role: "student", name: "<script>", section_id: A.secA }, 400, "name"], [`${url}/people`, { role: "student", name: "X", section_id: A.secA, roll_no: 1 }, 409, "roll_no"],
    [`${url}/people`, { role: "student", name: "X" }, 400, "section_id"], [`${url}/sections`, { grade: 8, name: "A" }, 409, "name"], [`${url}/sections`, { grade: 13, name: "A" }, 400, "grade"],
  ]) {
    const r = await post(path, A.admin, body);
    assert.deepEqual([r.status, r.data.field], [status, field]);
  }
  assert.equal((await call("DELETE", `${url}/sections/${A.secA}`, { as: A.admin })).status, 409);
  assert.equal((await get("/api/people/1", A.admin)).status, 404);
  assert.equal((await post("/api/schools", T.owner, { name: "X", code: "AAA", admin_name: "X" })).data.field, "code");
  assert.equal((await get(`${url}/people?role=owner&section=x&search='%22`, A.admin)).status, 200);
});
