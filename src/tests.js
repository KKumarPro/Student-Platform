"use strict";

const crypto = require("crypto");
const { fail, notFound } = require("./errors");
const { UUID, SUBJECTS, text, whole, log, getSchool, currentYear, direct } = require("./people");
const { BY_HAND, readQuestion, readKey, readExplanation, checkPicture } = require("./kinds");

/**
 * Tests: draft, sent for approval, published (upcoming, open, finished), released. A teacher publishes, or sends it to the school where the school wants to approve tests first. The database decides who reaches a test
 * and when a student may see its questions, answers and marks (see schema.js).
 */
const NOW = "clock_timestamp()";
const STATE = `CASE WHEN t.published_at IS NULL AND t.sent_at IS NOT NULL THEN 'sent' WHEN t.published_at IS NULL THEN 'draft' WHEN t.released_at IS NOT NULL THEN 'released'
  WHEN ${NOW} < t.opens_at THEN 'upcoming' WHEN ${NOW} < t.closes_at THEN 'open' ELSE 'finished' END`;
const COLUMNS = `t.id, t.title, t.subject, t.sets, t.minutes, t.wrong_marks::float, t.opens_at, t.closes_at, t.author_name, ${STATE} AS state`;
const SECTIONS = `ARRAY(SELECT c.grade || ' ' || s.name FROM test_sections x JOIN sections s ON s.id = x.section_id JOIN classes c ON c.id = s.class_id WHERE x.test_id = t.id ORDER BY c.grade, s.name)`;
/** One question's marks. Empty: a teacher still has to mark it. */
const MARK = "marks_for(n.kind, n.marks, t.wrong_marks, k.answer, k.solution, w.choice, w.written, w.picture_id, w.given)";
const ANSWERED = "(w.choice IS NOT NULL OR w.written IS NOT NULL OR w.picture_id IS NOT NULL)";
/** The total of attempt a in test t. Always counted afresh, so a corrected key counts at once. Never below 0. */
const SCORE = `(SELECT GREATEST(0, COALESCE(SUM(${MARK}), 0))::float FROM test_questions n JOIN test_keys k ON k.question_id = n.id
  LEFT JOIN test_answers w ON w.test_id = a.test_id AND w.student_id = a.student_id AND w.question_id = n.id WHERE n.test_id = t.id)`;
/** Answers of attempt a that a teacher still has to mark. */
const UNMARKED = `(SELECT COUNT(*)::int FROM test_questions n JOIN test_keys k ON k.question_id = n.id JOIN test_answers w ON w.test_id = a.test_id AND w.student_id = a.student_id AND w.question_id = n.id
  WHERE n.test_id = t.id AND n.kind IN ('long', 'picture') AND ${MARK} IS NULL)`;
const WRITING = `(a.handed_in_at IS NULL AND ${NOW} < ends(a.started_at, t.minutes, t.closes_at))`;

/** Questions that may go into a test of a school: approved and in use. */
const BANK = `questions x JOIN answer_keys k ON k.question_id = x.id AND x.active AND x.state = 'approved' LEFT JOIN lessons l ON l.slug = x.lesson LEFT JOIN chapters h ON h.id = x.chapter_id`;

// ── Reading what was sent ────────────────────────────────────────────────────
const time = (value, label, field) => {
  const date = typeof value === "string" ? new Date(value) : new Date(NaN);
  if (!(date.getFullYear() >= 2020 && date.getFullYear() <= 2100)) throw fail(400, `Choose when it ${label}.`, field);
  return date;
};
const readDetails = (body) => {
  const opens = time(body.opens_at, "opens", "opens_at"), closes = time(body.closes_at, "closes", "closes_at");
  const minutes = whole(body.minutes, "Minutes", "minutes", 5, 300);
  if (closes - opens < minutes * 60e3) throw fail(400, `It must stay open for at least ${minutes} minutes.`, "closes_at");
  if (closes - opens > 60 * 864e5) throw fail(400, "It can stay open for at most 60 days.", "closes_at");
  const wrong = Number(body.wrong_marks ?? 0);
  if (![0, 0.25, 0.5, 1].includes(wrong)) throw fail(400, "Choose the marks for a wrong answer.", "wrong_marks");
  return [text(body.title, "Title", "title", { max: 120 }), whole(body.sets, "Sets", "sets", 1, 4), minutes, wrong, opens, closes];
};
const readMarks = (body) => whole(body.marks, "Marks", "marks", 1, 20);
const readNumber = (value) => {
  if (!/^\d{1,9}$/.test(value)) throw notFound();
  return Number(value);
};

