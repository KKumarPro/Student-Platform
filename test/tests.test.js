"use strict";

// Tests from draft to released marks, and every way to see or change what isn't yours.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, db, call, get, post, enter } = require("./setup");

const MIN = 60e3;
const at = (minutes) => new Date(Date.now() + minutes * MIN).toISOString();
const details = (extra) => ({ title: "Fractions", subject: "Maths", sets: 2, minutes: 30, wrong_marks: 0.5, opens_at: at(-1), closes_at: at(60), sections: [A.secA], ...extra });
const Q = (n, extra) => ({ text: `Is 1 < ${n} & 2?`, options: [`a${n}`, `b${n}`, `c${n}`, `d${n}`], answer: 1, explanation: "Because b.", marks: 2, ...extra });
const put = (path, who, body) => call("PUT", path, { as: who, body });
const patch = (path, who, body) => call("PATCH", path, { as: who, body });
const ok = async (request, status = 200) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const refused = async (request, status, words) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); if (words) assert.match(r.data.error, words); };

/** A teacher sends, the school publishes. */
const approve = async (id, who = A.teacher) => {
  await ok(post(`/api/tests/${id}/send`, who));
  const { test } = await ok(get(`/api/tests/${id}`, T.owner));
  await ok(post(`/api/tests/${id}/publish`, T.owner, { sent_at: test.sent_at }));
};
/** A published test with three questions. */
const make = async (extra, who = A.teacher, url = "/api/my/tests") => {
  const { id } = await ok(post(url, who, details(extra)), 201);
  for (const n of [1, 2, 3]) await ok(post(`/api/tests/${id}/questions`, who, Q(n)), 201);
  await approve(id, who);
  return id;
};
const paper = async (id, who) => ok(get(`/api/my/tests/${id}`, who));
const answer = (id, who, items) => put(`/api/my/tests/${id}/answers`, who, { items: items.map((x) => ({ flagged: false, ...x })) });
const finish = (id) => sys("UPDATE tests SET closes_at = NOW() - INTERVAL '3 minutes', opens_at = NOW() - INTERVAL '90 minutes' WHERE id = $1", [id]);

let second, third, teacher2;
test("the others sign in", async () => { [second, third, teacher2] = [await enter(A.s2), await enter(A.s3), await enter(A.t2)]; });

test("a draft is checked, and stays with its teacher and the school admin", async () => {
  for (const [extra, field] of [[{ title: "" }, "title"], [{ subject: "Science" }, "subject"], [{ subject: "x" }, "subject"], [{ sections: [] }, "sections"], [{ sections: [A.secB] }, "sections"], [{ sections: [B.secA] }, "sections"],
    [{ sections: ["x"] }, "sections"], [{ sets: 5 }, "sets"], [{ minutes: 4 }, "minutes"], [{ minutes: 90 }, "closes_at"], [{ closes_at: "x" }, "closes_at"], [{ closes_at: at(61 * 24 * 60) }, "closes_at"], [{ wrong_marks: 3 }, "wrong_marks"]]) {
    const r = await post("/api/my/tests", A.teacher, details(extra));
    assert.deepEqual([r.status, r.data.field], [400, field], JSON.stringify(extra));
  }
  const { id } = await ok(post("/api/my/tests", A.teacher, details()), 201);
  for (const [extra, field] of [[{ text: "" }, "text"], [{ options: ["a"] }, "option_1"], [{ options: ["a", "b", "c", "a"] }, "option_3"], [{ answer: 4 }, "answer"], [{ answer: null }, "answer"], [{ marks: 0 }, "marks"]]) {
    assert.equal((await post(`/api/tests/${id}/questions`, A.teacher, Q(1, extra))).data.field, field);
  }
  await refused(post(`/api/tests/${id}/send`, A.teacher), 400, /at least one question/);
  await ok(post(`/api/tests/${id}/questions`, A.teacher, Q(1)), 201);
  assert.ok((await ok(get("/api/my/tests", A.teacher))).some((t) => t.id === id && t.state === "draft"));
  assert.equal((await ok(get(`/api/tests/${id}`, A.admin))).questions[0].answer, 1);
  for (const who of [teacher2, A.student, B.admin, B.teacher]) for (const [method, path, body] of [["GET", ""], ["PATCH", "", details()], ["DELETE", ""], ["GET", "/bank"], ["POST", "/questions", Q(2)], ["POST", "/send"], ["GET", `/students/${A.s1.id}`]]) {
    await refused(call(method, `/api/tests/${id}${path}`, { as: who, body }), 404);
  }
  await refused(get(`/api/my/tests/${id}`, A.student), 404);
  await refused(post(`/api/my/tests/${id}/start`, A.student), 404);
  assert.deepEqual(await ok(get("/api/my/tests", A.student)), []);
  await ok(call("DELETE", `/api/tests/${id}`, { as: A.teacher }));
  await refused(get(`/api/tests/${id}`, A.teacher), 404);
});

