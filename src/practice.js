"use strict";

const { fail, notFound } = require("./errors");
const { lessons, questions } = require("./content");

/**
 * The student's daily five, lessons, mistakes, streak and badges. Which questions a student gets
 * and whether an answer is right is decided in the database (see schema.js). This file only reads,
 * and the rules let it read nothing but the student's own rows.
 */
const SET = 10;
const FULL_DAY = 5; // answers that make a day count for the streak
const PLACE = "LEFT JOIN lessons l ON l.slug = x.lesson LEFT JOIN chapters h ON h.id = x.chapter_id";
const ABOUT = "x.id, l.slug, COALESCE(h.subject, l.subject) AS subject, COALESCE(h.name, l.topic) AS topic, x.kind, x.text, x.options, x.picture_id AS picture";

/** Adds lessons and questions that are new. Never changes one that is there. */
const addContent = async (q) => {
  await q(`INSERT INTO lessons (slug, subject, topic, grade_min, grade_max, position, idea, points, example)
    SELECT slug, subject, topic, grade_min, grade_max, position, idea, points, example
    FROM json_to_recordset($1::json) AS x (slug TEXT, subject TEXT, topic TEXT, grade_min INT, grade_max INT, position INT, idea TEXT, points TEXT[], example TEXT)
    ON CONFLICT DO NOTHING`, [JSON.stringify(lessons)]);
  await q(`WITH x AS (SELECT * FROM json_to_recordset($1::json) AS x (key TEXT, lesson TEXT, text TEXT, options TEXT[], answer INT, explanation TEXT)),
      added AS (INSERT INTO questions (key, lesson, text, options) SELECT key, lesson, text, options FROM x ON CONFLICT DO NOTHING RETURNING id, key)
    INSERT INTO answer_keys (question_id, answer, explanation) SELECT added.id, x.answer, x.explanation FROM added JOIN x USING (key)`, [JSON.stringify(questions)]);
};

// ── Practising ───────────────────────────────────────────────────────────────
const daily = (q) => q(`
  SELECT ${ABOUT}, a.choice, a.correct
  FROM UNNEST(todays_five()) WITH ORDINALITY AS d (id, place) JOIN questions x ON x.id = d.id ${PLACE}
  LEFT JOIN practice_answers a ON a.question_id = x.id AND a.day = today() AND a.student_id = my_id() ORDER BY d.place`);

const session = async (q, { kind, topic }) => {
  let list;
  if (kind === "daily") list = await daily(q);
  else if (kind === "mistakes") {
    list = await q(`SELECT ${ABOUT} FROM review_items r JOIN questions x ON x.id = r.question_id ${PLACE}
      WHERE r.due <= today() ORDER BY r.due, r.question_id LIMIT ${SET}`);
  } else if (kind === "topic" || kind === "chapter") {
    // The ones seen least come first
    list = await q(`SELECT ${ABOUT} FROM questions x ${PLACE} LEFT JOIN practice_answers a ON a.question_id = x.id
      WHERE ${kind === "topic" ? "l.slug = $1" : "h.id::text = $1"} GROUP BY x.id, l.slug, h.id ORDER BY COUNT(a.day), MAX(a.day) NULLS FIRST, RANDOM() LIMIT ${SET}`, [String(topic ?? "")]);
    if (!list.length) throw notFound();
  } else throw notFound();
  return { questions: list, badges: (await badges(q)).filter((b) => b.earned).map((b) => b.id) };
};

const answer = async (q, body) => {
  if (!Number.isInteger(body.question_id) || body.question_id < 1 || body.question_id > 2e9) throw notFound();
  const words = typeof body.written === "string" ? body.written.normalize("NFC").trim().slice(0, 500) : null;
  if (!words && ![0, 1, 2, 3, 4, 5].includes(body.choice)) throw fail(400, "Choose an answer.", "choice");
  if (words?.includes("\u0000")) throw fail(400, "This answer could not be read.");
  const [{ result }] = await q("SELECT answer_question($1, $2, $3) AS result", [body.question_id, words ? null : body.choice, words]);
  if (!result) throw notFound();
  return result;
};

// ── Lessons ──────────────────────────────────────────────────────────────────
const listLessons = (q) => q(`
  SELECT l.slug, l.subject, l.topic, COUNT(DISTINCT x.id)::int AS questions, COUNT(DISTINCT a.question_id)::int AS tried,
    ROUND(100.0 * AVG(a.correct::int))::int AS percent
  FROM lessons l JOIN questions x ON x.lesson = l.slug LEFT JOIN practice_answers a ON a.question_id = x.id
  GROUP BY l.slug ORDER BY l.subject, l.position`);
