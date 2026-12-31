"use strict";

const crypto = require("crypto");
const { fail, notFound } = require("./errors");
const { SUBJECTS, text, log, getSchool, direct } = require("./people");
const { longText } = require("./notices");
const { BY_HAND, readQuestion, checkPicture } = require("./kinds");
const { parseCsv, readPlace } = require("./bulk");

/**
 * The question bank. Shared questions belong to no school (`schoolId` is null) and are the owner's.
 * A teacher's question is in use at once, or goes from draft to sent to approved where the school wants that. Only approved ones reach students and tests.
 * The database decides who sees and changes which (see schema.js).
 */
const PAGE = 100, MAX = 500;
const FROM = "FROM questions x JOIN answer_keys k ON k.question_id = x.id LEFT JOIN chapters h ON h.id = x.chapter_id LEFT JOIN lessons l ON l.slug = x.lesson";
const SHOW = { approved: "x.state = 'approved' AND x.active", sent: "x.state = 'sent'", draft: "x.state IN ('draft', 'returned')", off: "x.state = 'approved' AND NOT x.active" };

const list = async (q, user, schoolId, query) => {
  if (schoolId) await getSchool(q, schoolId);
  const show = Object.hasOwn(SHOW, query.show) ? query.show : "approved";
  const from = schoolId && query.bank !== "shared" ? schoolId : null;
  const grade = /^([1-9]|1[0-2])$/.test(query.grade) ? Number(query.grade) : null;
  const subject = SUBJECTS.includes(query.subject) ? query.subject : null;
  const chapter = /^\d{1,9}$/.test(query.chapter) ? Number(query.chapter) : null;
  const search = typeof query.search === "string" && query.search.trim() ? `%${query.search.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&")}%` : null;
  const skip = /^\d{1,6}$/.test(query.skip) ? Number(query.skip) : 0;
  const where = `x.school_id IS NOT DISTINCT FROM $1 AND ($2::int IS NULL OR COALESCE(h.grade = $2, $2 BETWEEN l.grade_min AND l.grade_max)) AND ($3::text IS NULL OR COALESCE(h.subject, l.subject) = $3)
    AND ($4::int IS NULL OR x.chapter_id = $4) AND ($5::text IS NULL OR x.text ILIKE $5 OR l.topic ILIKE $5) AND (NOT $6 OR x.chapter_id IS NULL) AND (NOT $7 OR NOT x.checked)`;
  const params = [from, grade, subject, chapter, search, query.chapter === "none", query.fresh === "1"];
  const [counts] = await q(`SELECT ${Object.entries(SHOW).map(([k, sql]) => `COUNT(*) FILTER (WHERE ${sql})::int AS ${k}`).join(", ")} ${FROM} WHERE ${where}`, params);
  const rows = await q(`SELECT x.id, x.kind, x.text, x.options, x.picture_id AS picture, k.answer, k.solution, k.explanation, x.state, x.checked, x.active, x.reason, x.author_name, x.decided_by, x.chapter_id, h.name AS chapter, l.topic,
      COALESCE(h.grade::text, l.grade_min || ' to ' || l.grade_max) AS grade, COALESCE(h.subject, l.subject) AS subject, COALESCE(x.author_id = my_id(), FALSE) AS mine
    ${FROM} WHERE ${where} AND ${SHOW[show]} ORDER BY COALESCE(h.subject, l.subject), h.grade NULLS LAST, h.position, h.id, l.position, x.id LIMIT ${PAGE} OFFSET $8`, [...params, skip]);
  return { show, direct: await direct(q, user, user.school_id, "questions"), list: rows, counts, more: counts[show] > skip + rows.length };
};

// ── Writing ──────────────────────────────────────────────────────────────────
const read = (body) => {
  const x = readQuestion(body);
  if (!x.explanation && !BY_HAND.includes(x.kind)) throw fail(400, "Write why it is right. Students read this after they answer.", "explanation");
  return x;
};
/** A chapter this person may put a question of this school into. */
const chapterFor = async (q, schoolId, id) => {
  const [chapter] = /^\d{1,9}$/.test(String(id)) ? await q("SELECT id, grade, subject, name FROM chapters WHERE id = $1 AND chapter_fits(id, $2)", [Number(id), schoolId]) : [];
  if (!chapter) throw fail(400, "Choose a chapter.", "chapter_id");
  return chapter;
};
const about = (chapter, n = 1) => `${n === 1 ? "" : `${n} questions, `}Class ${chapter.grade} ${chapter.subject}, ${chapter.name}`;
const same = (words) => words.toLowerCase().replace(/\s+/g, " ").trim();

