"use strict";

// Teachers put their work into use themselves, and the school looks at it afterwards. And ways to get around that.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, call, get, post, enter } = require("./setup");

const ok = async (request, status = 200) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const put = (path, who, body) => call("PUT", path, { as: who, body });
const patch = (path, who, body) => call("PATCH", path, { as: who, body });
const ofA = (path = "") => `/api/schools/${A.id}${path}`;
const at = (m) => new Date(Date.now() + m * 60e3).toISOString();
const MATHS = { grade: 8, subject: "Maths" };
const C = (name, extra) => ({ id: null, name, topics: [], due: null, left_out: false, ...extra });
const review = () => ok(get(ofA("/approvals"), A.admin));
const needs = (approvals, who = A.admin) => put(ofA("/approvals"), who, { approvals });
const checked = (kind, ids, who = A.admin) => post(ofA("/checked"), who, { kind, ids });
const V = {};

test("syllabus: a teacher publishes it, and the school sees what changed", async () => {
  V.two = await enter(A.t2);
  const save = (items) => put("/api/my/syllabus", A.teacher, { ...MATHS, items }), step = (name, who = A.teacher) => post("/api/my/syllabus/step", who, { ...MATHS, step: name });
  const open = async (who = A.teacher) => ok(get(`${who === A.teacher ? "/api/my" : ofA()}/syllabus?grade=8&subject=Maths`, who));
  await ok(save([C("Algebra", { topics: ["Terms"], due: "2027-02-01" }), C("Shapes")]));
  await ok(step("publish", V.two), 404);
  await ok(step("publish"));
  let now = await open();
  assert.deepEqual([now.direct, now.draft, now.fresh, now.chapters.map((h) => [h.name, h.due])], [true, null, null, [["Algebra", "2027-02-01"], ["Shapes", null]]]);
  await ok(step("publish"), 404); // nothing is prepared any more
  await ok(save(now.chapters.map((h) => ({ ...h, name: h.name === "Shapes" ? "Forms" : h.name }))));
  await ok(step("publish"));
  now = await open(A.admin);
  assert.deepEqual([now.fresh.author_name, now.fresh.earlier, now.draft], ["Teacher One", [], null]); // since the school last looked: everything is new
  assert.deepEqual((await review()).fresh.syllabus.map((d) => [d.grade, d.subject]), [[8, "Maths"]]);
  await ok(save(now.chapters.map((h) => ({ ...h, left_out: h.name === "Forms" }))));
  await ok(step("discard")); // giving up a draft doesn't hide the change from the school
  assert.equal((await review()).fresh.syllabus.length, 1);
  await ok(checked("syllabus", ["8/Maths"]));
  assert.deepEqual([(await review()).fresh.syllabus, (await open(A.admin)).fresh], [[], null]);
  V.algebra = now.chapters.find((h) => h.name === "Algebra").id;
  // Only their own class and subject, also in the database
  await assert.rejects(as("teacher", "INSERT INTO chapters (school_id, grade, subject, name) VALUES ($1, 8, 'Science', 'x')", [A.id]), /policy/);
  await assert.rejects(as("teacher", "INSERT INTO chapters (school_id, grade, subject, name) VALUES (NULL, 8, 'Maths', 'x')"), /policy/);
  await assert.rejects(as("teacher", "INSERT INTO chapters (school_id, grade, subject, name) VALUES ($1, 8, 'Maths', 'x')", [B.id]), /policy/);
});

