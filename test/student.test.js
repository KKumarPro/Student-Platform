"use strict";

// Daily five, mistakes, streak, badges and feedback. And what nobody may read or fake.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, db, call, get, post, enter } = require("./setup");
const { lessons, questions } = require("../src/content");

const key = async (id) => (await sys("SELECT answer FROM answer_keys WHERE question_id = $1", [id]))[0].answer;
const reply = async (who, id, right = true) => (await post("/api/my/answers", who, { question_id: id, choice: right ? await key(id) : (await key(id) + 1) % 4 }));
const start = async (who, query) => (await get(`/api/my/practice?${query}`, who)).data;
const progress = async (who) => (await get("/api/my/progress", who)).data;
const badge = async (who, id) => (await progress(who)).badges.find((b) => b.id === id);
/** As if everything so far had happened n days earlier. */
const later = async (n) => {
  // Far away and back, so that no day lands on one that has not moved yet
  for (const table of ["practice_answers", "daily_sets"]) for (const by of [n + 9999, -9999]) await sys(`UPDATE ${table} SET day = day - $1::int`, [by]);
  await sys("UPDATE review_items SET due = due - $1::int", [n]);
};
const clear = async () => { for (const t of ["practice_answers", "daily_sets", "review_items", "feedback"]) await sys(`DELETE FROM ${t}`); };

test("the content is complete: four different options, a right one, an explanation, a lesson", async () => {
  assert.equal(new Set(questions.map((q) => q.key)).size, questions.length);
  for (const q of questions) {
    assert.ok(new Set(q.options).size === 4 && q.options.every((o) => o.trim()) && q.options[q.answer] && q.explanation && lessons.some((l) => l.slug === q.lesson), q.key);
    assert.doesNotMatch(JSON.stringify(q), /undefined|NaN/, q.key);
  }
  const [n] = await sys("SELECT (SELECT COUNT(*)::int FROM questions) AS q, (SELECT COUNT(*)::int FROM answer_keys) AS a, (SELECT COUNT(*)::int FROM lessons) AS l");
  assert.deepEqual(n, { q: questions.length, a: questions.length, l: lessons.length });
  await db.asSystem(require("../src/practice").addContent); // a second start adds nothing
  assert.equal((await sys("SELECT COUNT(*)::int AS n FROM questions"))[0].n, questions.length);
});

test("today's five stay the same all day, hide the answers and fit the class", async () => {
  await clear();
  const first = await start(A.student, "kind=daily");
  assert.equal(first.questions.length, 5);
  assert.equal(new Set(first.questions.map((q) => q.subject)).size, 5);
  assert.deepEqual((await start(A.student, "kind=daily")).questions.map((q) => q.id), first.questions.map((q) => q.id));
  for (const q of first.questions) {
    assert.deepEqual(Object.keys(q).sort(), ["choice", "correct", "id", "kind", "options", "picture", "slug", "subject", "text", "topic"]);
    const [l] = await sys("SELECT grade_min, grade_max FROM lessons WHERE slug = $1", [q.slug]);
    assert.ok(l.grade_min <= 8 && l.grade_max >= 8);
  }
  const twice = await Promise.all([start(B.student, "kind=daily"), start(B.student, "kind=daily")]);
  assert.deepEqual(twice[0].questions.map((q) => q.id), twice[1].questions.map((q) => q.id));
});

test("an answer is marked and explained, and only the first try of a day counts", async () => {
  await clear();
  const [q] = (await start(A.student, "kind=daily")).questions;
  const wrong = (await reply(A.student, q.id, false)).data;
  assert.deepEqual([wrong.correct, wrong.answer, wrong.counted], [false, await key(q.id), true]);
  assert.ok(wrong.explanation);
  assert.deepEqual([(await reply(A.student, q.id)).data.correct, (await progress(A.student)).answered, (await progress(A.student)).week_right], [true, 1, 0]);
  assert.equal((await start(A.student, "kind=daily")).questions[0].correct, false); // kept when the page is opened again
  assert.deepEqual((await get("/api/my/today", A.student)).data.five, [false, null, null, null, null]);
});

