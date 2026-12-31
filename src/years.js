"use strict";

const { fail } = require("./errors");
const { log, getSchool, currentYear } = require("./people");

/**
 * Moving a whole school to its next year. The old year stays as it was. For two weeks the change
 * can be taken back, which removes the new year and everything entered for it.
 */
const UNDO_DAYS = 14;
const nextName = (name) => {
  const start = Number(name.slice(0, 4)) + 1;
  return `${start}-${String(start + 1).slice(2)}`;
};
const label = (s) => `${s.grade} ${s.name}`;

/** The current sections with their students, and where each would go. */
const plan = async (q, schoolId) => {
  await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  const next = nextName(year.name);
  const sections = await q(`
    SELECT s.id, c.grade, s.name,
      COALESCE(json_agg(json_build_object('id', u.id, 'name', u.name, 'roll_no', e.roll_no) ORDER BY e.roll_no, u.name) FILTER (WHERE u.id IS NOT NULL), '[]') AS students
    FROM sections s JOIN classes c ON c.id = s.class_id LEFT JOIN enrolments e ON e.section_id = s.id AND e.year_id = $2 LEFT JOIN users u ON u.id = e.student_id AND u.active
    WHERE s.school_id = $1 GROUP BY s.id, c.grade ORDER BY c.grade, s.name`, [schoolId, year.id]);
  const highest = Math.max(0, ...sections.map((s) => s.grade));
  for (const s of sections) s.to = s.grade === highest ? null : `${s.grade + 1} ${s.name}`;
  const [{ n: unplaced }] = await q(`SELECT COUNT(*)::int AS n FROM users u WHERE u.school_id = $1 AND u.role = 'student' AND u.active
    AND NOT EXISTS (SELECT 1 FROM enrolments e WHERE e.student_id = u.id AND e.year_id = $2)`, [schoolId, year.id]);
  // A second click must not move everybody up twice: the next year may start at most 6 months from now
  const ready = new Date(Number(next.slice(0, 4)), 3, 1) - Date.now() < 183 * 864e5;
  return { year: year.name, next, ready, sections, unplaced, undo: await undoable(q, schoolId) };
};

const undoable = async (q, schoolId) => {
  const [now] = await q(`SELECT id, name, created_at::text FROM school_years WHERE school_id = $1 AND is_current AND created_at > NOW() - $2 * INTERVAL '1 day'`, [schoolId, UNDO_DAYS]);
  const [before] = now ? await q("SELECT id, name FROM school_years WHERE school_id = $1 AND name < $2 ORDER BY name DESC LIMIT 1", [schoolId, now.name]) : [];
  return before ? { from: now.name, to: before.name } : null;
};

