"use strict";

const { fail, notFound } = require("./errors");
const { SUBJECTS, text, whole, log, getSchool, currentYear, unique, direct } = require("./people");

/**
 * Chapters of each class and subject, when a school wants them finished, and what each section has finished.
 * Shared chapters belong to no school; there `schoolId` is null. A teacher ticks off chapters
 * and changes the syllabus of their class and subject, or proposes changes where the school wants to approve them first.
 */
const number = (value) => {
  if (!/^\d{1,9}$/.test(String(value))) throw notFound();
  return Number(value);
};
const ORDER = "h.grade, h.subject, h.school_id IS NOT NULL, h.position, h.id";

/** The chapters this person can put a question into, or for `all` everyone's of the school. */
const chapters = (q, schoolId) => q(`SELECT h.id, h.grade, h.subject, h.name, h.topics, h.school_id IS NULL AS shared,
    (SELECT COUNT(*)::int FROM questions x WHERE x.chapter_id = h.id AND x.state = 'approved' AND x.active AND (x.school_id IS NULL OR x.school_id = $1)) AS questions
  FROM chapters h WHERE chapter_fits(h.id, $1) ORDER BY ${ORDER}`, [schoolId]);

const SECTIONS = `SELECT s.id, c.grade, s.name FROM sections s JOIN classes c ON c.id = s.class_id WHERE s.school_id = $1`;
/** Who teaches what: all pairs for staff, a teacher's own for a teacher. */
const reach = async (q, user) => {
  if (user.role !== "teacher") return () => true;
  const own = new Set((await q("SELECT section_id, subject FROM my_teaching()")).map((t) => `${t.section_id}/${t.subject}`));
  return (section, subject) => own.has(`${section.id}/${subject}`);
};
const planned = (q, schoolId, yearId, grade = null, subject = null) => q(`SELECT h.id, h.grade, h.subject, h.name, h.topics, h.school_id IS NULL AS shared, p.due::text, COALESCE(p.left_out, FALSE) AS left_out, COALESCE(p.due < today(), FALSE) AS past,
    (SELECT COUNT(*)::int FROM questions x WHERE x.chapter_id = h.id AND x.state = 'approved' AND x.active AND (x.school_id IS NULL OR x.school_id = $1)) AS questions
  FROM chapters h LEFT JOIN chapter_plans p ON p.chapter_id = h.id AND p.year_id = $2
  WHERE (h.school_id IS NULL OR h.school_id = $1) AND h.grade IN (SELECT grade FROM classes WHERE school_id = $1) AND ($3::int IS NULL OR h.grade = $3) AND ($4::text IS NULL OR h.subject = $4) ORDER BY ${ORDER}`, [schoolId, yearId, grade, subject]);

/** Every class and subject with chapters, and how far each section is. */
const overview = async (q, user, schoolId) => {
  await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  const teaches = await reach(q, user);
  const sections = await q(`${SECTIONS} AND EXISTS (SELECT 1 FROM enrolments e WHERE e.section_id = s.id AND e.year_id = $2) ORDER BY c.grade, s.name`, [schoolId, year.id]);
  const done = new Set((await q("SELECT section_id, chapter_id FROM chapter_progress WHERE year_id = $1", [year.id])).map((d) => `${d.section_id}/${d.chapter_id}`));
  const drafts = new Map((await q("SELECT grade, subject, state FROM syllabus_drafts WHERE year_id = $1 AND state <> 'live'", [year.id])).map((d) => [`${d.grade}/${d.subject}`, d.state]));
  const groups = new Map();
  for (const h of await planned(q, schoolId, year.id)) {
    if (h.left_out) continue;
    const key = `${h.grade}/${h.subject}`;
    if (!groups.has(key)) groups.set(key, { grade: h.grade, subject: h.subject, chapters: [] });
    groups.get(key).chapters.push(h);
  }
  // What is taught but has no chapters yet, so that someone starts it
  for (const g of await q("SELECT DISTINCT c.grade, t.subject FROM teaching t JOIN sections s ON s.id = t.section_id JOIN classes c ON c.id = s.class_id WHERE t.year_id = $1", [year.id])) {
    if (!groups.has(`${g.grade}/${g.subject}`)) groups.set(`${g.grade}/${g.subject}`, { ...g, chapters: [] });
  }
  return [...groups.values()].sort((a, b) => a.grade - b.grade || (a.subject < b.subject ? -1 : 1)).map(({ chapters: list, ...g }) => ({ ...g, draft: drafts.get(`${g.grade}/${g.subject}`) ?? null, chapters: list.length, sections: sections.filter((s) => s.grade === g.grade && teaches(s, g.subject)).map((s) => ({
    id: s.id, name: s.name, done: list.filter((h) => done.has(`${s.id}/${h.id}`)).length, late: list.filter((h) => h.past && !done.has(`${s.id}/${h.id}`)).length })) }))
    .filter((g) => user.role !== "teacher" || g.sections.length);
};

