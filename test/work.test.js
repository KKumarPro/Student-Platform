"use strict";

// Teachers do the work of their subjects, the school approves it, the owner sees how it goes. And ways to get around that.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, call, get, post, enter, strict } = require("./setup");

const ok = async (request, status = 200) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const put = (path, who, body) => call("PUT", path, { as: who, body });
const patch = (path, who, body) => call("PATCH", path, { as: who, body });
const ofA = (path = "") => `/api/schools/${A.id}${path}`;
const MATHS = { grade: 8, subject: "Maths" };
const C = (name, extra) => ({ id: null, name, topics: [], due: null, left_out: false, ...extra });
const save = (who, items, place = MATHS) => put("/api/my/syllabus", who, { ...place, items });
const step = (who, name, extra) => post("/api/my/syllabus/step", who, { ...MATHS, step: name, ...extra });
const decide = (who, name, extra) => post(ofA("/syllabus/step"), who, { ...MATHS, step: name, ...extra });
const seen = (who = A.teacher) => ok(get(`${who === A.teacher ? "/api/my" : ofA()}/syllabus?grade=8&subject=Maths`, who));
let two;

// This file is about schools that want to approve everything first. The other way is in direct.test.js
test("a teacher proposes chapters, topics and dates, and nothing changes until the school approves", async () => {
  await strict();
  two = await enter(A.t2); // teaches Science in 8 B
  const shared = (await sys("INSERT INTO chapters (grade, subject, name) VALUES (8, 'Maths', 'Shared one') RETURNING id"))[0].id;
  await ok(save(A.teacher, [C("Algebra", { topics: "Terms\n Terms \nFactors", due: "2027-02-01" }), C("Shapes")]));
  for (const items of [[C("")], [C("Same"), C("same")], [C("x", { due: "2027-02-31" })], [C("shared ONE")], "x"]) await ok(save(A.teacher, items), 400);
  await ok(save(A.teacher, [C("x", { id: 999999 })]), 409);
  const before = await seen();
  assert.deepEqual([before.chapters.map((h) => h.name), before.draft.state, before.draft.items.map((x) => x.name), before.draft.items[1].topics], [["Shared one"], "draft", ["Shared one", "Algebra", "Shapes"], ["Terms", "Factors"]]);

  // Only the teachers of the subject, only their school, and never the decision
  for (const [who, status] of [[two, 404], [B.teacher, 200], [A.student, 404], [A.admin, 404]]) await ok(save(who, [C("Foreign")]), status);
  assert.equal((await sys("SELECT 1 FROM syllabus_drafts WHERE school_id = $1", [A.id])).length, 1);
  await ok(step(two, "send"), 404);
  await ok(step(A.teacher, "approve"), 409);
  await ok(decide(A.teacher, "approve"), 404);
  await ok(decide(B.admin, "approve"), 404);
  await ok(decide(A.admin, "approve", { changed_at: before.draft.changed_at }), 409); // not sent yet
  await ok(step(A.teacher, "send"));
  await ok(save(A.teacher, [C("Late change")]), 409);
  assert.deepEqual((await ok(get(ofA("/approvals"), A.admin))).syllabus.map((d) => [d.grade, d.subject, d.author_name]), [[8, "Maths", "Teacher One"]]);
  assert.equal((await ok(get(ofA(), A.admin))).waiting.syllabus, 1);

  // Sent back, corrected, approved: exactly what was read
  await ok(decide(A.admin, "return", { changed_at: (await seen(A.admin)).draft.changed_at }), 400); // needs a reason
  await ok(decide(A.admin, "return", { changed_at: (await seen(A.admin)).draft.changed_at, reason: "Add dates" }));
  assert.deepEqual([(await seen()).draft.state, (await seen()).draft.reason], ["returned", "Add dates"]);
  await ok(step(A.teacher, "send"));
  const old = (await seen(A.admin)).draft.changed_at;
  await ok(step(A.teacher, "take_back"));
  await ok(save(A.teacher, [C("Algebra", { topics: ["Terms"], due: "2027-02-01" }), C("Shapes", { due: "2027-03-01" }), { id: shared, name: "Hacked", left_out: true }]));
  await ok(step(A.teacher, "send"));
  await ok(decide(A.admin, "approve", { changed_at: old }), 409);
  // A chapter the admin adds meanwhile stays
  await ok(post(ofA("/chapters"), A.admin, { ...MATHS, names: "From the admin" }), 201);
  await ok(decide(A.admin, "approve", { changed_at: (await seen(A.admin)).draft.changed_at }));
  const after = await seen();
  assert.deepEqual([after.draft, after.chapters.map((h) => [h.name, h.due, h.left_out]).sort()], [null, [["Algebra", "2027-02-01", false], ["From the admin", null, false], ["Shapes", "2027-03-01", false], ["Shared one", null, true]]]);
  await ok(save(A.teacher, after.chapters.map((h) => ({ ...h }))));
  await ok(step(A.teacher, "send"), 400); // nothing is different
  await ok(step(A.teacher, "discard"));

  // Removing and renaming go the same way, and a used chapter can't go
  const [algebra, shapes] = ["Algebra", "Shapes"].map((n) => after.chapters.find((h) => h.name === n));
  const q = { chapter_id: algebra.id, text: "1 + 1?", options: ["1", "2", "3", "4"], answer: 1, explanation: "Count." };
  await ok(post("/api/my/questions", A.teacher, q), 201);
  const propose = async (items) => { await ok(save(A.teacher, items)); await ok(step(A.teacher, "send")); return decide(A.admin, "approve", { changed_at: (await seen(A.admin)).draft.changed_at }); };
  await ok(propose([{ ...algebra, removed: true }]), 409);
  assert.ok((await seen()).chapters.some((h) => h.id === algebra.id));
  await ok(step(A.teacher, "take_back"));
  await ok(propose([{ ...algebra, name: "Algebra 1" }, { ...shapes, removed: true }]));
  assert.deepEqual((await seen()).chapters.map((h) => h.name).sort(), ["Algebra 1", "From the admin", "Shared one"]);
  // Two can swap their names
  const now = (await seen()).chapters, [x, y] = ["Algebra 1", "From the admin"].map((n) => now.find((h) => h.name === n));
  await ok(propose([{ ...x, name: y.name }, { ...y, name: x.name }]));
  assert.equal((await seen()).chapters.find((h) => h.id === x.id).name, "From the admin");
  await ok(propose([{ ...x }, { ...y }]));
  assert.deepEqual((await ok(get("/api/my/chapters-list", A.student))).find((h) => h.name === "Algebra 1").topics, ["Terms"]);
});

