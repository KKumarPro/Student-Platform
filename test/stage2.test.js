"use strict";

// CSV import, sign-in cards, the next school year and notices.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { T, A, B, sys, as, call, get, post, login, enter } = require("./setup");
const { parseCsv, readPlace } = require("../src/bulk");

const url = () => `/api/schools/${A.id}`;
const load = (csv, extra = {}) => post(`${url()}/import`, A.admin, { role: "student", csv, ...extra });
const denied = (who, sql, params) => assert.rejects(as(who, sql, params), /permission denied|row-level security|foreign key/, `${who}: ${sql}`);
const people = async (role = "student") => (await get(`${url()}/people?role=${role}`, A.admin)).data.people;

test("files from different spreadsheets are read the same way", () => {
  const cells = (text) => parseCsv(text).map((r) => r.cells);
  assert.deepEqual(cells('\uFEFFName;Class\r\n"Rao; Asha";8\r\n\r\n'), [["Name", "Class"], ["Rao; Asha", "8"]]);
  assert.deepEqual(cells('Name,Class\n"Asha ""A"" Rao",8'), [["Name", "Class"], ['Asha "A" Rao', "8"]]);
  assert.deepEqual(parseCsv('a\n"x\ny"\nz').map((r) => r.line), [1, 2, 4]);
  for (const [cls, section] of [["8", "a"], ["Class 8", "A"], ["VIII", "A"], ["8A"], ["8 A"], ["8-A"], ["8th", "A"]]) assert.deepEqual(readPlace(cls, section), { grade: 8, name: "A" }, cls);
  for (const cls of ["", "8", "13 A", "Nursery", "0 A"]) assert.equal(readPlace(cls), null, cls);
});

test("an import shows every problem first and changes nothing until all is right", async () => {
  const before = (await people()).length;
  const bad = "Name,Class,Section,Roll No\nGood One,8,A,20\n,8,A,21\nNo Class,,,\nTaken Roll,8,A,1\nTwice,8,A,20\nBad <b>,8,A,\nFirst Student,8,A,";
  const seen = (await load(bad, { check: true })).data;
  assert.deepEqual(seen.rows.map((r) => Boolean(r.problem)), [false, true, true, true, true, true, false]);
  assert.match(seen.rows[6].warning, /already has this name/);
  const refused = await load(bad);
  assert.deepEqual([refused.status, refused.data.error.startsWith("Line 3:")], [400, true]);
  assert.equal((await people()).length, before);
  for (const [csv, words] of [["Class\n8", /Name/], ["Name\nX", /Class/], ["Name,Class", /no people/], ["PK\u0003", /not a CSV/], ["Name,Class\n" + "X,8 A\n".repeat(501), /at most 500/]]) assert.match((await load(csv)).data.error, words);
});

test("imported students get cards that work, and new sections are made", async () => {
  const csv = "Student Name,Class,Section,Roll Number\nImport One,9,C,1\nImport Two,IX,C,2\n\"Three, Import\",9 C,,";
  assert.deepEqual((await load(csv, { check: true })).data.new_sections, ["9 C"]);
  assert.ok(!(await get(url(), A.admin)).data.sections.some((s) => s.grade === 9)); // checking made nothing
  const { cards } = (await load(csv)).data;
  assert.deepEqual(cards.map((c) => [c.name, c.grade, c.section, c.roll_no]), [["Import One", 9, "C", 1], ["Import Two", 9, "C", 2], ["Three, Import", 9, "C", null]]);
  const student = await enter(cards[1]);
  assert.equal((await get(`/api/people/${cards[1].id}`, student)).data.section, "C");
  assert.equal((await get(`/api/people/${cards[0].id}`, student)).status, 404);
  assert.ok(!JSON.stringify((await get(`${url()}/activity`, A.admin)).data).includes(cards[0].password));

  // New cards for the section: only for those who never signed in, unless all are wanted
  const nine = (await get(url(), A.admin)).data.sections.find((s) => s.grade === 9).id;
  const some = (await post(`${url()}/cards`, A.admin, { section_id: nine })).data.cards;
  assert.deepEqual(some.map((c) => c.name), ["Import One", "Three, Import"]);
  assert.equal((await login(cards[0])).status, 401);
  assert.equal((await login(some[0])).status, 200);
  assert.equal((await get("/api/auth/me", student)).data.name, "Import Two");
  assert.equal((await post(`${url()}/cards`, A.admin, { section_id: nine, all: true })).data.cards.length, 3);
  assert.equal((await get("/api/auth/me", student)).data, null);
});

