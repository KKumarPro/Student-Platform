"use strict";

// Practice version with invented people, on this computer only. It never touches a real database.
const fs = require("fs");
const zlib = require("zlib");
const path = require("path");
const DIR = process.env.DEMO_DIR || path.join(__dirname, "..", ".data", "demo");
process.env.DATABASE_URL = "";
process.env.NODE_ENV = "development";
delete process.env.VERCEL;
process.env.DATA_DIR = DIR;
process.env.DEMO_WITHOUT_TWO_STEP ??= "1";
fs.mkdirSync(DIR, { recursive: true });

const db = require("../src/db");
const people = require("../src/people");
const tests = require("../src/tests");
const questions = require("../src/questions");
const syllabus = require("../src/syllabus");
const pictures = require("../src/pictures");
const LOGINS = path.join(DIR, "logins.txt");

const fill = async () => {
  const cards = [];
  const keep = (label, card) => cards.push(`${label.padEnd(34)} ${card.sign_in_id.padEnd(12)} ${card.password}`);
  const ownerCard = await people.createOwner("Platform Owner");
  keep("Owner", ownerCard);
  const owner = { id: ownerCard.id, name: ownerCard.name, role: "owner" };
  const build = (name, code, city, admin, sections, teachers) => db.asUser(owner, async (q) => {
    const { school, card } = await people.createSchool(q, owner, { name, code, city, admin_name: admin });
    keep(`School admin, ${name}`, card);
    const ids = {};
    let first = true;
    for (const [label, names] of Object.entries(sections)) {
      const [grade, section] = label.split(" ");
      ids[label] = (await people.addSection(q, owner, school.id, { grade, name: section })).id;
      for (const [i, student] of names.entries()) {
        const made = await people.addPerson(q, owner, school, { role: "student", name: student, section_id: ids[label], roll_no: i + 1 });
        if (first || student === "Riya Sen") keep(`Student ${student}, ${label} (${code})`, made);
        first = false;
      }
    }
    for (const [teacher, subject, where] of teachers) {
      const made = await people.addPerson(q, owner, school, { role: "teacher", name: teacher });
      await people.setTeaching(q, owner, made.id, where.map((s) => ({ section_id: ids[s], subject })));
      keep(`Teacher ${teacher} (${code})`, made);
    }
  });
  await build("Green Valley School", "GVS", "Ranchi", "Sunita Rao", {
    "7 C": ["Imran Sheikh", "Pooja Nambiar", "Rahul Saxena"],
    "8 A": ["Dev Malhotra", "Isha Verma", "Lata Joshi", "Meera Nair", "Rohan Das"],
    "8 B": ["Aditi Kulkarni", "Ananya Roy", "Karthik Iyer", "Nikhil Jain", "Riya Sen", "Sameer Pillai", "Zoya Khan"],
    "8 C": ["Farhan Ali", "Kabir Rao", "Tara Bose"],
  }, [["Arjun Menon", "Maths", ["8 A", "8 B", "7 C"]], ["Neha Kapoor", "Science", ["8 A", "8 C"]]]);
  await build("Sunrise Public School", "SPS", "Hazaribagh", "David Thomas",
    { "8 A": ["Anil Gupta", "Maya Fernandes"] }, [["Leela Krishnan", "English", ["8 A"]]]);
  await db.asSystem((q) => q("UPDATE credentials SET must_change = FALSE")); // so the list below keeps working
  fs.writeFileSync(LOGINS, `Practice logins. Invented people, this computer only.\n\n${"Who".padEnd(34)} ${"Sign-in ID".padEnd(12)} Password\n${cards.join("\n")}\n`);
};