test("wrong requests get an error, never a mark", async () => {
  const [q] = (await start(A.student, "kind=daily")).questions;
  assert.equal((await post("/api/my/answers", A.student, { question_id: q.id, choice: 4 })).status, 404); // no such option
  for (const choice of [6, -1, "0", null, 1.5, undefined]) assert.equal((await post("/api/my/answers", A.student, { question_id: q.id, choice })).status, 400);
  for (const question_id of [0, -1, "1", null, 1e12, 999999]) assert.equal((await post("/api/my/answers", A.student, { question_id, choice: 0 })).status, 404);
  const [senior] = await sys("SELECT q.id, q.lesson FROM questions q JOIN lessons l ON l.slug = q.lesson WHERE l.grade_min = 9 LIMIT 1");
  assert.equal((await post("/api/my/answers", A.student, { question_id: senior.id, choice: 0 })).status, 404); // not for class 8
  for (const path of [`practice?kind=topic&topic=${senior.lesson}`, "practice?kind=topic", "practice?kind=x", "practice", `lessons/${senior.lesson}`, "lessons/x"]) assert.equal((await get(`/api/my/${path}`, A.student)).status, 404, path);
});

test("a mistake comes back at once, after 2 days and after 5 more, until it is known", async () => {
  await clear();
  const [q] = (await start(A.student, "kind=daily")).questions;
  await reply(A.student, q.id, false);
  const due = async () => (await start(A.student, "kind=mistakes")).questions.map((x) => x.id);
  assert.deepEqual(await due(), [q.id]);
  await reply(A.student, q.id);
  assert.deepEqual(await due(), []);
  await reply(A.student, q.id); // too early: does not count as another step
  await later(1);
  assert.deepEqual(await due(), []);
  await later(1);
  assert.deepEqual(await due(), [q.id]);
  await reply(A.student, q.id);
  await later(5);
  assert.deepEqual(await due(), [q.id]);
  assert.equal((await badge(A.student, "fixed-1")).earned, false);
  await reply(A.student, q.id);
  assert.equal((await badge(A.student, "fixed-1")).earned, true);
  await later(30);
  assert.deepEqual(await due(), []);
  await reply(A.student, q.id, false); // forgotten again: it comes back, the badge stays
  assert.deepEqual(await due(), [q.id]);
  assert.equal((await badge(A.student, "fixed-1")).earned, true);
});

test("the streak counts days with five answers, and survives until the end of the next day", async () => {
  await clear();
  const fullDay = async () => { for (const q of (await start(A.student, "kind=daily")).questions) await reply(A.student, q.id); };
  const streak = async () => { const p = await progress(A.student); return [p.streak, p.best, p.today_counts]; };
  const [q] = (await start(A.student, "kind=daily")).questions;
  await reply(A.student, q.id);
  assert.deepEqual(await streak(), [0, 0, false]); // one answer is not enough
  await fullDay();
  assert.deepEqual(await streak(), [1, 1, true]);
  for (let i = 0; i < 2; i++) { await later(1); await fullDay(); }
  assert.deepEqual(await streak(), [3, 3, true]);
  assert.deepEqual([(await badge(A.student, "streak-3")).earned, (await badge(A.student, "perfect")).earned, (await badge(A.student, "streak-7")).now], [true, true, 3]);
  await later(1);
  assert.deepEqual(await streak(), [3, 3, false]);
  await later(1);
  assert.deepEqual(await streak(), [0, 3, false]);
  await fullDay();
  assert.deepEqual(await streak(), [1, 3, true]);
});

test("no question repeats while there are new ones, and it goes on when all were seen", async () => {
  await clear();
  const [{ n }] = await sys("SELECT COUNT(*)::int AS n FROM questions q JOIN lessons l ON l.slug = q.lesson WHERE 8 BETWEEN l.grade_min AND l.grade_max");
  const seen = new Set();
  for (let day = 0; day < Math.floor(n / 5); day++) {
    const five = (await as("student", "SELECT todays_five() AS five"))[0].five;
    for (const id of five) { assert.ok(!seen.has(id)); seen.add(id); }
    await sys("INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct) SELECT $1, $2, UNNEST($3::int[]), today(), 0, TRUE", [A.id, A.s1.id, five]);
    await later(1);
  }
  assert.equal((await start(A.student, "kind=daily")).questions.length, 5);
});