const readClass = ({ grade, subject }) => {
  if (!SUBJECTS.includes(subject)) throw fail(400, "Choose a subject.", "subject");
  return [whole(grade, "Class", "grade", 1, 12), subject];
};
/** One class and subject: every chapter with its date, and when each section finished it. */
const open = async (q, user, schoolId, query) => {
  const [grade, subject] = readClass(query);
  await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  const teaches = await reach(q, user);
  const sections = (await q(`${SECTIONS} AND c.grade = $2 ORDER BY s.name`, [schoolId, grade])).filter((s) => teaches(s, subject));
  if (user.role === "teacher" && !sections.length) throw notFound();
  const done = await q("SELECT section_id, chapter_id, day::text, marked_by FROM chapter_progress WHERE year_id = $1 AND section_id = ANY($2::uuid[])", [year.id, sections.map((s) => s.id)]);
  const list = await planned(q, schoolId, year.id, grade, subject);
  const draft = await draftOf(q, year.id, grade, subject);
  const fresh = draft?.earlier && user.role !== "teacher" ? { author_name: draft.author_name, changed_at: draft.changed_at, earlier: draft.earlier } : null; // since the school last looked
  if (draft) { draft.items = merge(list, draft.items); delete draft.author_id; delete draft.earlier; }
  return { grade, subject, sections, fresh, direct: await direct(q, user, schoolId, "syllabus"), draft: draft?.state === "live" ? null : draft, chapters: list.map((h) => ({ ...h, done: done.filter((d) => d.chapter_id === h.id).map(({ chapter_id: _, ...d }) => d) })) };
};

// ── What teachers propose ────────────────────────────────────────────────────
const draftOf = async (q, yearId, grade, subject, lock = "") =>
  (await q(`SELECT items, state, earlier, reason, author_id, author_name, decided_by, changed_at::text FROM syllabus_drafts WHERE year_id = $1 AND grade = $2 AND subject = $3 ${lock}`, [yearId, grade, subject]))[0] ?? null;