/** Six days of practice and a note for Riya Sen, so that there is something to see. Practice data only. */
const practise = async () => db.asSystem(async (q) => {
  const [riya] = await q("SELECT id, school_id FROM users WHERE name = 'Riya Sen' AND role = 'student'");
  const [arjun] = await q("SELECT id, name FROM users WHERE name = 'Arjun Menon' AND role = 'teacher'");
  if (!riya || !arjun || (await q("SELECT 1 FROM practice_answers LIMIT 1")).length) return;
  await q(`INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct)
    SELECT $1, $2, x.id, today() - ((x.n - 1) / 5 + 1)::int, CASE WHEN x.n % 6 = 0 THEN (x.answer + 1) % 4 ELSE x.answer END, x.n % 6 <> 0
    FROM (SELECT q.id, k.answer, ROW_NUMBER() OVER (ORDER BY md5(q.key)) AS n FROM questions q JOIN answer_keys k ON k.question_id = q.id JOIN lessons l ON l.slug = q.lesson
      WHERE 8 BETWEEN l.grade_min AND l.grade_max) x WHERE x.n <= 30`, [riya.school_id, riya.id]);
  await q("INSERT INTO review_items (school_id, student_id, question_id, due) SELECT school_id, student_id, question_id, today() FROM practice_answers WHERE student_id = $1 AND NOT correct LIMIT 3", [riya.id]);
  await q("INSERT INTO feedback (school_id, student_id, author_id, author_name, subject, body, created_at) VALUES ($1, $2, $3, $4, 'Maths', $5, NOW() - INTERVAL '1 day')",
    [riya.school_id, riya.id, arjun.id, arjun.name, "Good work on ratios, Riya. Before the next test, practise moving terms across the equals sign. That is where the last three marks went."]);
});

/** One open test and one finished one with answers, so that every page has something to show. */
const testing = async () => {
  const arjun = await db.asSystem(async (q) => (await q("SELECT 1 FROM tests LIMIT 1")).length ? null : (await q("SELECT id, name, role, school_id FROM users WHERE name = 'Arjun Menon' AND role = 'teacher'"))[0]);
  if (!arjun) return;
  const hours = (n) => new Date(Date.now() + n * 36e5).toISOString();
  const make = (title, topic, opens, closes, sets) => db.asUser(arjun, async (q) => {
    const sections = (await q("SELECT s.id FROM sections s JOIN classes c ON c.id = s.class_id WHERE c.grade = 8 AND s.name IN ('A', 'B')")).map((s) => s.id);
    const { id } = await tests.create(q, arjun, arjun.school_id, { title, subject: "Maths", sections, sets, minutes: 30, opens_at: opens, closes_at: closes, wrong_marks: 0 });
    const bank = await tests.bank(q, arjun, id);
    await tests.addQuestions(q, arjun, id, { bank: bank.find((t) => t.topic === topic).questions.map((x) => x.id), marks: 2 });
    return id;
  }).then(async (id) => { await db.asSystem((q) => q("UPDATE tests SET published_at = NOW() WHERE id = $1", [id])); return id; });
  await make("Equations, unit test 2", "Simple equations", hours(-1), hours(72), 2);
  const done = await make("Percentages, unit test 1", "Percentages", hours(-1), hours(1), 2);
  await db.asSystem(async (q) => { // answers of the invented students, with the test moved to yesterday
    await q("UPDATE tests SET opens_at = opens_at - INTERVAL '1 day', closes_at = closes_at - INTERVAL '1 day' WHERE id = $1", [done]);
    await q(`INSERT INTO test_attempts (school_id, test_id, student_id, set_no, started_at, handed_in_at)
      SELECT e.school_id, $1, e.student_id, 1 + (ROW_NUMBER() OVER (ORDER BY e.section_id, e.roll_no))::int % 2, NOW() - INTERVAL '24 hours', NOW() - INTERVAL '23.6 hours'
      FROM enrolments e JOIN test_sections x ON x.section_id = e.section_id AND x.test_id = $1 WHERE e.roll_no <> 4`, [done]);
    await q(`INSERT INTO test_answers (test_id, student_id, question_id, choice) SELECT $1, a.student_id, k.question_id,
      CASE WHEN ('x' || substr(md5(a.student_id::text || k.question_id), 1, 2))::bit(8)::int < 175 THEN k.answer ELSE (k.answer + 1) % 4 END FROM test_attempts a JOIN test_keys k ON k.test_id = a.test_id WHERE a.test_id = $1`, [done]);
  });
};

