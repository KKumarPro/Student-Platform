"use strict";

const { fail, notFound } = require("./errors");
const { UUID, SUBJECTS, text, whole, log, getSchool, direct } = require("./people");
const { readDay, today } = require("./records");

/**
 * Marks of tests and exams on paper. A teacher enters a sheet and approves it, or sends it to the school where
 * the school wants to approve it. Only then a student sees it and it counts. Every change is made by a function in schema.js.
 */
const KINDS = { test: "Class test", half: "Half-yearly exam", annual: "Annual exam" };
const LABEL = "c.grade || ' ' || s.name";

const list = async (q, schoolId) => {
  await getSchool(q, schoolId);
  return q(`SELECT e.id, e.title, e.subject, e.kind, e.out_of, e.held_on::text, e.whole_class, c.grade, json_agg(json_build_object('id', s.id, 'section', ${LABEL}, 'state', h.state, 'sent_by', h.sent_by, 'reason', h.reason,
      'filled', (SELECT COUNT(*) FROM exam_marks m WHERE m.exam_id = e.id AND m.section_id = s.id),
      'students', (SELECT COUNT(*) FROM enrolments n JOIN users u ON u.id = n.student_id AND u.active WHERE n.section_id = s.id AND n.year_id = e.year_id)) ORDER BY s.name) AS sheets
    FROM exams e JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN classes c ON c.id = e.class_id JOIN exam_sheets h ON h.exam_id = e.id JOIN sections s ON s.id = h.section_id
    WHERE e.school_id = $1 GROUP BY e.id, c.grade ORDER BY e.held_on DESC, e.created_at DESC LIMIT 200`, [schoolId]);
};

const create = async (q, user, schoolId, body) => {
  await getSchool(q, schoolId);
  if (!Object.hasOwn(KINDS, body.kind)) throw fail(400, "Choose what it is.", "kind");
  if (!SUBJECTS.includes(body.subject)) throw fail(400, "Choose a subject.", "subject");
  const title = body.kind === "test" ? text(body.title, "Title", "title", { max: 80 }) : KINDS[body.kind];
  const outOf = whole(body.out_of, "Full marks", "out_of", 5, 200);
  const held = readDay(body.held_on, "held_on");
  const now = await today(q);
  if (Math.abs(new Date(held) - new Date(now)) > 370 * 864e5) throw fail(400, "Choose a day of this school year.", "held_on");
  const grade = whole(body.grade, "Class", "grade", 1, 12);
  const [cls] = await q("SELECT id FROM classes WHERE school_id = $1 AND grade = $2", [schoolId, grade]);
  const only = body.kind === "test" && Array.isArray(body.sections) && body.sections.length ? [...new Set(body.sections)] : null;
  if (!cls || (only && !only.every((id) => UUID.test(id)))) throw fail(400, "Choose a class.", "grade");
  let made;
  try {
    [{ made }] = await q("SELECT add_exam($1, $2, $3, $4, $5, $6, $7) AS made", [cls.id, body.subject, body.kind, title, outOf, held, only]);
  } catch (err) {
    if (err.code === "23505") throw fail(409, `Class ${grade} already has a ${KINDS[body.kind].toLowerCase()} in ${body.subject}.`, "kind");
    throw err;
  }
  if (!made) throw fail(400, user.role === "teacher" ? `Choose a class and sections where you teach ${body.subject}.` : "Choose sections of this class.", "grade");
  await log(q, user, "Added a marks list", { school_id: schoolId, target_id: made, target: `${title}, Class ${grade} ${body.subject}` });
  return { id: made };
};

const find = async (q, id, sectionId) => {
  const [sheet] = await q(`SELECT e.id, e.school_id, e.title, e.subject, e.kind, e.out_of, e.held_on::text, e.whole_class, e.author_name, h.checked, h.section_id, ${LABEL} AS section, h.state, h.reason, h.sent_by, h.sent_at, h.decided_by, h.decided_at
    FROM exams e JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN exam_sheets h ON h.exam_id = e.id JOIN sections s ON s.id = h.section_id JOIN classes c ON c.id = s.class_id
    WHERE e.id = $1 AND h.section_id = $2 AND may_record(h.section_id, e.subject)`, [id, sectionId]);
  if (!sheet) throw notFound();
  return sheet;
};
/** The students of the section, those who have left with marks, and what is entered. `elsewhere`: marked before a change of section. */
const rows = (q, id, sectionId) => q(`
  SELECT u.id, u.name, n.roll_no, m.student_id IS NOT NULL AS entered, m.marks::float, u.active AND n.section_id = $2 AS here, COALESCE(m.section_id <> $2, FALSE) AS elsewhere
  FROM users u LEFT JOIN exam_marks m ON m.exam_id = $1 AND m.student_id = u.id LEFT JOIN enrolments n ON n.student_id = u.id AND n.year_id = (SELECT year_id FROM exams WHERE id = $1)
  WHERE (n.section_id = $2 AND u.active) OR m.section_id = $2 ORDER BY n.roll_no, u.name`, [id, sectionId]);
