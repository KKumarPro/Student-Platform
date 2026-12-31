"use strict";

// Kinds of questions: marking by the platform and by hand, pictures, and ways to see or change what isn't yours.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, call, get, post, enter } = require("./setup");

const ok = async (request, status = 200) => { const r = await request; assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const put = (path, who, body) => call("PUT", path, { as: who, body });
const patch = (path, who, body) => call("PATCH", path, { as: who, body });
const at = (m) => new Date(Date.now() + m * 60e3).toISOString();
/** Sends bytes, as the browser does with a picture. */
const send = async (path, who, bytes, type = "image/png") => {
  const { base } = require("./setup");
  const r = await fetch(base() + path, { method: "POST", body: bytes, headers: { "X-Requested-With": "school-platform", "Content-Type": type, cookie: who } });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(200, 7)]);
const BASE = { choice: { options: ["3", "4"], answer: 1 }, several: { options: ["2", "3", "4", "5", "9"], right: [3, 1, 0] }, number: { value: "2.5", within: "0.1" }, short: { accept: "Photosynthesis\nphoto synthesis" }, long: { model: "Because of light." }, picture: { model: "" } };
const Q = (kind, more) => ({ kind, text: `A ${kind} question`, marks: 4, explanation: "Because.", ...BASE[kind], ...more });
const V = {};
const paper = async (id, who = A.teacher, student = A.s1.id) => ok(get(`/api/tests/${id}/students/${student}`, who));

test("each kind is checked when it is written, and practice has only what the platform can mark", async () => {
  await ok(post(`/api/schools/${A.id}/chapters`, A.admin, { grade: 8, subject: "Maths", names: "Mixed" }), 201);
  const chapter_id = (await sys("SELECT id FROM chapters WHERE name = 'Mixed'"))[0].id;
  const write = (kind, more) => post("/api/my/questions", A.teacher, { chapter_id, ...Q(kind, more) });
  for (const [kind, more, field] of [["x", {}, "kind"], ["choice", { options: ["1"] }, "option_1"], ["choice", { options: ["1", "2"], answer: 2 }, "answer"], ["choice", { options: [..."1234567"] }], ["several", { right: [] }, "answer"], ["several", { right: [7] }, "answer"],
    ["number", { value: "ten" }, "value"], ["number", { value: "1/0" }, "value"], ["number", { within: "-1" }, "within"], ["short", { accept: " \n " }, "accept"], ["short", { explanation: "" }, "explanation"], ["choice", { picture: "x" }, "picture"], ["choice", { picture: A.id }, "picture"]]) {
    const r = await write(kind, more);
    assert.deepEqual([r.status, r.data.field], [400, field], `${kind} ${JSON.stringify(more)}`);
  }
  for (const kind of Object.keys(BASE)) V[kind] = (await ok(write(kind, ["long", "picture"].includes(kind) ? { explanation: "" } : {}), 201)).id;
  const list = (await ok(get("/api/my/questions", A.teacher))).list;
  assert.deepEqual(list.find((x) => x.id === V.several).solution, { right: [0, 1, 3] });
  const { questions } = await ok(get(`/api/my/practice?kind=chapter&topic=${chapter_id}`, A.student));
  assert.deepEqual(questions.map((x) => x.kind).sort(), ["choice", "number", "several", "short"]);
  assert.ok(!/solution|"answer"|Photosynthesis/.test(JSON.stringify(questions)));
  assert.equal((await as("student", "SELECT 1 FROM questions WHERE id = ANY($1::int[])", [[V.long, V.picture]])).length, 0);
});

