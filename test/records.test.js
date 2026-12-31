"use strict";

// Attendance, homework, marks with approval, class rank and report, and every way to reach what isn't yours.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, call, get, post, enter } = require("./setup");

const ok = async (request, status = 200) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const refused = async (request, status, words) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); if (words) assert.match(r.data.error, words); };
const put = (path, who, body) => call("PUT", path, { as: who, body });
const patch = (path, who, body) => call("PATCH", path, { as: who, body });
const del = (path, who) => call("DELETE", path, { as: who });
const day = (shift = 0) => new Date(Date.now() + 5.5 * 36e5 + shift * 864e5).toISOString().slice(0, 10); // an Indian day
const take = (section, who, statuses, when = day()) => put(`/api/sections/${section}/register`, who, { day: when, items: Object.entries(statuses).map(([id, status]) => ({ id, status })) });

let second, third, teacher2;
const exam = {};
test("the others sign in", async () => { [second, third, teacher2] = [await enter(A.s2), await enter(A.s3), await enter(A.t2)]; });

test("attendance: a teacher takes their own sections, for the last 7 days only", async () => {
  await ok(take(A.secA, A.teacher, { [A.s1.id]: "present", [A.s2.id]: "absent" }));
  const now = await ok(get(`/api/sections/${A.secA}/register`, A.teacher));
  assert.deepEqual([now.day, now.taken.taken_by, now.students.map((s) => [s.status, s.percent])], [day(), "Teacher One", [["present", 100], ["absent", 0]]]);
  await refused(take(A.secA, A.teacher, { [A.s1.id]: "present" }), 409, /have changed/);
  await refused(take(A.secA, A.teacher, { [A.s1.id]: "present", [A.s2.id]: "asleep" }), 400);
  await refused(take(A.secA, A.teacher, { [A.s1.id]: "present", [A.s2.id]: "present" }, day(1)), 409, /last 7 days/);
  await refused(take(A.secA, A.teacher, { [A.s1.id]: "present", [A.s2.id]: "present" }, day(-7)), 409, /last 7 days/);
  await refused(take(A.secA, A.teacher, { [A.s1.id]: "present", [A.s2.id]: "present" }, "2026-02-31"), 400);
  await ok(take(A.secA, A.admin, { [A.s1.id]: "present", [A.s2.id]: "present" }, day(-7)));
  await refused(take(A.secA, A.admin, { [A.s1.id]: "present", [A.s2.id]: "present" }, day(-60)), 409);
  await refused(del(`/api/sections/${A.secA}/register?day=${day(-7)}`, A.teacher), 409);
  await ok(del(`/api/sections/${A.secA}/register?day=${day(-7)}`, A.admin));
  await refused(del(`/api/sections/${A.secA}/register?day=${day(-7)}`, A.admin), 404);
  for (const [who, section] of [[teacher2, A.secA], [A.teacher, A.secB], [A.student, A.secA], [B.admin, A.secA], [B.teacher, A.secA]]) {
    await refused(get(`/api/sections/${section}/register`, who), 404);
    await refused(take(section, who, { [A.s1.id]: "present", [A.s2.id]: "present" }), 404);
    await refused(del(`/api/sections/${section}/register?day=${day()}`, who), 404);
  }
  const list = (await ok(get("/api/my/attendance", A.teacher))).sections;
  assert.deepEqual(list.map((s) => [s.id, s.taken_by, s.away]), [[A.secA, "Teacher One", 1]]);
  assert.equal((await ok(get(`/api/schools/${A.id}/attendance`, A.admin))).sections.length, 2);
  await refused(get(`/api/schools/${A.id}/attendance`, B.admin), 404);
  await ok(take(A.secB, A.admin, { [A.s3.id]: "present" }));
});

