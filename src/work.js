"use strict";

const { fail, notFound } = require("./errors");
const { getSchool, currentYear, log, text } = require("./people");
const { SCORE } = require("./tests");

/**
 * Supervision: what waits for the school admin, how each teacher's work goes, and how the schools grow.
 * Everything is counted from the records. "Now" is the last four weeks, "before" the four weeks before them.
 */
const DAYS = 28;
const window = (day) => ({ now: `${day} > today() - ${DAYS}`, before: `${day} > today() - ${2 * DAYS} AND ${day} <= today() - ${DAYS}` });
const PRACTICE = window("a.day"), RESULT = window("r.day");
/** Results in percent: released tests, and approved marks on paper. One row for each student and test. */
const RESULTS = `(SELECT a.school_id, a.student_id, t.subject, (t.closes_at AT TIME ZONE 'Asia/Kolkata')::date AS day, 100.0 * ${SCORE} / NULLIF((SELECT SUM(z.marks) FROM test_questions z WHERE z.test_id = t.id), 0) AS percent
    FROM test_attempts a JOIN tests t ON t.id = a.test_id AND t.released_at IS NOT NULL AND t.closes_at > NOW() - INTERVAL '${2 * DAYS + 1} days'
  UNION ALL SELECT m.school_id, m.student_id, e.subject, e.held_on, 100.0 * m.marks / e.out_of
    FROM exam_marks m JOIN exams e ON e.id = m.exam_id AND e.held_on > today() - ${2 * DAYS} JOIN exam_sheets h ON h.exam_id = m.exam_id AND h.section_id = m.section_id AND h.state = 'approved' WHERE m.marks IS NOT NULL)`;
const RESULT_SUMS = `COUNT(r.percent) FILTER (WHERE ${RESULT.now})::int AS results, COALESCE(SUM(r.percent) FILTER (WHERE ${RESULT.now}), 0)::float AS results_sum,
  COUNT(r.percent) FILTER (WHERE ${RESULT.before})::int AS results_before, COALESCE(SUM(r.percent) FILTER (WHERE ${RESULT.before}), 0)::float AS results_before_sum`;
const PRACTICE_SUMS = `COUNT(*) FILTER (WHERE ${PRACTICE.now})::int AS answers, COUNT(*) FILTER (WHERE a.correct AND ${PRACTICE.now})::int AS answers_right,
  COUNT(*) FILTER (WHERE ${PRACTICE.before})::int AS answers_before, COUNT(*) FILTER (WHERE a.correct AND ${PRACTICE.before})::int AS answers_before_right`;

const FEW = 10; // fewer answers say nothing
const percent = (part, n, least = 1) => (n >= least ? Math.round((100 * part) / n) : null);
const growth = (rows) => {
  const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
  const pair = (now, before) => ({ now, change: now === null || before === null ? null : now - before });
  return {
    practice: pair(percent(sum("answers_right"), sum("answers"), FEW), percent(sum("answers_before_right"), sum("answers_before"), FEW)),
    results: pair(percent(sum("results_sum") / 100, sum("results")), percent(sum("results_before_sum") / 100, sum("results_before"))),
  };
};

const WORK = ["syllabus", "questions", "tests", "marks", "exams"];
/** Which work of teachers waits for the school before it is in use. */
const setApprovals = async (q, user, schoolId, body) => {
  if (!Array.isArray(body.approvals) || !body.approvals.every((x) => WORK.includes(x))) throw fail(400, "Choose what needs your approval.");
  const list = WORK.filter((x) => body.approvals.includes(x));
  if (!(await q("SELECT set_approvals($1, $2) AS done", [schoolId, list]))[0].done) throw notFound();
  await log(q, user, "Changed what needs approval", { school_id: schoolId, target: list.join(", ") || "nothing" });
};
/** The school has looked at this work: ids of tests or questions, "exam/section" for marks, "8/Maths" for a syllabus. */
const check = async (q, user, schoolId, body) => {
  if (!["questions", "tests", "marks", "syllabus"].includes(body.kind) || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 1000) throw fail(400, "This could not be read.");
  const [{ n }] = await q("SELECT mark_checked($1, $2, $3) AS n", [schoolId, body.kind, body.ids.map((x) => String(x).slice(0, 100))]);
  if (n === null) throw notFound();
  if (n) await log(q, user, "Looked at the work of a teacher", { school_id: schoolId, target: text(body.name ?? body.kind, "Name", "name", { max: 160 }) });
  return { checked: n };
};