const insert = async (q, user, schoolId, items) => {
  const made = JSON.stringify(items.map((x) => ({ ...x, key: crypto.randomUUID() })));
  const X = "json_to_recordset($1::json) AS i (key TEXT, chapter_id INT, kind TEXT, text TEXT, options TEXT[], picture UUID, answer INT, solution JSONB, explanation TEXT)";
  await q(`INSERT INTO questions (key, school_id, chapter_id, kind, text, options, picture_id, state, author_id, author_name) SELECT i.key, $2, i.chapter_id, i.kind, i.text, i.options, i.picture, $3, $4, $5 FROM ${X}`,
    [made, schoolId, await direct(q, user, schoolId, "questions") ? "approved" : "draft", user.id, user.name]);
  return q(`INSERT INTO answer_keys (question_id, answer, solution, explanation) SELECT x.id, i.answer, NULLIF(i.solution, 'null'), COALESCE(i.explanation, '') FROM ${X} JOIN questions x ON x.key = i.key RETURNING question_id`, [made]);
};
const create = async (q, user, schoolId, body) => {
  if (schoolId) await getSchool(q, schoolId);
  const chapter = await chapterFor(q, schoolId, body.chapter_id);
  const x = read(body);
  await checkPicture(q, x.picture);
  const twin = await q("SELECT text FROM questions WHERE chapter_id = $1", [chapter.id]);
  if (twin.some((t) => same(t.text) === same(x.text))) throw fail(409, "This chapter already has this question.", "text");
  const [{ question_id: id }] = await insert(q, user, schoolId, [{ ...x, chapter_id: chapter.id }]);
  if (await direct(q, user, schoolId, "questions")) await log(q, user, "Added a question", { school_id: schoolId, target: about(chapter) });
  return { id };
};

const LOCK = "SELECT id, school_id, chapter_id, lesson, state, active FROM questions WHERE id = ANY($1::int[]) FOR UPDATE"; // finds only what this person may change
const readIds = (ids) => {
  const clean = [...new Set(Array.isArray(ids) ? ids : [])];
  if (!clean.length) throw fail(400, "Choose at least one question.");
  if (clean.length > MAX || !clean.every((id) => Number.isInteger(id) && id > 0 && id < 2 ** 31)) throw fail(400, "These questions could not be read.");
  return clean;
};
/** Questions of one school that this person may change, locked. */
const lock = async (q, ids) => {
  const wanted = readIds(ids);
  const rows = await q(LOCK, [wanted]);
  if (rows.length !== wanted.length || new Set(rows.map((r) => r.school_id)).size > 1) throw notFound();
  return rows;
};
const change = async (q, user, id, body) => {
  if (!/^\d{1,9}$/.test(id)) throw notFound();
  const [old] = await lock(q, [Number(id)]);
  if (user.role === "teacher" && old.state === "sent") throw fail(409, "Take the question back first.");
  const chapter = body.chapter_id === "" && old.lesson ? null : await chapterFor(q, old.school_id, body.chapter_id);
  const x = read(body);
  await checkPicture(q, x.picture);
  if (chapter && old.lesson) await sameSubject(q, [old.id], chapter);
  await q("UPDATE answer_keys SET answer = $2, solution = $3::jsonb, explanation = $4 WHERE question_id = $1", [old.id, x.answer, x.solution && JSON.stringify(x.solution), x.explanation ?? ""]);
  await q("UPDATE questions SET text = $2, options = $3, chapter_id = $4, kind = $5, picture_id = $6 WHERE id = $1", [old.id, x.text, x.options, chapter?.id ?? null, x.kind, x.picture]);
  if (old.state === "approved") await log(q, user, "Changed a question in use", { school_id: old.school_id, target: chapter ? about(chapter) : "Shared question" });
};
/** A shared question keeps the subject of its lesson. */
const sameSubject = async (q, ids, chapter) => {
  const [other] = await q("SELECT l.subject FROM questions x JOIN lessons l ON l.slug = x.lesson WHERE x.id = ANY($1::int[]) AND l.subject <> $2 LIMIT 1", [ids, chapter.subject]);
  if (other) throw fail(400, `A ${other.subject} question can't go into a ${chapter.subject} chapter.`, "chapter_id");
};
const tag = async (q, user, body) => {
  const rows = await lock(q, body.ids);
  if (user.role === "teacher" && rows.some((r) => r.state === "sent")) throw fail(409, "Take the questions back first.");
  const chapter = await chapterFor(q, rows[0].school_id, body.chapter_id);
  await sameSubject(q, rows.map((r) => r.id), chapter);
  await q("UPDATE questions SET chapter_id = $2 WHERE id = ANY($1::int[])", [rows.map((r) => r.id), chapter.id]);
  if (user.role !== "teacher") await log(q, user, "Put questions into a chapter", { school_id: rows[0].school_id, target: about(chapter, rows.length) });
  return { changed: rows.length };
};