test("lessons: only those of the class, with practice that starts with new questions", async () => {
  await clear();
  const list = (await get("/api/my/lessons", A.student)).data;
  assert.equal(list.length, lessons.filter((l) => l.grade_min <= 8 && l.grade_max >= 8).length);
  const { slug } = list.find((l) => l.questions === 6);
  const lesson = (await get(`/api/my/lessons/${slug}`, A.student)).data;
  assert.ok(lesson.idea && lesson.points.length && lesson.example);
  const set = (await start(A.student, `kind=topic&topic=${slug}`)).questions;
  assert.equal(set.length, 6);
  await reply(A.student, set[0].id);
  assert.equal((await start(A.student, `kind=topic&topic=${slug}`)).questions.at(-1).id, set[0].id);
  assert.deepEqual((({ tried, percent }) => [tried, percent])((await get("/api/my/lessons", A.student)).data.find((l) => l.slug === slug)), [1, 100]);
});

test("a class without questions gets an empty page, not an error. Old mistakes move up with the student", async () => {
  await clear();
  const url = `/api/schools/${A.id}`;
  const [small, big] = [(await post(`${url}/sections`, A.admin, { grade: 3, name: "A" })).data.id, (await post(`${url}/sections`, A.admin, { grade: 9, name: "A" })).data.id];
  const card = (await post(`${url}/people`, A.admin, { role: "student", name: "Moving Student", section_id: small })).data;
  const who = await enter(card);
  assert.deepEqual([(await start(who, "kind=daily")).questions, (await get("/api/my/lessons", who)).data, (await get("/api/my/today", who)).data.five], [[], [], []]);
  const to = (section_id) => call("PATCH", `/api/people/${card.id}`, { as: A.admin, body: { section_id } });
  await to(A.secA);
  const q = (await start(who, "kind=daily")).questions.find((x) => x.subject !== "Reasoning");
  await reply(who, q.id, false);
  await to(big);
  await later(1);
  assert.deepEqual((await start(who, "kind=mistakes")).questions.map((x) => x.id), [q.id]);
  assert.equal((await reply(who, q.id)).data.correct, true);
  assert.ok((await start(who, "kind=daily")).questions.every((x) => x.id !== q.id));
});

test("practice belongs to the student alone, and can't be faked in the database", async () => {
  await clear();
  const [q] = (await start(A.student, "kind=daily")).questions;
  await reply(A.student, q.id, false);
  const other = await enter(A.s2);
  assert.deepEqual([(await progress(other)).answered, (await start(other, "kind=mistakes")).questions.length], [0, 0]);
  for (const who of ["teacher", "admin", "owner"]) for (const table of ["daily_sets", "review_items"]) {
    assert.equal((await as(who, `SELECT 1 FROM ${table}`)).length, 0, `${who} ${table}`);
  }
  // Staff and the student's own teachers read the answers, for the profile. Nobody else
  for (const who of ["teacher", "admin", "owner"]) assert.equal((await as(who, "SELECT 1 FROM practice_answers WHERE student_id = $1", [A.s1.id])).length, 1, who);
  await sys("UPDATE practice_answers SET student_id = $1 WHERE student_id = $2", [A.s3.id, A.s1.id]);
  assert.equal((await as("teacher", "SELECT 1 FROM practice_answers")).length, 0); // a student of another section
  await sys("UPDATE practice_answers SET student_id = $1 WHERE student_id = $2", [A.s1.id, A.s3.id]);
  for (const who of [A.teacher, A.admin, T.owner]) {
    for (const path of ["today", "practice?kind=daily", "lessons", "progress", "feedback"]) assert.equal((await get(`/api/my/${path}`, who)).status, 404, path);
    assert.equal((await post("/api/my/answers", who, { question_id: q.id, choice: 0 })).status, 404);
  }
  assert.equal((await get("/api/my/today")).status, 401);
  const denied = (who, sql, params) => assert.rejects(as(who, sql, params), /permission denied|row-level security/, `${who}: ${sql}`);
  assert.equal((await as("student", "SELECT 1 FROM answer_keys")).length, 0);
  // The owner writes the shared questions. Everyone else changes no answer of them
  for (const who of ["student", "teacher", "admin"]) assert.equal((await as(who, "UPDATE answer_keys SET answer = 0 RETURNING 1")).length + (await as(who, "UPDATE questions SET active = FALSE RETURNING 1")).length, 0, who);
  for (const who of ["student", "teacher", "admin", "owner"]) {
    await denied(who, "INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct) VALUES ($1, $2, $3, today(), 0, TRUE)", [A.id, A.s1.id, q.id]);
    await denied(who, "UPDATE practice_answers SET correct = TRUE");
    await denied(who, "DELETE FROM review_items");
    await denied(who, "UPDATE daily_sets SET questions = '{}'");
    await denied(who, "DELETE FROM lessons");
  }
  assert.equal((await as("teacher", "SELECT answer_question($1, 0) AS r", [q.id]))[0].r, null);
});