/** Attendance, homework, marks and practice of the invented students of Green Valley School, so that there is a rank. */
const recording = async () => db.asSystem(async (q) => {
  const [school] = await q("SELECT s.id, y.id AS year FROM schools s JOIN school_years y ON y.school_id = s.id AND y.is_current WHERE s.code = 'GVS' AND NOT EXISTS (SELECT 1 FROM registers)");
  if (!school) return;
  const luck = (...what) => `(('x' || substr(md5(${what.join(" || '/' || ")}), 1, 2))::bit(8)::int / 255.0)`; // the same person gets the same numbers each time
  const good = `(0.5 + 0.45 * ${luck("e.student_id::text")})`;
  const from = "FROM enrolments e JOIN sections s ON s.id = e.section_id JOIN classes c ON c.id = s.class_id";
  const here = "e.school_id = $1 AND e.year_id = $2";
  const ids = [school.id, school.year];
  // The school has been here for a while: practice counts from the day an account is made
  await q("UPDATE users SET created_at = NOW() - INTERVAL '90 days' WHERE school_id = $1", [school.id]);
  await q("UPDATE school_years SET created_at = NOW() - INTERVAL '90 days' WHERE id = $1", [school.year]);
  await q(`INSERT INTO registers (school_id, year_id, section_id, day, taken_by) SELECT $1, $2, s.id, today() - d, 'Arjun Menon' FROM sections s, GENERATE_SERIES(1, 60) d WHERE s.school_id = $1 AND EXTRACT(DOW FROM today() - d) <> 0
    AND EXISTS (SELECT 1 FROM enrolments e WHERE e.section_id = s.id)`, ids);
  await q(`INSERT INTO attendance (school_id, year_id, section_id, day, student_id, status) SELECT $1, $2, r.section_id, r.day, e.student_id,
    CASE WHEN ${luck("e.student_id::text", "r.day::text")} < 0.84 + 0.16 * ${good} THEN 'present' WHEN ${luck("r.day::text", "e.student_id::text")} < 0.3 THEN 'late' WHEN ${luck("r.day::text", "e.student_id::text")} < 0.5 THEN 'leave' ELSE 'absent' END
    FROM registers r JOIN enrolments e ON e.section_id = r.section_id AND e.year_id = r.year_id WHERE r.school_id = $1 AND r.year_id = $2`, ids);
  await q(`INSERT INTO homework (school_id, year_id, section_id, subject, title, details, due, author_id, author_name, checked_at)
    SELECT $1, $2, g.section_id, g.subject, 'Exercise ' || (n + 2) || '.' || (1 + n % 3), 'Questions 1 to 6 in the exercise book.', today() + 9 - n * 5, u.id, u.name, CASE WHEN n > 2 THEN NOW() END
    FROM teaching g JOIN users u ON u.id = g.teacher_id, GENERATE_SERIES(1, 9) n WHERE g.school_id = $1 AND g.year_id = $2`, ids);
  await q(`INSERT INTO homework_marks (school_id, homework_id, student_id, status) SELECT $1, h.id, e.student_id, CASE WHEN ${luck("e.student_id::text", "h.id::text")} < ${good} THEN 'done' WHEN ${luck("h.id::text", "e.student_id::text")} < 0.5 THEN 'part' ELSE 'missing' END
    FROM homework h JOIN enrolments e ON e.section_id = h.section_id AND e.year_id = h.year_id WHERE h.school_id = $1 AND h.year_id = $2 AND h.checked_at IS NOT NULL`, ids);
  for (const [subject, kind, title, outOf, ago, state] of [["Maths", "test", "Unit test 1", 40, 70, "approved"], ["Science", "test", "Unit test 1", 40, 68, "approved"], ["Maths", "half", "Half-yearly exam", 80, 40, "approved"], ["Science", "half", "Half-yearly exam", 80, 38, "approved"],
    ["English", "half", "Half-yearly exam", 80, 36, "approved"], ["Maths", "test", "Unit test 3", 40, 4, "open"]]) {
    const [exam] = await q(`INSERT INTO exams (school_id, year_id, class_id, subject, kind, title, out_of, held_on, whole_class, author_name) SELECT $1, $2, id, $3, $4, $5, $6, today() - $7::int, TRUE, 'Arjun Menon' FROM classes WHERE school_id = $1 AND grade = 8 RETURNING id`,
      [...ids, subject, kind, title, outOf, ago]);
    await q(`INSERT INTO exam_sheets (school_id, exam_id, section_id, state, sent_by, sent_at, decided_by, decided_at) SELECT DISTINCT $1::uuid, $3::uuid, s.id, CASE WHEN $4 = 'approved' THEN 'approved' WHEN s.name = 'A' THEN 'sent' ELSE 'draft' END,
      CASE WHEN $4 = 'approved' OR s.name = 'A' THEN 'Arjun Menon' END, CASE WHEN $4 = 'approved' OR s.name = 'A' THEN NOW() END, CASE WHEN $4 = 'approved' THEN 'Sunita Rao' END, CASE WHEN $4 = 'approved' THEN NOW() END ${from} WHERE ${here} AND c.grade = 8`, [...ids, exam.id, state]);
    await q(`INSERT INTO exam_marks (school_id, exam_id, section_id, student_id, marks) SELECT $1, $3::uuid, s.id, e.student_id, CASE WHEN ${luck("e.student_id::text", "$3::text")} > 0.03 THEN LEAST($4::int, ROUND($4::int * (${good} + 0.2 * ${luck("$3::text", "e.student_id::text")} - 0.1))) END
      ${from} WHERE ${here} AND c.grade = 8 AND ($5 = 'approved' OR s.name = 'A' OR (s.name = 'B' AND e.roll_no < 6))`, [...ids, exam.id, outOf, state]);
  }
  await q(`INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, correct) SELECT $1, e.student_id, x.id, today() - d, 0, ${luck("e.student_id::text", "x.id::text", "d::text")} < ${good}
    FROM enrolments e, GENERATE_SERIES(1, 27) d, (SELECT id FROM questions ORDER BY id LIMIT 5) x WHERE ${here} AND NOT EXISTS (SELECT 1 FROM practice_answers p WHERE p.student_id = e.student_id) AND ${luck("d::text", "e.student_id::text")} < ${good} - 0.15`, ids);
});