test("questions from the bank fit class and subject, come once, and are copies", async () => {
  const { id } = await ok(post("/api/my/tests", A.teacher, details()), 201);
  const bank = await ok(get(`/api/tests/${id}/bank`, A.teacher));
  assert.ok(bank.some((t) => t.topic === "Fractions") && !bank.some((t) => t.topic === "Quadratic equations"));
  const ids = bank[0].questions.slice(0, 3).map((x) => x.id);
  const [science] = await sys("SELECT q.id FROM questions q JOIN lessons l ON l.slug = q.lesson WHERE l.subject = 'Science' LIMIT 1");
  assert.equal((await ok(post(`/api/tests/${id}/questions`, A.teacher, { bank: [...ids, ids[0], science.id], marks: 1 }), 201)).added, 3);
  assert.equal((await ok(post(`/api/tests/${id}/questions`, A.teacher, { bank: ids, marks: 1 }), 201)).added, 0);
  const { questions, total } = await ok(get(`/api/tests/${id}`, A.teacher));
  assert.deepEqual([questions.length, total, questions[0].answer], [3, 3, bank[0].questions[0].answer]);
  await ok(patch(`/api/tests/${id}/questions/${questions[0].id}`, A.teacher, Q(9)));
  assert.notEqual((await sys("SELECT text FROM questions WHERE id = $1", [ids[0]]))[0].text, Q(9).text);
  await ok(call("DELETE", `/api/tests/${id}/questions/${questions[1].id}`, { as: A.teacher }));
  assert.equal((await ok(get(`/api/tests/${id}`, A.teacher))).questions.length, 2);
  await ok(call("DELETE", `/api/tests/${id}`, { as: A.teacher }));
});

