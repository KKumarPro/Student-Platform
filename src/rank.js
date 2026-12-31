"use strict";

const { fail, notFound } = require("./errors");
const { whole, log, getSchool } = require("./people");
const { SCORE } = require("./tests");

/**
 * The class rank and a student's report. The rank is counted afresh each time by class_rank in schema.js,
 * which also decides who sees which rows. The report reads only rows this person may see.
 */
const PARTS = ["attendance", "homework", "tests", "half", "annual", "practice"];
const named = (list) => Object.fromEntries(PARTS.map((name, i) => [name, list?.[i] == null ? null : Math.round(Number(list[i]) * 10) / 10]));
const number = (value) => (value === null ? null : Number(value));

const classes = async (q, schoolId) => {
  await getSchool(q, schoolId);
  return q("SELECT id, grade FROM classes WHERE school_id = $1 ORDER BY grade", [schoolId]);
};
const weightsOf = async (q, schoolId) => named((await q("SELECT weights FROM rank_weights WHERE school_id = $1", [schoolId]))[0]?.weights || [10, 15, 20, 20, 25, 10]);
const setWeights = async (q, user, schoolId, body) => {
  await getSchool(q, schoolId);
  const list = PARTS.map((name) => whole(body[name], "This", name, 0, 100));
  const sum = list.reduce((a, b) => a + b, 0);
  if (sum !== 100) throw fail(400, `Together they must be 100. Now they are ${sum}.`);
  await q("INSERT INTO rank_weights (school_id, weights) VALUES ($1, $2) ON CONFLICT (school_id) DO UPDATE SET weights = $2", [schoolId, list]);
  await log(q, user, "Changed how the class rank is counted", { school_id: schoolId, target_id: schoolId, target: PARTS.map((name, i) => `${name} ${list[i]}`).join(", ") });
};

const rank = async (q, classId) => {
  const [cls] = await q("SELECT id, grade, school_id FROM classes WHERE id = $1", [classId]);
  if (!cls) throw notFound();
  const rows = await q("SELECT * FROM class_rank($1)", [classId]);
  return {
    grade: cls.grade, weights: await weightsOf(q, cls.school_id), total: rows[0]?.total ?? 0, sections: (await q("SELECT s.name FROM sections s WHERE s.class_id = $1 ORDER BY s.name", [classId])).map((s) => s.name),
    list: rows.map((r) => ({ id: r.student_id, name: r.name, section: r.section, place: r.place, score: number(r.score), parts: named(r.parts), me: r.me, next_score: number(r.next_score), top_score: number(r.top_score) })),
  };
};
const mine = async (q) => {
  const [cls] = await q("SELECT id FROM classes"); // a student sees only their own
  if (!cls) return null;
  const { list, sections, ...rest } = await rank(q, cls.id);
  const { id, top_score, ...me } = list.find((r) => r.me);
  return { ...rest, me: { ...me, top_score }, top: list.filter((r) => r.place && r.place <= 10).map(({ id: _, next_score, top_score: __, ...r }) => r) };
};

const average = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round = (n) => (n === null ? null : Math.round(n * 10) / 10);
/** Everything about one student's year. For a teacher the database leaves out other subjects. */
const report = async (q, studentId) => {
  const [place] = await q(`SELECT s.class_id, s.id AS section_id, e.joined_at, y.id AS year_id, e.school_id FROM enrolments e JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN sections s ON s.id = e.section_id WHERE e.student_id = $1`, [studentId]);
  if (!place) return null;
  const all = await rank(q, place.class_id);
  const row = all.list.find((r) => r.id === studentId);
  const homework = await q("SELECT h.subject, h.title, h.due::text AS day, m.status FROM homework_marks m JOIN homework h ON h.id = m.homework_id AND h.year_id = $2 WHERE m.student_id = $1 AND h.checked_at IS NOT NULL ORDER BY h.due DESC", [studentId, place.year_id]);
  const exams = await q(`SELECT e.subject, e.kind, e.title, e.held_on::text AS day, m.marks::float AS got, e.out_of, e.whole_class AS counts FROM exam_marks m JOIN exams e ON e.id = m.exam_id AND e.year_id = $2
    WHERE m.student_id = $1 AND (my_role() = 'student' OR EXISTS (SELECT 1 FROM exam_sheets h WHERE h.exam_id = m.exam_id AND h.section_id = m.section_id AND h.state = 'approved')) ORDER BY e.held_on DESC`, [studentId, place.year_id]);
  const tests = await q(`SELECT t.subject, 'test' AS kind, t.title, (t.closes_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day, CASE WHEN a.test_id IS NOT NULL THEN ${SCORE} END AS got,
      COALESCE((SELECT SUM(n.marks) FROM test_questions n WHERE n.test_id = t.id), (SELECT z.marks FROM test_size(t.id) z))::int AS out_of, t.whole_class AS counts
    FROM tests t LEFT JOIN test_attempts a ON a.test_id = t.id AND a.student_id = $1
    WHERE t.year_id = $2 AND t.released_at IS NOT NULL AND (a.test_id IS NOT NULL OR ($4::timestamptz IS NULL OR t.closes_at >= $4) AND EXISTS (SELECT 1 FROM test_sections x WHERE x.test_id = t.id AND x.section_id = $3)) ORDER BY t.closes_at DESC`,
  [studentId, place.year_id, place.section_id, place.joined_at]);
  const marks = [...tests, ...exams].sort((a, b) => (a.day < b.day ? 1 : -1));
  const subjects = [...new Set([...homework, ...marks].map((x) => x.subject))].sort().map((subject) => {
    const of = (kind) => average(marks.filter((x) => x.subject === subject && x.kind === kind).map((x) => 100 * (x.got ?? 0) / x.out_of));
    const parts = { homework: average(homework.filter((x) => x.subject === subject).map((x) => ({ done: 100, part: 50, missing: 0 })[x.status])), tests: of("test"), half: of("half"), annual: of("annual") };
    const known = Object.keys(parts).filter((k) => parts[k] !== null && all.weights[k] > 0);
    const weight = known.reduce((n, k) => n + all.weights[k], 0);
    return { subject, ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round(v)])), total: weight ? round(known.reduce((n, k) => n + parts[k] * all.weights[k], 0) / weight) : null,
      marks: marks.filter((x) => x.subject === subject).map(({ subject: _, ...x }) => x) };
  });
  const attendance = await q("SELECT day::text, status FROM attendance WHERE student_id = $1 AND year_id = $2 ORDER BY day", [studentId, place.year_id]);
  const [practice] = await q(`SELECT COUNT(*)::int AS answered, COUNT(*) FILTER (WHERE correct)::int AS right, (SELECT COUNT(*)::int FROM (SELECT 1 FROM practice_answers WHERE student_id = $1 AND day > today() - 28 GROUP BY day HAVING COUNT(*) >= 5) d) AS days
    FROM practice_answers WHERE student_id = $1 AND day > today() - 28`, [studentId]);
  return { grade: all.grade, total: all.total, weights: all.weights, score: row.score, place: row.place, parts: row.parts, subjects, attendance, practice, missing: homework.filter((x) => x.status !== "done").slice(0, 5) };
};

module.exports = { PARTS, classes, weightsOf, setWeights, rank, mine, report };