/** Chapters, dates and a few questions for Class 8 Maths and Science of Green Valley School. */
const teachingPlan = async () => {
  const [school, admin, arjun] = await db.asSystem(async (q) => (await q("SELECT 1 FROM chapters LIMIT 1")).length ? [] : [(await q("SELECT id FROM schools WHERE code = 'GVS'"))[0],
    ...await q("SELECT id, name, role, school_id FROM users WHERE name IN ('Sunita Rao', 'Arjun Menon') AND school_id = (SELECT id FROM schools WHERE code = 'GVS') ORDER BY role")]);
  if (!school || !arjun) return;
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const plan = {};
  await db.asUser(admin, async (q) => {
    for (const [subject, names] of [["Maths", ["Rational numbers", "Linear equations", "Quadrilaterals", "Squares and square roots", "Comparing quantities", "Mensuration"]], ["Science", ["Crop production", "Friction", "Sound", "Light"]]]) {
      await syllabus.add(q, admin, school.id, { grade: 8, subject, names: names.join("\n") });
      const { chapters, sections } = await syllabus.open(q, admin, school.id, { grade: 8, subject });
      await syllabus.plan(q, admin, school.id, { grade: 8, subject, items: chapters.map((c, i) => ({ id: c.id, due: day(-75 + i * 25), left_out: false })) });
      for (const [i, s] of sections.filter((x) => "ABC".includes(x.name)).entries()) for (const [n, c] of chapters.slice(0, 3 - (i === 2) + (i === 0)).entries()) await syllabus.mark(q, s.id, c.id, { day: day(-78 + n * 24) });
      plan[subject] = chapters.map((c) => c.id);
    }
  });
  const make = (chapter_id, text, right, wrong, explanation) => ({ chapter_id, text, options: [wrong[0], right, wrong[1], wrong[2]], answer: 1, explanation });
  const written = [make(plan.Maths[1], "If x + 5 = 12, what is x?", "7", ["5", "12", "17"], "Take 5 away from both sides: x = 7."), make(plan.Maths[1], "If 3x = 21, what is x?", "7", ["3", "18", "24"], "Divide both sides by 3."),
    make(plan.Maths[3], "What is the square root of 144?", "12", ["14", "24", "72"], "12 × 12 = 144."), make(plan.Maths[3], "Which of these is a square number?", "81", ["80", "82", "88"], "9 × 9 = 81."),
    make(plan.Maths[0], "Which number is the additive inverse of 3/4?", "-3/4", ["4/3", "-4/3", "3/4"], "A number and its additive inverse add up to 0."), make(plan.Maths[2], "What do the four angles of a quadrilateral add up to?", "360°", ["180°", "270°", "540°"], "It can be cut into two triangles of 180° each.")];
  const ids = await db.asUser(arjun, async (q) => {
    const made = [];
    for (const x of written) made.push((await questions.create(q, arjun, school.id, x)).id);
    return made;
  });
  await db.asUser(admin, async (q) => {
    await questions.move(q, admin, { step: "return", ids: [ids[4]], reason: "Please explain the word additive inverse" });
  });
};