test("from start to released marks: nothing is shown too early, and a correction marks again", async () => {
  const id = await make();
  const url = `/api/my/tests/${id}`;
  const shown = await paper(id, A.student);
  assert.deepEqual([shown.test.step, shown.test.questions, shown.test.marks, shown.questions, shown.test.score], ["open", 3, 6, undefined, null]);
  assert.equal((await as("student", "SELECT 1 FROM test_questions")).length, 0);
  await refused(answer(id, A.student, []), 404); // not started
  await ok(post(`${url}/start`, A.student));
  await ok(post(`${url}/start`, second));
  const one = await paper(id, A.student), two = await paper(id, second);
  assert.deepEqual([one.test.set_no, two.test.set_no], [1, 2]);
  assert.ok(one.test.seconds > 1790 && one.test.seconds <= 1800);
  assert.deepEqual(Object.keys(one.questions[0]).sort(), ["choice", "flagged", "id", "kind", "marks", "options", "photo", "picture", "text", "written"]);
  assert.equal((await as("student", "SELECT 1 FROM test_keys")).length, 0);
  assert.deepEqual(two.questions.map((x) => x.id).sort(), one.questions.map((x) => x.id).sort());
  assert.notDeepEqual(two.questions.map((x) => [x.id, x.options.map((o) => o.n)]), one.questions.map((x) => [x.id, x.options.map((o) => o.n)]));
  for (const x of two.questions) for (const o of x.options) assert.equal(o.text, one.questions.find((y) => y.id === x.id).options[o.n].text);

  // Saving: the last choice counts, a mark to check later is kept, nonsense is refused
  const [a, b, c] = one.questions.map((x) => x.id);
  await ok(answer(id, A.student, [{ id: a, choice: 0 }, { id: b, choice: 1, flagged: true }]));
  await ok(answer(id, A.student, [{ id: a, choice: 1 }]));
  for (const items of [[{ id: a, choice: 6 }], [{ id: a, choice: "1" }], [{ id: a, choice: 1 }, { id: a, choice: 2 }], [{ id: a, choice: 1, flagged: "x" }], Array(101).fill({ id: a, choice: 1 })]) await refused(answer(id, A.student, items), 400);
  await refused(put(`${url}/answers`, A.student, {}), 400);
  await ok(answer(id, A.student, [{ id: 999999, choice: 1 }])); // not in this test: ignored
  assert.deepEqual((await paper(id, A.student)).questions.map((x) => [x.choice, x.flagged]), [[1, false], [1, true], [null, false]]);
  await ok(answer(id, second, [{ id: a, choice: 0 }, { id: b, choice: 0 }, { id: c, choice: 1 }]));

  await refused(get(`/api/tests/${id}/students/${A.s1.id}`, A.teacher), 404); // still writing
  await ok(post(`${url}/hand-in`, A.student));
  await refused(answer(id, A.student, [{ id: c, choice: 1 }]), 409);
  await ok(post(`${url}/start`, A.student)); // starting again changes nothing
  const done = await paper(id, A.student);
  assert.deepEqual([done.test.step, done.questions, done.test.score], ["done", undefined, null]);
  assert.equal((await as("student", "SELECT 1 FROM test_questions")).length, 0);

  // Marks for the teacher at once, for students only after the release
  const rows = async () => Object.fromEntries((await ok(get(`/api/tests/${id}`, A.teacher))).students.map((s) => [s.name, [s.status, s.score]]));
  assert.deepEqual(await rows(), { "First Student": ["handed in", 4], "Second Student": ["writing", null] });
  await refused(post(`/api/tests/${id}/release`, A.teacher), 409, /still open/);
  await refused(post(`/api/tests/${id}/unpublish`, A.teacher), 409, /started/);
  await refused(call("DELETE", `/api/tests/${id}`, { as: A.teacher }), 409, /started/);
  await refused(post(`/api/tests/${id}/questions`, A.teacher, Q(4)), 409);
  await ok(post(`/api/tests/${id}/close`, A.teacher));
  assert.deepEqual(await rows(), { "First Student": ["handed in", 4], "Second Student": ["time over", 1] }); // 2 - 0.5 - 0.5
  assert.equal((await paper(id, second)).test.score, null);
  await ok(post(`/api/tests/${id}/release`, A.teacher));
  const result = await paper(id, second);
  assert.deepEqual([result.test.step, result.test.score, result.questions.find((x) => x.id === a).answer, result.questions.find((x) => x.id === a).got], ["released", 1, 1, -0.5]);
  await refused(answer(id, second, [{ id: a, choice: 1 }]), 409); // the answers are known now, within the two minutes of patience
  await refused(patch(`/api/tests/${id}`, A.teacher, { minutes: 30, closes_at: at(60) }), 409);
  await refused(post(`/api/tests/${id}/release`, A.teacher), 409);

  // Corrections
  const fix = (n, body, who = A.teacher) => patch(`/api/tests/${id}/questions/${n}`, who, body);
  await refused(fix(a, { answer: 1 }), 400, /present answer/);
  await refused(fix(a, { answer: 0 }, A.student), 404);
  await refused(fix(a, { answer: 0 }, teacher2), 404);
  assert.equal((await ok(fix(a, { answer: 0 }))).changed, 2);
  assert.deepEqual(await rows(), { "First Student": ["handed in", 1.5], "Second Student": ["time over", 3.5] });
  assert.equal((await ok(fix(a, { answer: null }))).changed, 1); // faulty question: marks for both
  assert.deepEqual(await rows(), { "First Student": ["handed in", 4], "Second Student": ["time over", 3.5] });
  const again = (await paper(id, second)).questions.find((x) => x.id === a);
  assert.deepEqual([again.corrected, again.explanation, again.got], [true, null, 2]);
  assert.equal((await ok(get(`/api/tests/${id}/students/${A.s2.id}`, A.teacher))).score, 3.5);
  const log = (await ok(get(`/api/schools/${A.id}/activity`, A.admin))).map((l) => l.action);
  for (const action of ["Made a test", "Sent a test for approval", "Approved a test", "Closed a test early", "Released marks", "Corrected an answer and marked a test again"]) assert.ok(log.includes(action), action);
});