test("teachers can be imported with what they teach", async () => {
  const teach = (value) => load(`Name,Teaches\nNew Teacher,${value}`, { role: "teacher" });
  assert.match((await teach("8 A Magic")).data.error, /not one of the subjects/);
  assert.match((await teach("Maths")).data.error, /not clear/);
  const { cards } = (await teach("8 A maths; 8 B Social Science")).data;
  const teacher = await enter(cards[0]);
  assert.deepEqual((await get("/api/my/sections", teacher)).data.map((s) => [s.grade, s.name, s.subjects[0]]), [[8, "A", "Maths"], [8, "B", "Social Science"]]);
});

test("import, cards, years and notices are closed to everyone else", async () => {
  const requests = (id, section) => [
    ["POST", `/api/schools/${id}/import`, { role: "student", csv: "Name,Class\nX,8 A" }], ["POST", `/api/schools/${id}/cards`, { section_id: section, all: true }],
    ["GET", `/api/schools/${id}/next-year`], ["POST", `/api/schools/${id}/next-year`, { next: "2027-28" }], ["DELETE", `/api/schools/${id}/next-year`],
    ["GET", `/api/schools/${id}/notices`], ["POST", `/api/schools/${id}/notices`, { title: "x", body: "x", audience: "everyone" }],
  ];
  for (const [who, id, section] of [[A.student, A.id, A.secA], [A.teacher, A.id, A.secA], [B.admin, A.id, A.secA]]) {
    for (const [method, path, body] of requests(id, section)) assert.equal((await call(method, path, { as: who, body })).status, 404, `${method} ${path}`);
  }
  assert.equal((await post("/api/my/notices", A.student, { title: "x", body: "x" })).status, 404);
  assert.equal((await post(`${url()}/cards`, A.admin, { section_id: B.secA, all: true })).status, 400); // a section of the other school
  for (const who of ["student", "teacher"]) {
    assert.equal((await as(who, "UPDATE school_years SET is_current = FALSE RETURNING id")).length, 0);
    assert.equal((await as(who, "DELETE FROM school_years RETURNING id")).length, 0);
  }
  assert.equal((await as("admin", "DELETE FROM school_years WHERE school_id = $1 RETURNING id", [B.id])).length, 0);
});

test("a notice reaches exactly the people it is for", async () => {
  const other = await enter(A.s3); // 8 B
  const send = (audience, sections) => post(`${url()}/notices`, A.admin, { title: `For ${audience}`, body: "Line one\nLine two", audience, sections });
  for (const audience of ["everyone", "teachers", "students"]) assert.equal((await send(audience)).status, 201);
  assert.equal((await send("sections", [A.secB])).status, 201);
  assert.equal((await send("sections", [B.secA])).status, 400);
  assert.equal((await send("sections", [])).status, 400);
  assert.equal((await post("/api/my/notices", A.teacher, { title: "From the teacher", body: "Bring a compass", sections: [A.secA] })).status, 201);
  for (const sections of [[A.secB], [B.secA], [A.secA, A.secB], ["x"]]) assert.equal((await post("/api/my/notices", A.teacher, { title: "No", body: "No", sections })).status, 400);

  const titles = async (who) => (await get("/api/my/notices", who)).data.map((n) => n.title).sort();
  assert.deepEqual(await titles(A.student), ["For everyone", "For students", "From the teacher"]);
  assert.deepEqual(await titles(other), ["For everyone", "For sections", "For students"]);
  assert.deepEqual(await titles(A.teacher), ["For everyone", "For teachers", "From the teacher"]);
  assert.deepEqual(await titles(B.student), []);
  assert.equal((await get(`${url()}/notices`, A.admin)).data.length, 5);

  // A teacher removes only their own; a student none; another school nothing
  const all = (await get(`${url()}/notices`, A.admin)).data;
  const id = (title) => all.find((n) => n.title === title).id;
  const drop = (title, who) => call("DELETE", `/api/notices/${id(title)}`, { as: who });
  for (const [title, who] of [["For everyone", A.teacher], ["From the teacher", A.student], ["For everyone", B.admin]]) assert.equal((await drop(title, who)).status, 404);
  assert.equal((await drop("From the teacher", A.teacher)).status, 200);

  // And straight in the database
  assert.equal((await as("student", "SELECT 1 FROM notices")).length, 2);
  assert.equal((await as("student", "SELECT 1 FROM notice_sections")).length, 0);
  const insert = "INSERT INTO notices (school_id, author_id, author_name, title, body, audience) VALUES ($1, $2, 'x', 'x', 'x', $3)";
  await denied("student", insert, [A.id, A.s1.id, "sections"]);
  await denied("teacher", insert, [A.id, A.t1.id, "everyone"]);
  await denied("teacher", insert, [A.id, A.adminCard.id, "sections"]);
  await denied("admin", insert, [B.id, A.adminCard.id, "everyone"]);
  await denied("teacher", "INSERT INTO notice_sections (school_id, notice_id, section_id) VALUES ($1, $2, $3)", [A.id, id("For everyone"), A.secA]);
  await denied("admin", "UPDATE notices SET body = 'x'");
});