test("a test reaches students only through the school, and only as it was read", async () => {
  const at = (m) => new Date(Date.now() + m * 60e3).toISOString();
  const details = { title: "Unit 1", subject: "Maths", sets: 1, minutes: 30, wrong_marks: 0, opens_at: at(-1), closes_at: at(90), sections: [A.secA] };
  const { id } = await ok(post("/api/my/tests", A.teacher, details), 201);
  const path = `/api/tests/${id}`, Q = { text: "2 + 2?", options: ["3", "4", "5", "6"], answer: 1, marks: 1 };
  await ok(post(`${path}/questions`, A.teacher, Q), 201);
  await ok(post(`${path}/publish`, A.teacher, {}), 403);
  await assert.rejects(as("teacher", "UPDATE tests SET published_at = NOW() WHERE id = $1", [id]), /only the school publishes/);
  await ok(post(`${path}/send`, A.teacher));
  await ok(post(`${path}/publish`, A.teacher, {}), 403);
  await ok(post(`${path}/send-back`, A.teacher, { reason: "x" }), 403);
  await ok(get(`/api/my/tests/${id}`, A.student), 404);
  for (const [method, p, body] of [["POST", "/questions", Q], ["PATCH", "", details], ["DELETE", ""], ["GET", "/bank"]]) await ok(call(method, path + p, { as: A.teacher, body }), 409);
  assert.deepEqual((await ok(get(ofA("/approvals"), A.admin))).tests.map((t) => [t.id, t.questions, t.sections]), [[id, 1, ["8 A"]]]);
  for (const who of [A.teacher, A.student, B.admin]) await ok(get(ofA("/approvals"), who), 404);
  const read = async () => (await ok(get(path, A.admin))).test;
  const old = (await read()).sent_at;
  await ok(post(`${path}/publish`, B.admin, { sent_at: old }), 404);
  await ok(post(`${path}/publish`, A.admin, {}), 409);
  await ok(post(`${path}/send-back`, A.admin, { sent_at: old, reason: "Too short" }));
  assert.deepEqual([(await read()).state, (await read()).reason], ["draft", "Too short"]);
  await ok(post(`${path}/questions`, A.teacher, { ...Q, text: "3 + 3?" }), 201);
  await ok(post(`${path}/publish`, A.admin, { sent_at: old }), 409);
  await ok(post(`${path}/send`, A.teacher));
  await ok(post(`${path}/publish`, A.admin, { sent_at: old }), 409);
  await ok(post(`${path}/publish`, A.admin, { sent_at: (await read()).sent_at }));
  assert.equal((await ok(get(`/api/my/tests/${id}`, A.student))).test.step, "open");
  // Taken back, it needs a new approval
  await ok(post(`${path}/unpublish`, A.teacher));
  await ok(get(`/api/my/tests/${id}`, A.student), 404);
  await ok(post(`${path}/publish`, A.teacher, {}), 403);
  // The school may do it all alone
  await ok(post(`${path}/publish`, A.admin));
});

