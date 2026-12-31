"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, call, get, post, enter, strict } = require("./setup");

// Teacher One teaches 8 A Maths, Teacher Two 8 B Science
const ok = async (promise, status = 200) => {
  const r = await promise;
  assert.equal(r.status, status, JSON.stringify(r.data));
  return r.data;
};
const put = (path, who, body) => call("PUT", path, { as: who, body });
const patch = (path, who, body) => call("PATCH", path, { as: who, body });
const del = (path, who) => call("DELETE", path, { as: who });
const Q = (chapter_id, text = "What is 2 + 2?", more = {}) => ({ chapter_id, text, options: ["3", "4", "5", "6"], answer: 1, explanation: "Two and two make four.", ...more });
const move = (who, step, ids, reason) => post("/api/questions/move", who, { step, ids, reason });
const list = async (who, path = "/api/my/questions", query = "") => (await ok(get(`${path}?${query}`, who)));
const V = {};
const chapter = async (path, who, grade, subject, name) => {
  await ok(post(`${path}/chapters`, who, { grade, subject, names: name }), 201);
  return (await sys("SELECT id FROM chapters WHERE name = $1", [name]))[0].id;
};
const ofA = () => `/api/schools/${A.id}`;

// This file is about schools that want to approve everything first. The other way is in direct.test.js
test("chapters: staff add them, the owner shares some, other schools see only shared ones", async () => {
  await strict();
  V.linear = await chapter(ofA(), A.admin, 8, "Maths", "Linear equations");
  V.light = await chapter(ofA(), A.admin, 8, "Science", "Light");
  V.shared = await chapter("/api/shared", T.owner, 8, "Maths", "Rational numbers");
  V.other = await chapter(`/api/schools/${B.id}`, B.admin, 8, "Maths", "Chapter of B");
  await ok(post(`${ofA()}/chapters`, A.admin, { grade: 8, subject: "Maths", names: "linear EQUATIONS" }), 409);
  await ok(post(`${ofA()}/chapters`, A.admin, { grade: 8, subject: "Maths", names: "Rational numbers" }), 409);
  await ok(post(`${ofA()}/chapters`, A.admin, { grade: 9, subject: "Maths", names: "No such class" }), 400);
  for (const who of [A.teacher, A.student]) await ok(post(`${ofA()}/chapters`, who, { grade: 8, subject: "Maths", names: "Mine" }), 404);
  await ok(post("/api/shared/chapters", A.admin, { grade: 8, subject: "Maths", names: "Mine" }), 404);
  assert.deepEqual((await ok(get("/api/my/chapters", A.teacher))).map((h) => h.id), [V.shared, V.linear]);
  assert.deepEqual((await ok(get(`${ofA()}/chapters`, A.admin))).map((h) => h.id), [V.shared, V.linear, V.light]);
  for (const id of [V.shared, V.other]) {
    await ok(patch(`/api/chapters/${id}`, A.admin, { name: "Stolen" }), 404);
    await ok(del(`/api/chapters/${id}`, A.admin), 404);
  }
  await ok(patch(`/api/chapters/${V.linear}`, A.teacher, { name: "Stolen" }), 404);
  assert.equal((await as("admin", "SELECT 1 FROM chapters WHERE id = $1", [V.other])).length, 0);
});

