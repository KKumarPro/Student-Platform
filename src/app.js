"use strict";

const path = require("path");
const express = require("express");
const env = require("./env");
const { init, asUser } = require("./db");
const { fail, notFound } = require("./errors");
const { router: auth, requireUser } = require("./auth");
const people = require("./people");
const bulk = require("./bulk");
const years = require("./years");
const notices = require("./notices");
const practice = require("./practice");
const feedback = require("./feedback");
const tests = require("./tests");
const records = require("./records");
const marks = require("./marks");
const rank = require("./rank");
const questions = require("./questions");
const syllabus = require("./syllabus");
const work = require("./work");
const pictures = require("./pictures");

const app = express();
app.disable("x-powered-by");
if (process.env.VERCEL || process.env.FLY_APP_NAME) app.set("trust proxy", 1); // a trusted proxy (Vercel / Fly) terminates TLS; elsewhere the header could be forged

app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...(env.production && { "Strict-Transport-Security": "max-age=31536000" }),
  });
  next();
});
app.use(express.static(path.join(__dirname, "..", "public"), { maxAge: env.production ? "1h" : 0 }));

// ── API ──────────────────────────────────────────────────────────────────────
const api = express.Router();
app.use("/api", api);
api.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  // Another site can't send this header, so it can't act in the name of someone who is signed in
  if (!["GET", "HEAD"].includes(req.method) && req.get("X-Requested-With") !== "school-platform") throw fail(403, "Not allowed.");
  next();
});
api.use(async (_req, _res, next) => {
  try {
    await init();
  } catch (err) {
    console.error("[db] not ready:", err.message);
    throw fail(503, "The platform is not available right now. Please try again soon."); // never carry on without the rules
  }
  next();
});
// A file of questions may be larger, but only from someone who is signed in
const small = express.json({ limit: "100kb" }), large = express.json({ limit: "1mb" });
const picture = express.raw({ type: ["image/*", "application/octet-stream"], limit: pictures.LIMIT + 1000 });
const isFile = (req) => /\/(questions\/import|answers)$/.test(req.path), // long answers too
  isPicture = (req) => req.method === "POST" && req.path.endsWith("/picture");
api.use((req, res, next) => (isFile(req) || isPicture(req) ? next() : small(req, res, next)));
api.use("/auth", auth);
api.use(requireUser);
api.use((req, res, next) => (isFile(req) ? large(req, res, next) : isPicture(req) ? picture(req, res, next) : next()));

for (const name of ["schoolId", "id", "studentId", "sectionId"]) {
  api.param(name, (_req, _res, next, value) => next(people.UUID.test(value) ? undefined : notFound()));
}
const allow = (...roles) => (req, _res, next) => next(roles.includes(req.user.role) ? undefined : notFound());
/** A school admin has only their own school. The database would refuse too. */
const ofSchool = (req, _res, next) =>
  next(req.user.role === "owner" || (req.user.role === "admin" && req.user.school_id === req.params.schoolId) ? undefined : notFound());
/** Runs `work(q, req)` with the rights of the signed-in user and sends what it returns. */
const run = (work, status = 200) => async (req, res) => {
  const result = await asUser(req.user, (q) => work(q, req));
  res.status(status).json(result ?? { ok: true });
};