/** Work of the teachers that waits for the school, or was sent back. Only once, also after it was decided. */
const waiting = async () => {
  const people = await db.asSystem(async (q) => (await q("SELECT 1 FROM activity_log WHERE action = 'Sent a syllabus for approval' LIMIT 1")).length ? []
    : q("SELECT id, name, role, school_id FROM users WHERE name IN ('Sunita Rao', 'Arjun Menon', 'Neha Kapoor') AND school_id = (SELECT id FROM schools WHERE code = 'GVS')"));
  const [admin, arjun, neha] = ["Sunita Rao", "Arjun Menon", "Neha Kapoor"].map((n) => people.find((p) => p.name === n));
  if (!admin || !arjun || !neha) return;
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const maths = { grade: 8, subject: "Maths" };
  await db.asUser(arjun, async (q) => {
    const { chapters } = await syllabus.open(q, arjun, arjun.school_id, maths);
    if (!chapters.length) return;
    const topics = { "Linear equations": ["Equations with one variable", "Moving terms", "Word problems"], Mensuration: ["Area of a trapezium", "Surface of a cube", "Volume"] };
    const items = chapters.map((c) => ({ ...c, topics: topics[c.name] ?? c.topics }));
    await syllabus.saveDraft(q, arjun, arjun.school_id, { ...maths, items: [...items, { id: null, name: "Factorisation", topics: ["Common factors", "Grouping", "Division"], due: day(75), left_out: false }] });
    await syllabus.moveDraft(q, arjun, arjun.school_id, { ...maths, step: "send" });
  });
  const make = async (who, subject, title) => {
    const id = await db.asUser(who, async (q) => {
      const sections = (await q("SELECT s.id FROM teaching g JOIN sections s ON s.id = g.section_id JOIN classes c ON c.id = s.class_id WHERE c.grade = 8 AND g.subject = $1 AND g.teacher_id = $2", [subject, who.id])).map((s) => s.id);
      const made = await tests.create(q, who, who.school_id, { title, subject, sections, sets: 2, minutes: 30, opens_at: new Date(Date.now() + 40 * 36e5).toISOString(), closes_at: new Date(Date.now() + 90 * 36e5).toISOString(), wrong_marks: 0 });
      const [topic] = await tests.bank(q, who, made.id);
      await tests.addQuestions(q, who, made.id, { bank: topic.questions.slice(0, 5).map((x) => x.id), marks: 2 });
      return made.id;
    });
    await db.asUser(who, (q) => tests.send(q, who, id));
    return id;
  };
  await make(neha, "Science", "Science, unit test 1");
  const back = await make(arjun, "Maths", "Maths, quick test");
  await db.asUser(admin, async (q) => {
    const { test } = await tests.open(q, admin, back);
    await tests.sendBack(q, admin, back, { sent_at: test.sent_at, reason: "Please add two word problems" });
  });
};