test("a teacher writes and sends, the school admin approves, and only then students get it", async () => {
  for (const bad of [Q(V.light), Q(V.other), Q("x"), Q(V.linear, ""), Q(V.linear, "a", { explanation: "" }), Q(V.linear, "a", { answer: 4 }), Q(V.linear, "a", { options: ["1", "1", "2", "3"] })]) await ok(post("/api/my/questions", A.teacher, bad), 400);
  const { id } = await ok(post("/api/my/questions", A.teacher, Q(V.linear)), 201);
  V.q = id;
  await ok(post("/api/my/questions", A.teacher, Q(V.linear, "what is  2 + 2?")), 409);
  const practice = () => get(`/api/my/practice?kind=chapter&topic=${V.linear}`, A.student);
  await ok(practice(), 404);
  await ok(move(A.teacher, "approve", [id]), 404);
  await ok(move(A.admin, "approve", [id]), 409); // not sent yet
  await ok(move(A.teacher, "send", [id]));
  await ok(patch(`/api/questions/${id}`, A.teacher, Q(V.linear, "Changed after sending")), 409);
  assert.equal((await ok(get(ofA(), A.admin))).waiting.questions, 1);
  await ok(move(A.admin, "return", [id]), 400); // a reason is needed
  await ok(move(A.admin, "return", [id], "Say which numbers"));
  assert.equal((await list(A.teacher, undefined, "show=draft")).list[0].reason, "Say which numbers");
  await ok(patch(`/api/questions/${id}`, A.teacher, Q(V.linear, "What is 2 plus 2?")));
  await ok(move(A.teacher, "send", [id]));
  await ok(practice(), 404);
  await ok(move(A.admin, "approve", [id]));
  const [seen] = (await ok(practice())).questions;
  assert.deepEqual([seen.text, seen.subject, seen.topic, seen.slug, "answer" in seen, "explanation" in seen], ["What is 2 plus 2?", "Maths", "Linear equations", null, false, false]);
  assert.equal((await ok(post("/api/my/answers", A.student, { question_id: id, choice: 1 }))).correct, true);
  await ok(patch(`/api/questions/${id}`, A.teacher, Q(V.linear, "Changed after approval")), 404);
  await ok(move(A.teacher, "remove", [id]), 404);
  await ok(move(A.admin, "remove", [id]), 409); // students have answered it
  // Out of use and back
  await ok(move(A.teacher, "off", [id]), 404);
  await ok(move(A.admin, "off", [id]));
  await ok(practice(), 404);
  await ok(post("/api/my/answers", A.student, { question_id: id, choice: 1 }), 404);
  await ok(move(A.admin, "on", [id]));
  await ok(practice());
});

test("another school, another teacher and students reach nothing", async () => {
  const two = await enter(A.t2);
  const { id } = await ok(post("/api/my/questions", A.teacher, Q(V.linear, "A draft")), 201);
  V.draft = id;
  assert.equal((await list(two, undefined, "show=draft")).list.length, 0);
  assert.equal((await list(two)).list.length, 1); // approved ones are for every teacher of the school
  for (const who of [two, B.teacher, B.admin]) {
    await ok(patch(`/api/questions/${id}`, who, Q(V.linear)), 404);
    for (const step of ["send", "remove", "approve"]) assert.ok([404, 409].includes((await move(who, step, [id])).status), step);
    await ok(post("/api/questions/tag", who, { ids: [id], chapter_id: V.linear }), 404);
  }
  for (const who of [B.teacher, B.admin]) assert.ok(!JSON.stringify((await get(who === B.admin ? `/api/schools/${B.id}/questions` : "/api/my/questions", who)).data).includes("2 plus 2"));
  await ok(get(`${ofA()}/questions`, B.admin), 404);
  for (const path of ["/api/my/questions", "/api/my/chapters", "/api/my/syllabus", "/api/shared/questions", `${ofA()}/questions`, `${ofA()}/syllabus`]) await ok(get(path, A.student), 404);
  for (const who of [A.admin, A.teacher]) await ok(get("/api/shared/questions", who), 404);
  await ok(move(A.student, "send", [id]), 404);
  await ok(get(`/api/my/practice?kind=chapter&topic=${V.linear}`, B.student), 404);
  await ok(post("/api/my/answers", B.student, { question_id: V.q, choice: 1 }), 404);
  // A question of the wrong school doesn't slip in with the right ones
  await ok(move(A.admin, "off", [V.q, id]), 409);
  for (const ids of [[], ["1"], [V.q, 999999], "all"]) assert.ok([400, 404].includes((await move(A.admin, "off", ids)).status));
});