test("homework: given and checked by who teaches it, and read by the section", async () => {
  const work = (extra) => ({ title: "Exercise 4.2", details: "Questions 1 to 5", subject: "Maths", due: day(), sections: [A.secA], ...extra });
  for (const extra of [{ title: "" }, { due: day(-1) }, { due: "x" }, { subject: "Science" }, { sections: [] }, { sections: [A.secB] }, { sections: [B.secA] }]) await refused(post("/api/my/homework-list", A.teacher, work(extra)), 400);
  await refused(post("/api/my/homework-list", A.student, work()), 404);
  await ok(post("/api/my/homework-list", A.teacher, work()), 201);
  const [{ id }] = await ok(get("/api/my/homework-list", A.teacher));
  assert.deepEqual((await ok(get("/api/my/homework", A.student))).map((h) => [h.title, h.checked, h.status]), [["Exercise 4.2", false, null]]);
  assert.deepEqual(await ok(get("/api/my/homework", third)), []); // another section
  assert.deepEqual(await ok(get("/api/my/homework-list", teacher2)), []);
  const items = [{ id: A.s1.id, status: "done" }, { id: A.s2.id, status: "part" }];
  for (const who of [teacher2, B.admin, A.student]) {
    await refused(get(`/api/homework/${id}`, who), 404);
    await refused(put(`/api/homework/${id}/checked`, who, { items }), 404);
    await refused(patch(`/api/homework/${id}`, who, work()), 404);
    await refused(del(`/api/homework/${id}`, who), 404);
  }
  await refused(put(`/api/homework/${id}/checked`, A.teacher, { items: [{ id: A.s1.id, status: "done" }] }), 409);
  await refused(put(`/api/homework/${id}/checked`, A.teacher, { items: [{ id: A.s1.id, status: "done" }, { id: A.s2.id, status: "x" }] }), 400);
  await ok(patch(`/api/homework/${id}`, A.teacher, work({ title: "Exercise 4.3" })));
  await ok(put(`/api/homework/${id}/checked`, A.teacher, { items }));
  assert.deepEqual((await ok(get("/api/my/homework", second))).map((h) => [h.title, h.checked, h.status]), [["Exercise 4.3", true, "part"]]);
  await ok(post("/api/my/homework-list", A.teacher, work({ title: "Wrong one" })), 201);
  const extra = (await ok(get("/api/my/homework-list", A.teacher))).find((h) => h.title === "Wrong one");
  await ok(del(`/api/homework/${extra.id}`, A.teacher));
});