const readTopics = (value) => {
  const lines = Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/);
  const topics = [...new Set(lines.filter((x) => String(x).trim()).map((x) => text(x, "Topic", "topics", { max: 120 })))];
  if (topics.length > 30) throw fail(400, "A chapter can have at most 30 topics.", "topics");
  return topics;
};
const readDue = (due) => {
  if (due == null || due === "") return null;
  if (!/^20\d\d-\d\d-\d\d$/.test(due) || Number.isNaN(Date.parse(due)) || new Date(due).toISOString().slice(0, 10) !== due) throw fail(400, "Choose a date.", "due");
  return due;
};
const asItem = (h) => ({ id: h.id, name: h.name, topics: h.topics, due: h.due, left_out: h.left_out, removed: h.removed === true }); // always in this order, so that two can be compared
/** The proposal on top of the syllabus as it is now: what was removed meanwhile is gone, what was added meanwhile stays */
const merge = (live, items) => {
  const known = new Map(live.map((h) => [h.id, h]));
  const kept = items.filter((x) => x.id === null || known.has(x.id)).map((x) => (known.get(x.id)?.shared ? { ...x, name: known.get(x.id).name, topics: known.get(x.id).topics, removed: false } : x));
  const named = new Set(kept.map((x) => x.id));
  const list = [...kept, ...live.filter((h) => !named.has(h.id))].map(asItem);
  const shared = (x) => known.get(x.id)?.shared === true;
  return [...list.filter(shared), ...list.filter((x) => !shared(x))]; // the order everywhere: shared ones first
};
const readItems = (live, items) => {
  if (!Array.isArray(items) || items.length > 80) throw fail(400, "A subject can have at most 80 chapters.");
  const known = new Set(live.map((h) => h.id)), ids = items.map((x) => x?.id).filter((id) => id != null);
  if (!ids.every((id) => known.has(id)) || new Set(ids).size < ids.length) throw fail(409, "The chapters have changed meanwhile. Load the page again.");
  const list = merge(live, items.map((x) => ({ id: x?.id ?? null, name: text(x?.name, "Chapter name", "name", { max: 120 }), topics: readTopics(x?.topics), due: readDue(x?.due), left_out: x?.left_out === true, removed: x?.id != null && x.removed === true })));
  const names = list.filter((x) => !x.removed).map((x) => x.name.toLowerCase());
  const twin = list.filter((x) => !x.removed)[names.findIndex((n, i) => names.indexOf(n) !== i)]?.name;
  if (twin) throw fail(400, `Two chapters are called "${twin}".`, "name");
  return list;
};
const place = async (q, schoolId, body) => {
  const [grade, subject] = readClass(body);
  await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  return { grade, subject, year, live: await planned(q, schoolId, year.id, grade, subject), draft: await draftOf(q, year.id, grade, subject, "FOR UPDATE") };
};
const saveDraft = async (q, user, schoolId, body) => {
  const { grade, subject, year, live, draft } = await place(q, schoolId, body);
  if (!(await q("SELECT teaches($1, $2) AS yes", [grade, subject]))[0].yes) throw notFound();
  if (draft?.state === "sent") throw fail(409, "This is waiting for approval. Take it back first.");
  const items = readItems(live, body.items);
  await q(`INSERT INTO syllabus_drafts (school_id, year_id, grade, subject, items, author_id, author_name) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
    ON CONFLICT (year_id, grade, subject) DO UPDATE SET items = EXCLUDED.items, state = CASE syllabus_drafts.state WHEN 'live' THEN 'draft' ELSE syllabus_drafts.state END, author_id = EXCLUDED.author_id, author_name = EXCLUDED.author_name, changed_at = clock_timestamp()`, [schoolId, year.id, grade, subject, JSON.stringify(items), user.id, user.name]);
};
/** Makes the proposal the syllabus. */
const apply = async (q, schoolId, yearId, grade, subject, live, items) => {
  const list = merge(live, items);
  try {
    await q("DELETE FROM chapters WHERE id = ANY($1::int[])", [list.filter((x) => x.removed).map((x) => x.id)]);
  } catch (err) {
    if (["23503", "23001"].includes(err.code)) throw fail(409, "A chapter to be removed has questions, or a section has finished it. Send this back, so that it is left out instead.");
    throw err;
  }
  const shared = new Set(live.filter((h) => h.shared).map((h) => h.id));
  // Out of the way first, so that two chapters can swap their names
  const old = new Map(live.map((h) => [h.id, h.name]));
  await q("UPDATE chapters SET name = '~' || id WHERE id = ANY($1::int[])", [list.filter((x) => x.id !== null && !x.removed && !shared.has(x.id) && old.get(x.id) !== x.name).map((x) => x.id)]);
  for (const [i, x] of list.entries()) {
    if (x.removed) continue;
    await unique(async () => {
      if (x.id === null) [{ id: x.id }] = await q("INSERT INTO chapters (school_id, grade, subject, name, position, topics) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id", [schoolId, grade, subject, x.name, i + 1, x.topics]);
      else if (!shared.has(x.id)) await q("UPDATE chapters SET name = $2, position = $3, topics = $4 WHERE id = $1", [x.id, x.name, i + 1, x.topics]);
    }, `Another chapter is called "${x.name}" already.`, "name");
  }
  await savePlan(q, schoolId, yearId, list.filter((x) => !x.removed));
};
const same = (live, items) => JSON.stringify(merge(live, items)) === JSON.stringify(live.map(asItem));
const moveDraft = async (q, user, schoolId, body) => {
  const { grade, subject, year, live, draft } = await place(q, schoolId, body);
  if (!draft || draft.state === "live") throw notFound();
  const about = { school_id: schoolId, target: `Class ${grade} ${subject}` };
  const at = [year.id, grade, subject], WHERE = "WHERE year_id = $1 AND grade = $2 AND subject = $3";
  if (user.role === "teacher") {
    if (body.step === "send" && draft.state !== "sent") {
      if (same(live, draft.items)) throw fail(400, "Nothing is different from the present syllabus.");
      await q(`UPDATE syllabus_drafts SET state = 'sent', reason = NULL, author_id = $4, author_name = $5, changed_at = clock_timestamp() ${WHERE}`, [...at, user.id, user.name]);
      return log(q, user, "Sent a syllabus for approval", about);
    }
    if (body.step === "take_back" && draft.state === "sent") return void await q(`UPDATE syllabus_drafts SET state = 'draft', author_id = $4, author_name = $5, changed_at = clock_timestamp() ${WHERE}`, [...at, user.id, user.name]);
    if (body.step === "publish") {
      if (!(await direct(q, user, schoolId, "syllabus"))) throw fail(403, "Your school approves the syllabus. Send it for approval.");
      if (same(live, draft.items)) throw fail(400, "Nothing is different from the present syllabus.");
      await apply(q, schoolId, year.id, grade, subject, live, draft.items);
      await q(`UPDATE syllabus_drafts SET state = 'live', items = '[]', earlier = COALESCE(earlier, $6::jsonb), reason = NULL, author_id = $4, author_name = $5, changed_at = clock_timestamp() ${WHERE}`, [...at, user.id, user.name, JSON.stringify(live.map(asItem))]);
      return log(q, user, "Changed a syllabus", about);
    }
    if (body.step === "discard" && draft.state !== "sent" && draft.earlier) return void await q(`UPDATE syllabus_drafts SET state = 'live', items = '[]' ${WHERE}`, at); // the school has still to look at the last change
    if (body.step === "discard" && draft.state !== "sent") return void await q(`DELETE FROM syllabus_drafts ${WHERE}`, at);
  } else if (["approve", "return"].includes(body.step) && draft.state === "sent") {
    if (body.changed_at !== draft.changed_at) throw fail(409, "The teacher has changed this meanwhile. Load the page again.");
    if (body.step === "return") {
      const reason = text(body.reason, "Reason", "reason", { max: 300 });
      await q(`UPDATE syllabus_drafts SET state = 'returned', reason = $4, decided_by = $5, changed_at = clock_timestamp() ${WHERE}`, [...at, reason, user.name]);
      return log(q, user, "Sent a syllabus back", { ...about, target: `${about.target}: ${reason}` });
    }
    await apply(q, schoolId, year.id, grade, subject, live, draft.items);
    await q(`DELETE FROM syllabus_drafts ${WHERE}`, at);
    return log(q, user, "Approved a syllabus", { ...about, target: `${about.target}, by ${draft.author_name}` });
  }
  throw fail(409, "This has changed meanwhile. Load the page again.");
};

