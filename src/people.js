"use strict";

const { asSystem } = require("./db");
const { fail, notFound } = require("./errors");
const { hashPassword, makePassword, makeSignInId } = require("./passwords");

/**
 * Schools, sections and people. Every function gets `q`, which already runs with the rights of the
 * signed-in user (see asUser in db.js), so a row of another school is simply not found.
 */
const SUBJECTS = ["Maths", "Science", "English", "Hindi", "Social Science", "Computers", "Sanskrit", "Physics", "Chemistry", "Biology",
  "History", "Geography", "Economics", "Accounts", "Business Studies", "General Knowledge"];

// ── Reading what was sent ────────────────────────────────────────────────────
const text = (value, label, field, { max = 100, required = true } = {}) => {
  const clean = typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!clean && required) throw fail(400, `${label} is needed.`, field);
  if (clean.length > max) throw fail(400, `${label} can have at most ${max} characters.`, field);
  if (/[<>\p{Cc}]/u.test(clean)) throw fail(400, `${label} has characters that can't be used.`, field);
  return clean || null;
};
const whole = (value, label, field, min, max, required = true) => {
  if ((value === "" || value == null) && !required) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw fail(400, `${label} must be a number from ${min} to ${max}.`, field);
  return n;
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuid = (value, label, field) => {
  if (typeof value !== "string" || !UUID.test(value)) throw fail(400, `Choose a ${label}.`, field);
  return value;
};

const log = (q, user, action, { school_id = null, target_id = null, target = null } = {}) =>
  q(`INSERT INTO activity_log (school_id, actor_id, actor_name, actor_role, action, target_id, target) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [school_id, user.id, user.name, user.role, action, target_id, target]);

/** Turns "already there" from the database into a message for the form. */
const unique = async (work, message, field) => {
  try {
    return await work();
  } catch (err) {
    if (err.code === "23505") throw fail(409, message, field);
    throw err;
  }
};

// ── Schools ──────────────────────────────────────────────────────────────────
const schoolYear = (now = new Date()) => {
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; // April to March
  return `${start}-${String(start + 1).slice(2)}`;
};
const listSchools = (q) => q(`
  SELECT s.id, s.name, s.code, s.city, s.active,
    COUNT(u.id) FILTER (WHERE u.role = 'student' AND u.active)::int AS students,
    COUNT(u.id) FILTER (WHERE u.role = 'teacher' AND u.active)::int AS teachers,
    COUNT(u.id) FILTER (WHERE u.role = 'admin' AND u.active)::int AS admins
  FROM schools s LEFT JOIN users u ON u.school_id = s.id GROUP BY s.id ORDER BY s.name`);

const getSchool = async (q, id) => {
  const [school] = await q("SELECT id, name, code, city, active FROM schools WHERE id = $1", [id]);
  if (!school) throw notFound();
  return school;
};
const currentYear = async (q, schoolId) =>
  (await q("SELECT id, name FROM school_years WHERE school_id = $1 AND is_current", [schoolId]))[0];

const createSchool = async (q, user, body) => {
  const name = text(body.name, "School name", "name", { max: 150 });
  const code = String(body.code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,6}$/.test(code) || code === "OWN") throw fail(400, "Use 2 to 6 letters, such as GVS.", "code");
  const city = text(body.city, "City", "city", { required: false });
  const admin = text(body.admin_name, "Name of the school admin", "admin_name");
  const [school] = await unique(() => q("INSERT INTO schools (name, code, city) VALUES ($1, $2, $3) RETURNING id, name, code", [name, code, city]),
    "Another school already uses this code.", "code");
  await q("INSERT INTO school_years (school_id, name, is_current) VALUES ($1, $2, TRUE)", [school.id, schoolYear()]);
  await log(q, user, "Added a school", { school_id: school.id, target_id: school.id, target: name });
  return { school, card: await addPerson(q, user, school, { role: "admin", name: admin }) };
};

const updateSchool = async (q, user, id, body) => {
  const old = await getSchool(q, id);
  if (typeof body.active !== "boolean") throw fail(400, "Nothing to change.");
  const saved = await q("UPDATE schools SET active = $2 WHERE id = $1 RETURNING id", [id, body.active]);
  if (!saved.length) throw notFound();
  await log(q, user, body.active ? "Opened a school again" : "Paused a school", { school_id: id, target_id: id, target: old.name });
};

const overview = async (q, id) => {
  const school = await getSchool(q, id);
  const year = await currentYear(q, id);
  const sections = await q(`
    SELECT s.id, c.grade, s.name, COUNT(u.id)::int AS students,
      (SELECT COALESCE(json_agg(json_build_object('id', t.teacher_id, 'name', x.name, 'subject', t.subject) ORDER BY t.subject), '[]')
        FROM teaching t JOIN users x ON x.id = t.teacher_id AND x.active WHERE t.section_id = s.id AND t.year_id = $2) AS teachers
    FROM sections s JOIN classes c ON c.id = s.class_id
    LEFT JOIN enrolments e ON e.section_id = s.id AND e.year_id = $2 LEFT JOIN users u ON u.id = e.student_id AND u.active
    WHERE s.school_id = $1 GROUP BY s.id, c.grade ORDER BY c.grade, s.name`, [id, year.id]);
  const [counts] = await q(`
    SELECT COUNT(*) FILTER (WHERE role = 'student' AND active)::int AS students, COUNT(*) FILTER (WHERE role = 'teacher' AND active)::int AS teachers,
      COUNT(*) FILTER (WHERE role IN ('student', 'teacher') AND active AND last_sign_in IS NULL)::int AS never,
      COUNT(*) FILTER (WHERE role IN ('student', 'teacher') AND active AND last_sign_in > CURRENT_DATE - 7)::int AS week
    FROM users WHERE school_id = $1`, [id]);
  const [waiting] = await q(`SELECT (SELECT COUNT(*)::int FROM exam_sheets h JOIN exams e ON e.id = h.exam_id AND e.year_id = $2 WHERE h.school_id = $1 AND h.state = 'sent') AS marks, (SELECT approvals FROM schools WHERE id = $1) AS approvals,
    (SELECT COUNT(*)::int FROM exam_sheets h JOIN exams e ON e.id = h.exam_id AND e.year_id = $2 WHERE h.school_id = $1 AND NOT h.checked)
      + (SELECT COUNT(*)::int FROM questions x WHERE x.school_id = $1 AND NOT x.checked AND x.state = 'approved' AND x.active) + (SELECT COUNT(*)::int FROM tests t WHERE t.year_id = $2 AND t.school_id = $1 AND NOT t.checked)
      + (SELECT COUNT(*)::int FROM syllabus_drafts d WHERE d.year_id = $2 AND d.school_id = $1 AND d.earlier IS NOT NULL) AS fresh,
    (SELECT COUNT(*)::int FROM registers r WHERE r.school_id = $1 AND r.day = today()) AS registers,
    (SELECT COUNT(*)::int FROM questions x WHERE x.school_id = $1 AND x.state = 'sent') AS questions,
    (SELECT COUNT(*)::int FROM tests t WHERE t.year_id = $2 AND t.school_id = $1 AND t.sent_at IS NOT NULL AND t.published_at IS NULL) AS tests,
    (SELECT COUNT(*)::int FROM syllabus_drafts d WHERE d.year_id = $2 AND d.school_id = $1 AND d.state = 'sent') AS syllabus`, [id, year.id]);
  return { school, year: year.name, sections, counts, waiting, subjects: SUBJECTS };
};

const addSection = async (q, user, schoolId, body) => {
  const school = await getSchool(q, schoolId);
  const grade = whole(body.grade, "Class", "grade", 1, 12);
  const name = String(body.name ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{1,10}$/.test(name)) throw fail(400, "Use letters or numbers, such as A.", "name");
  await q("INSERT INTO classes (school_id, grade) VALUES ($1, $2) ON CONFLICT DO NOTHING", [schoolId, grade]);
  const [cls] = await q("SELECT id FROM classes WHERE school_id = $1 AND grade = $2", [schoolId, grade]);
  const [section] = await unique(() => q("INSERT INTO sections (school_id, class_id, name) VALUES ($1, $2, $3) RETURNING id", [schoolId, cls.id, name]),
    `${grade} ${name} is already there.`, "name");
  await log(q, user, "Added a section", { school_id: school.id, target_id: section.id, target: `${grade} ${name}` });
  return section;
};

const removeSection = async (q, user, schoolId, id) => {
  const [section] = await q("SELECT s.name, c.grade FROM sections s JOIN classes c ON c.id = s.class_id WHERE s.id = $1 AND s.school_id = $2", [id, schoolId]);
  if (!section) throw notFound();
  try {
    await q("DELETE FROM sections WHERE id = $1", [id]);
  } catch (err) {
    if (["23503", "23001"].includes(err.code)) throw fail(409, "This section has students, teachers or tests, now or in an earlier year, so it can't be removed.");
    throw err;
  }
  await log(q, user, "Removed a section", { school_id: schoolId, target_id: id, target: `${section.grade} ${section.name}` });
};

// ── People ───────────────────────────────────────────────────────────────────
const place = async (q, schoolId, studentId, body) => {
  const sectionId = uuid(body.section_id, "section", "section_id");
  const roll = whole(body.roll_no, "Roll number", "roll_no", 1, 999, false);
  const [section] = await q("SELECT id FROM sections WHERE id = $1 AND school_id = $2", [sectionId, schoolId]);
  if (!section) throw fail(400, "Choose a section.", "section_id");
  const year = await currentYear(q, schoolId);
  await unique(() => q(`INSERT INTO enrolments (school_id, student_id, year_id, section_id, roll_no) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (student_id, year_id) DO UPDATE SET section_id = $4, roll_no = $5`, [schoolId, studentId, year.id, sectionId, roll]),
  "Another student in this section has that roll number.", "roll_no");
};

/** What is printed on sign-in cards, for people whose new password is known right now. */
const makeCards = async (q, list) => {
  const passwords = new Map(list.map((p) => [p.id, p.password]));
  const rows = await q(`
    SELECT u.id, u.name, u.role, u.sign_in_id, u.school_id, sc.name AS school, c.grade, s.name AS section, e.roll_no
    FROM users u JOIN schools sc ON sc.id = u.school_id LEFT JOIN school_years y ON y.school_id = u.school_id AND y.is_current
    LEFT JOIN enrolments e ON e.student_id = u.id AND e.year_id = y.id LEFT JOIN sections s ON s.id = e.section_id LEFT JOIN classes c ON c.id = s.class_id
    WHERE u.id = ANY($1::uuid[]) ORDER BY c.grade, s.name, e.roll_no, u.name`, [[...passwords.keys()]]);
  return rows.map((row) => ({ ...row, password: passwords.get(row.id) }));
};

/** Makes the account and returns its card { name, sign_in_id, password }, which is shown only once. */
const addPerson = async (q, user, school, body) => {
  const name = text(body.name, "Name", "name");
  const allowed = user.role === "owner" ? ["admin", "teacher", "student"] : ["teacher", "student"];
  if (!allowed.includes(body.role)) throw fail(400, "Choose teacher or student.", "role");
  const password = makePassword();
  const hash = await hashPassword(password);
  let person;
  for (let tries = 0; !person; tries++) {
    // Nothing is inserted when the random ID is taken
    [person] = await q("INSERT INTO users (school_id, role, name, sign_in_id) VALUES ($1, $2, $3, $4) ON CONFLICT (sign_in_id) DO NOTHING RETURNING id, name, role, sign_in_id",
      [school.id, body.role, name, makeSignInId(school.code)]);
    if (!person && tries > 5) throw new Error("No free sign-in ID found");
  }
  if (body.role === "student") await place(q, school.id, person.id, body);
  await q("SELECT set_first_password($1, $2)", [person.id, hash]);
  await log(q, user, `Added a ${body.role === "admin" ? "school admin" : body.role}`, { school_id: school.id, target_id: person.id, target: name });
  return (await makeCards(q, [{ id: person.id, password }]))[0];
};

const listPeople = async (q, schoolId, { role, section, search }) => {
  await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  const rows = await q(`
    SELECT u.id, u.name, u.role, u.sign_in_id, u.active, u.last_sign_in::text, e.roll_no, s.id AS section_id, c.grade, s.name AS section,
      (SELECT COALESCE(json_agg(json_build_object('section_id', t.section_id, 'subject', t.subject, 'grade', tc.grade, 'section', ts.name) ORDER BY tc.grade, ts.name, t.subject), '[]')
        FROM teaching t JOIN sections ts ON ts.id = t.section_id JOIN classes tc ON tc.id = ts.class_id WHERE t.teacher_id = u.id AND t.year_id = $2) AS teaches,
      COUNT(*) OVER ()::int AS total
    FROM users u LEFT JOIN enrolments e ON e.student_id = u.id AND e.year_id = $2
    LEFT JOIN sections s ON s.id = e.section_id LEFT JOIN classes c ON c.id = s.class_id
    WHERE u.school_id = $1 AND u.role = $3 AND ($4::uuid IS NULL OR s.id = $4)
      AND ($5::text IS NULL OR POSITION(LOWER($5) IN LOWER(u.name)) > 0 OR POSITION(UPPER($5) IN u.sign_in_id) > 0)
    ORDER BY u.active DESC, c.grade, s.name, e.roll_no, u.name LIMIT 200`,
  [schoolId, year.id, ["admin", "teacher"].includes(role) ? role : "student", UUID.test(section) ? section : null, String(search ?? "").trim().slice(0, 100) || null]);
  return { total: rows[0]?.total ?? 0, people: rows.map(({ total, ...row }) => row) };
};

/** Someone this user may manage, or "not found". */
const managed = async (q, user, id) => {
  const [person] = await q("SELECT u.id, u.name, u.role, u.school_id, u.sign_in_id, u.active FROM users u WHERE u.id = $1", [id]);
  if (!person || person.id === user.id || (user.role !== "owner" && !["teacher", "student"].includes(person.role))) throw notFound();
  return person;
};

const updatePerson = async (q, user, id, body) => {
  const person = await managed(q, user, id);
  const about = { school_id: person.school_id, target_id: id, target: person.name };
  if (typeof body.active === "boolean" && body.active !== person.active) {
    await q("UPDATE users SET active = $2, left_at = NULL WHERE id = $1", [id, body.active]);
    await log(q, user, body.active ? "Opened an account again" : "Paused an account", about);
  }
  if (body.name !== undefined) {
    const name = text(body.name, "Name", "name");
    if (name !== person.name) {
      await q("UPDATE users SET name = $2 WHERE id = $1", [id, name]);
      await log(q, user, "Changed a name", { ...about, target: `${person.name} to ${name}` });
    }
  }
  if (body.section_id !== undefined) {
    if (person.role !== "student") throw fail(400, "Only students have a section.");
    await place(q, person.school_id, id, body);
    await log(q, user, "Changed class or roll number", about);
  }
};

const resetPassword = async (q, user, id) => {
  const person = await managed(q, user, id);
  const password = makePassword();
  await q("SELECT set_first_password($1, $2)", [id, await hashPassword(password)]);
  await log(q, user, "Reset a password", { school_id: person.school_id, target_id: id, target: person.name });
  return (await makeCards(q, [{ id, password }]))[0];
};

const deletePerson = async (q, user, id, body) => {
  const person = await managed(q, user, id);
  if (person.active) throw fail(409, "Pause the account first.");
  if (String(body.name ?? "").trim().toLowerCase() !== person.name.toLowerCase()) throw fail(400, "Write the name exactly as it is shown.", "name");
  const [{ done }] = await q("SELECT delete_person($1) AS done", [id]);
  if (!done) throw notFound();
  await log(q, user, "Deleted an account for good", { school_id: person.school_id, target: person.role });
};

/** What a school did in the last four weeks, the newest first. For judging a trial. */
const usage = async (q, id) => {
  await getSchool(q, id);
  return q(`
    SELECT w.first::text, w.last::text,
      (SELECT COUNT(DISTINCT p.student_id)::int FROM practice_answers p WHERE p.school_id = $1 AND p.day BETWEEN w.first AND w.last) AS practised,
      (SELECT COUNT(*)::int FROM practice_answers p WHERE p.school_id = $1 AND p.day BETWEEN w.first AND w.last) AS answers,
      (SELECT COUNT(*)::int FROM registers r WHERE r.school_id = $1 AND r.day BETWEEN w.first AND w.last) AS registers,
      (SELECT COUNT(*)::int FROM homework k WHERE k.school_id = $1 AND (k.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN w.first AND w.last) AS homework,
      (SELECT COUNT(*)::int FROM test_attempts a WHERE a.school_id = $1 AND (a.started_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN w.first AND w.last) AS tests
    FROM (SELECT today() - 7 * n - 6 AS first, today() - 7 * n AS last FROM generate_series(0, 3) n) w ORDER BY w.first DESC`, [id]);
};

const setTeaching = async (q, user, id, items) => {
  const person = await managed(q, user, id);
  if (person.role !== "teacher") throw notFound();
  if (!Array.isArray(items) || items.length > 60) throw fail(400, "Choose sections and subjects.");
  const year = await currentYear(q, person.school_id);
  const wanted = new Map(items.map((item) => {
    if (!SUBJECTS.includes(item?.subject)) throw fail(400, "Choose a subject.", "subject");
    return [`${uuid(item.section_id, "section", "section_id")}/${item.subject}`, item];
  }));
  await q("DELETE FROM teaching WHERE teacher_id = $1 AND year_id = $2", [id, year.id]);
  for (const item of wanted.values()) {
    const added = await q(`INSERT INTO teaching (school_id, teacher_id, year_id, section_id, subject)
      SELECT school_id, $2, $3, id, $4 FROM sections WHERE id = $1 AND school_id = $5 RETURNING section_id`, [item.section_id, id, year.id, item.subject, person.school_id]);
    if (!added.length) throw fail(400, "Choose a section.", "section_id");
  }
  await log(q, user, "Changed what a teacher teaches", { school_id: person.school_id, target_id: id, target: person.name });
};

/** One person's profile. The database decides who may see it; every look by someone else is recorded. */
const getProfile = async (q, user, id) => {
  const [person] = await q(`
    SELECT u.id, u.name, u.role, u.sign_in_id, u.active, u.school_id, u.last_sign_in::text, e.roll_no, c.grade, s.name AS section, y.name AS year, sc.name AS school
    FROM users u LEFT JOIN schools sc ON sc.id = u.school_id
    LEFT JOIN school_years y ON y.school_id = u.school_id AND y.is_current
    LEFT JOIN enrolments e ON e.student_id = u.id AND e.year_id = y.id
    LEFT JOIN sections s ON s.id = e.section_id LEFT JOIN classes c ON c.id = s.class_id WHERE u.id = $1`, [id]);
  if (!person || (person.id !== user.id && person.role !== "student")) throw notFound();
  if (person.id !== user.id) await log(q, user, "Opened a student's profile", { school_id: person.school_id, target_id: id, target: person.name });
  if (user.role === "teacher" && person.id !== user.id) delete person.sign_in_id;
  const { school_id, ...shown } = person;
  return shown;
};

// ── Teacher ──────────────────────────────────────────────────────────────────
const mySections = (q, user) => q(`
  SELECT s.id, c.grade, s.name, array_agg(DISTINCT t.subject ORDER BY t.subject) AS subjects,
    (SELECT COUNT(*)::int FROM enrolments e JOIN users u ON u.id = e.student_id AND u.active WHERE e.section_id = s.id AND e.year_id = t.year_id) AS students
  FROM teaching t JOIN school_years y ON y.id = t.year_id AND y.is_current JOIN sections s ON s.id = t.section_id JOIN classes c ON c.id = s.class_id
  WHERE t.teacher_id = $1 GROUP BY s.id, c.grade, t.year_id ORDER BY c.grade, s.name`, [user.id]);
const sectionStudents = async (q, user, id) => {
  const section = (await mySections(q, user)).find((s) => s.id === id);
  if (!section) throw notFound();
  return { section, students: await q(`SELECT u.id, u.name, e.roll_no, u.last_sign_in::text FROM enrolments e JOIN users u ON u.id = e.student_id AND u.active
    JOIN school_years y ON y.id = e.year_id AND y.is_current WHERE e.section_id = $1 ORDER BY e.roll_no, u.name`, [id]) };
};

const activity = (q, schoolId, before) => q(`
  SELECT l.id::text, l.actor_name, l.actor_role, l.action, l.target, l.at, s.name AS school FROM activity_log l LEFT JOIN schools s ON s.id = l.school_id
  WHERE ($1::uuid IS NULL OR l.school_id = $1) AND ($2::bigint IS NULL OR l.id < $2) ORDER BY l.id DESC LIMIT 50`,
[schoolId, /^\d{1,18}$/.test(before) ? before : null]);

/** The first account. Used by the scripts, never by a request. */
const createOwner = async (name) => {
  const card = { name: text(name, "Name", "name"), sign_in_id: makeSignInId("OWN"), password: makePassword() };
  const hash = await hashPassword(card.password);
  await asSystem(async (q) => {
    const [owner] = await q("INSERT INTO users (role, name, sign_in_id) VALUES ('owner', $1, $2) RETURNING id", [card.name, card.sign_in_id]);
    await q("INSERT INTO credentials (user_id, password) VALUES ($1, $2)", [owner.id, hash]);
    card.id = owner.id;
  });
  return card;
};

/** May this person finish this kind of work without the school's approval? */
const direct = async (q, user, schoolId, what) => user.role !== "teacher" || !(await q("SELECT needs_approval($1, $2) AS yes", [schoolId, what]))[0].yes;

module.exports = { direct,
  deletePerson, usage,
  unique, UUID, SUBJECTS, text, whole, uuid, log, currentYear, makeCards, listSchools, getSchool, createSchool, updateSchool, overview, addSection, removeSection, addPerson, listPeople, updatePerson,
  resetPassword, setTeaching, getProfile, mySections, sectionStudents, activity, createOwner,
};