test("marks: entered by the teacher, approved by the school, and only then seen by the student", async () => {
  const body = (extra) => ({ kind: "half", subject: "Maths", grade: 8, out_of: 50, held_on: day(-3), ...extra });
  for (const extra of [{ kind: "x" }, { kind: "test" }, { subject: "Science" }, { out_of: 4 }, { grade: 9 }, { held_on: "2020-01-01" }, { kind: "test", title: "T", sections: [A.secB] }]) await refused(post("/api/my/marks", A.teacher, body(extra)), 400);
  exam.half = (await ok(post("/api/my/marks", A.teacher, body({ sections: [A.secA] })), 201)).id; // an exam is always for the whole class
  await refused(post("/api/my/marks", A.teacher, body()), 409, /already has/);
  const url = `/api/marks/${exam.half}`, a = `${url}/${A.secA}`, b = `${url}/${A.secB}`;
  const enterMarks = (path, who, marks) => put(path, who, { items: Object.entries(marks).map(([id, value]) => ({ id, value })) });
  assert.deepEqual((await ok(get("/api/my/marks", A.teacher)))[0].sheets.map((s) => s.id), [A.secA]); // the other section is another teacher's
  assert.equal((await ok(get(`/api/schools/${A.id}/marks`, A.admin)))[0].sheets.length, 2);
  for (const who of [teacher2, A.student, B.admin]) {
    await refused(get(a, who), 404);
    await refused(enterMarks(a, who, { [A.s1.id]: 50 }), 404);
    await refused(post(a, who, { to: "sent" }), 404);
    await refused(del(url, who), 404);
  }
  await refused(get(b, A.teacher), 404);
  for (const value of ["51", "-1", "4.3", "x", "1e1"]) await refused(enterMarks(a, A.teacher, { [A.s1.id]: value }), 400, /First Student/);
  await refused(enterMarks(a, A.teacher, { [A.s3.id]: "5" }), 409);
  await ok(enterMarks(a, A.teacher, { [A.s1.id]: "39.5", [A.s2.id]: "" }));
  await refused(post(a, A.teacher, { to: "sent" }), 400, /1 student has no marks/);
  await ok(enterMarks(a, A.teacher, { [A.s2.id]: "a" }));
  await refused(post(a, A.admin, { to: "approved" }), 409); // not sent yet
  await ok(post(a, A.teacher, { to: "sent" }));
  await refused(enterMarks(a, A.teacher, { [A.s1.id]: "50" }), 409, /wait for approval/);
  await refused(del(url, A.teacher), 409);
  for (const to of ["approved", "returned"]) await refused(post(a, A.teacher, { to, reason: "x" }), 404);
  assert.equal((await ok(get(`/api/schools/${A.id}`, A.admin))).waiting.marks, 1);
  assert.deepEqual((await ok(get("/api/my/report", A.student))).subjects.find((s) => s.subject === "Maths").marks, []);
  await refused(post(a, A.admin, { to: "returned" }), 400, /Reason/);
  await ok(post(a, A.admin, { to: "returned", reason: "Check roll 1" }));
  assert.equal((await ok(get(a, A.teacher))).sheet.reason, "Check roll 1");
  await ok(enterMarks(a, A.teacher, { [A.s1.id]: "40" }));
  assert.ok((await ok(get(`/api/schools/${A.id}/activity`, A.admin))).some((l) => l.action === "Changed a mark" && /39.5 to 40/.test(l.target)));
  await ok(post(a, A.teacher, { to: "sent" }));
  await ok(post(a, A.admin, { to: "approved" }));
  await refused(enterMarks(a, A.teacher, { [A.s1.id]: "50" }), 409, /are approved/);
  await refused(post(a, A.teacher, { to: "draft" }), 409);
  const maths = (await ok(get("/api/my/report", A.student))).subjects.find((s) => s.subject === "Maths");
  assert.deepEqual([maths.half, maths.homework, maths.marks.map((m) => [m.got, m.out_of])], [80, 100, [[40, 50]]]);
  assert.equal((await as("student", "SELECT 1 FROM exam_marks")).length, 1);

  // The rank waits for the other section
  assert.equal((await ok(get("/api/my/rank", A.student))).me.parts.half, null);
  await ok(enterMarks(b, A.admin, { [A.s3.id]: "25" }));
  await ok(post(b, A.admin, { to: "sent" }));
  await ok(post(b, A.admin, { to: "approved" }));
  assert.equal((await ok(get("/api/my/rank", A.student))).me.parts.half, 80);

  const own = (await ok(post("/api/my/marks", A.teacher, body({ kind: "test", title: "Only 8 A", sections: [A.secA] })), 201)).id;
  await ok(enterMarks(`/api/marks/${own}/${A.secA}`, A.teacher, { [A.s1.id]: "0", [A.s2.id]: "50" }));
  await ok(post(`/api/marks/${own}/${A.secA}`, A.teacher, { to: "sent" }));
  await ok(post(`/api/marks/${own}/${A.secA}`, A.teacher, { to: "draft" })); // taken back
  await ok(post(`/api/marks/${own}/${A.secA}`, A.teacher, { to: "sent" }));
  await ok(post(`/api/marks/${own}/${A.secA}`, A.admin, { to: "approved" }));
  assert.equal((await ok(get("/api/my/rank", A.student))).me.parts.tests, null); // not the whole class, so it doesn't count
  const extra = (await ok(post("/api/my/marks", A.teacher, body({ kind: "test", title: "Mistake" })), 201)).id;
  await ok(put(`/api/marks/${extra}/${A.secB}`, A.admin, { items: [{ id: A.s3.id, value: "5" }] }));
  await refused(del(`/api/marks/${extra}`, A.teacher), 409, /another teacher/);
  await ok(del(`/api/marks/${extra}`, A.admin));
});