// ── What staff change themselves ─────────────────────────────────────────────
/** One chapter per line. Without a school the owner adds shared ones. */
const add = async (q, user, schoolId, body) => {
  if (schoolId) await getSchool(q, schoolId);
  const [grade, subject] = readClass(body);
  const names = [...new Set(String(body.names ?? "").split(/\r?\n/).filter((x) => x.trim()).map((x) => text(x, "Chapter name", "names", { max: 120 })))];
  if (!names.length) throw fail(400, "Write at least one chapter.", "names");
  if (names.length > 60) throw fail(400, "Add at most 60 chapters at a time.", "names");
  if (schoolId && !(await q("SELECT 1 FROM classes WHERE school_id = $1 AND grade = $2", [schoolId, grade])).length) throw fail(400, `The school has no Class ${grade}.`, "grade");
  const [known] = await q("SELECT name FROM chapters WHERE grade = $1 AND subject = $2 AND (school_id IS NULL OR school_id = $3) AND LOWER(name) = ANY($4::text[]) LIMIT 1", [grade, subject, schoolId, names.map((n) => n.toLowerCase())]);
  if (known) throw fail(409, `"${known.name}" is already there.`, "names");
  await unique(() => q(`INSERT INTO chapters (school_id, grade, subject, name, position) SELECT $1, $2, $3, n.name, n.place + (SELECT COALESCE(MAX(position), 0) FROM chapters WHERE school_id IS NOT DISTINCT FROM $1 AND grade = $2 AND subject = $3)
    FROM UNNEST($4::text[]) WITH ORDINALITY AS n (name, place)`, [schoolId, grade, subject, names]), "Two chapters have the same name.", "names");
  await log(q, user, "Added chapters", { school_id: schoolId, target: `Class ${grade} ${subject}, ${names.length}` });
  return { added: names.length };
};