test("a total never goes below 0, and who didn't come has missed it", async () => {
  const id = await make();
  await ok(post(`/api/my/tests/${id}/start`, A.student));
  await ok(answer(id, A.student, (await paper(id, A.student)).questions.map((x) => ({ id: x.id, choice: 3 }))));
  await finish(id);
  assert.deepEqual((await ok(get(`/api/tests/${id}`, A.teacher))).students.map((s) => [s.status, s.score]), [["time over", 0], ["missed", null]]);
  await refused(post(`/api/my/tests/${id}/start`, second), 409);
  await ok(post(`/api/tests/${id}/release`, A.teacher));
  const missed = await paper(id, second);
  assert.deepEqual([missed.test.step, missed.questions, missed.test.score], ["missed", undefined, null]);
});

test("time: not before it opens, not after it ends, with two minutes of patience, and more time on request", async () => {
  const later = await make({ opens_at: at(10) });
  assert.equal((await paper(later, A.student)).test.step, "upcoming");
  await refused(post(`/api/my/tests/${later}/start`, A.student), 409);
  await ok(post(`/api/tests/${later}/unpublish`, A.teacher));
  await refused(get(`/api/my/tests/${later}`, A.student), 404);
  await ok(patch(`/api/tests/${later}`, A.teacher, details({ title: "New name" })));
  await approve(later);

  await ok(post(`/api/my/tests/${later}/start`, A.student));
  const [{ id: n }] = (await paper(later, A.student)).questions;
  const started = (minutes) => sys("UPDATE test_attempts SET started_at = NOW() - $2 * INTERVAL '1 second' WHERE test_id = $1", [later, minutes * 60]);
  await started(31);
  assert.equal((await paper(later, A.student)).test.step, "done");
  await ok(answer(later, A.student, [{ id: n, choice: 1 }])); // sent a little late
  await started(32.5);
  await refused(answer(later, A.student, [{ id: n, choice: 2 }]), 409);
  await refused(patch(`/api/tests/${later}`, A.teacher, { minutes: 20, closes_at: at(60) }), 400, /promised/);
  await refused(patch(`/api/tests/${later}`, A.teacher, { minutes: 40, closes_at: at(-1) }), 400);
  await ok(patch(`/api/tests/${later}`, A.teacher, { minutes: 40, closes_at: at(60) }));
  const more = await paper(later, A.student);
  assert.deepEqual([more.test.step, more.questions.find((x) => x.id === n).choice], ["writing", 1]);
});

test("a class-wide test of the school admin: each teacher sees only their own students and can't change it", async () => {
  await ok(call("PUT", `/api/people/${A.t2.id}/teaching`, { as: A.admin, body: { items: [{ section_id: A.secB, subject: "Maths" }, { section_id: A.secA, subject: "Science" }] } }));
  const id = await make({ sections: [A.secA, A.secB], sets: 1 }, A.admin, `/api/schools/${A.id}/tests`);
  for (const who of [A.student, third]) { await ok(post(`/api/my/tests/${id}/start`, who)); await ok(post(`/api/my/tests/${id}/hand-in`, who)); }
  const names = async (who) => (await ok(get(`/api/tests/${id}`, who))).students.map((s) => s.name);
  assert.deepEqual(await names(A.admin), ["First Student", "Second Student", "Third Student"]);
  assert.deepEqual(await names(A.teacher), ["First Student", "Second Student"]);
  assert.deepEqual(await names(teacher2), ["Third Student"]); // teaches 8 A another subject
  await refused(get(`/api/tests/${id}/students/${A.s3.id}`, A.teacher), 404);
  await ok(get(`/api/tests/${id}/students/${A.s3.id}`, teacher2));
  const [{ id: n }] = (await ok(get(`/api/tests/${id}`, A.teacher))).questions;
  for (const [method, path, body] of [["PATCH", "", { minutes: 60, closes_at: at(90) }], ["POST", "/close"], ["POST", "/release"], ["PATCH", `/questions/${n}`, { answer: 0 }], ["DELETE", ""]]) await refused(call(method, `/api/tests/${id}${path}`, { as: A.teacher, body }), 404);
  await refused(get(`/api/tests/${id}`, B.admin), 404);
  await ok(get(`/api/tests/${id}`, T.owner));

  const nine = (await ok(post(`/api/schools/${A.id}/sections`, A.admin, { grade: 9, name: "T" }), 201)).id;
  await refused(post(`/api/schools/${A.id}/tests`, A.admin, details({ sections: [A.secA, nine] })), 400, /one class/);
  await refused(post(`/api/schools/${B.id}/tests`, A.admin, details()), 404);
});