/** A test this person may change, locked until the end of the request. Or "not found". */
const own = async (q, id, ...states) => {
  const [test] = await q(`SELECT ${COLUMNS}, t.school_id, t.sent_at, EXISTS (SELECT 1 FROM test_attempts a WHERE a.test_id = t.id) AS started FROM tests t WHERE t.id = $1 FOR UPDATE OF t`, [id]);
  if (!test) throw notFound();
  if (states.length && !states.includes(test.state)) {
    throw fail(409, { draft: "The test is not published yet.", sent: "The test is waiting for approval.", upcoming: "The test has not opened yet.", open: "The test is still open.", finished: "The test is finished.", released: "The marks are released already." }[test.state]);
  }
  return test;
};
/** A test whose questions can still change. While it waits for approval, only for the school. */
const writable = async (q, user, id) => {
  const test = await own(q, id, "draft", "sent");
  if (test.state === "sent" && user.role === "teacher") throw fail(409, "The test is waiting for approval. Take it back first.");
  return test;
};
const about = (test) => ({ school_id: test.school_id, target_id: test.id, target: `${test.title} (${test.subject})` });

// ── Making a test ────────────────────────────────────────────────────────────
const list = async (q, user, schoolId) => {
  await getSchool(q, schoolId);
  return q(`SELECT ${COLUMNS}, t.reason, ${SECTIONS} AS sections, (SELECT COUNT(*)::int FROM test_questions n WHERE n.test_id = t.id) AS questions,
      (SELECT COUNT(*)::int FROM test_attempts a WHERE a.test_id = t.id) AS started, (SELECT COUNT(*)::int FROM test_attempts a WHERE a.test_id = t.id AND NOT ${WRITING}) AS finished,
      (SELECT COALESCE(SUM(${UNMARKED}), 0)::int FROM test_attempts a WHERE a.test_id = t.id AND NOT ${WRITING}) AS unmarked
    FROM tests t JOIN school_years y ON y.id = t.year_id AND y.is_current WHERE t.school_id = $1 ORDER BY t.opens_at DESC, t.created_at DESC LIMIT 300`, [schoolId]);
};

const setSections = async (q, user, test, ids) => {
  const wanted = [...new Set(Array.isArray(ids) ? ids : [])];
  if (!wanted.length || !wanted.every((id) => UUID.test(id))) throw fail(400, "Choose at least one section.", "sections");
  const found = await q(`SELECT s.id, s.class_id FROM sections s WHERE s.school_id = $1 AND s.id = ANY($2::uuid[]) AND ($3 <> 'teacher' OR EXISTS (
    SELECT 1 FROM teaching g JOIN school_years y ON y.id = g.year_id AND y.is_current WHERE g.teacher_id = $4 AND g.section_id = s.id AND g.subject = $5))`,
  [test.school_id, wanted, user.role, user.id, test.subject]);
  if (found.length !== wanted.length) throw fail(400, user.role === "teacher" ? `Choose sections where you teach ${test.subject}.` : "Choose at least one section.", "sections");
  if (new Set(found.map((s) => s.class_id)).size > 1) throw fail(400, "Choose sections of one class, so that the marks can be compared.", "sections");
  await q("DELETE FROM test_sections WHERE test_id = $1", [test.id]);
  await q("INSERT INTO test_sections (school_id, test_id, section_id) SELECT $1, $2, UNNEST($3::uuid[])", [test.school_id, test.id, wanted]);
};

const create = async (q, user, schoolId, body) => {
  await getSchool(q, schoolId);
  const details = readDetails(body);
  if (!SUBJECTS.includes(body.subject)) throw fail(400, "Choose a subject.", "subject");
  if (user.role === "teacher" && !(await q("SELECT 1 FROM teaching g JOIN school_years y ON y.id = g.year_id AND y.is_current WHERE g.teacher_id = $1 AND g.subject = $2 LIMIT 1", [user.id, body.subject])).length) {
    throw fail(400, "Choose a subject you teach.", "subject");
  }
  const year = await currentYear(q, schoolId);
  const [{ id }] = await q(`INSERT INTO tests (school_id, year_id, author_id, author_name, subject, title, sets, minutes, wrong_marks, opens_at, closes_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`, [schoolId, year.id, user.id, user.name, body.subject, ...details]);
  const test = { id, school_id: schoolId, subject: body.subject, title: details[0] };
  await setSections(q, user, test, body.sections);
  await log(q, user, "Made a test", about(test));
  return { id };
};