// ── From draft to approved ───────────────────────────────────────────────────
// step: [from, only staff (or a teacher whose school doesn't approve questions), what changes, line in the log]
const STEPS = {
  send: [(r) => ["draft", "returned"].includes(r.state), false, "state = 'sent', reason = NULL", "Sent questions for approval"],
  take_back: [(r) => r.state === "sent", false, "state = 'draft'"],
  approve: [(r) => r.state === "sent", true, "state = 'approved', decided_by = $2", "Approved questions"],
  return: [(r) => r.state === "sent" || (r.state === "approved" && r.active), true, "state = 'returned', decided_by = $2, reason = $3", "Sent questions back"],
  off: [(r) => r.state === "approved" && r.active, true, "active = FALSE", "Took questions out of use"],
  on: [(r) => r.state === "approved" && !r.active, true, "active = TRUE", "Put questions back into use"],
  remove: [(r) => r.state !== "approved", false],
};
const move = async (q, user, body) => {
  if (body.step !== "rework" && !Object.hasOwn(STEPS, body.step)) throw fail(400, "Choose what to do.");
  if (body.step === "rework") {
    const ids = readIds(body.ids);
    if (!(await q("SELECT rework_questions($1) AS done", [ids]))[0].done) throw notFound();
    await log(q, user, "Took questions out of use to correct them", { school_id: user.school_id, target: String(ids.length) });
    return { changed: ids.length };
  }
  const free = user.role !== "teacher" || await direct(q, user, user.school_id, "questions");
  let [from, staffOnly, set, line] = STEPS[body.step];
  if (staffOnly && user.role === "teacher" && !(free && ["off", "on"].includes(body.step))) throw notFound();
  if (body.step === "send" && free) [set, line] = ["state = 'approved', reason = NULL, active = TRUE", "Put questions into use"];
  const reason = body.step === "return" ? text(body.reason, "Reason", "reason", { max: 300 }) : null;
  const rows = await lock(q, body.ids);
  if (!rows.every(from)) throw fail(409, "Some of these questions have changed meanwhile. Load the page again.");
  const ids = rows.map((r) => r.id);
  if (!set) await q("DELETE FROM questions WHERE id = ANY($1::int[])", [ids]);
  else {
    if (["send", "approve"].includes(body.step)) {
      const fits = await q("SELECT 1 FROM questions WHERE id = ANY($1::int[]) AND NOT chapter_fits(chapter_id, school_id) LIMIT 1", [ids]);
      if (fits.length) throw fail(400, "You no longer teach this class and subject. Ask your school admin.");
    }
    const params = [ids, user.name, reason].slice(0, set.includes("$3") ? 3 : set.includes("$2") ? 2 : 1);
    await q(`UPDATE questions SET ${set} WHERE id = ANY($1::int[])`, params);
  }
  if (line) {
    const places = await q("SELECT DISTINCT 'Class ' || h.grade || ' ' || h.subject AS place FROM questions x JOIN chapters h ON h.id = x.chapter_id WHERE x.id = ANY($1::int[])", [ids]);
    await log(q, user, line, { school_id: rows[0].school_id, target: `${rows.length}${places.length === 1 ? `, ${places[0].place}` : ""}${reason ? `: ${reason}` : ""}` });
  }
  return { changed: rows.length };
};