test("a teacher corrects an own question in use, and it needs a new approval", async () => {
  const [{ id }] = await sys("SELECT id FROM questions WHERE text = '1 + 1?'");
  const move = (who, name, ids = [id]) => post("/api/questions/move", who, { step: name, ids });
  await ok(move(A.teacher, "rework"), 404); // not approved yet
  await ok(move(A.teacher, "send"));
  await ok(move(A.admin, "approve"));
  const foreign = (await sys("SELECT id FROM questions WHERE school_id IS NULL LIMIT 1"))[0].id;
  for (const [who, ids] of [[two, [id]], [B.teacher, [id]], [A.student, [id]], [A.admin, [id]], [A.teacher, [id, foreign]], [A.teacher, [foreign]]]) await ok(move(who, "rework", ids), 404);
  await ok(move(A.teacher, "rework"));
  assert.equal((await as("student", "SELECT 1 FROM questions WHERE id = $1", [id])).length, 0);
  await ok(patch(`/api/questions/${id}`, A.teacher, { chapter_id: (await sys("SELECT chapter_id FROM questions WHERE id = $1", [id]))[0].chapter_id, text: "1 + 1 = ?", options: ["1", "2", "3", "4"], answer: 1, explanation: "Count." }));
  assert.equal((await sys("SELECT state FROM questions WHERE id = $1", [id]))[0].state, "draft");
});