/** A draft: everything. A published test: only more time. */
const change = async (q, user, id, body) => {
  const test = await own(q, id, "draft", "sent", "upcoming", "open", "finished");
  if (["draft", "sent"].includes(test.state)) {
    await writable(q, user, id);
    await q("UPDATE tests SET title = $2, sets = $3, minutes = $4, wrong_marks = $5, opens_at = $6, closes_at = $7 WHERE id = $1", [id, ...readDetails(body)]);
    return setSections(q, user, test, body.sections);
  }
  const closes = time(body.closes_at, "closes", "closes_at");
  const minutes = whole(body.minutes, "Minutes", "minutes", 5, 300);
  if (minutes < test.minutes) throw fail(400, `Students were promised ${test.minutes} minutes.`, "minutes");
  if (closes <= new Date()) throw fail(400, "Choose a time that is still to come.", "closes_at");
  if (closes - test.opens_at < minutes * 60e3) throw fail(400, `It must stay open for at least ${minutes} minutes.`, "closes_at");
  if (closes - test.opens_at > 60 * 864e5) throw fail(400, "It can stay open for at most 60 days.", "closes_at");
  await q("UPDATE tests SET closes_at = $2, minutes = $3 WHERE id = $1", [id, closes, minutes]);
  await log(q, user, "Changed the time of a test", about(test));
};

const remove = async (q, user, id) => {
  const test = await own(q, id);
  if (test.state === "sent") await writable(q, user, id);
  if (test.started) throw fail(409, "Students have started this test, so it can't be deleted.");
  await q("DELETE FROM tests WHERE id = $1", [id]);
  await log(q, user, "Deleted a test", about(test));
};

/** The approved questions for the class and subject of the test, with their answers. */
const bank = async (q, user, id) => {
  const test = await writable(q, user, id);
  return q(`SELECT COALESCE(h.name, l.topic) AS topic, json_agg(json_build_object('id', x.id, 'kind', x.kind, 'text', x.text, 'options', x.options, 'answer', k.answer, 'solution', k.solution, 'picture', x.picture_id,
      'used', EXISTS (SELECT 1 FROM test_questions n WHERE n.test_id = $1 AND n.bank_id = x.id)) ORDER BY x.id) AS questions
    FROM ${BANK} CROSS JOIN LATERAL (SELECT MIN(c.grade) AS grade FROM test_sections s JOIN sections z ON z.id = s.section_id JOIN classes c ON c.id = z.class_id WHERE s.test_id = $1) t
    WHERE (x.school_id IS NULL OR x.school_id = $3) AND COALESCE(h.subject, l.subject) = $2 AND (h.grade = t.grade OR (h.id IS NULL AND t.grade BETWEEN l.grade_min AND l.grade_max))
    GROUP BY h.id, CASE WHEN h.id IS NULL THEN l.slug END, COALESCE(h.name, l.topic) ORDER BY h.id IS NULL, MIN(h.position), MIN(l.position), h.id`, [id, test.subject, test.school_id]);
};

const LIMIT = 100;
/** Either { bank: [ids], marks } or one written question. */
const addQuestions = async (q, user, id, body) => {
  const test = await writable(q, user, id);
  const marks = readMarks(body);
  let list;
  if (Array.isArray(body.bank)) {
    const ids = [...new Set(body.bank)].filter(Number.isInteger).slice(0, LIMIT);
    if (!ids.length) throw fail(400, "Choose at least one question.");
    list = await q(`SELECT x.id AS bank_id, x.kind, x.text, x.options, x.picture_id AS picture, k.answer, k.solution, k.explanation FROM ${BANK}
      WHERE x.id = ANY($1::int[]) AND (x.school_id IS NULL OR x.school_id = $4) AND COALESCE(h.subject, l.subject) = $3 AND NOT EXISTS (SELECT 1 FROM test_questions n WHERE n.test_id = $2 AND n.bank_id = x.id) ORDER BY x.id`, [ids, id, test.subject, test.school_id]);
  } else {
    list = [readQuestion(body)];
    await checkPicture(q, list[0].picture);
  }
  const [{ n }] = await q("SELECT COUNT(*)::int AS n FROM test_questions WHERE test_id = $1", [id]);
  if (n + list.length > LIMIT) throw fail(400, `A test can have at most ${LIMIT} questions.`);
  for (const x of list) {
    const [made] = await q("INSERT INTO test_questions (school_id, test_id, bank_id, text, options, marks, kind, picture_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
      [test.school_id, id, x.bank_id ?? null, x.text, x.options, marks, x.kind, x.picture]);
    await q("INSERT INTO test_keys (question_id, test_id, answer, solution, explanation) VALUES ($1, $2, $3, $4::jsonb, $5)", [made.id, id, x.answer, x.solution && JSON.stringify(x.solution), x.explanation]);
  }
  return { added: list.length };
};