test("the database itself refuses", async () => {
  const no = (who, sql, params) => assert.rejects(as(who, sql, params), /policy|permission/, sql);
  const add = "INSERT INTO questions (key, school_id, chapter_id, text, options, state, author_id, author_name) VALUES (gen_random_uuid()::text, $1, $2, 'x', '{a,b,c,d}', $3, $4, 'x')";
  await no("teacher", add, [A.id, V.linear, "approved", A.t1.id]);
  await no("teacher", add, [A.id, V.light, "draft", A.t1.id]); // not their subject
  await no("teacher", add, [A.id, V.linear, "draft", A.t2.id]); // in another's name
  await no("teacher", add, [null, V.shared, "draft", A.t1.id]);
  await no("admin", add, [B.id, V.shared, "approved", A.adminCard.id]);
  await no("admin", add, [A.id, V.other, "approved", A.adminCard.id]);
  await no("admin", add, [null, V.shared, "approved", A.adminCard.id]);
  await no("student", add, [A.id, V.linear, "draft", A.s1.id]);
  await no("teacher", "UPDATE questions SET state = 'approved' WHERE id = $1", [V.draft]);
  assert.equal((await as("teacher", "UPDATE questions SET text = 'x' WHERE id = $1 RETURNING id", [V.q])).length, 0);
  assert.equal((await as("teacher", "UPDATE answer_keys SET answer = 0 WHERE question_id = $1 RETURNING answer", [V.q])).length, 0);
  assert.equal((await as("admin", "UPDATE questions SET active = FALSE WHERE school_id IS NULL RETURNING id")).length, 0);
  assert.equal((await as("student", "SELECT 1 FROM answer_keys")).length, 0);
  assert.equal((await as("student", "SELECT 1 FROM questions WHERE id = $1", [V.draft])).length, 0);
  assert.equal((await as("admin", "SELECT 1 FROM answer_keys WHERE question_id IN (SELECT id FROM questions WHERE school_id = $1)", [B.id])).length, 0);
  await no("teacher", "INSERT INTO chapter_progress (school_id, year_id, section_id, chapter_id, day, marked_by) SELECT $1, id, $2, $3, today(), 'x' FROM school_years", [A.id, A.secA, V.linear]);
  await no("teacher", "INSERT INTO chapters (school_id, grade, subject, name) VALUES ($1, 8, 'Maths', 'x')", [A.id]);
  for (const [who, section, chapterId] of [["teacher", A.secB, V.linear], ["teacher", A.secA, V.light], ["admin", B.secA, V.shared], ["admin", A.secA, V.other], ["student", A.secA, V.linear]]) {
    assert.equal((await as(who, "SELECT mark_chapter($1, $2, today()) AS done", [section, chapterId]))[0].done, null);
  }
});