test("the numbers of a teacher are right, and seen by the teacher, the school and the owner only", async () => {
  // Maths questions in 8 A: 12 answers now with 9 right, 10 before with 5 right. Another subject and another section don't count
  const add = (student, subject, n, right, ago) => sys(`INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct)
    SELECT $1, $2, x.id, today() - $6::int, 0, ROW_NUMBER() OVER (ORDER BY x.id) <= $5 FROM (SELECT q.id FROM questions q JOIN lessons l ON l.slug = q.lesson WHERE l.subject = $3 ORDER BY q.id LIMIT $4) x`, [A.id, student, subject, n, right, ago]);
  await add(A.s1.id, "Maths", 12, 9, 2);
  await add(A.s2.id, "Maths", 10, 5, 30);
  await add(A.s1.id, "Science", 12, 0, 3);
  await add(A.s3.id, "Maths", 12, 0, 2);
  const [one, other] = await ok(get(ofA("/teachers"), A.admin));
  assert.deepEqual([one.name, one.practice, one.results, one.done, one.classes.length], ["Teacher One", { now: 75, change: 25 }, { now: null, change: null }, 0, 1]);
  assert.deepEqual([other.name, other.practice.now], ["Teacher Two", null]);
  // A paper exam: 8 of 10, once approved
  const [{ id: exam }] = await sys(`INSERT INTO exams (school_id, year_id, class_id, subject, kind, title, out_of, held_on, whole_class, author_name)
    SELECT $1, y.id, c.id, 'Maths', 'test', 'Paper', 10, today(), FALSE, 'x' FROM school_years y, classes c WHERE y.school_id = $1 AND c.school_id = $1 RETURNING id`, [A.id]);
  await sys("INSERT INTO exam_sheets (school_id, exam_id, section_id, state) VALUES ($1, $2, $3, 'sent')", [A.id, exam, A.secA]);
  await sys("INSERT INTO exam_marks (school_id, exam_id, section_id, student_id, marks) VALUES ($1, $2, $3, $4, 8)", [A.id, exam, A.secA, A.s1.id]);
  assert.equal((await ok(get(ofA("/teachers"), A.admin)))[0].results.now, null);
  assert.equal((await ok(get(ofA("/approvals"), A.admin))).marks.length, 1);
  await sys("UPDATE exam_sheets SET state = 'approved' WHERE exam_id = $1", [exam]);
  const full = (await ok(get(ofA("/teachers"), A.admin)))[0];
  assert.equal(full.results.now, 80);
  assert.deepEqual(await ok(get("/api/my/work", A.teacher)), full); // the same numbers, nothing hidden
  assert.equal((await ok(get("/api/my/work", two))).name, "Teacher Two");
  for (const who of [A.teacher, A.student, B.admin]) await ok(get(ofA("/teachers"), who), 404);
  for (const who of [A.admin, A.teacher, A.student]) await ok(get("/api/growth", who), 404);
  await ok(get("/api/my/work", A.student), 404);

  const [a, b] = await ok(get("/api/growth", T.owner));
  assert.deepEqual([a.practising, a.practising_change, a.results.now, a.practice, a.students], [2, 1, 80, { now: 25, change: -25 }, 3]);
  assert.deepEqual([b.practising, b.results.now], [0, null]);
});

test("in the database a teacher writes only proposals of own classes", async () => {
  const year = async (school) => (await sys("SELECT id FROM school_years WHERE school_id = $1 AND is_current", [school]))[0].id;
  const insert = async (grade, subject, school = A.id) => as("teacher", "INSERT INTO syllabus_drafts (school_id, year_id, grade, subject, items, author_id, author_name) VALUES ($1, $5, $2, $3, '[]', $4, 'x')", [school, grade, subject, A.t1.id, await year(school)]);
  await insert(8, "Maths");
  for (const [grade, subject, school] of [[8, "Science"], [9, "Maths"], [8, "Maths", B.id]]) await assert.rejects(insert(grade, subject, school), /row-level security/);
  await assert.rejects(as("student", "INSERT INTO syllabus_drafts (school_id, year_id, grade, subject, items, author_name) VALUES ($1, $2, 8, 'Maths', '[]', 'x')", [A.id, await year(A.id)]), /row-level security/);
  assert.equal((await as("student", "SELECT 1 FROM syllabus_drafts")).length, 0);
  await assert.rejects(as("teacher", "INSERT INTO chapters (school_id, grade, subject, name) VALUES ($1, 8, 'Maths', 'x')", [A.id]), /row-level security/);
});