const scores = async (q, id) => new Map((await q(`SELECT a.student_id, ${SCORE} AS score FROM test_attempts a JOIN tests t ON t.id = a.test_id WHERE t.id = $1`, [id])).map((r) => [r.student_id, r.score]));

/** A draft: the whole question. Later only the right answer, which marks every paper again. */
const changeQuestion = async (q, user, id, number, body) => {
  const test = await own(q, id);
  const [old] = await q("SELECT n.id, n.kind, n.options, k.answer, k.solution FROM test_questions n JOIN test_keys k ON k.question_id = n.id WHERE n.id = $1 AND n.test_id = $2", [readNumber(number), id]);
  if (!old) throw notFound();
  if (["draft", "sent"].includes(test.state)) {
    await writable(q, user, id);
    const x = readQuestion(body);
    await checkPicture(q, x.picture);
    await q("UPDATE test_questions SET text = $2, options = $3, marks = $4, kind = $5, picture_id = $6 WHERE id = $1", [old.id, x.text, x.options, readMarks(body), x.kind, x.picture]);
    await q("UPDATE test_keys SET answer = $2, solution = $3::jsonb, explanation = $4 WHERE question_id = $1", [old.id, x.answer, x.solution && JSON.stringify(x.solution), x.explanation]);
    return { changed: 0 };
  }
  const faulty = body.faulty === true || (old.kind === "choice" && body.answer === null); // no key at all: everyone gets the marks
  const key = faulty ? { answer: null, solution: null } : readKey(old.kind, old.options.length, body);
  const what = ({ answer, solution }) => JSON.stringify([answer, solution && Object.keys(solution).filter((k) => k !== "words").sort().map((k) => solution[k])]);
  if (what(key) === what(old)) throw fail(400, "This is the present answer.", "answer");
  const before = await scores(q, id);
  // The old explanation argues for the old answer
  await q("UPDATE test_keys SET answer = $2, solution = $3::jsonb, explanation = $4, corrected_at = NOW() WHERE question_id = $1",
    [old.id, key.answer, key.solution && JSON.stringify(key.solution), readExplanation(body)]);
  const after = await scores(q, id);
  await log(q, user, "Corrected an answer and marked a test again", about(test));
  return { changed: [...after].filter(([student, score]) => before.get(student) !== score).length };
};
const removeQuestion = async (q, user, id, number) => {
  await writable(q, user, id);
  if (!(await q("DELETE FROM test_questions WHERE id = $1 AND test_id = $2 RETURNING id", [readNumber(number), id])).length) throw notFound();
};