test("feedback: from a teacher of the student, in a subject they teach, read only by that student and staff", async () => {
  await clear();
  const to = (id) => `/api/people/${id}/feedback`;
  const body = { subject: "Maths", body: "Good work.\r\n\r\nPractise ratios next." };
  assert.equal((await post(to(A.s1.id), A.teacher, body)).status, 201);
  assert.equal((await post(to(A.s1.id), A.teacher, { ...body, subject: "Science" })).data.field, "subject");
  assert.equal((await post(to(A.s1.id), A.teacher, { ...body, body: " " })).data.field, "body");
  assert.equal((await post(to(A.s1.id), A.teacher, { ...body, body: "x".repeat(1001) })).status, 400);
  for (const id of [A.s3.id, B.s1.id, A.t2.id, T.ownerCard.id]) assert.equal((await post(to(id), A.teacher, body)).status, 404);
  for (const who of [A.student, A.admin, T.owner]) assert.equal((await post(to(A.s1.id), who, body)).status, 404);

  const today = (await get("/api/my/today", A.student)).data;
  assert.deepEqual([today.feedback.unread, today.feedback.author_name], [1, "Teacher One"]);
  const [note] = (await get("/api/my/feedback", A.student)).data;
  assert.deepEqual([note.body, note.read_at], ["Good work.\n\nPractise ratios next.", null]);
  assert.equal((await get("/api/my/today", A.student)).data.feedback.unread, 0);
  assert.deepEqual((await get("/api/my/feedback", B.student)).data, []);
  assert.equal((await get(`/api/people/${A.s1.id}`, A.student)).data.feedback, undefined);

  // Another teacher of the same student doesn't see it, the school admin does, another school doesn't
  await call("PUT", `/api/people/${A.t2.id}/teaching`, { as: A.admin, body: { items: [{ section_id: A.secA, subject: "Science" }] } });
  const second = await enter(A.t2);
  const seen = async (who) => (await get(`/api/people/${A.s1.id}`, who)).data.feedback;
  assert.deepEqual(await seen(second), { list: [], subjects: ["Science"] });
  assert.deepEqual([(await seen(A.teacher)).list.length, (await seen(A.admin)).list.length, (await seen(A.admin)).subjects, await seen(B.admin)], [1, 1, [], undefined]);
  for (const who of [second, A.student, B.admin, B.teacher]) assert.equal((await call("DELETE", `/api/feedback/${note.id}`, { as: who })).status, 404);

  // The same in the database
  const add = "INSERT INTO feedback (school_id, student_id, author_id, author_name, subject, body) VALUES ($1, $2, $3, 'x', $4, 'x')";
  for (const [who, ...values] of [["teacher", A.id, A.s3.id, A.t1.id, "Maths"], ["teacher", A.id, A.s1.id, A.t1.id, "Science"], ["teacher", A.id, A.s1.id, A.t2.id, "Maths"],
    ["student", A.id, A.s1.id, A.s1.id, "Maths"], ["admin", A.id, A.s1.id, A.adminCard.id, "Maths"]]) await assert.rejects(as(who, add, values), /row-level security/);
  await assert.rejects(as("student", "UPDATE feedback SET body = 'x'"), /permission denied/);
  assert.equal((await as("student", "DELETE FROM feedback RETURNING id")).length, 0);
  assert.equal((await as("teacher", "UPDATE feedback SET read_at = NOW() RETURNING id")).length, 0);

  assert.equal((await call("DELETE", `/api/feedback/${note.id}`, { as: A.teacher })).status, 200);
  assert.deepEqual((await get("/api/my/feedback", A.student)).data, []);
  const log = (await get(`/api/schools/${A.id}/activity`, A.admin)).data.map((l) => l.action);
  assert.ok(log.includes("Wrote feedback") && log.includes("Removed feedback"));
});