/** A drawing as a PNG: a right triangle, or a number line with a point on it. */
const drawing = (black) => {
  const [w, height] = [360, 220], raw = Buffer.alloc((w + 1) * height, 255);
  for (let y = 0; y < height; y++) { raw[y * (w + 1)] = 0; for (let x = 0; x < w; x++) if (black(x, y)) raw[y * (w + 1) + 1 + x] = 30; }
  const part = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(8 + body.length); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), 4 + body.length); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(height, 4); head[8] = 8; // 8 bits, grey
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), part("IDAT", zlib.deflateSync(raw)), part("IEND", Buffer.alloc(0))]);
};
const TRIANGLE = () => drawing((x, y) => { const line = 40 + (x - 60) * 0.58; return (x >= 60 && x <= 63 && y >= 40 && y <= 180) || (y >= 178 && y <= 181 && x >= 60 && x <= 301) || (x >= 60 && x <= 301 && Math.abs(y - line) < 2) || (x > 60 && x < 78 && Math.abs(y - 162) < 1) || (y > 162 && y < 180 && Math.abs(x - 78) < 1); });
const NUMBER_LINE = () => drawing((x, y) => (Math.abs(y - 120) < 2 && x > 20 && x < 340) || (x % 40 < 3 && x > 30 && x < 330 && Math.abs(y - 120) < 10) || (x - 201) ** 2 + (y - 120) ** 2 < 80);