api.get("/schools", allow("owner"), run((q) => people.listSchools(q)));
api.post("/schools", allow("owner"), run((q, r) => people.createSchool(q, r.user, r.body ?? {}), 201));
api.patch("/schools/:schoolId", allow("owner"), run((q, r) => people.updateSchool(q, r.user, r.params.schoolId, r.body ?? {})));
api.get("/schools/:schoolId", ofSchool, run((q, r) => people.overview(q, r.params.schoolId)));
api.get("/schools/:schoolId/usage", ofSchool, run((q, r) => people.usage(q, r.params.schoolId)));
api.post("/schools/:schoolId/sections", ofSchool, run((q, r) => people.addSection(q, r.user, r.params.schoolId, r.body ?? {}), 201));
api.delete("/schools/:schoolId/sections/:id", ofSchool, run((q, r) => people.removeSection(q, r.user, r.params.schoolId, r.params.id)));
api.get("/schools/:schoolId/people", ofSchool, run((q, r) => people.listPeople(q, r.params.schoolId, r.query)));
api.post("/schools/:schoolId/people", ofSchool, run(async (q, r) => people.addPerson(q, r.user, await people.getSchool(q, r.params.schoolId), r.body ?? {}), 201));
api.get("/schools/:schoolId/activity", ofSchool, run((q, r) => people.activity(q, r.params.schoolId, r.query.before)));
// These hash many passwords, which happens outside the database transaction
api.post("/schools/:schoolId/import", ofSchool, async (r, res) => res.json(await bulk.importPeople(r.user, r.params.schoolId, r.body ?? {})));
api.post("/schools/:schoolId/cards", ofSchool, async (r, res) => res.json(await bulk.newCards(r.user, r.params.schoolId, r.body ?? {})));
api.get("/schools/:schoolId/next-year", ofSchool, run((q, r) => years.plan(q, r.params.schoolId)));
api.post("/schools/:schoolId/next-year", ofSchool, run((q, r) => years.start(q, r.user, r.params.schoolId, r.body ?? {})));
api.delete("/schools/:schoolId/next-year", ofSchool, run((q, r) => years.undo(q, r.user, r.params.schoolId)));
api.get("/schools/:schoolId/notices", ofSchool, run((q, r) => notices.list(q, r.user, r.params.schoolId)));
api.post("/schools/:schoolId/notices", ofSchool, run((q, r) => notices.post(q, r.user, r.params.schoolId, r.body ?? {}), 201));
api.get("/my/notices", allow("teacher", "student"), run((q, r) => notices.list(q, r.user, r.user.school_id)));
api.post("/my/notices", allow("teacher"), run((q, r) => notices.post(q, r.user, r.user.school_id, r.body ?? {}), 201));
api.delete("/notices/:id", allow("owner", "admin", "teacher"), run((q, r) => notices.remove(q, r.user, r.params.id)));
api.get("/activity", allow("owner"), run((q, r) => people.activity(q, null, r.query.before)));

const staff = allow("owner", "admin");
api.patch("/people/:id", staff, run((q, r) => people.updatePerson(q, r.user, r.params.id, r.body ?? {})));
api.delete("/people/:id", staff, run((q, r) => people.deletePerson(q, r.user, r.params.id, r.body ?? {})));
api.post("/people/:id/reset", staff, run((q, r) => people.resetPassword(q, r.user, r.params.id)));
api.put("/people/:id/teaching", staff, run((q, r) => people.setTeaching(q, r.user, r.params.id, r.body?.items)));
api.get("/people/:id", run(async (q, r) => {
  const person = await people.getProfile(q, r.user, r.params.id);
  return person.role === "student" && r.user.role !== "student" ? { ...person, feedback: await feedback.about(q, r.user, person.id), report: await rank.report(q, person.id) } : person;
}));
api.post("/people/:id/feedback", allow("teacher"), run((q, r) => feedback.write(q, r.user, r.params.id, r.body ?? {}), 201));
api.delete("/feedback/:id", allow("owner", "admin", "teacher"), run((q, r) => feedback.remove(q, r.user, r.params.id)));

// Tests: making them. Teachers use the same requests as staff, and the database limits what they reach
const makers = allow("owner", "admin", "teacher");
api.get("/schools/:schoolId/tests", ofSchool, run((q, r) => tests.list(q, r.user, r.params.schoolId)));
api.post("/schools/:schoolId/tests", ofSchool, run((q, r) => tests.create(q, r.user, r.params.schoolId, r.body ?? {}), 201));
api.get("/my/tests", allow("teacher", "student"), run((q, r) => (r.user.role === "student" ? tests.mine(q) : tests.list(q, r.user, r.user.school_id))));
api.post("/my/tests", allow("teacher"), run((q, r) => tests.create(q, r.user, r.user.school_id, r.body ?? {}), 201));
api.get("/tests/:id", makers, run((q, r) => tests.open(q, r.user, r.params.id)));
api.patch("/tests/:id", makers, run((q, r) => tests.change(q, r.user, r.params.id, r.body ?? {})));
api.delete("/tests/:id", makers, run((q, r) => tests.remove(q, r.user, r.params.id)));
api.get("/tests/:id/bank", makers, run((q, r) => tests.bank(q, r.user, r.params.id)));
api.post("/tests/:id/questions", makers, run((q, r) => tests.addQuestions(q, r.user, r.params.id, r.body ?? {}), 201));
api.patch("/tests/:id/questions/:number", makers, run((q, r) => tests.changeQuestion(q, r.user, r.params.id, r.params.number, r.body ?? {})));
api.delete("/tests/:id/questions/:number", makers, run((q, r) => tests.removeQuestion(q, r.user, r.params.id, r.params.number)));
for (const [path, step] of Object.entries({ send: "send", "take-back": "takeBack", "send-back": "sendBack", publish: "publish", unpublish: "unpublish", close: "close", release: "release" })) {
  api.post(`/tests/:id/${path}`, makers, run((q, r) => tests[step](q, r.user, r.params.id, r.body ?? {})));
}
api.get("/tests/:id/students/:studentId", makers, run((q, r) => tests.work(q, r.params.id, r.params.studentId)));
api.put("/tests/:id/students/:studentId/marks", makers, run((q, r) => tests.giveMarks(q, r.user, r.params.id, r.params.studentId, r.body?.items)));

