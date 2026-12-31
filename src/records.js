"use strict";

const { fail, notFound } = require("./errors");
const { UUID, SUBJECTS, text, log, getSchool, currentYear } = require("./people");
const { longText } = require("./notices");

/**
 * Attendance and homework. Who may read and write a section is decided in the database (see schema.js).
 * A day is text such as "2026-12-30", so that no time zone can move it.
 */
const STATUS = ["present", "late", "absent", "leave"];
const WORK = ["done", "part", "missing"];

const readDay = (value, field = "day") => {
  if (typeof value !== "string" || !/^20\d\d-\d\d-\d\d$/.test(value) || new Date(`${value}T00:00Z`).toJSON()?.slice(0, 10) !== value) throw fail(400, "Choose a date.", field);
  return value;
};
/** Checks [{ id, status }] against the students it must be for. */
const readList = (items, students, allowed, missing) => {
  if (!Array.isArray(items) || items.length > 500) throw fail(400, "This could not be read.");
  const given = new Map(items.map((x) => [x?.id, x?.status]));
  if (![...given.values()].every((x) => allowed.includes(x))) throw fail(400, missing);
  if (students.some((s) => !given.has(s.id))) throw fail(409, "The students of this section have changed. Load the page again.");
  return JSON.stringify(students.map((s) => ({ id: s.id, status: given.get(s.id) })));
};
const today = async (q) => (await q("SELECT today()::text AS day"))[0].day;
/** A section this person may record, or "not found". */
const sectionFor = async (q, id, subject = null) => {
  const [section] = await q(`SELECT s.id, s.school_id, c.grade, s.name, c.grade || ' ' || s.name AS label FROM sections s JOIN classes c ON c.id = s.class_id WHERE s.id = $1 AND may_record(s.id, $2)`, [id, subject]);
  if (!section) throw notFound();
  return section;
};
const studentsOf = (q, sectionId) => q(`SELECT u.id, u.name, e.roll_no FROM enrolments e JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN users u ON u.id = e.student_id AND u.active
  WHERE e.section_id = $1 ORDER BY e.roll_no, u.name`, [sectionId]);

// ── Attendance ───────────────────────────────────────────────────────────────
/** Every section of this person, and whether its register of a day is taken. */
const registers = async (q, schoolId, day) => {
  await getSchool(q, schoolId);
  const now = await today(q);
  const wanted = day ? readDay(day) : now;
  return { today: now, day: wanted, sections: await q(`
    SELECT s.id, c.grade, s.name, r.taken_by, (SELECT COUNT(*)::int FROM enrolments e JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN users u ON u.id = e.student_id AND u.active WHERE e.section_id = s.id) AS students,
      (SELECT COUNT(*)::int FROM attendance a WHERE a.section_id = s.id AND a.day = $2 AND a.status IN ('absent', 'leave')) AS away
    FROM sections s JOIN classes c ON c.id = s.class_id LEFT JOIN registers r ON r.section_id = s.id AND r.day = $2 WHERE s.school_id = $1 ORDER BY c.grade, s.name`, [schoolId, wanted]) };
};
const register = async (q, id, day) => {
  const section = await sectionFor(q, id);
  const now = await today(q);
  const wanted = day ? readDay(day) : now;
  const [taken] = await q("SELECT taken_by, taken_at FROM registers WHERE section_id = $1 AND day = $2", [id, wanted]);
  return { section, today: now, day: wanted, taken: taken || null, students: await q(`
    SELECT x.id, x.name, x.roll_no, a.status, (SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE b.status IN ('present', 'late')) / NULLIF(COUNT(*) FILTER (WHERE b.status <> 'leave'), 0))::int
        FROM attendance b JOIN school_years y ON y.id = b.year_id AND y.is_current WHERE b.student_id = x.id) AS percent
    FROM (SELECT u.id, u.name, e.roll_no FROM enrolments e JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN users u ON u.id = e.student_id AND u.active WHERE e.section_id = $1) x
    LEFT JOIN attendance a ON a.student_id = x.id AND a.day = $2 ORDER BY x.roll_no, x.name`, [id, wanted]) };
};
const TOO_OLD = "Teachers can change the last 7 days, and the school admin the last 60. A coming day can't be taken yet.";
const saveRegister = async (q, user, id, body) => {
  const section = await sectionFor(q, id);
  const day = readDay(body.day);
  const students = await studentsOf(q, id);
  if (!students.length) throw fail(400, "This section has no students.");
  const items = readList(body.items, students, STATUS, "Choose present, late, absent or leave for every student.");
  const before = await q("SELECT 1 FROM registers WHERE section_id = $1 AND day = $2", [id, day]);
  const [{ saved }] = await q("SELECT save_register($1, $2, $3::json) AS saved", [id, day, items]);
  if (!saved) throw fail(409, TOO_OLD);
  if (before.length) await log(q, user, "Changed attendance", { school_id: section.school_id, target_id: id, target: `${section.label}, ${day}` });
};
const removeRegister = async (q, user, id, day) => {
  const section = await sectionFor(q, id);
  if (!(await q("SELECT 1 FROM registers WHERE section_id = $1 AND day = $2", [id, readDay(day)])).length) throw notFound();
  const [{ removed }] = await q("SELECT remove_register($1, $2) AS removed", [id, day]);
  if (!removed) throw fail(409, TOO_OLD);
  await log(q, user, "Removed attendance", { school_id: section.school_id, target_id: id, target: `${section.label}, ${day}` });
};