/** Every kind of question: in the bank, in a test that is open, and in one that waits for the marks of the teacher. */
const allKinds = async () => {
  const arjun = await db.asSystem(async (q) => (await q("SELECT 1 FROM questions WHERE kind <> 'choice' LIMIT 1")).length ? null
    : (await q("SELECT id, name, role, school_id FROM users WHERE name = 'Arjun Menon' AND role = 'teacher' AND school_id = (SELECT id FROM schools WHERE code = 'GVS')"))[0]);
  const chapter = arjun && await db.asSystem(async (q) => (await q("SELECT id FROM chapters WHERE school_id = $1 AND grade = 8 AND subject = 'Maths' AND name = 'Linear equations'", [arjun.school_id]))[0]);
  if (!chapter) return;
  const triangle = await db.asUser(arjun, (q) => pictures.add(q, arjun, arjun.school_id, "image/png", TRIANGLE())).then((x) => x.id);
  const list = [
    { kind: "choice", text: "A linear equation in one variable has only one solution.", options: ["True", "False"], answer: 0, explanation: "Moving the terms leaves x alone on one side, with one value." },
    { kind: "several", text: "Which of these are linear equations?", options: ["x + 1 = 3", "x² = 4", "2x = 10", "x³ = 8"], right: [0, 2], explanation: "In a linear equation x has no higher power." },
    { kind: "number", text: "Solve 2x + 1 = 8.", value: "3.5", explanation: "Take 1 away: 2x = 7. Divide by 2: x = 3.5." },
    { kind: "number", text: "The two short sides of this triangle are 3 cm and 4 cm. How long is the longest side, in cm?", value: "5", picture: triangle, explanation: "3² + 4² = 25, and the square root of 25 is 5." },
    { kind: "short", text: "What is the letter in an equation called?", accept: ["variable", "unknown", "a variable"], explanation: "Its value can vary until the equation is solved." },
    { kind: "long", text: "Ravi is 3 years older than Sita. Together they are 27. Write an equation, solve it, and explain each step.", model: "Sita is x, Ravi is x + 3. So x + x + 3 = 27, 2x = 24, x = 12. Sita is 12 and Ravi is 15." },
    { kind: "picture", text: "Draw a number line from 0 to 7 and mark the solution of x + 2 = 6.", model: "A line with equal steps and a point at 4." },
  ];
  const ids = await db.asUser(arjun, async (q) => {
    const made = [];
    for (const x of list) made.push((await questions.create(q, arjun, arjun.school_id, { chapter_id: chapter.id, ...x })).id);
    return made;
  });
  // In use, also when the school wants to approve questions first
  await db.asSystem((q) => q("UPDATE questions SET state = 'approved' WHERE id = ANY($1::int[])", [ids]));
  const hours = (n) => new Date(Date.now() + n * 36e5).toISOString();
  const make = (title, opens, closes) => db.asUser(arjun, async (q) => {
    const sections = (await q("SELECT s.id FROM sections s JOIN classes c ON c.id = s.class_id WHERE c.grade = 8 AND s.name IN ('A', 'B')")).map((s) => s.id);
    const { id } = await tests.create(q, arjun, arjun.school_id, { title, subject: "Maths", sections, sets: 1, minutes: 40, opens_at: opens, closes_at: closes, wrong_marks: 0 });
    await tests.addQuestions(q, arjun, id, { bank: ids, marks: 4 });
    return id;
  }).then(async (id) => { await db.asSystem((q) => q("UPDATE tests SET published_at = NOW() WHERE id = $1", [id])); return id; });
  await make("Linear equations, all kinds", hours(-1), hours(96));
  const done = await make("Linear equations, written test", hours(-2), hours(1));
  await db.asSystem(async (q) => {
    await q("UPDATE tests SET opens_at = opens_at - INTERVAL '1 day', closes_at = closes_at - INTERVAL '1 day' WHERE id = $1", [done]);
    await q(`INSERT INTO test_attempts (school_id, test_id, student_id, set_no, started_at, handed_in_at) SELECT e.school_id, $1, e.student_id, 1, NOW() - INTERVAL '25 hours', NOW() - INTERVAL '24.5 hours'
      FROM enrolments e JOIN test_sections x ON x.section_id = e.section_id AND x.test_id = $1 WHERE e.roll_no <= 3`, [done]);
    const students = await q("SELECT student_id AS id, school_id FROM test_attempts WHERE test_id = $1 ORDER BY student_id", [done]), asked = await q("SELECT id, kind FROM test_questions WHERE test_id = $1 ORDER BY id", [done]);
    const words = { several: ["0,2", "0", "0,2"], number: ["3.5", "7/2", "4"], short: ["Variable", "variable.", "number"], long: ["Sita is x and Ravi x + 3.\nx + x + 3 = 27\n2x = 24, so x = 12.\nSita is 12, Ravi is 15.", "I tried 12 and 15 and it fits.", "27 : 2 = 13.5"] };
    for (const [i, s] of students.entries()) for (const x of asked) {
      const photo = x.kind === "picture" ? (await q("INSERT INTO pictures (school_id, student_id, type, data) VALUES ($1, $2, 'image/png', $3) RETURNING id", [s.school_id, s.id, NUMBER_LINE()]))[0].id : null;
      await q("INSERT INTO test_answers (test_id, student_id, question_id, choice, written, picture_id) VALUES ($1, $2, $3, $4, $5, $6)", [done, s.id, x.id, x.kind === "choice" ? i % 2 : null, words[x.kind]?.[i % 3] ?? null, photo]);
    }
  });
};

(async () => {
  await db.init();
  const [{ n }] = await db.asSystem((q) => q("SELECT COUNT(*)::int AS n FROM users"));
  if (!n) await fill();
  await practise();
  await testing();
  await recording();
  await teachingPlan();
  await waiting();
  await allKinds();
  await require("../server").start();
  console.log(`Practice logins are in ${LOGINS}`);
})().catch((err) => {
  console.error("Could not start:", err.message);
  process.exit(1);
});
