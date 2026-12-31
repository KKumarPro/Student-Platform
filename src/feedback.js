"use strict";

const { fail, notFound } = require("./errors");
const { log } = require("./people");
const { longText } = require("./notices");

/** Notes from a teacher to one student. Who may read or write one is decided in schema.js. */
const COLUMNS = "id, author_name, subject, body, created_at, read_at";

/** For the student, who has read them by opening this. */
const mine = async (q) => {
  const list = await q(`SELECT ${COLUMNS} FROM feedback ORDER BY created_at DESC LIMIT 100`);
  await q("UPDATE feedback SET read_at = NOW() WHERE read_at IS NULL");
  return list;
};

/** What this teacher teaches the student now. Empty for everyone else. */
const subjects = async (q, user, studentId) => user.role !== "teacher" ? [] : (await q(`
  SELECT DISTINCT t.subject FROM teaching t JOIN enrolments e ON e.section_id = t.section_id AND e.year_id = t.year_id
  JOIN school_years y ON y.id = t.year_id AND y.is_current WHERE t.teacher_id = $1 AND e.student_id = $2 ORDER BY 1`, [user.id, studentId])).map((r) => r.subject);

const about = async (q, user, studentId) => ({
  list: await q(`SELECT ${COLUMNS} FROM feedback WHERE student_id = $1 ORDER BY created_at DESC LIMIT 100`, [studentId]),
  subjects: await subjects(q, user, studentId),
});

const write = async (q, user, studentId, body) => {
  const [student] = await q("SELECT id, name, school_id FROM users WHERE id = $1 AND role = 'student' AND active", [studentId]);
  const allowed = await subjects(q, user, studentId);
  if (!student || !allowed.length) throw notFound();
  const words = longText(body.body, { name: "feedback", max: 1000 });
  if (!allowed.includes(body.subject)) throw fail(400, "Choose a subject.", "subject");
  const [note] = await q("INSERT INTO feedback (school_id, student_id, author_id, author_name, subject, body) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    [student.school_id, studentId, user.id, user.name, body.subject, words]);
  await log(q, user, "Wrote feedback", { school_id: student.school_id, target_id: studentId, target: student.name });
  return note;
};

const remove = async (q, user, id) => {
  const [gone] = await q("DELETE FROM feedback WHERE id = $1 RETURNING school_id, student_id", [id]);
  if (!gone) throw notFound();
  const [student] = await q("SELECT name FROM users WHERE id = $1", [gone.student_id]);
  await log(q, user, "Removed feedback", { school_id: gone.school_id, target_id: gone.student_id, target: student?.name });
};

module.exports = { mine, about, write, remove };