// ── From draft to released ───────────────────────────────────────────────────
const complete = async (q, test) => {
  if (!(await q("SELECT 1 FROM test_questions WHERE test_id = $1 LIMIT 1", [test.id])).length) throw fail(400, "Add at least one question first.");
  if (test.closes_at - Date.now() < test.minutes * 60e3) throw fail(400, "The test closes too soon. Change the time first.");
};
const send = async (q, user, id) => {
  const test = await own(q, id, "draft");
  await complete(q, test);
  await q("UPDATE tests SET sent_at = clock_timestamp(), reason = NULL WHERE id = $1", [id]);
  await log(q, user, "Sent a test for approval", about(test));
};
const takeBack = async (q, _user, id) => {
  await own(q, id, "sent");
  await q("UPDATE tests SET sent_at = NULL WHERE id = $1", [id]);
};
/** The school decides about exactly what it has read: `sent_at` is from the page. */
const decide = async (q, user, id, body, ...states) => {
  const test = await own(q, id, ...states);
  if ((test.state === "sent" || body.sent_at) && new Date(body.sent_at).getTime() !== test.sent_at?.getTime()) throw fail(409, "The teacher has changed this test meanwhile. Load the page again.");
  return test;
};
const publish = async (q, user, id, body) => {
  if (!(await direct(q, user, user.school_id, "tests"))) throw fail(403, "Your school approves tests. Send it for approval.");
  const test = await decide(q, user, id, body, "draft", "sent");
  await complete(q, test);
  await q("UPDATE tests SET published_at = NOW(), reason = NULL WHERE id = $1", [id]);
  await log(q, user, test.state === "sent" && user.role !== "teacher" ? "Approved a test" : "Published a test", about(test));
};
/** Also a published test, as long as nobody has started it. */
const sendBack = async (q, user, id, body) => {
  if (user.role === "teacher") throw fail(403, "Only the school sends a test back.");
  const reason = text(body.reason, "Reason", "reason", { max: 300 });
  const test = await decide(q, user, id, body, "sent", "upcoming", "open", "finished");
  if (test.started) throw fail(409, "Students have started this test, so its questions can't change. A wrong key can still be corrected.");
  await q("UPDATE tests SET published_at = NULL, sent_at = NULL, reason = $2 WHERE id = $1", [id, reason]);
  await log(q, user, "Sent a test back", { ...about(test), target: `${about(test).target}: ${reason}` });
};
const unpublish = async (q, user, id) => {
  const test = await own(q, id, "upcoming", "open", "finished");
  if (test.started) throw fail(409, "Students have started this test, so its questions can't change.");
  await q("UPDATE tests SET published_at = NULL, sent_at = NULL WHERE id = $1", [id]);
  await log(q, user, "Took a test back", about(test));
};
const close = async (q, user, id) => {
  const test = await own(q, id, "open");
  await q("UPDATE tests SET closes_at = NOW() WHERE id = $1", [id]);
  await log(q, user, "Closed a test early", about(test));
};
const release = async (q, user, id) => {
  const test = await own(q, id, "finished");
  const [{ left }] = await q(`SELECT COALESCE(SUM(${UNMARKED}), 0)::int AS left FROM test_attempts a JOIN tests t ON t.id = a.test_id WHERE t.id = $1`, [id]);
  if (left) throw fail(409, `${left} ${left === 1 ? "answer is" : "answers are"} not marked yet. Open the papers and mark them first.`);
  await q("UPDATE tests SET released_at = NOW() WHERE id = $1", [id]);
  await log(q, user, "Released marks", about(test));
};

/** The test with its questions, and every student it is for. */
const open = async (q, user, id) => {
  const [test] = await q(`SELECT ${COLUMNS}, t.school_id, t.sent_at, t.reason, t.checked, ${SECTIONS} AS sections, ARRAY(SELECT section_id FROM test_sections x WHERE x.test_id = t.id) AS section_ids, t.id IN (SELECT my_own_tests()) AS can_change FROM tests t WHERE t.id = $1`, [id]);
  if (!test) throw notFound();
  const questions = await q(`SELECT n.id, n.kind, n.text, n.options, n.picture_id AS picture, n.marks, k.answer, k.solution, k.explanation, k.corrected_at IS NOT NULL AS corrected,
      COUNT(*) FILTER (WHERE ${ANSWERED})::int AS answered, COUNT(*) FILTER (WHERE is_right(n.kind, k.answer, k.solution, w.choice, w.written))::int AS right, COUNT(w.given)::int AS marked, ROUND(AVG(w.given), 1)::float AS average
    FROM test_questions n JOIN test_keys k ON k.question_id = n.id LEFT JOIN test_answers w ON w.question_id = n.id AND w.test_id = n.test_id
    WHERE n.test_id = $1 GROUP BY n.id, k.question_id ORDER BY n.id`, [id]);
  const students = ["draft", "sent"].includes(test.state) ? [] : await q(`
    SELECT u.id, u.name, e.roll_no, c.grade || ' ' || s.name AS section, a.set_no, CASE WHEN a.test_id IS NULL THEN CASE WHEN ${NOW} < t.closes_at THEN 'waiting' ELSE 'missed' END
        WHEN a.handed_in_at IS NOT NULL THEN 'handed in' WHEN ${WRITING} THEN 'writing' ELSE 'time over' END AS status,
      CASE WHEN a.test_id IS NOT NULL AND NOT ${WRITING} THEN ${SCORE} END AS score,
      CASE WHEN a.test_id IS NOT NULL AND NOT ${WRITING} THEN ${UNMARKED} ELSE 0 END AS unmarked
    FROM tests t JOIN test_sections x ON x.test_id = t.id JOIN enrolments e ON e.section_id = x.section_id AND e.year_id = t.year_id JOIN users u ON u.id = e.student_id
      JOIN sections s ON s.id = x.section_id JOIN classes c ON c.id = s.class_id LEFT JOIN test_attempts a ON a.test_id = t.id AND a.student_id = u.id
    WHERE t.id = $1 AND (u.active OR a.test_id IS NOT NULL) AND ($2 <> 'teacher' OR u.id IN (SELECT m.student_id FROM my_test_students() m WHERE m.test_id = $1)) ORDER BY c.grade, s.name, e.roll_no, u.name`, [id, user.role]);
  test.direct = await direct(q, user, test.school_id, "tests");
  return { test, questions, total: questions.reduce((n, x) => n + x.marks, 0), students };
};