test("practice marks numbers, words and several options fairly", async () => {
  const answer = async (id, body) => (await ok(post("/api/my/answers", A.student, { question_id: id, ...body })));
  for (const [kind, written, right] of [["number", "2.5", true], ["number", "5/2", true], ["number", "2 1/2 cm", true], ["number", "2.61", false], ["number", "two", false], ["number", "2.6", true],
    ["short", " PHOTO  synthesis. ", true], ["short", "Photosintesis", false], ["short", "...", false], ["several", "0,1,3", true], ["several", "0,1", false], ["several", "0,1,2,3", false]]) {
    const r = await answer(V[kind], { written });
    assert.deepEqual([r.correct, r.answer], [right, null], `${kind} ${written}`);
    assert.ok(r.solution && r.explanation);
  }
  assert.equal((await answer(V.choice, { choice: 1 })).correct, true);
  for (const [id, body, status] of [[V.number, {}, 400], [V.number, { choice: 1 }, 404], [V.choice, { choice: 2 }, 404], [V.choice, { written: "4" }, 404], [V.long, { written: "x" }, 404], [V.number, { written: "2\u0000" }, 400]]) await ok(post("/api/my/answers", A.student, { question_id: id, ...body }), status);
});

test("pictures: only real ones, and only those who see the question or answer see them", async () => {
  await ok(send("/api/my/picture", A.teacher, Buffer.from("<svg onload=alert(1)>")), 400);
  await ok(send("/api/my/picture", A.teacher, Buffer.alloc(600_000)), 413);
  await ok(send("/api/my/picture", A.student, PNG), 404);
  await ok(send(`/api/schools/${A.id}/picture`, B.admin, PNG), 404);
  await ok(send("/api/shared/picture", A.admin, PNG), 404);
  await ok(send("/api/my/picture", "", PNG), 401);
  V.photo = (await ok(send("/api/my/picture", A.teacher, PNG), 201)).id;
  const look = async (who) => (await get(`/api/pictures/${V.photo}`, who)).status;
  assert.deepEqual([await look(A.teacher), await look(A.admin), await look(T.owner), await look(A.student), await look(B.admin), await look(B.teacher), await look("")], [200, 200, 200, 404, 404, 404, 401]);
  const { headers } = await get(`/api/pictures/${V.photo}`, A.teacher);
  assert.deepEqual([headers.get("content-type"), headers.get("cache-control"), headers.get("x-content-type-options")], ["image/png", "no-store", "nosniff"]);
  const x = (await ok(get("/api/my/questions", A.teacher))).list.find((q) => q.id === V.number);
  await ok(patch(`/api/questions/${V.number}`, A.teacher, { ...Q("number"), chapter_id: x.chapter_id, picture: V.photo }));
  assert.deepEqual([await look(A.student), await look(B.student), await look(B.teacher)], [200, 404, 404]);
  // Another school can't use it, even with its id
  await ok(post(`/api/schools/${B.id}/chapters`, B.admin, { grade: 8, subject: "Maths", names: "Of B" }), 201);
  const other = (await sys("SELECT id FROM chapters WHERE name = 'Of B'"))[0].id;
  await ok(post("/api/my/questions", B.teacher, { ...Q("number"), chapter_id: other, picture: V.photo }), 400);
  await assert.rejects(as("student", "INSERT INTO pictures (school_id, author_id, type, data) VALUES ($1, $2, 'image/png', 'x')", [A.id, A.s1.id]), /policy/);
});