test("the database refuses to show or change a test past the rules", async () => {
  const id = await make();
  await ok(post(`/api/my/tests/${id}/start`, second));
  const [{ id: n }] = (await paper(id, second)).questions;
  await ok(answer(id, second, [{ id: n, choice: 1 }]));
  const denied = (who, sql, params) => assert.rejects(as(who, sql, params), /permission denied|row-level security|violates/, `${who}: ${sql}`);
  assert.equal((await as("student", "SELECT 1 FROM test_attempts WHERE student_id <> $1", [A.s1.id])).length, 0);
  assert.equal((await as("student", "SELECT 1 FROM test_answers WHERE student_id <> $1", [A.s1.id])).length, 0);
  assert.equal((await as("student", "SELECT 1 FROM test_questions WHERE test_id = $1", [id])).length, 0);
  assert.equal((await as("student", "SELECT save_answers($1, '[]') AS r", [id]))[0].r, null);
  for (const who of ["teacher", "admin", "owner"]) assert.equal((await as(who, "SELECT start_test($1) AS r", [id]))[0].r, null);
  for (const who of ["student", "teacher", "admin", "owner"]) {
    await denied(who, "INSERT INTO test_attempts (school_id, test_id, student_id, set_no) VALUES ($1, $2, $3, 1)", [A.id, id, A.s1.id]);
    await denied(who, "UPDATE test_attempts SET started_at = NOW()");
    await denied(who, "UPDATE test_answers SET choice = 1");
    await denied(who, "DELETE FROM test_answers");
    await denied(who, "UPDATE tests SET author_id = $1", [A.t2.id]);
  }
  for (const sql of ["UPDATE tests SET released_at = NOW() RETURNING id", "DELETE FROM tests RETURNING id", "UPDATE test_keys SET answer = 0 RETURNING answer", "DELETE FROM test_questions RETURNING id"]) assert.equal((await as("student", sql)).length, 0, sql);
  await denied("teacher", "DELETE FROM tests WHERE id = $1", [id]); // someone has started it
  const add = `INSERT INTO tests (school_id, year_id, author_id, author_name, title, subject, sets, minutes, opens_at, closes_at) SELECT school_id, id, $1, 'x', 'x', $2, 1, 30, NOW(), NOW() FROM school_years WHERE school_id = $3 AND is_current`;
  await denied("student", add, [A.s1.id, "Maths", A.id]);
  await denied("teacher", add, [A.t1.id, "Science", A.id]);
  await denied("teacher", add, [A.t2.id, "Maths", A.id]);
  await denied("teacher", "INSERT INTO test_sections (school_id, test_id, section_id) VALUES ($1, $2, $3)", [A.id, id, A.secB]);
  assert.equal((await as("teacher", "UPDATE tests SET title = 'x' WHERE author_id <> $1 RETURNING id", [A.t1.id])).length, 0);
  assert.equal((await as("admin", "SELECT 1 FROM tests WHERE school_id <> $1", [A.id])).length, 0);
});

test("starting and saving many times at once gives one paper", async () => {
  const id = await make();
  await Promise.all(Array.from({ length: 5 }, () => ok(post(`/api/my/tests/${id}/start`, A.student))));
  assert.equal((await sys("SELECT 1 FROM test_attempts WHERE test_id = $1", [id])).length, 1);
  const [{ id: n }] = (await paper(id, A.student)).questions;
  await Promise.all([0, 1, 2].map((choice) => ok(answer(id, A.student, [{ id: n, choice }]))));
  assert.equal((await sys("SELECT 1 FROM test_answers WHERE test_id = $1", [id])).length, 1);
});

test("a year with tests can't be taken back", async () => {
  const url = `/api/schools/${B.id}`;
  const [{ name }] = await sys("SELECT name FROM school_years WHERE school_id = $1", [B.id]);
  const start = Number(name.slice(0, 4)) - 1;
  await sys("INSERT INTO school_years (school_id, name) VALUES ($1, $2)", [B.id, `${start}-${String(start + 1).slice(2)}`]);
  await sys("INSERT INTO enrolments SELECT e.school_id, e.student_id, y.id, e.section_id, e.roll_no FROM enrolments e JOIN school_years y ON y.school_id = e.school_id AND NOT y.is_current WHERE e.school_id = $1", [B.id]);
  await make({ sections: [B.secA] }, B.admin, `${url}/tests`);
  await refused(call("DELETE", `${url}/next-year`, { as: B.admin }), 409, /already has tests/);
});