test("the next school year moves everybody, and can be taken back", async () => {
  // B: 8 A has two students, 8 B one. Add 7 A so that one class moves up and one leaves.
  const base = `/api/schools/${B.id}`;
  await sys("UPDATE school_years SET created_at = NOW() - INTERVAL '200 days'");
  // The latest April that is less than half a year away is the start of the next year
  const april = [1, 0, -1].map((n) => new Date().getFullYear() + n).find((y) => new Date(y, 3, 1) - Date.now() < 183 * 864e5);
  const name = (y) => `${y}-${String(y + 1).slice(2)}`;
  const [OLD, NEXT, LATER] = [name(april - 1), name(april), name(april + 1)];
  await sys("UPDATE school_years SET name = $1", [OLD]);
  const seven = (await post(`${base}/import`, B.admin, { role: "student", csv: "Name,Class,Roll\nUp One,7 A,1\nUp Two,7 A,2" })).data.cards;
  const plan = (await get(`${base}/next-year`, B.admin)).data;
  assert.deepEqual([plan.next, plan.ready, plan.undo], [NEXT, true, null]);
  assert.deepEqual(plan.sections.map((s) => [s.grade, s.name, s.to]), [[7, "A", "8 A"], [8, "A", null], [8, "B", null]]);
  const moves = plan.sections.map((s) => ({ section_id: s.id, to: s.to }));
  const go = (body) => post(`${base}/next-year`, B.admin, { next: NEXT, moves, stay: [B.s2.id], keep_teachers: true, ...body });
  assert.equal((await go({ next: OLD })).status, 409);
  assert.equal((await go({ moves: moves.slice(1) })).status, 400);
  assert.equal((await go({ stay: [A.s1.id] })).status, 409);
  assert.equal((await go({ moves: moves.map((m) => ({ ...m, to: "13 A" })) })).status, 400);

  assert.deepEqual((await go()).data, { year: NEXT, moved: 2, stayed: 1, left: 2 });
  const now = async () => (await get(`${base}/people`, B.admin)).data.people.map((p) => [p.name, p.active, p.section ? `${p.grade} ${p.section}` : null, p.roll_no]).sort();
  assert.deepEqual(await now(), [["First Student", false, null, null], ["Second Student", true, "8 A", null], ["Third Student", false, null, null], ["Up One", true, "8 A", 1], ["Up Two", true, "8 A", 2]]);
  assert.equal((await get("/api/auth/me", B.student)).data, null); // left, so signed out
  assert.equal((await get(`/api/my/sections/${B.secA}/students`, B.teacher)).data.students.length, 3);
  assert.equal((await get(`/api/people/${B.s1.id}`, B.teacher)).status, 404);
  assert.equal((await go()).status, 409); // a second click
  assert.equal((await go({ next: LATER })).status, 400);
  assert.equal((await get(`${url()}`, A.admin)).data.year, OLD); // the other school stays

  const extra = (await post(`${base}/people`, B.admin, { role: "student", name: "New One", section_id: B.secB })).data;
  assert.equal((await call("DELETE", `${base}/next-year`, { as: B.admin })).status, 409);
  await sys("DELETE FROM users WHERE id = $1", [extra.id]);
  assert.equal((await call("DELETE", `${base}/next-year`, { as: B.admin })).data.year, OLD);
  assert.deepEqual(await now(), [["First Student", true, "8 A", 1], ["Second Student", true, "8 A", 2], ["Third Student", true, "8 B", 1], ["Up One", true, "7 A", 1], ["Up Two", true, "7 A", 2]]);
  assert.equal((await call("DELETE", `${base}/next-year`, { as: B.admin })).status, 400);
  assert.equal(seven.length, 2);
});