const start = async (q, user, schoolId, body) => {
  await q("SELECT pg_advisory_xact_lock(hashtext($1))", [schoolId]);
  const now = await plan(q, schoolId);
  if (body.next !== now.next) throw fail(409, "The school year has changed meanwhile. Load the page again.");
  if (!now.ready) throw fail(400, `It is too early to start ${now.next}.`);
  const moves = new Map((Array.isArray(body.moves) ? body.moves : []).map((m) => [m?.section_id, m?.to]));
  const stay = new Set(Array.isArray(body.stay) ? body.stay : []);
  const everyone = new Set(now.sections.flatMap((s) => s.students.map((x) => x.id)));
  if ([...stay].some((id) => !everyone.has(id))) throw fail(409, "The students have changed meanwhile. Load the page again.");

  const full = now.sections.filter((s) => s.students.length);
  const ids = new Map(now.sections.map((s) => [label(s), s.id]));
  const from = new Map(); // how many sections come together in one
  for (const s of full) {
    if (!moves.has(s.id)) throw fail(400, `Choose where ${label(s)} goes.`);
    const to = moves.get(s.id);
    if (to !== null && !/^([1-9]|1[0-2]) [A-Z0-9]{1,10}$/.test(to)) throw fail(400, `Choose where ${label(s)} goes.`);
    if (to) from.set(to, (from.get(to) || 0) + 1);
  }
  for (const to of from.keys()) {
    if (ids.has(to)) continue;
    const [grade, name] = to.split(" ");
    await q("INSERT INTO classes (school_id, grade) VALUES ($1, $2) ON CONFLICT DO NOTHING", [schoolId, grade]);
    ids.set(to, (await q("INSERT INTO sections (school_id, class_id, name) SELECT $1, id, $3 FROM classes WHERE school_id = $1 AND grade = $2 RETURNING id", [schoolId, grade, name]))[0].id);
  }

  const old = await currentYear(q, schoolId);
  await q("UPDATE school_years SET is_current = FALSE WHERE id = $1", [old.id]);
  const [year] = await q("INSERT INTO school_years (school_id, name, is_current) VALUES ($1, $2, TRUE) RETURNING id", [schoolId, now.next]);
  const places = [], leaving = [];
  for (const s of full) for (const student of s.students) {
    const to = moves.get(s.id);
    if (stay.has(student.id)) places.push({ id: student.id, section_id: s.id, roll_no: null });
    else if (to) places.push({ id: student.id, section_id: ids.get(to), roll_no: from.get(to) === 1 ? student.roll_no : null });
    else leaving.push(student.id);
  }
  await q(`INSERT INTO enrolments (school_id, student_id, year_id, section_id, roll_no)
    SELECT $2, id, $3, section_id, roll_no FROM jsonb_to_recordset($1::jsonb) AS p (id UUID, section_id UUID, roll_no INT)`, [JSON.stringify(places), schoolId, year.id]);
  // left_at is the start of the new year, so undo finds exactly these
  await q("UPDATE users SET active = FALSE, left_at = y.created_at FROM school_years y WHERE y.id = $2 AND users.id = ANY($1::uuid[])", [leaving, year.id]);
  if (body.keep_teachers === true) {
    await q(`INSERT INTO teaching (school_id, teacher_id, year_id, section_id, subject)
      SELECT t.school_id, t.teacher_id, $2, t.section_id, t.subject FROM teaching t JOIN users u ON u.id = t.teacher_id AND u.active WHERE t.year_id = $1`, [old.id, year.id]);
  }
  // Chapters left out stay out, and the dates move by a year
  await q("INSERT INTO chapter_plans (school_id, year_id, chapter_id, due, left_out) SELECT school_id, $2, chapter_id, (due + INTERVAL '1 year')::date, left_out FROM chapter_plans WHERE year_id = $1", [old.id, year.id]);
  await log(q, user, "Started a school year", { school_id: schoolId, target_id: year.id, target: `${now.next}: ${places.length - stay.size} moved up, ${stay.size} kept back, ${leaving.length} left` });
  return { year: now.next, moved: places.length - stay.size, stayed: stay.size, left: leaving.length };
};

const undo = async (q, user, schoolId) => {
  await getSchool(q, schoolId);
  await q("SELECT pg_advisory_xact_lock(hashtext($1))", [schoolId]);
  const can = await undoable(q, schoolId);
  if (!can) throw fail(400, "This can no longer be taken back.");
  const find = async (name) => (await q("SELECT id FROM school_years WHERE school_id = $1 AND name = $2", [schoolId, name]))[0].id;
  const [now, before] = [await find(can.from), await find(can.to)];
  const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM enrolments e WHERE e.year_id = $1
    AND NOT EXISTS (SELECT 1 FROM enrolments o WHERE o.student_id = e.student_id AND o.year_id = $2)`, [now, before]);
  if (n) throw fail(409, `${n} ${n === 1 ? "student was" : "students were"} added in ${can.from}. They would lose their section, so this can't be taken back.`);
  const [used] = await q("SELECT EXISTS (SELECT 1 FROM tests WHERE year_id = $1) AS tests, EXISTS (SELECT 1 FROM registers WHERE year_id = $1) AS attendance, EXISTS (SELECT 1 FROM homework WHERE year_id = $1) AS homework, EXISTS (SELECT 1 FROM exams WHERE year_id = $1) AS marks, EXISTS (SELECT 1 FROM chapter_progress WHERE year_id = $1) AS \"finished chapters\"", [now]);
  const lost = Object.keys(used).filter((k) => used[k]);
  if (lost.length) throw fail(409, `${can.from} already has ${lost.join(", ")}. They would be lost, so this can't be taken back.`);
  await q("UPDATE users SET active = TRUE, left_at = NULL FROM school_years y WHERE y.id = $1 AND users.school_id = y.school_id AND users.left_at = y.created_at", [now]);
  // Tables with marks must refer to school_years with ON DELETE RESTRICT, so that marks are never lost here
  await q("DELETE FROM school_years WHERE id = $1", [now]);
  await q("UPDATE school_years SET is_current = TRUE WHERE id = $1", [before]);
  await log(q, user, "Went back to a school year", { school_id: schoolId, target_id: before, target: can.to });
  return { year: can.to };
};

module.exports = { plan, start, undo };