const Q = (text, more) => ({ chapter_id: V.algebra, text, options: ["1", "2", "3", "4"], answer: 1, explanation: "Count.", ...more });
const move = (who, step, ids, reason) => post("/api/questions/move", who, { step, ids, reason });
test("questions: in use at once, looked at later, or sent back", async () => {
  const { id } = await ok(post("/api/my/questions", A.teacher, Q("1 + 1?")), 201);
  V.q = id;
  const practice = async () => (await get(`/api/my/practice?kind=chapter&topic=${V.algebra}`, A.student)).status;
  assert.equal(await practice(), 200);
  const [group] = (await review()).fresh.questions;
  assert.deepEqual([group.author_name, group.ids], ["Teacher One", [id]]);
  assert.equal((await ok(get(ofA(), A.admin))).waiting.fresh, 1);
  assert.equal((await ok(get(ofA("/questions?fresh=1"), A.admin))).list.length, 1);
  await ok(checked("questions", [String(id)]));
  assert.equal((await review()).fresh.questions.length, 0);
  // A later change by the teacher is new again, one by the school is not
  await ok(patch(`/api/questions/${id}`, A.teacher, Q("1 + 1 = ?")));
  assert.equal((await review()).fresh.questions.length, 1);
  await ok(move(A.admin, "return", [id]), 400);
  await ok(move(A.admin, "return", [id], "Too easy"));
  assert.equal(await practice(), 404);
  assert.equal((await ok(get("/api/my/questions?show=draft", A.teacher))).list[0].reason, "Too easy");
  await ok(move(A.teacher, "return", [id], "x"), 404);
  await ok(move(A.teacher, "send", [id])); // corrected: in use again without waiting
  assert.equal(await practice(), 200);
  for (const [step, status] of [["off", 404], ["on", 200]]) { await ok(move(A.teacher, step, [id])); assert.equal(await practice(), status); }
  // Never another teacher's, a shared one, or one of another school
  const shared = (await sys("SELECT id FROM questions WHERE school_id IS NULL LIMIT 1"))[0].id;
  for (const [who, which] of [[V.two, id], [A.teacher, shared], [B.teacher, id], [A.student, id]]) for (const step of ["off", "send", "remove"]) await ok(move(who, step, [which]), 404);
  for (const [who, which] of [[V.two, id], [A.teacher, shared]]) await ok(patch(`/api/questions/${which}`, who, Q("Stolen")), 404);
  assert.equal((await as("teacher", "UPDATE answer_keys SET answer = 0 WHERE question_id = $1 RETURNING 1", [shared])).length, 0);
});

test("tests: a teacher publishes, and the school can still send it back until someone starts", async () => {
  const details = { title: "Unit 1", subject: "Maths", sets: 1, minutes: 30, wrong_marks: 0, opens_at: at(-1), closes_at: at(90), sections: [A.secA] };
  const { id } = await ok(post("/api/my/tests", A.teacher, details), 201), path = `/api/tests/${id}`;
  V.test = id;
  await ok(post(`${path}/publish`, A.teacher, {}), 400); // no questions yet
  await ok(post(`${path}/questions`, A.teacher, { ...Q("2 + 0?"), marks: 1 }), 201);
  assert.equal((await ok(get(path, A.teacher))).test.direct, true);
  for (const who of [V.two, B.teacher, B.admin, A.student]) await ok(post(`${path}/publish`, who, {}), 404);
  await ok(post(`${path}/publish`, A.teacher, {}));
  assert.equal((await ok(get(`/api/my/tests/${id}`, A.student))).test.step, "open");
  assert.deepEqual((await review()).fresh.tests.map((t) => [t.id, t.questions, t.sections]), [[id, 1, ["8 A"]]]);
  await ok(post(`${path}/send-back`, A.teacher, { reason: "x" }), 403);
  await ok(post(`${path}/send-back`, A.admin, {}), 400);
  await ok(post(`${path}/send-back`, A.admin, { reason: "Too short" }));
  await ok(get(`/api/my/tests/${id}`, A.student), 404);
  assert.deepEqual([(await ok(get(path, A.teacher))).test.state, (await review()).fresh.tests.length], ["draft", 0]);
  await ok(post(`${path}/publish`, A.teacher, {}));
  await ok(post(`/api/my/tests/${id}/start`, A.student));
  await ok(post(`${path}/send-back`, A.admin, { reason: "Late" }), 409);
  await ok(checked("tests", [id]));
  assert.equal((await review()).fresh.tests.length, 0);
});