// Attendance, homework, marks and rank. A teacher has the same pages with less in them
const both = (method, path, work, status) => {
  api[method](`/schools/:schoolId/${path}`, ofSchool, run((q, r) => work(q, r, r.params.schoolId), status));
  api[method](`/my/${path}`, allow("teacher"), run((q, r) => work(q, r, r.user.school_id), status));
};
both("get", "attendance", (q, r, school) => records.registers(q, school, r.query.day));
both("get", "homework-list", (q, _r, school) => records.listHomework(q, school));
both("post", "homework-list", (q, r, school) => records.addHomework(q, r.user, school, r.body ?? {}), 201);
both("get", "marks", (q, _r, school) => marks.list(q, school));
both("post", "marks", (q, r, school) => marks.create(q, r.user, school, r.body ?? {}), 201);
both("get", "classes", (q, _r, school) => rank.classes(q, school));
api.get("/sections/:sectionId/register", makers, run((q, r) => records.register(q, r.params.sectionId, r.query.day)));
api.put("/sections/:sectionId/register", makers, run((q, r) => records.saveRegister(q, r.user, r.params.sectionId, r.body ?? {})));
api.delete("/sections/:sectionId/register", makers, run((q, r) => records.removeRegister(q, r.user, r.params.sectionId, r.query.day)));
api.get("/homework/:id", makers, run((q, r) => records.openHomework(q, r.params.id)));
api.patch("/homework/:id", makers, run((q, r) => records.changeHomework(q, r.params.id, r.body ?? {})));
api.put("/homework/:id/checked", makers, run((q, r) => records.checkHomework(q, r.user, r.params.id, r.body ?? {})));
api.delete("/homework/:id", makers, run((q, r) => records.removeHomework(q, r.user, r.params.id)));
api.get("/marks/:id/:sectionId", makers, run((q, r) => marks.open(q, r.user, r.params.id, r.params.sectionId)));
api.put("/marks/:id/:sectionId", makers, run((q, r) => marks.save(q, r.user, r.params.id, r.params.sectionId, r.body ?? {})));
api.post("/marks/:id/:sectionId", makers, run((q, r) => marks.move(q, r.user, r.params.id, r.params.sectionId, r.body ?? {})));
api.delete("/marks/:id", makers, run((q, r) => marks.remove(q, r.user, r.params.id)));
api.get("/classes/:id/rank", makers, run((q, r) => rank.rank(q, r.params.id)));
api.get("/schools/:schoolId/weights", ofSchool, run((q, r) => rank.weightsOf(q, r.params.schoolId)));
api.put("/schools/:schoolId/weights", ofSchool, run((q, r) => rank.setWeights(q, r.user, r.params.schoolId, r.body ?? {})));

// Questions and syllabus. The owner also has a bank and chapters that all schools share
const bank = (method, path, work, status) => {
  both(method, path, work, status);
  api[method](`/shared/${path}`, allow("owner"), run((q, r) => work(q, r, null), status));
};
bank("get", "questions", (q, r, school) => questions.list(q, r.user, school, r.query));
bank("post", "questions", (q, r, school) => questions.create(q, r.user, school, r.body ?? {}), 201);
bank("post", "questions/import", (q, r, school) => questions.importQuestions(q, r.user, school, r.body ?? {}));
bank("get", "chapters", (q, _r, school) => syllabus.chapters(q, school));
/** The picture is read and counted before the database transaction starts. */
const sent = (work) => async (req, res) => {
  const type = await pictures.readPicture(req.user, req.body);
  res.status(201).json(await asUser(req.user, (q) => work(q, req, type)));
};
api.post("/schools/:schoolId/picture", ofSchool, sent((q, r, type) => pictures.add(q, r.user, r.params.schoolId, type, r.body)));
api.post("/my/picture", allow("teacher"), sent((q, r, type) => pictures.add(q, r.user, r.user.school_id, type, r.body)));
api.post("/shared/picture", allow("owner"), sent((q, r, type) => pictures.add(q, r.user, null, type, r.body)));
api.get("/pictures/:id", async (req, res) => {
  const { type, data } = await asUser(req.user, (q) => pictures.open(q, req.params.id));
  res.type(type).send(data); // seen by the person who asked, and never kept
});
api.post("/questions/move", makers, run((q, r) => questions.move(q, r.user, r.body ?? {})));
api.post("/questions/tag", makers, run((q, r) => questions.tag(q, r.user, r.body ?? {})));
api.patch("/questions/:number", makers, run((q, r) => questions.change(q, r.user, r.params.number, r.body ?? {})));
both("get", "syllabus", (q, r, school) => (r.query.grade ? syllabus.open(q, r.user, school, r.query) : syllabus.overview(q, r.user, school)));
api.put("/my/syllabus", allow("teacher"), run((q, r) => syllabus.saveDraft(q, r.user, r.user.school_id, r.body ?? {})));
both("post", "syllabus/step", (q, r, school) => syllabus.moveDraft(q, r.user, school, r.body ?? {}));
api.put("/schools/:schoolId/syllabus", ofSchool, run((q, r) => syllabus.plan(q, r.user, r.params.schoolId, r.body ?? {})));
api.post("/schools/:schoolId/chapters", ofSchool, run((q, r) => syllabus.add(q, r.user, r.params.schoolId, r.body ?? {}), 201));
api.post("/shared/chapters", allow("owner"), run((q, r) => syllabus.add(q, r.user, null, r.body ?? {}), 201));
api.patch("/chapters/:number", staff, run((q, r) => syllabus.change(q, r.params.number, r.body ?? {})));
api.delete("/chapters/:number", staff, run((q, r) => syllabus.remove(q, r.user, r.params.number)));
api.put("/sections/:sectionId/chapters/:number", makers, run((q, r) => syllabus.mark(q, r.params.sectionId, r.params.number, r.body ?? {})));