/** The syllabus of the student's class, with what their section has finished. */
const listChapters = (q) => q(`
  SELECT h.id, h.subject, h.name, h.topics, EXISTS (SELECT 1 FROM chapter_progress g JOIN school_years y ON y.id = g.year_id AND y.is_current WHERE g.chapter_id = h.id) AS done,
    COUNT(DISTINCT x.id)::int AS questions, COUNT(DISTINCT a.question_id)::int AS tried, ROUND(100.0 * AVG(a.correct::int))::int AS percent
  FROM chapters h JOIN classes c ON c.grade = h.grade LEFT JOIN questions x ON x.chapter_id = h.id LEFT JOIN practice_answers a ON a.question_id = x.id
  WHERE NOT EXISTS (SELECT 1 FROM chapter_plans p JOIN school_years y ON y.id = p.year_id AND y.is_current WHERE p.chapter_id = h.id AND p.left_out)
  GROUP BY h.id ORDER BY h.subject, h.school_id IS NOT NULL, h.position, h.id`);
const getLesson = async (q, slug) => {
  const [lesson] = await q("SELECT slug, subject, topic, idea, points, example FROM lessons WHERE slug = $1", [slug]);
  if (!lesson) throw notFound();
  return lesson;
};

// ── Streak and badges ────────────────────────────────────────────────────────
/** Everything is counted from the answers, so nothing has to be kept in step. */
const numbers = async (q) => (await q(`
  WITH days AS (SELECT day FROM practice_answers GROUP BY day HAVING COUNT(*) >= ${FULL_DAY}),
    runs AS (SELECT MAX(day) AS until, COUNT(*)::int AS n FROM (SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::int AS run FROM days) d GROUP BY run)
  SELECT (SELECT COUNT(*)::int FROM practice_answers) AS answered,
    (SELECT COUNT(*)::int FROM practice_answers WHERE day > today() - 7) AS week,
    (SELECT COUNT(*)::int FROM practice_answers WHERE day > today() - 7 AND correct) AS week_right,
    COALESCE((SELECT n FROM runs WHERE until >= today() - 1), 0) AS streak,
    COALESCE((SELECT MAX(n) FROM runs), 0) AS best,
    EXISTS (SELECT 1 FROM days WHERE day = today()) AS today_counts,
    (SELECT COUNT(*)::int FROM daily_sets d WHERE CARDINALITY(d.questions) = 5 AND 5 =
      (SELECT COUNT(*) FROM practice_answers a WHERE a.day = d.day AND a.correct AND a.question_id = ANY(d.questions))) AS perfect,
    (SELECT COALESCE(SUM(times_known), 0)::int FROM review_items) AS fixed`))[0];

const BADGES = [
  ["first-day", "First five", "Answer five questions in one day", "best", 1],
  ["streak-3", "Three in a row", "Practise 3 days in a row", "best", 3],
  ["streak-7", "A full week", "Practise 7 days in a row", "best", 7],
  ["streak-30", "A full month", "Practise 30 days in a row", "best", 30],
  ["perfect", "All five right", "Get all of today's five right", "perfect", 1],
  ["perfect-10", "Sharp mind", "Get all five right on 10 days", "perfect", 10],
  ["fixed-1", "Learned from it", "Get a mistake right until it stays away", "fixed", 1],
  ["fixed-25", "Mistake fixer", "Do that with 25 mistakes", "fixed", 25],
  ["answered-100", "One hundred", "Answer 100 questions", "answered", 100],
  ["answered-500", "Five hundred", "Answer 500 questions", "answered", 500],
];
const badges = async (q, known) => {
  const n = known || await numbers(q);
  return BADGES.map(([id, name, how, count, goal]) => ({ id, name, how, goal, now: Math.min(n[count], goal), earned: n[count] >= goal }));
};
const progress = async (q) => {
  const n = await numbers(q);
  return { ...n, badges: await badges(q, n) };
};

/** Everything on the student's first page. */
const today = async (q) => {
  const five = await daily(q);
  const again = await q(`SELECT COALESCE(h.subject, l.subject) AS subject, COUNT(*)::int AS questions, ARRAY_AGG(DISTINCT COALESCE(h.name, l.topic)) AS topics
    FROM review_items r JOIN questions x ON x.id = r.question_id ${PLACE} WHERE r.due <= today() GROUP BY 1 ORDER BY 1`);
  const [feedback] = await q("SELECT author_name, subject, body, created_at, (SELECT COUNT(*)::int FROM feedback WHERE read_at IS NULL) AS unread FROM feedback ORDER BY created_at DESC LIMIT 1");
  const [notice] = await q("SELECT title, author_name, created_at FROM notices WHERE created_at > NOW() - INTERVAL '7 days' ORDER BY created_at DESC LIMIT 1");
  const [place] = await q("SELECT c.grade, s.name AS section FROM sections s JOIN classes c ON c.id = s.class_id"); // a student sees only their own
  return { ...place, five: five.map((x) => x.correct), again, feedback, notice, ...(await progress(q)) };
};

module.exports = { addContent, session, answer, listLessons, listChapters, getLesson, progress, today };