test("a test of all kinds: what the platform can't mark waits for the teacher, and then for the release", async () => {
  const { id } = await ok(post("/api/my/tests", A.teacher, { title: "All kinds", subject: "Maths", sets: 2, minutes: 30, wrong_marks: 1, opens_at: at(-1), closes_at: at(60), sections: [A.secA] }), 201);
  V.test = id;
  const path = `/api/tests/${id}`, mine = `/api/my/tests/${id}`;
  await ok(post(`${path}/questions`, A.teacher, { bank: [V.number], marks: 4 }), 201); // with its picture
  for (const kind of ["choice", "several", "short", "long", "picture"]) await ok(post(`${path}/questions`, A.teacher, Q(kind)), 201);
  await ok(post(`${path}/publish`, A.teacher, {}));
  await ok(post(`${mine}/start`, A.student));
  const { questions } = await ok(get(mine, A.student));
  assert.ok(!/solution|accept|model|Because of light/.test(JSON.stringify(questions)));
  const of = Object.fromEntries(questions.map((x) => [x.kind, x]));
  assert.equal(of.number.picture, V.photo);
  const save = (kind, more) => put(`${mine}/answers`, A.student, { items: [{ id: of[kind].id, choice: null, flagged: false, ...more }] });
  await ok(save("number", { written: "2.45" }));       // right: 4
  await ok(save("choice", { choice: 0 }));             // wrong: -1
  await ok(save("several", { written: "0,1" }));       // wrong: -1
  await ok(save("short", { written: "respiration" })); // wrong, nothing to guess: 0
  await ok(save("long", { written: "Plants\nneed light." }));
  await ok(save("long", { written: "x".repeat(5001) }), 400);
  // A picture as the answer, and another one in its place
  const upload = (who, number = of.picture.id) => send(`${mine}/questions/${number}/picture`, who, PNG);
  const first = (await ok(upload(A.student), 201)).id, second = (await ok(upload(A.student), 201)).id;
  assert.equal((await sys("SELECT 1 FROM pictures WHERE id = $1", [first])).length, 0);
  await ok(upload(A.student, of.long.id), 404);
  const student2 = await enter(A.s2), two = await enter(A.t2);
  await ok(upload(student2), 404); // has not started
  await ok(upload(B.student), 404);
  const look = async (who) => (await get(`/api/pictures/${second}`, who)).status;
  assert.deepEqual([await look(A.student), await look(A.teacher), await look(A.admin), await look(student2), await look(B.admin), await look(two)], [200, 200, 200, 404, 404, 404]);
  // Another student can't put this picture into an answer or a question
  await ok(post("/api/my/questions", A.teacher, { ...Q("number"), text: "Stolen", chapter_id: (await sys("SELECT chapter_id FROM questions WHERE id = $1", [V.number]))[0].chapter_id, picture: second }), 400);

  const items = (more = {}) => [{ id: of.long.id, marks: "2.5", remark: "Say why", ...more }, { id: of.picture.id, marks: 4 }];
  const mark = (who, list = items(), student = A.s1.id) => put(`${path}/students/${student}/marks`, who, { items: list });
  await ok(mark(A.teacher), 409); // still writing
  await ok(post(`${mine}/hand-in`, A.student));
  await ok(upload(A.student), 409);
  await ok(call("DELETE", `${mine}/questions/${of.picture.id}/picture`, { as: A.student }), 409);
  let p = await paper(id);
  assert.deepEqual([p.score, p.unmarked, p.questions.find((x) => x.kind === "long").got], [2, 2, null]);
  await ok(post(`${path}/close`, A.teacher));
  assert.match((await ok(post(`${path}/release`, A.teacher), 409)).error, /2 answers are not marked/);
  for (const marks of ["5", "-1", "1.3", "", "x", null]) await ok(mark(A.teacher, items({ marks })), 400);
  await ok(mark(A.teacher, [{ id: of.choice.id, marks: 4 }]), 400); // the platform marks this one
  for (const who of [B.teacher, B.admin, A.student, two]) await ok(mark(who), 404);
  assert.equal((await as("student", "SELECT give_marks($1, $2, '[]') AS r", [id, A.s1.id]))[0].r, null);
  await ok(mark(A.teacher));
  p = await paper(id);
  assert.deepEqual([p.score, p.unmarked], [8.5, 0]);
  const row = (await ok(get(path, A.admin))).students.find((s) => s.id === A.s1.id);
  assert.deepEqual([row.score, row.unmarked], [8.5, 0]);
  assert.equal((await ok(get(mine, A.student))).questions, undefined); // not before the release
  assert.equal((await as("student", "SELECT 1 FROM test_keys WHERE test_id = $1", [id])).length, 0);
  await ok(post(`${path}/release`, A.teacher));
  const seen = await ok(get(mine, A.student));
  assert.deepEqual([seen.test.score, seen.questions.find((x) => x.kind === "long").remark, seen.questions.find((x) => x.kind === "long").solution.model], [8.5, "Say why", "Because of light."]);
  // The class rank counts the same marks, and a later change is written down
  assert.equal(Math.round((await sys("SELECT parts[3] AS n FROM class_scores((SELECT class_id FROM sections WHERE id = $1)) WHERE student_id = $2", [A.secA, A.s1.id]))[0].n ?? -1), -1); // 8 B didn't have this test
  await ok(mark(A.admin, [{ id: of.long.id, marks: 4 }]));
  assert.equal((await paper(id)).score, 10);
  assert.equal((await sys("SELECT 1 FROM activity_log WHERE action = 'Changed marks after they were shown'")).length, 1);
});