// Supervision. A teacher sees only their own work
api.get("/schools/:schoolId/approvals", ofSchool, run((q, r) => work.approvals(q, r.params.schoolId)));
api.put("/schools/:schoolId/approvals", ofSchool, run((q, r) => work.setApprovals(q, r.user, r.params.schoolId, r.body ?? {})));
api.post("/schools/:schoolId/checked", ofSchool, run((q, r) => work.check(q, r.user, r.params.schoolId, r.body ?? {})));
api.get("/schools/:schoolId/teachers", ofSchool, run((q, r) => work.teachers(q, r.params.schoolId)));
api.get("/my/work", allow("teacher"), run(async (q, r) => (await work.teachers(q, r.user.school_id, r.user.id))[0]));
api.get("/growth", allow("owner"), run((q) => work.schools(q)));

const student = allow("student");
api.get("/my/homework", student, run((q) => records.myHomework(q)));
api.get("/my/rank", student, run((q) => rank.mine(q)));
api.get("/my/report", student, run((q, r) => rank.report(q, r.user.id)));
// Tests: taking them
api.get("/my/tests/:id", student, run((q, r) => tests.take(q, r.user, r.params.id)));
api.post("/my/tests/:id/start", student, run((q, r) => tests.begin(q, r.params.id)));
api.put("/my/tests/:id/answers", student, run((q, r) => tests.save(q, r.params.id, r.body?.items)));
api.post("/my/tests/:id/questions/:number/picture", student, sent((q, r, type) => pictures.answer(q, r.params.id, r.params.number, type, r.body)));
api.delete("/my/tests/:id/questions/:number/picture", student, run((q, r) => pictures.answer(q, r.params.id, r.params.number, null, null)));
api.post("/my/tests/:id/hand-in", student, run((q, r) => tests.handIn(q, r.params.id)));
api.get("/my/today", student, run((q) => practice.today(q)));
api.get("/my/practice", student, run((q, r) => practice.session(q, r.query)));
api.post("/my/answers", student, run((q, r) => practice.answer(q, r.body ?? {})));
api.get("/my/lessons", student, run((q) => practice.listLessons(q)));
api.get("/my/chapters-list", student, run((q) => practice.listChapters(q)));
api.get("/my/lessons/:slug", student, run((q, r) => practice.getLesson(q, r.params.slug)));
api.get("/my/progress", student, run((q) => practice.progress(q)));
api.get("/my/feedback", student, run((q) => feedback.mine(q)));

api.get("/my/sections", allow("teacher"), run((q, r) => people.mySections(q, r.user)));
api.get("/my/sections/:id/students", allow("teacher"), run((q, r) => people.sectionStudents(q, r.user, r.params.id)));

app.use(() => { throw notFound(); });
app.use((err, _req, res, _next) => {
  const known = err.status >= 400 && err.status < 600 && (err.status < 500 || err.status === 503);
  if (!known) console.error("[error]", err.message, err.code || "");
  const message = !known ? "Something went wrong. Please try again." : err.type ? "That request could not be read." : err.message;
  res.status(known ? err.status : 500).json({ error: message, field: err.field });
});

module.exports = app;