/** What waits for the school, the most urgent test first, and what teachers put into use since the school last looked. */
const approvals = async (q, schoolId) => {
  const { approvals: needed } = (await q("SELECT approvals FROM schools WHERE id = $1", [schoolId]))[0] ?? {};
  await getSchool(q, schoolId);
  const { id: year } = await currentYear(q, schoolId);
  const FOR = "ARRAY(SELECT c.grade || ' ' || s.name FROM test_sections x JOIN sections s ON s.id = x.section_id JOIN classes c ON c.id = s.class_id WHERE x.test_id = t.id ORDER BY 1) AS sections";
  const fresh = {
    tests: await q(`SELECT t.id, t.title, t.subject, t.author_name, t.opens_at, t.published_at AS since, (SELECT COUNT(*)::int FROM test_questions n WHERE n.test_id = t.id) AS questions, ${FOR}
      FROM tests t WHERE t.school_id = $1 AND t.year_id = $2 AND NOT t.checked ORDER BY t.opens_at LIMIT 100`, [schoolId, year]),
    syllabus: await q("SELECT grade, subject, author_name, changed_at AS since FROM syllabus_drafts WHERE school_id = $1 AND year_id = $2 AND earlier IS NOT NULL ORDER BY changed_at", [schoolId, year]),
    questions: await q(`SELECT h.grade, h.subject, x.author_name, COUNT(*)::int AS questions, (ARRAY_AGG(x.id))[1:1000] AS ids FROM questions x JOIN chapters h ON h.id = x.chapter_id
      WHERE x.school_id = $1 AND x.state = 'approved' AND x.active AND NOT x.checked GROUP BY h.grade, h.subject, x.author_id, x.author_name ORDER BY h.grade, h.subject, x.author_name`, [schoolId]),
    marks: await q(`SELECT e.id AS exam_id, h.section_id, e.title, e.subject, c.grade || ' ' || s.name AS section, h.sent_by AS author_name, h.decided_at AS since FROM exam_sheets h JOIN exams e ON e.id = h.exam_id
      JOIN sections s ON s.id = h.section_id JOIN classes c ON c.id = s.class_id WHERE h.school_id = $1 AND e.year_id = $2 AND h.state = 'approved' AND NOT h.checked ORDER BY h.decided_at`, [schoolId, year]),
  };
  return {
    needed, fresh,
    syllabus: await q("SELECT grade, subject, author_name, changed_at AS since FROM syllabus_drafts WHERE school_id = $1 AND year_id = $2 AND state = 'sent' ORDER BY changed_at", [schoolId, year]),
    tests: await q(`SELECT t.id, t.title, t.subject, t.author_name, t.opens_at, t.sent_at AS since, (SELECT COUNT(*)::int FROM test_questions n WHERE n.test_id = t.id) AS questions,
        ${FOR}
      FROM tests t WHERE t.school_id = $1 AND t.year_id = $2 AND t.sent_at IS NOT NULL AND t.published_at IS NULL ORDER BY t.opens_at`, [schoolId, year]),
    questions: await q(`SELECT h.grade, h.subject, x.author_name, COUNT(*)::int AS questions FROM questions x JOIN chapters h ON h.id = x.chapter_id
      WHERE x.school_id = $1 AND x.state = 'sent' GROUP BY h.grade, h.subject, x.author_id, x.author_name ORDER BY h.grade, h.subject, x.author_name`, [schoolId]),
    marks: await q(`SELECT e.id AS exam_id, h.section_id, e.title, e.subject, c.grade || ' ' || s.name AS section, h.sent_by AS author_name, h.sent_at AS since FROM exam_sheets h JOIN exams e ON e.id = h.exam_id
      JOIN sections s ON s.id = h.section_id JOIN classes c ON c.id = s.class_id WHERE h.school_id = $1 AND e.year_id = $2 AND h.state = 'sent' ORDER BY h.sent_at`, [schoolId, year]),
  };
};