test("marks: class tests go to students at once, exams wait for the school", async () => {
  const today = (await sys("SELECT today()::text AS d"))[0].d;
  const make = async (kind) => (await ok(post("/api/my/marks", A.teacher, { kind, title: "Paper", subject: "Maths", grade: 8, out_of: 10, held_on: today, sections: kind === "test" ? [A.secA] : [] }), 201)).id;
  const fill = (exam) => put(`/api/marks/${exam}/${A.secA}`, A.teacher, { items: [{ id: A.s1.id, value: "8" }, { id: A.s2.id, value: "A" }] });
  const to = (exam, state, who = A.teacher, reason) => post(`/api/marks/${exam}/${A.secA}`, who, { to: state, reason });
  const seen = async (exam) => (await as("student", "SELECT 1 FROM exam_marks WHERE exam_id = $1", [exam])).length;
  const paper = await make("test"), exam = await make("half");
  await ok(to(paper, "approved"), 400); // not filled in
  await ok(fill(paper)); await ok(fill(exam));
  assert.deepEqual([(await ok(get(`/api/marks/${paper}/${A.secA}`, A.teacher))).sheet.direct, (await ok(get(`/api/marks/${exam}/${A.secA}`, A.teacher))).sheet.direct], [true, false]);
  await ok(to(paper, "approved", V.two), 404);
  await ok(to(paper, "approved"));
  assert.equal(await seen(paper), 1);
  assert.deepEqual((await review()).fresh.marks.map((m) => m.exam_id), [paper]);
  await ok(fill(paper), 409);
  await ok(to(paper, "draft")); // to correct one
  assert.equal(await seen(paper), 0);
  await ok(to(paper, "approved"));
  await ok(checked("marks", [`${paper}/${A.secA}`]));
  assert.equal((await review()).fresh.marks.length, 0);

  await ok(to(exam, "approved"), 404);
  assert.equal((await as("teacher", "SELECT move_sheet($1, $2, 'approved', NULL) AS r", [exam, A.secA]))[0].r, null);
  await ok(to(exam, "sent"));
  assert.equal(await seen(exam), 0);
  assert.deepEqual((await review()).marks.map((m) => m.exam_id), [exam]);
  await ok(to(exam, "approved", A.admin));
  await ok(to(exam, "draft"), 409); // only the school opens an approved exam
  assert.equal(await seen(exam), 1);
});

test("the school chooses what needs approval, and it counts at once", async () => {
  for (const who of [A.teacher, A.student, B.admin]) { await ok(needs([], who), 404); await ok(checked("tests", [V.test], who), 404); }
  for (const bad of [["x"], "tests", null]) await ok(needs(bad), 400);
  assert.equal((await as("teacher", "SELECT set_approvals($1, '{}') AS r", [A.id]))[0].r, null);
  assert.equal((await as("admin", "SELECT set_approvals($1, '{}') AS r", [B.id]))[0].r, null);
  assert.equal((await as("teacher", "SELECT mark_checked($1, 'questions', '{}') AS r", [A.id]))[0].r, null);
  await assert.rejects(as("teacher", "UPDATE questions SET checked = TRUE WHERE id = $1", [V.q]), /permission/);
  await ok(needs(["tests", "questions", "syllabus"]));
  assert.deepEqual((await review()).needed, ["syllabus", "questions", "tests"]);
  const { id } = await ok(post("/api/my/questions", A.teacher, Q("Waits")), 201);
  assert.equal((await sys("SELECT state FROM questions WHERE id = $1", [id]))[0].state, "draft");
  await ok(patch(`/api/questions/${V.q}`, A.teacher, Q("Changed in use")), 404);
  await ok(put("/api/my/syllabus", A.teacher, { ...MATHS, items: [C("Late one")] }));
  await ok(post("/api/my/syllabus/step", A.teacher, { ...MATHS, step: "publish" }), 403);
  await assert.rejects(as("teacher", "INSERT INTO chapters (school_id, grade, subject, name) VALUES ($1, 8, 'Maths', 'x')", [A.id]), /policy/);
  await ok(move(A.teacher, "send", [id]));
  assert.equal((await review()).questions[0].questions, 1);
  // Changing back: what was sent can still be approved, or taken back and used
  await ok(needs(["exams"], T.owner), 200);
  await ok(move(A.teacher, "take_back", [id]));
  await ok(move(A.teacher, "send", [id]));
  assert.equal((await sys("SELECT state FROM questions WHERE id = $1", [id]))[0].state, "approved");
  assert.ok((await sys("SELECT 1 FROM activity_log WHERE action = 'Changed what needs approval'")).length >= 2);
});