test("the rank is counted as agreed, over all sections, and shows students no ids", async () => {
  const cls = (await ok(get("/api/my/classes", A.teacher)))[0].id;
  const all = await ok(get(`/api/classes/${cls}/rank`, A.teacher));
  // Attendance 10, homework 15, half-yearly 20: (1000 + 1500 + 1600) / 45, (1000 + 1000) / 30 without homework, (0 + 750 + 0) / 45
  assert.deepEqual(all.list.map((r) => [r.place, r.name, r.section, r.score]), [[1, "First Student", "8 A", 91.1], [2, "Third Student", "8 B", 66.7], [3, "Second Student", "8 A", 16.7]]);
  const mine = await ok(get("/api/my/rank", second));
  assert.deepEqual([mine.total, mine.me.place, mine.me.next_score, mine.top.map((r) => r.name)], [3, 3, 66.7, ["First Student", "Third Student", "Second Student"]]);
  assert.deepEqual(mine.top[0].parts, { attendance: 100, homework: 100, tests: null, half: 80, annual: null, practice: null });
  assert.ok(!JSON.stringify(mine).includes(A.s1.id) && !JSON.stringify(mine).includes(A.s3.id));
  assert.deepEqual(new Set((await as("student", "SELECT student_id FROM class_rank($1)", [cls])).map((r) => r.student_id)), new Set([A.s1.id, null]));
  const [other] = await sys("SELECT id FROM classes WHERE school_id = $1", [B.id]);
  for (const who of ["student", "teacher", "admin"]) assert.deepEqual(await as(who, "SELECT * FROM class_rank($1)", [other.id]), []);
  for (const who of [A.admin, A.teacher]) await refused(get(`/api/classes/${other.id}/rank`, who), 404);
  await refused(get(`/api/classes/${cls}/rank`, A.student), 404);
  await ok(get(`/api/classes/${cls}/rank`, T.owner));

  const weights = { attendance: 100, homework: 0, tests: 0, half: 0, annual: 0, practice: 0 };
  await refused(put(`/api/schools/${A.id}/weights`, A.admin, { ...weights, half: 5 }), 400, /must be 100/);
  for (const who of [A.teacher, A.student, B.admin]) await refused(put(`/api/schools/${A.id}/weights`, who, weights), 404);
  await ok(put(`/api/schools/${A.id}/weights`, A.admin, weights));
  assert.deepEqual((await ok(get(`/api/classes/${cls}/rank`, A.admin))).list.map((r) => [r.place, r.score]), [[1, 100], [1, 100], [3, 0]]); // equal scores share a place
  await ok(put(`/api/schools/${A.id}/weights`, A.admin, { attendance: 10, homework: 15, tests: 20, half: 20, annual: 25, practice: 10 }));
});

test("a released test counts when the whole class had it, and a missed one is 0", async () => {
  const at = (minutes) => new Date(Date.now() + minutes * 60e3).toISOString();
  const make = async (sections) => {
    const { id } = await ok(post(`/api/schools/${A.id}/tests`, A.admin, { title: "Online", subject: "Maths", sections, sets: 1, minutes: 5, wrong_marks: 0, opens_at: at(-1), closes_at: at(20) }), 201);
    await ok(post(`/api/tests/${id}/questions`, A.admin, { text: "1 + 1?", options: ["1", "2", "3", "4"], answer: 1, marks: 4 }), 201);
    await ok(post(`/api/tests/${id}/publish`, A.admin));
    await ok(post(`/api/my/tests/${id}/start`, A.student));
    const [question] = (await ok(get(`/api/my/tests/${id}`, A.student))).questions;
    await ok(put(`/api/my/tests/${id}/answers`, A.student, { items: [{ id: question.id, choice: 1, flagged: false }] }));
    await ok(post(`/api/tests/${id}/close`, A.admin));
    return id;
  };
  const part = async (who) => (await ok(get("/api/my/rank", who))).me.parts.tests;
  await ok(post(`/api/tests/${await make([A.secA])}/release`, A.admin));
  assert.equal(await part(A.student), null);
  const whole = await make([A.secA, A.secB]);
  assert.equal(await part(A.student), null); // not released
  await ok(post(`/api/tests/${whole}/release`, A.admin));
  assert.deepEqual([await part(A.student), await part(third)], [100, 0]);
  const online = (await ok(get("/api/my/report", third))).subjects.find((s) => s.subject === "Maths").marks.find((m) => m.title === "Online");
  assert.deepEqual([online.got, online.out_of], [null, 4]);
  // Someone who came into the class later has not missed it
  await sys("UPDATE enrolments SET joined_at = NOW() + INTERVAL '1 hour' WHERE student_id = $1", [A.s3.id]);
  assert.equal(await part(third), null);
  await sys("UPDATE enrolments SET joined_at = NULL WHERE student_id = $1", [A.s3.id]);
});