// ── Taking a test ────────────────────────────────────────────────────────────
/** Set A is as written. The other sets have the same questions and options in another order. */
const inSet = (questions, set) => {
  const by = (key) => crypto.createHash("md5").update(`${set}/${key}`).digest("hex");
  const mix = (items, key) => set === 1 ? items : items.map((x) => [by(key(x)), x]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, x]) => x);
  return mix(questions, (x) => x.id).map((x) => {
    const options = x.options.map((words, n) => ({ n, text: words })); // n stays with the option, so marking doesn't depend on the set
    const fixed = x.options.length < 3 || x.options.some((words) => /\b(above|below|these|both|[A-F] and [A-F])\b/i.test(words));
    return { ...x, options: fixed ? options : mix(options, (o) => `${x.id}/${o.n}`) };
  });
};
const answersOf = (q, id, studentId, withKey) => q(`
  SELECT n.id, n.kind, n.text, n.options, n.picture_id AS picture, n.marks, w.choice, w.written, w.picture_id AS photo, COALESCE(w.flagged, FALSE) AS flagged ${withKey ? `, w.remark, w.given_by, k.answer, k.solution, k.explanation, k.corrected_at IS NOT NULL AS corrected, (${MARK})::float AS got` : ""}
  FROM tests t JOIN test_questions n ON n.test_id = t.id ${withKey ? "JOIN test_keys k ON k.question_id = n.id" : ""}
  LEFT JOIN test_answers w ON w.test_id = t.id AND w.question_id = n.id AND w.student_id = $2 WHERE t.id = $1 ORDER BY n.id`, [id, studentId]);

/** One student's paper, for the teacher and staff, and who still has to be marked after this one. */
const work = async (q, id, studentId) => {
  const [paper] = await q(`SELECT u.name, a.set_no, ${SCORE} AS score, ${UNMARKED} AS unmarked, t.released_at IS NOT NULL AS released FROM test_attempts a JOIN tests t ON t.id = a.test_id JOIN users u ON u.id = a.student_id
    WHERE t.id = $1 AND a.student_id = $2 AND NOT ${WRITING}`, [id, studentId]);
  if (!paper) throw notFound();
  const [next] = await q(`SELECT u.id, u.name FROM test_attempts a JOIN tests t ON t.id = a.test_id JOIN users u ON u.id = a.student_id
    WHERE t.id = $1 AND a.student_id <> $2 AND NOT ${WRITING} AND ${UNMARKED} > 0 ORDER BY u.name LIMIT 1`, [id, studentId]);
  return { ...paper, next: next ?? null, questions: inSet(await answersOf(q, id, studentId, true), paper.set_no) };
};
/** Marks for paragraphs and pictures: [{ id, marks, remark }] */
const giveMarks = async (q, user, id, studentId, items) => {
  const [test] = await q("SELECT id, school_id, title, subject, released_at FROM tests WHERE id = $1", [id]);
  if (!test) throw notFound();
  const known = new Map((await answersOf(q, id, studentId, true)).filter((x) => BY_HAND.includes(x.kind)).map((x) => [x.id, x]));
  if (!Array.isArray(items) || !items.length || !items.every((x) => known.has(x?.id))) throw fail(400, "These marks could not be read.");
  const clean = items.map((x) => {
    const { marks: most } = known.get(x.id), value = String(x.marks ?? "").trim().replace(",", ".");
    const marks = /^\d{1,2}(\.[05])?$/.test(value) ? Number(value) : NaN;
    if (!(marks <= most)) throw fail(400, `Write 0 to ${most}. Half marks are fine, such as 1.5.`, `marks_${x.id}`);
    return { id: x.id, marks, remark: String(x.remark ?? "").trim() ? text(x.remark, "Remark", `remark_${x.id}`, { max: 300 }) : null };
  });
  const [{ done }] = await q("SELECT give_marks($1, $2, $3::json) AS done", [id, studentId, JSON.stringify(clean)]);
  if (done === null) throw notFound();
  if (!done) throw fail(409, "This student is still writing.");
  if (test.released_at) {
    const [{ name }] = await q("SELECT name FROM users WHERE id = $1", [studentId]);
    await log(q, user, "Changed marks after they were shown", { ...about(test), target_id: studentId, target: `${name}, ${about(test).target}` });
  }
};