test("a key of any kind can be corrected later, and all papers are marked again", async () => {
  const { questions } = await ok(get(`/api/tests/${V.test}`, A.teacher)), of = Object.fromEntries(questions.map((x) => [x.kind, x]));
  const correct = (kind, body) => patch(`/api/tests/${V.test}/questions/${of[kind].id}`, A.teacher, body);
  await ok(correct("short", { accept: ["Photosynthesis", "photo synthesis"] }), 400); // the same as before
  assert.deepEqual(await ok(correct("short", { accept: ["Photosynthesis", "Respiration"] })), { changed: 1 });
  assert.equal((await paper(V.test)).score, 14);
  assert.deepEqual(await ok(correct("several", { right: [0, 1] })), { changed: 1 }); // -1 to 4
  assert.deepEqual(await ok(correct("number", { value: 3 })), { changed: 1 });       // 4 to 0
  assert.equal((await paper(V.test)).score, 15);
  await ok(correct("number", { faulty: true }));
  assert.equal((await paper(V.test)).score, 19);
});

test("import: a file can have every type", async () => {
  const HEAD = "Type,Class,Subject,Chapter,Question,Option A,Option B,Option C,Option D,Answer,Explanation\n";
  const lines = ["several,8,Maths,Mixed,Pick two,1,2,3,,\"A, C\",Why.", "number,8,Maths,Mixed,Half of 7?,,,,,3.5,Why.", "short,8,Maths,Mixed,Name it,,,,,Prism|a prism,Why.", "paragraph,8,Maths,Mixed,Explain,,,,,,", ",8,Maths,Mixed,Yes or no?,Yes,No,,,B,Why.", "Picture,8,Maths,Mixed,Draw it,,,,,,"];
  const path = "/api/my/questions/import", seen = await ok(post(path, A.teacher, { csv: HEAD + lines.join("\n"), check: true }));
  assert.deepEqual(seen.rows.map((r) => [r.problem, r.answer]), [[undefined, "A: 1; C: 3"], [undefined, "3.5"], [undefined, "Prism|a prism"], [undefined, "Marked by a teacher"], [undefined, "B: No"], [undefined, "Marked by a teacher"]]);
  const wrong = await ok(post(path, A.teacher, { csv: `${HEAD}riddle,8,Maths,Mixed,Q,1,2,3,4,A,Why\nseveral,8,Maths,Mixed,Q2,1,2,3,4,"A, E",Why\nnumber,8,Maths,Mixed,Q3,,,,,ten,Why`, check: true }));
  assert.deepEqual(wrong.rows.map((r) => Boolean(r.problem)), [true, true, true]);
  assert.deepEqual(await ok(post(path, A.teacher, { csv: HEAD + lines.join("\n") })), { added: 6, waits: false });
  const { list } = await ok(get("/api/my/questions?search=Name it", A.teacher));
  assert.deepEqual([list[0].kind, list[0].solution, list[0].state], ["short", { accept: ["Prism", "a prism"] }, "approved"]);
});

test("pictures go into the backup and come back the same, and go with the student", async () => {
  const backup = require("../src/backup"), key = "only for the tests, only for the tests";
  const data = backup.unpack(backup.pack(await backup.dump(), key), key);
  const rows = data.tables.find((t) => t.name === "pictures").chunks.flatMap((c) => JSON.parse(c));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => Buffer.from(r.data.slice(2), "hex").equals(PNG)));
  await patch(`/api/people/${A.s1.id}`, A.admin, { active: false });
  await ok(call("DELETE", `/api/people/${A.s1.id}`, { as: A.admin, body: { name: "First Student" } }));
  assert.deepEqual((await sys("SELECT id FROM pictures")).map((p) => p.id), [V.photo]);
});