/** The work of each teacher, or of one. A teacher gets only their own, because the database shows no more. */
const teachers = async (q, schoolId, teacherId = null) => {
  await getSchool(q, schoolId);
  const { id: year } = await currentYear(q, schoolId);
  const people = await q(`SELECT u.id, u.name, u.last_sign_in::text,
      (SELECT json_build_object('approved', COUNT(*) FILTER (WHERE x.state = 'approved'), 'sent', COUNT(*) FILTER (WHERE x.state = 'sent'), 'returned', COUNT(*) FILTER (WHERE x.state = 'returned')) FROM questions x WHERE x.author_id = u.id) AS questions,
      (SELECT json_build_object('approved', COUNT(*) FILTER (WHERE t.published_at IS NOT NULL), 'sent', COUNT(*) FILTER (WHERE t.published_at IS NULL AND t.sent_at IS NOT NULL),
        'returned', COUNT(*) FILTER (WHERE t.published_at IS NULL AND t.sent_at IS NULL AND t.reason IS NOT NULL), 'unreleased', COUNT(*) FILTER (WHERE t.published_at IS NOT NULL AND t.released_at IS NULL AND t.closes_at < NOW()))
        FROM tests t WHERE t.author_id = u.id AND t.year_id = $2) AS tests,
      (SELECT json_build_object('sent', COUNT(*) FILTER (WHERE d.state = 'sent'), 'returned', COUNT(*) FILTER (WHERE d.state = 'returned')) FROM syllabus_drafts d WHERE d.author_id = u.id AND d.year_id = $2) AS syllabus,
      (SELECT json_build_object('set', COUNT(*) FILTER (WHERE (k.created_at AT TIME ZONE 'Asia/Kolkata')::date > today() - ${DAYS}), 'unchecked', COUNT(*) FILTER (WHERE k.checked_at IS NULL AND k.due < today()))
        FROM homework k WHERE k.author_id = u.id AND k.year_id = $2) AS homework
    FROM users u WHERE u.school_id = $1 AND u.role = 'teacher' AND u.active AND ($3::uuid IS NULL OR u.id = $3) ORDER BY u.name`, [schoolId, year, teacherId]);
  const rows = await q(`SELECT g.teacher_id, c.grade, s.name AS section, g.subject, l.*, p.*, z.*
    FROM teaching g JOIN sections s ON s.id = g.section_id JOIN classes c ON c.id = s.class_id
    CROSS JOIN LATERAL (SELECT COUNT(*)::int AS chapters, COUNT(d.chapter_id)::int AS done, COUNT(*) FILTER (WHERE d.chapter_id IS NULL AND n.due < today())::int AS late
      FROM chapters h LEFT JOIN chapter_plans n ON n.chapter_id = h.id AND n.year_id = g.year_id LEFT JOIN chapter_progress d ON d.chapter_id = h.id AND d.section_id = g.section_id AND d.year_id = g.year_id
      WHERE (h.school_id IS NULL OR h.school_id = g.school_id) AND h.grade = c.grade AND h.subject = g.subject AND NOT COALESCE(n.left_out, FALSE)) l
    CROSS JOIN LATERAL (SELECT ${PRACTICE_SUMS} FROM enrolments e JOIN practice_answers a ON a.student_id = e.student_id AND a.day > today() - ${2 * DAYS} JOIN questions x ON x.id = a.question_id
      LEFT JOIN chapters h ON h.id = x.chapter_id LEFT JOIN lessons o ON o.slug = x.lesson WHERE e.section_id = g.section_id AND e.year_id = g.year_id AND COALESCE(h.subject, o.subject) = g.subject) p
    CROSS JOIN LATERAL (SELECT ${RESULT_SUMS} FROM enrolments e JOIN ${RESULTS} r ON r.student_id = e.student_id WHERE e.section_id = g.section_id AND e.year_id = g.year_id AND r.subject = g.subject) z
    WHERE g.school_id = $1 AND g.year_id = $2 AND ($3::uuid IS NULL OR g.teacher_id = $3) ORDER BY c.grade, s.name, g.subject`, [schoolId, year, teacherId]);
  return people.map((person) => {
    const own = rows.filter((r) => r.teacher_id === person.id);
    const sum = (key) => own.reduce((n, r) => n + r[key], 0);
    return { ...person, chapters: sum("chapters"), done: sum("done"), late: sum("late"), ...growth(own),
      classes: own.map((r) => ({ grade: r.grade, section: r.section, subject: r.subject, chapters: r.chapters, done: r.done, late: r.late, ...growth([r]) })) };
  });
};

/** For the owner: how each school does. */
const schools = async (q) => (await q(`SELECT s.id, s.name, p.*, z.*,
    (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'student' AND u.active) AS students,
    (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'teacher' AND u.active) AS teachers,
    (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'teacher' AND u.active AND u.last_sign_in > today() - 7) AS teachers_week,
    (SELECT COUNT(*)::int FROM questions x WHERE x.school_id = s.id AND x.state = 'sent')
      + (SELECT COUNT(*)::int FROM tests t WHERE t.year_id = y.id AND t.sent_at IS NOT NULL AND t.published_at IS NULL)
      + (SELECT COUNT(*)::int FROM syllabus_drafts d WHERE d.year_id = y.id AND d.state = 'sent')
      + (SELECT COUNT(*)::int FROM exam_sheets h JOIN exams e ON e.id = h.exam_id WHERE e.year_id = y.id AND h.state = 'sent') AS waiting
  FROM schools s JOIN school_years y ON y.school_id = s.id AND y.is_current
  CROSS JOIN LATERAL (SELECT ${PRACTICE_SUMS}, COUNT(DISTINCT a.student_id) FILTER (WHERE ${PRACTICE.now})::int AS practising, COUNT(DISTINCT a.student_id) FILTER (WHERE ${PRACTICE.before})::int AS practising_before
    FROM practice_answers a WHERE a.school_id = s.id AND a.day > today() - ${2 * DAYS}) p
  CROSS JOIN LATERAL (SELECT ${RESULT_SUMS} FROM ${RESULTS} r WHERE r.school_id = s.id) z
  WHERE s.active ORDER BY s.name`)).map((r) => ({ id: r.id, name: r.name, students: r.students, teachers: r.teachers, teachers_week: r.teachers_week, waiting: r.waiting, practising: r.practising, practising_change: r.practising - r.practising_before, ...growth([r]) }));

module.exports = { setApprovals, check, approvals, teachers, schools };