const canApprove = (q, user, sheet) => direct(q, user, sheet.school_id, sheet.kind === "test" ? "marks" : "exams");
const open = async (q, user, id, sectionId) => {
  const sheet = await find(q, id, sectionId);
  return { sheet: { ...sheet, direct: await canApprove(q, user, sheet) }, students: await rows(q, id, sectionId) };
};

const shown = (row) => (!row?.entered ? "nothing" : row.marks === null ? "absent" : String(row.marks));
const save = async (q, user, id, sectionId, body) => {
  const sheet = await find(q, id, sectionId);
  if (!["draft", "returned"].includes(sheet.state)) throw fail(409, sheet.state === "sent" ? "These marks wait for approval. Take them back first." : "These marks are approved. Open them for changes first.");
  if (!Array.isArray(body.items) || body.items.length > 500) throw fail(400, "This could not be read.");
  const before = new Map((await rows(q, id, sectionId)).map((s) => [s.id, s]));
  const items = body.items.map((x) => {
    const student = before.get(x?.id);
    if (!student || !student.here || student.elsewhere) throw fail(409, "The students of this section have changed. Load the page again.");
    const value = String(x.value ?? "").trim().toUpperCase();
    if (value === "") return { id: x.id, now: "nothing" };
    if (value === "A") return { id: x.id, absent: true, now: "absent" };
    const marks = /^\d{1,3}([.,][05])?$/.test(value) ? Number(value.replace(",", ".")) : NaN;
    if (!(marks <= sheet.out_of)) throw fail(400, `${student.name}: write 0 to ${sheet.out_of}, half marks as 12.5, or A for absent.`, x.id);
    return { id: x.id, marks, now: String(marks) };
  });
  const [{ saved }] = await q("SELECT save_marks($1, $2, $3::json) AS saved", [id, sectionId, JSON.stringify(items)]);
  if (!saved) throw fail(409, "These marks can't be changed now. Load the page again.");
  if (sheet.sent_at) { // sent before, so somebody may have seen them: keep what they were
    for (const x of items) if (x.now !== shown(before.get(x.id))) {
      await log(q, user, "Changed a mark", { school_id: sheet.school_id, target_id: x.id, target: `${before.get(x.id).name}, ${sheet.title}, ${sheet.subject}: ${shown(before.get(x.id))} to ${x.now}` });
    }
  }
};

const STEPS = { sent: "Sent marks for approval", draft: "Took marks back", approved: "Approved marks", returned: "Sent marks back" };
const move = async (q, user, id, sectionId, body) => {
  const sheet = await find(q, id, sectionId);
  const to = body.to;
  if (!Object.hasOwn(STEPS, to)) throw fail(400, "Nothing to change.");
  if (user.role === "teacher" && (to === "returned" || (to === "approved" && !(await canApprove(q, user, sheet))))) throw notFound();
  const reason = to === "returned" ? text(body.reason, "Reason", "reason", { max: 300 }) : null;
  if ((to === "sent" || (to === "approved" && user.role === "teacher")) && ["draft", "returned"].includes(sheet.state)) {
    const left = (await rows(q, id, sectionId)).filter((s) => s.here && !s.entered).length;
    if (left) throw fail(400, `${left} ${left === 1 ? "student has" : "students have"} no marks yet. Write A for absent.`);
  }
  const [{ moved }] = await q("SELECT move_sheet($1, $2, $3, $4) AS moved", [id, sectionId, to, reason]);
  if (!moved) throw fail(409, "These marks have changed meanwhile. Load the page again.");
  await log(q, user, user.role === "teacher" && to === "approved" ? "Published marks" : STEPS[to], { school_id: sheet.school_id, target_id: id, target: `${sheet.title}, ${sheet.section} ${sheet.subject}${reason ? `: ${reason}` : ""}` });
};
const remove = async (q, user, id) => {
  const [exam] = await q("SELECT e.school_id, e.title, e.subject, c.grade FROM exams e JOIN classes c ON c.id = e.class_id WHERE e.id = $1", [id]);
  const [{ removed }] = await q("SELECT remove_exam($1) AS removed", [id]);
  if (!exam || removed === null) throw notFound();
  if (!removed) throw fail(409, "Marks of this list were sent already, or another teacher has entered some, so it can't be removed.");
  await log(q, user, "Removed a marks list", { school_id: exam.school_id, target_id: id, target: `${exam.title}, Class ${exam.grade} ${exam.subject}` });
};

module.exports = { list, create, open, save, move, remove };