test("a report opens for the student, their teachers in their own subjects, and the school", async () => {
  await ok(call("PUT", `/api/people/${A.t2.id}/teaching`, { as: A.admin, body: { items: [{ section_id: A.secA, subject: "Science" }, { section_id: A.secB, subject: "Science" }] } }));
  const subjects = async (who) => (await ok(get(`/api/people/${A.s1.id}`, who))).report.subjects.map((s) => s.subject);
  assert.deepEqual([await subjects(A.teacher), await subjects(A.admin), await subjects(teacher2)], [["Maths"], ["Maths"], []]);
  const { report } = await ok(get(`/api/people/${A.s1.id}`, teacher2));
  assert.deepEqual([report.place, report.attendance.length], [1, 1]);
  for (const who of [second, third, B.admin, B.teacher]) await refused(get(`/api/people/${A.s1.id}`, who), 404);
  for (const who of [A.teacher, A.admin]) await refused(get("/api/my/report", who), 404);
});

test("the top 10 stays the top 10, also with equal scores", async () => {
  const [year] = await sys("SELECT id FROM school_years WHERE school_id = $1 AND is_current", [B.id]);
  const made = await sys("INSERT INTO users (school_id, role, name, sign_in_id) SELECT $1, 'student', 'Pupil ' || g, 'BBB-P' || g FROM GENERATE_SERIES(1, 14) g RETURNING id, name", [B.id]);
  await sys("INSERT INTO enrolments (school_id, student_id, year_id, section_id) SELECT $1, UNNEST($2::uuid[]), $3, $4", [B.id, made.map((m) => m.id), year.id, B.secB]);
  const { id } = await ok(post(`/api/schools/${B.id}/marks`, B.admin, { kind: "annual", subject: "Hindi", grade: 8, out_of: 100, held_on: day() }), 201);
  const fill = async (section, value) => {
    const { students } = await ok(get(`/api/marks/${id}/${section}`, B.admin));
    await ok(put(`/api/marks/${id}/${section}`, B.admin, { items: students.map((s) => ({ id: s.id, value: value(s) })) }));
    for (const to of ["sent", "approved"]) await ok(post(`/api/marks/${id}/${section}`, B.admin, { to }));
  };
  // Pupils 1 to 8: 99 to 92. Then 9 to 14 all have 50, which would be places 9 to 14. Second Student has nothing special
  await fill(B.secB, (s) => { const n = Number(s.name.match(/^Pupil (\d+)/)?.[1]); return n ? (n <= 8 ? 100 - n : 50) : 10; });
  await fill(B.secA, () => 20);
  const mine = await ok(get("/api/my/rank", B.student));
  assert.deepEqual([mine.top.length, mine.top.at(-1).name, mine.me.place, mine.total], [8, "Pupil 8", 15, 17]);
  assert.equal(mine.me.top_score, 92);
  await sys("UPDATE users SET active = FALSE WHERE id = $1", [made[0].id]); // a paused student leaves the rank
  assert.equal((await ok(get("/api/my/rank", B.student))).total, 16);
});