const HEAD = "Class,Subject,Chapter,Question,Option A,Option B,Option C,Option D,Answer,Explanation\n";
test("import: every line is checked, teachers' questions wait for approval, repeats are left out", async () => {
  const path = "/api/my/questions/import";
  const csv = `${HEAD}VIII,maths,linear equations,"Solve x + 1 = 3, please",1,2,3,4,B,Take 1 away.\n8,Maths,Linear equations,Solve 2x = 6,1,2,3,4,3,Halve both sides.\n8,Maths,Linear equations,What is 2 plus 2?,3,4,5,6,4,Known already.\n`;
  const seen = await ok(post(path, A.teacher, { csv, check: true }));
  assert.deepEqual(seen.rows.map((r) => [r.answer, Boolean(r.skip), r.problem]), [["B: 2", false, undefined], ["C: 3", false, undefined], ["B: 4", true, undefined]]);
  assert.equal((await list(A.teacher, undefined, "show=sent")).list.length, 0);
  assert.deepEqual(await ok(post(path, A.teacher, { csv })), { waits: true, added: 2 });
  const sent = await list(A.admin, `${ofA()}/questions`, "show=sent");
  assert.deepEqual(sent.list.map((x) => x.answer), [1, 2]);
  await ok(post(path, A.teacher, { csv }), 400); // all there already
  const problem = async (line, who = A.teacher, to = path) => (await ok(post(to, who, { csv: `${HEAD}${line}`, check: true }))).rows[0].problem;
  assert.match(await problem("8,Maths,New one,Q,1,2,3,4,A,Why"), /There is no chapter/);
  assert.match(await problem("8,Science,Light,Q,1,2,3,4,A,Why"), /don't teach/);
  assert.match(await problem("8,Maths,Linear equations,Q,1,2,3,4,E,Why"), /answer must be/);
  assert.match(await problem("8,Maths,Linear equations,Q,1,2,3,4,A,"), /why it is right/);
  assert.match(await problem("9,Maths,Linear equations,Q,1,2,3,4,A,Why", A.admin, `${ofA()}/questions/import`), /no Class 9/);
  await ok(post(path, A.teacher, { csv: "Question,Answer\na,b\n" }), 400);
  await ok(post(path, A.student, { csv }), 404);
  // Staff bring new chapters, and theirs are approved at once
  const big = `${HEAD}${Array.from({ length: 400 }, (_, i) => `8,Science,Sound,"Question number ${i} ${"long words ".repeat(20)}",1,2,3,4,A,Because.`).join("\n")}`;
  assert.ok(big.length > 100_000);
  assert.deepEqual((await ok(post(`${ofA()}/questions/import`, A.admin, { csv: big, check: true }))).new_chapters, ["Class 8 Science, Sound"]);
  assert.deepEqual(await ok(post(`${ofA()}/questions/import`, A.admin, { csv: big })), { waits: false, added: 400 });
  const page = await list(A.admin, `${ofA()}/questions`, "subject=Science");
  assert.deepEqual([page.list.length, page.counts.approved, page.more], [100, 400, true]);
  assert.equal((await call("POST", "/api/auth/login", { body: { sign_in_id: big, password: "x" } })).status, 413);
});

test("the owner tags shared questions, and a tagged one goes to its exact class", async () => {
  const [x] = await sys("SELECT x.id FROM questions x JOIN lessons l ON l.slug = x.lesson WHERE l.subject = 'Maths' AND 8 BETWEEN l.grade_min AND l.grade_max ORDER BY x.id LIMIT 1");
  const seen = async () => (await as("student", "SELECT 1 FROM questions WHERE id = $1", [x.id])).length;
  assert.equal(await seen(), 1);
  const seven = await chapter("/api/shared", T.owner, 7, "Maths", "For class seven");
  const science = await chapter("/api/shared", T.owner, 8, "Science", "Shared science");
  await ok(post("/api/questions/tag", A.admin, { ids: [x.id], chapter_id: V.shared }), 404);
  await ok(post("/api/questions/tag", T.owner, { ids: [x.id], chapter_id: science }), 400);
  await ok(post("/api/questions/tag", T.owner, { ids: [x.id], chapter_id: V.linear }), 400); // a school's own chapter
  await ok(post("/api/questions/tag", T.owner, { ids: [x.id], chapter_id: seven }));
  assert.equal(await seen(), 0);
  await ok(post("/api/questions/tag", T.owner, { ids: [x.id], chapter_id: V.shared }));
  assert.equal(await seen(), 1);
  assert.deepEqual((await list(T.owner, "/api/shared/questions", `chapter=${V.shared}`)).list.map((r) => r.id), [x.id]);
  assert.ok((await list(T.owner, "/api/shared/questions", "chapter=none")).counts.approved > 300);
  V.tagged = x.id;
  await require("../src/db").asSystem(require("../src/practice").addContent); // the next start keeps the tag
  assert.equal((await sys("SELECT chapter_id FROM questions WHERE id = $1", [x.id]))[0].chapter_id, V.shared);
});

test("tests: the bank has approved questions of the class and the school only", async () => {
  const hours = (n) => new Date(Date.now() + n * 36e5).toISOString();
  const make = async (who, path, section) => (await ok(post(path, who, { title: "T", subject: "Maths", sections: [section], sets: 1, minutes: 30, opens_at: hours(1), closes_at: hours(3), wrong_marks: 0 }), 201)).id;
  const mine = await make(A.teacher, "/api/my/tests", A.secA);
  const topics = await ok(get(`/api/tests/${mine}/bank`, A.teacher));
  assert.deepEqual(topics.slice(0, 2).map((t) => [t.topic, t.questions.map((x) => x.id)]).sort(), [["Linear equations", [V.q]], ["Rational numbers", [V.tagged]]]);
  assert.equal((await ok(post(`/api/tests/${mine}/questions`, A.teacher, { bank: [V.q, V.draft], marks: 1 }), 201)).added, 1);
  // The owner reads all schools, but a test of B gets nothing of A
  const theirs = await make(T.owner, `/api/schools/${B.id}/tests`, B.secA);
  assert.ok(!(await ok(get(`/api/tests/${theirs}/bank`, T.owner))).some((t) => t.topic === "Linear equations"));
  assert.equal((await ok(post(`/api/tests/${theirs}/questions`, T.owner, { bank: [V.q], marks: 1 }), 201)).added, 0);
});

test("syllabus: staff plan, teachers tick off, and progress is counted", async () => {
  const at = `${ofA()}/syllabus`, day = async (n) => (await sys("SELECT (today() + $1::int)::text AS d", [n]))[0].d;
  const yesterday = await day(-1), tomorrow = await day(1);
  const items = [{ id: V.linear, due: yesterday, left_out: false }, { id: V.shared, due: tomorrow, left_out: false }];
  const plan = (who, list) => put(at, who, { grade: 8, subject: "Maths", items: list });
  await ok(plan(A.admin, items));
  await ok(plan(A.admin, [{ id: V.other, due: null }]), 409);
  await ok(plan(A.admin, [{ id: V.linear, due: "2026-02-31" }]), 400);
  await ok(plan(A.teacher, items), 404);
  await ok(plan(B.admin, items), 404);
  const mine = async () => (await ok(get("/api/my/syllabus", A.teacher)));
  assert.deepEqual(await mine(), [{ grade: 8, subject: "Maths", draft: null, chapters: 2, sections: [{ id: A.secA, name: "A", done: 0, late: 1 }] }]);
  const mark = (who, section, id, on) => put(`/api/sections/${section}/chapters/${id}`, who, { day: on });
  await ok(mark(A.teacher, A.secA, V.linear, tomorrow), 400);
  await ok(mark(A.teacher, A.secA, V.linear, "2026-02-31"), 400);
  await ok(mark(A.teacher, A.secA, V.linear, yesterday));
  for (const [who, section, id] of [[A.teacher, A.secB, V.linear], [A.teacher, A.secA, V.light], [B.teacher, A.secA, V.linear], [A.admin, B.secA, V.shared], [A.student, A.secA, V.linear]]) await ok(mark(who, section, id, yesterday), 404);
  assert.deepEqual((await mine())[0].sections[0], { id: A.secA, name: "A", done: 1, late: 0 });
  const open = await ok(get("/api/my/syllabus?grade=8&subject=Maths", A.teacher));
  assert.deepEqual(open.chapters.map((h) => [h.id, h.due, h.done.map((d) => [d.section_id, d.day, d.marked_by])]), [[V.shared, tomorrow, []], [V.linear, yesterday, [[A.secA, yesterday, "Teacher One"]]]]);
  await ok(get("/api/my/syllabus?grade=8&subject=Science", A.teacher), 404);
  // The student sees the chapters of the class, and what the own section has finished
  const chapters = (await ok(get("/api/my/chapters-list", A.student))).filter((h) => h.subject === "Maths");
  assert.deepEqual(chapters.map((h) => [h.id, h.done, h.questions]), [[V.shared, false, 1], [V.linear, true, 1]]);
  const third = await enter(A.s3); // 8 B
  assert.ok((await ok(get("/api/my/chapters-list", third))).every((h) => !h.done));
  // Used chapters stay
  await ok(del(`/api/chapters/${V.linear}`, A.admin), 409);
  await ok(mark(A.teacher, A.secA, V.linear, null));
  assert.equal((await mine())[0].sections[0].done, 0);
});

test("the daily five asks what was taught first, and nothing from a chapter left out", async () => {
  await sys("UPDATE questions SET active = FALSE WHERE school_id IS NULL");
  await ok(post(`${ofA()}/questions/import`, A.admin, { csv: `${HEAD}${["Linear equations", "Later chapter"].map((h) => [1, 2, 3, 4, 5, 6].map((n) => `8,Maths,${h},${h} ${n},1,2,3,4,A,Why.`).join("\n")).join("\n")}` }));
  await sys("UPDATE questions SET active = FALSE WHERE chapter_id IN (SELECT id FROM chapters WHERE subject = 'Science')");
  await ok(put(`/api/sections/${A.secA}/chapters/${V.linear}`, A.teacher, { day: (await sys("SELECT today()::text AS d"))[0].d }));
  const five = async (who) => {
    await sys("DELETE FROM daily_sets");
    return (await ok(get("/api/my/practice?kind=daily", who))).questions.map((x) => x.topic);
  };
  for (let i = 0; i < 4; i++) assert.deepEqual(new Set(await five(A.student)), new Set(["Linear equations"]));
  await ok(put(`${ofA()}/syllabus`, A.admin, { grade: 8, subject: "Maths", items: [{ id: V.linear, due: null, left_out: true }] }));
  for (let i = 0; i < 4; i++) assert.deepEqual(new Set(await five(A.student)), new Set(["Later chapter"]));
  await sys("UPDATE questions SET active = TRUE");
});