const MINE = `SELECT ${COLUMNS}, z.questions, z.marks, a.set_no, a.handed_in_at IS NOT NULL AS handed_in, a.test_id IS NOT NULL AS started, COALESCE(${WRITING}, FALSE) AS writing,
    EXTRACT(EPOCH FROM ends(a.started_at, t.minutes, t.closes_at) - ${NOW})::float AS seconds, CASE WHEN t.released_at IS NOT NULL AND a.test_id IS NOT NULL THEN ${SCORE} END AS score
  FROM tests t CROSS JOIN LATERAL test_size(t.id) z LEFT JOIN test_attempts a ON a.test_id = t.id AND a.student_id = my_id()`;
/** What the student can do with it now. */
const step = ({ writing, started, state, ...t }) => ({ ...t, state, step: writing ? "writing" : state === "released" ? (started ? "released" : "missed") : started ? "done" : state === "finished" ? "missed" : state });

const mine = async (q) => (await q(`${MINE} WHERE t.id IN (SELECT my_tests()) ORDER BY t.closes_at DESC LIMIT 100`)).map(step);
const take = async (q, user, id) => {
  const [row] = await q(`${MINE} WHERE t.id = $1`, [id]);
  if (!row) throw notFound();
  const test = step(row);
  if (test.step === "writing") return { test, questions: inSet(await answersOf(q, id, user.id, false), test.set_no) };
  if (test.step === "released") return { test, questions: inSet(await answersOf(q, id, user.id, true), test.set_no) };
  return { test };
};
const begin = async (q, id) => {
  const [{ started }] = await q("SELECT start_test($1) AS started", [id]);
  if (started === null) throw notFound();
  if (!started) throw fail(409, "This test is not open.");
};
const save = async (q, id, items) => {
  if (!Array.isArray(items) || items.length > LIMIT || !items.every((x) => Number.isInteger(x?.id) && x.id > 0 && x.id < 2 ** 31 && (x.choice == null || [0, 1, 2, 3, 4, 5].includes(x.choice)) && (x.written == null || (typeof x.written === "string" && x.written.length <= 5000 && !x.written.includes("\u0000"))) && typeof x.flagged === "boolean")
    || new Set(items.map((x) => x.id)).size < items.length) throw fail(400, "These answers could not be read.");
  const [{ saved }] = await q("SELECT save_answers($1, $2::json) AS saved", [id, JSON.stringify(items.map((x) => ({ ...x, written: x.written?.normalize("NFC").trim() })))]);
  if (saved === null) throw notFound();
  if (!saved) throw fail(409, "The time is over, or the test was handed in.");
};
const handIn = async (q, id) => {
  if (!(await q("SELECT 1 FROM test_attempts WHERE test_id = $1 AND student_id = my_id()", [id])).length) throw notFound();
  await q("SELECT hand_in($1)", [id]);
};

module.exports = { SCORE, giveMarks, list, create, change, remove, bank, addQuestions, changeQuestion, removeQuestion, send, takeBack, sendBack, publish, unpublish, close, release, open, work, mine, take, begin, save, handIn };