test("the database refuses to show or change records past the rules", async () => {
  const none = async (who, sql, params) => assert.equal((await as(who, sql, params)).length, 0, `${who}: ${sql}`);
  const denied = (who, sql, params) => assert.rejects(as(who, sql, params), /permission denied|row-level security/, `${who}: ${sql}`);
  for (const table of ["attendance", "homework_marks", "exam_marks"]) {
    await none("student", `SELECT 1 FROM ${table} WHERE student_id <> $1`, [A.s1.id]);
    for (const who of ["student", "teacher", "admin", "owner"]) { await denied(who, `DELETE FROM ${table}`); await denied(who, `UPDATE ${table} SET school_id = school_id`); }
  }
  for (const table of ["registers", "attendance", "homework", "homework_marks", "exams", "exam_sheets", "exam_marks", "rank_weights"]) for (const who of ["student", "teacher", "admin"]) await none(who, `SELECT 1 FROM ${table} WHERE school_id <> $1`, [A.id]);
  await none("student", "SELECT 1 FROM registers");
  await none("student", "SELECT 1 FROM exam_sheets");
  await none("teacher", "SELECT 1 FROM exam_sheets WHERE section_id <> $1", [A.secA]);
  await none("teacher", "SELECT 1 FROM practice_answers p WHERE p.student_id = $1", [A.s3.id]);
  for (const who of ["student", "teacher", "admin", "owner"]) for (const sql of ["SELECT * FROM class_scores(NULL)", "SELECT weights_of(NULL)", "SELECT covers_class('{}')", "UPDATE tests SET whole_class = TRUE", "UPDATE enrolments SET joined_at = NULL", "UPDATE exam_sheets SET state = 'approved'", "UPDATE exams SET whole_class = TRUE"]) await denied(who, sql);
  const items = JSON.stringify([{ id: A.s1.id, status: "present", marks: 50 }]);
  for (const [sql, ...params] of [["SELECT save_register($1, today(), $2) AS r", A.secA, items], ["SELECT remove_register($1, today()) AS r", A.secA], ["SELECT save_marks($1, $2, $3) AS r", exam.half, A.secA, items], ["SELECT move_sheet($1, $2, 'returned', 'x') AS r", exam.half, A.secA],
    ["SELECT remove_exam($1) AS r", exam.half], ["SELECT check_homework(id, $1) AS r FROM homework LIMIT 1", items], ["SELECT add_exam(id, 'Maths', 'test', 'x', 10, today(), NULL) AS r FROM classes LIMIT 1"]]) assert.equal((await as("student", sql, params))[0].r, null, sql);
  assert.equal((await as("teacher", "SELECT move_sheet($1, $2, 'returned', 'x') AS r", [exam.half, A.secA]))[0].r, null);
  assert.equal((await as("teacher", "SELECT save_marks($1, $2, $3) AS r", [exam.half, A.secA, items]))[0].r, false);
  await denied("teacher", "UPDATE homework SET checked_at = NULL");
  await denied("teacher", "INSERT INTO homework (school_id, year_id, section_id, subject, title, due, author_id, author_name) SELECT school_id, id, $1, 'Science', 'x', today(), $2, 'x' FROM school_years", [A.secA, A.t1.id]);
  await denied("teacher", "INSERT INTO rank_weights (school_id, weights) VALUES ($1, '{0,0,0,0,0,100}')", [A.id]);
  await none("teacher", "UPDATE rank_weights SET weights = '{0,0,0,0,0,100}' RETURNING 1");
});

test("what a teacher recorded last year is closed to the section's new teacher, and a used year stays", async () => {
  const [old] = await sys("INSERT INTO school_years (school_id, name) VALUES ($1, '2001-02') RETURNING id", [A.id]);
  await sys("INSERT INTO homework (school_id, year_id, section_id, subject, title, due, author_name) VALUES ($1, $2, $3, 'Maths', 'Old', '2001-05-05', 'x')", [A.id, old.id, A.secA]);
  await sys("INSERT INTO registers (school_id, year_id, section_id, day, taken_by) VALUES ($1, $2, $3, '2001-05-05', 'x')", [A.id, old.id, A.secA]);
  assert.equal((await as("teacher", "SELECT 1 FROM homework WHERE title = 'Old'")).length, 0);
  assert.equal((await as("student", "SELECT 1 FROM homework WHERE title = 'Old'")).length, 0);
  assert.equal((await as("teacher", "SELECT 1 FROM registers WHERE day = '2001-05-05'")).length, 0);
  await assert.rejects(sys("DELETE FROM school_years WHERE id = $1", [old.id]), /violates/);
});