/** A chapter this person may change: staff their school's, the owner also the shared ones. */
const own = async (q, id) => {
  const [chapter] = await q("SELECT id, school_id, grade, subject, name, position FROM chapters WHERE id = $1 FOR UPDATE", [number(id)]);
  if (!chapter) throw notFound();
  return chapter;
};
const change = async (q, id, body) => {
  const h = await own(q, id);
  if (body.move) { // changes places with its neighbour
    const up = body.move === "up";
    const list = await q("SELECT id FROM chapters WHERE school_id IS NOT DISTINCT FROM $1 AND grade = $2 AND subject = $3 ORDER BY position, id", [h.school_id, h.grade, h.subject]);
    const at = list.findIndex((x) => x.id === h.id), to = at + (up ? -1 : 1);
    if (!list[to]) return;
    [list[at], list[to]] = [list[to], list[at]];
    await q("UPDATE chapters SET position = n.place FROM UNNEST($1::int[]) WITH ORDINALITY AS n (id, place) WHERE chapters.id = n.id", [list.map((x) => x.id)]);
    return;
  }
  await unique(() => q("UPDATE chapters SET name = $2, topics = COALESCE($3, topics) WHERE id = $1", [h.id, text(body.name, "Chapter name", "name", { max: 120 }), body.topics === undefined ? null : readTopics(body.topics)]), "Another chapter has this name.", "name");
};
const remove = async (q, user, id) => {
  const h = await own(q, id);
  try {
    await q("DELETE FROM chapters WHERE id = $1", [h.id]);
  } catch (err) {
    if (["23503", "23001"].includes(err.code)) throw fail(409, h.school_id ? "This chapter has questions, or a section has finished it. Leave it out of the syllabus instead." : "This chapter has questions, or a school uses it.");
    throw err;
  }
  await log(q, user, "Removed a chapter", { school_id: h.school_id, target: `${h.name}, Class ${h.grade} ${h.subject}` });
};

const savePlan = (q, schoolId, yearId, items) => q(`INSERT INTO chapter_plans (school_id, year_id, chapter_id, due, left_out) SELECT $1, $2, x.id, x.due, x.left_out FROM json_to_recordset($3::json) AS x (id INT, due DATE, left_out BOOLEAN)
  ON CONFLICT (year_id, chapter_id) DO UPDATE SET due = EXCLUDED.due, left_out = EXCLUDED.left_out`, [schoolId, yearId, JSON.stringify(items)]);
/** The dates of one class and subject: [{ id, due, left_out }] */
const plan = async (q, user, schoolId, body) => {
  const [grade, subject] = readClass(body);
  await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  const known = new Set((await planned(q, schoolId, year.id, grade, subject)).map((h) => h.id));
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.every((x) => known.has(x?.id)) || new Set(items.map((x) => x.id)).size < items.length) throw fail(409, "The chapters have changed meanwhile. Load the page again.");
  await savePlan(q, schoolId, year.id, items.map((x) => ({ id: x.id, due: readDue(x.due), left_out: x.left_out === true })));
  await log(q, user, "Changed the syllabus plan", { school_id: schoolId, target: `Class ${grade} ${subject}` });
};

const mark = async (q, sectionId, id, body) => {
  const day = body.day ?? null;
  if (day !== null && (typeof day !== "string" || !/^20\d\d-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) throw fail(400, "Choose a day.", "day");
  const [{ done }] = await q("SELECT mark_chapter($1, $2, $3) AS done", [sectionId, number(id), day]);
  if (done === null) throw notFound();
  if (!done) throw fail(400, "Choose a day of the last year, not one to come.", "day");
};

module.exports = { chapters, overview, open, saveDraft, moveDraft, add, change, remove, plan, mark };