// ── Import ───────────────────────────────────────────────────────────────────
const HEADINGS = {
  kind: ["type", "kind"], grade: ["class", "grade", "std", "standard"], subject: ["subject"], chapter: ["chapter", "unit", "lesson", "topic"], text: ["question", "questiontext"],
  a: ["a", "optiona", "option1"], b: ["b", "optionb", "option2"], c: ["c", "optionc", "option3"], d: ["d", "optiond", "option4"],
  answer: ["answer", "rightanswer", "correctanswer", "correct", "right"], explanation: ["explanation", "reason", "why", "solution"],
};
const NAMES = { choice: ["", "choice", "mcq", "one", "truefalse", "trueorfalse"], several: ["several", "multiple", "many"], number: ["number", "numerical", "numeric"], short: ["short", "shortanswer", "word", "words", "blank", "fillintheblank"],
  long: ["long", "paragraph", "essay", "longanswer"], picture: ["picture", "image", "photo", "drawing", "diagram"] };
const LABELS = { grade: "Class", subject: "Subject", chapter: "Chapter", text: "Question", a: "Option A", b: "Option B", c: "Option C", d: "Option D", answer: "Answer", explanation: "Explanation" };

/** Reads the file and checks every line. Changes nothing. Staff may bring new chapters, teachers can't. */
const check = async (q, user, schoolId, { csv }) => {
  if (schoolId) await getSchool(q, schoolId);
  if (typeof csv !== "string" || !csv.trim()) throw fail(400, "Choose a file.", "csv");
  if (csv.includes("\u0000") || csv.startsWith("PK")) throw fail(400, "This is not a CSV file. In Excel, choose Save As and then CSV.", "csv");
  const [heading, ...lines] = parseCsv(csv);
  const titles = heading.cells.map((cell) => cell.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const column = Object.fromEntries(Object.entries(HEADINGS).map(([key, names]) => [key, titles.findIndex((t) => names.includes(t))]));
  const missing = Object.keys(column).filter((key) => column[key] < 0 && key !== "kind").map((key) => LABELS[key]);
  if (missing.length) throw fail(400, `The first line needs these headings too: ${missing.join(", ")}.`, "csv");
  if (!lines.length) throw fail(400, "There are no questions in this file.", "csv");
  if (lines.length > MAX) throw fail(400, `One file can have at most ${MAX} questions. This one has ${lines.length}.`, "csv");

  const key = (grade, subject, name) => `${grade}/${subject}/${name.toLowerCase()}`;
  const chapters = new Map((await q("SELECT id, grade, subject, name FROM chapters WHERE chapter_fits(id, $1)", [schoolId])).map((h) => [key(h.grade, h.subject, h.name), h]));
  const teaches = user.role === "teacher" ? new Set((await q("SELECT DISTINCT c.grade || '/' || t.subject AS k FROM my_teaching() t JOIN sections s ON s.id = t.section_id JOIN classes c ON c.id = s.class_id")).map((r) => r.k)) : null;
  const grades = schoolId ? new Set((await q("SELECT grade FROM classes WHERE school_id = $1", [schoolId])).map((c) => c.grade)) : null;
  const known = new Set((await q("SELECT chapter_id, text FROM questions WHERE chapter_id IS NOT NULL AND (school_id IS NULL OR school_id = $1)", [schoolId])).map((x) => `${x.chapter_id}/${same(x.text)}`));
  const fresh = new Map(), seen = new Set();
  const rows = lines.map(({ line, cells }) => {
    const get = (name) => cells[column[name]] ?? "";
    const row = { line, text: get("text").slice(0, 200), place: "" };
    try {
      const grade = readPlace(get("grade"), "A")?.grade;
      if (!grade) throw fail(400, get("grade") ? `The class "${get("grade").slice(0, 30)}" is not clear.` : "The class is missing.");
      const subject = SUBJECTS.find((s) => s.toLowerCase() === get("subject").toLowerCase());
      if (!subject) throw fail(400, get("subject") ? `"${get("subject").slice(0, 30)}" is not one of the subjects.` : "The subject is missing.");
      const name = text(get("chapter"), "Chapter", null, { max: 120 });
      row.place = `Class ${grade} ${subject}, ${name}`;
      if (teaches && !teaches.has(`${grade}/${subject}`)) throw fail(400, `You don't teach Class ${grade} ${subject}.`);
      if (grades && !grades.has(grade)) throw fail(400, `The school has no Class ${grade}.`);
      const at = key(grade, subject, name);
      if (!chapters.has(at)) {
        if (teaches) throw fail(400, `There is no chapter "${name}" in Class ${grade} ${subject}. Choose one from the syllabus, or propose it there first.`);
        if (!fresh.has(at)) fresh.set(at, { grade, subject, name });
      }
      const sort = get("kind").toLowerCase().replace(/[^a-z]/g, ""), kind = Object.keys(NAMES).find((k) => NAMES[k].includes(sort));
      if (!kind) throw fail(400, `"${get("kind").slice(0, 30)}" is not a type. Use choice, several, number, short, paragraph or picture.`);
      const options = ["a", "b", "c", "d"].map(get);
      while (options.length > 2 && !options.at(-1).trim()) options.pop(); // two or three options are fine
      const sent = get("answer").trim();
      const place = (words) => { // an option that is itself "A" or "2" means the words, not the place
        const letter = /^(?:option\s*)?([A-D])[.)]?$/i.exec(words.trim()), match = options.findIndex((o) => same(o) === same(words));
        return match >= 0 ? match : letter ? "ABCD".indexOf(letter[1].toUpperCase()) : -1;
      };
      let right;
      if (!sent && !BY_HAND.includes(kind)) throw fail(400, "The answer is missing.");
      if (kind === "choice") {
        right = { options, answer: place(sent) };
        if (right.answer < 0 || right.answer >= options.length) throw fail(400, "The answer must be A, B, C or D, or the same words as one option.");
      } else if (kind === "several") {
        right = { options, right: sent.split(/[,;&]/).map(place) };
        if (right.right.some((n) => n < 0 || n >= options.length)) throw fail(400, "The answer must name every right option, such as A, C.");
      } else right = { number: { value: sent }, short: { accept: sent.split("|") } }[kind] ?? { model: sent };
      row.item = { ...read({ kind, text: get("text"), explanation: get("explanation"), ...right }), at };
      const twin = `${at}/${same(row.item.text)}`, chapter = chapters.get(at);
      if (seen.has(twin) || (chapter && known.has(`${chapter.id}/${same(row.item.text)}`))) { row.skip = true; row.warning = "Already there. It is left out."; }
      seen.add(twin);
      const words = (n) => `${"ABCD"[n]}: ${options[n]}`;
      row.answer = (kind === "choice" ? words(right.answer) : kind === "several" ? row.item.solution.right.map(words).join("; ") : BY_HAND.includes(kind) ? "Marked by a teacher" : sent).slice(0, 100);
    } catch (err) {
      if (!err.status) throw err;
      row.problem = err.message;
    }
    return row;
  });
  return { rows, chapters, fresh };
};
const importQuestions = async (q, user, schoolId, body) => {
  const { rows, chapters, fresh } = await check(q, user, schoolId, body);
  if (body.check === true) return { rows: rows.map(({ item: _, ...r }) => r), new_chapters: [...fresh.values()].map((h) => `Class ${h.grade} ${h.subject}, ${h.name}`) };
  const wrong = rows.find((r) => r.problem);
  if (wrong) throw fail(400, `Line ${wrong.line}: ${wrong.problem}`, "csv");
  const items = rows.filter((r) => !r.skip).map((r) => r.item);
  if (!items.length) throw fail(400, "All of these questions are there already.", "csv");
  for (const [at, h] of fresh) {
    const [made] = await q(`INSERT INTO chapters (school_id, grade, subject, name, position) SELECT $1, $2, $3, $4, 1 + COALESCE(MAX(position), 0) FROM chapters WHERE school_id IS NOT DISTINCT FROM $1 AND grade = $2 AND subject = $3 RETURNING id`,
      [schoolId, h.grade, h.subject, h.name]);
    chapters.set(at, made);
  }
  const made = await insert(q, user, schoolId, items.map(({ at, ...x }) => ({ ...x, chapter_id: chapters.get(at).id })));
  if (!(await direct(q, user, schoolId, "questions"))) await q("UPDATE questions SET state = 'sent' WHERE id = ANY($1::int[])", [made.map((r) => r.question_id)]);
  await log(q, user, "Added questions from a file", { school_id: schoolId, target: String(made.length) });
  return { waits: !(await direct(q, user, schoolId, "questions")), added: made.length };
};

module.exports = { list, create, change, tag, move, importQuestions };