// ── Homework ─────────────────────────────────────────────────────────────────
const listHomework = async (q, schoolId) => {
  await getSchool(q, schoolId);
  return q(`SELECT h.id, h.title, h.subject, h.due::text, h.author_name, c.grade || ' ' || s.name AS section, h.checked_at IS NOT NULL AS checked, h.due <= today() AS is_due,
      (SELECT COUNT(*)::int FROM homework_marks m WHERE m.homework_id = h.id AND m.status = 'missing') AS missing
    FROM homework h JOIN school_years y ON y.id = h.year_id AND y.is_current JOIN sections s ON s.id = h.section_id JOIN classes c ON c.id = s.class_id
    WHERE h.school_id = $1 ORDER BY h.due DESC, h.created_at DESC, c.grade, s.name LIMIT 200`, [schoolId]);
};
const readHomework = async (q, body, first) => {
  const due = readDay(body.due, "due");
  if (first && due < await today(q)) throw fail(400, "Choose today or a later day.", "due");
  return [text(body.title, "Title", "title", { max: 120 }), String(body.details ?? "").trim() ? longText(body.details, { name: "details", max: 1000, field: "details" }) : null, due];
};
/** One for each section, because each is checked on its own. */
const addHomework = async (q, user, schoolId, body) => {
  await getSchool(q, schoolId);
  const details = await readHomework(q, body, true);
  if (!SUBJECTS.includes(body.subject)) throw fail(400, "Choose a subject.", "subject");
  const sections = [...new Set(Array.isArray(body.sections) ? body.sections : [])];
  if (!sections.length || !sections.every((id) => UUID.test(id))) throw fail(400, "Choose at least one section.", "sections");
  const ok = await q("SELECT id FROM sections WHERE school_id = $1 AND id = ANY($2::uuid[]) AND may_record(id, $3)", [schoolId, sections, body.subject]);
  if (ok.length !== sections.length) throw fail(400, `Choose sections where you teach ${body.subject}.`, "sections");
  const year = await currentYear(q, schoolId);
  for (const section of sections) {
    await q("INSERT INTO homework (school_id, year_id, section_id, subject, title, details, due, author_id, author_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [schoolId, year.id, section, body.subject, ...details, user.id, user.name]);
  }
};
const findHomework = async (q, id) => {
  const [work] = await q(`SELECT h.id, h.school_id, h.section_id, h.title, h.details, h.subject, h.due::text, h.author_name, h.checked_at, c.grade || ' ' || s.name AS section
    FROM homework h JOIN school_years y ON y.id = h.year_id AND y.is_current JOIN sections s ON s.id = h.section_id JOIN classes c ON c.id = s.class_id WHERE h.id = $1`, [id]);
  if (!work) throw notFound();
  return work;
};
const openHomework = async (q, id) => {
  const work = await findHomework(q, id);
  const marks = new Map((await q("SELECT student_id, status FROM homework_marks WHERE homework_id = $1", [id])).map((m) => [m.student_id, m.status]));
  return { ...work, students: (await studentsOf(q, work.section_id)).map((s) => ({ ...s, status: marks.get(s.id) || null })) };
};
const changeHomework = async (q, id, body) => {
  await findHomework(q, id);
  await q("UPDATE homework SET title = $2, details = $3, due = $4 WHERE id = $1", [id, ...(await readHomework(q, body))]);
};
const checkHomework = async (q, user, id, body) => {
  const work = await findHomework(q, id);
  const students = await studentsOf(q, work.section_id);
  if (!students.length) throw fail(400, "This section has no students.");
  const items = readList(body.items, students, WORK, "Choose done, partly done or missing for every student.");
  const [{ saved }] = await q("SELECT check_homework($1, $2::json) AS saved", [id, items]);
  if (!saved) throw notFound();
  if (work.checked_at) await log(q, user, "Changed checked homework", { school_id: work.school_id, target_id: id, target: `${work.title} (${work.section}, ${work.subject})` });
};
const removeHomework = async (q, user, id) => {
  const work = await findHomework(q, id);
  if (!(await q("DELETE FROM homework WHERE id = $1 RETURNING id", [id])).length) throw notFound();
  await log(q, user, "Removed homework", { school_id: work.school_id, target_id: id, target: `${work.title} (${work.section}, ${work.subject})` });
};
/** A student's homework: what is still to do, and the last ones checked. */
const myHomework = (q) => q(`SELECT h.id, h.title, h.details, h.subject, h.due::text, h.author_name, h.checked_at IS NOT NULL AS checked, m.status, h.due < today() AS over
  FROM homework h LEFT JOIN homework_marks m ON m.homework_id = h.id AND m.student_id = my_id() ORDER BY h.due DESC, h.created_at DESC LIMIT 100`);

module.exports = { readDay, today, studentsOf, sectionFor, registers, register, saveRegister, removeRegister, listHomework, addHomework, openHomework, changeHomework, checkHomework, removeHomework, myHomework };
