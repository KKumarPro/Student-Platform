"use strict";

const crypto = require("crypto");
const { asUser } = require("./db");
const { fail, notFound } = require("./errors");
const { hashAll, makePassword, makeSignInId } = require("./passwords");
const { SUBJECTS, uuid, text, log, getSchool, currentYear, makeCards } = require("./people");

/** Many people at once: from a CSV file, and new sign-in cards for a whole section. */
const MAX = 500;
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

// ── Reading the file ─────────────────────────────────────────────────────────
/** Rows of cells. Knows quotes, and the comma, semicolon or tab that spreadsheets use. */
const parseCsv = (input) => {
  const source = input.replace(/^\uFEFF/, "");
  const first = source.split(/\r?\n/, 1)[0];
  const separator = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [], cell = "", quoted = false, line = 1, startLine = 1;
  const endCell = () => { row.push(cell.trim()); cell = ""; };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push({ line: startLine, cells: row });
    row = [];
    startLine = line;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') cell += source[i++];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === separator) endCell();
    else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (quoted) throw fail(400, "A quotation mark in the file is never closed.", "csv");
  endRow();
  return rows;
};

const HEADINGS = {
  name: ["name", "fullname", "studentname", "teachername", "student", "teacher"],
  grade: ["class", "grade", "std", "standard"],
  section: ["section", "sec", "div", "division"],
  roll: ["roll", "rollno", "rollnumber"],
  teaches: ["teaches", "teaching", "subjects", "sectionsandsubjects"],
};
/** "8", "Class 8", "VIII", "8A" and "8 A" → { grade, section } */
const readPlace = (cls, section = "") => {
  const match = /^(?:class|std|grade)?\s*(\d{1,2}|[IVX]+)(?:st|nd|rd|th)?[\s-]*([A-Z0-9]*)$/i.exec(cls);
  if (!match) return null;
  const grade = /^\d/.test(match[1]) ? Number(match[1]) : ROMAN.indexOf(match[1].toUpperCase()) + 1;
  const name = (section || match[2]).toUpperCase();
  return grade >= 1 && grade <= 12 && /^[A-Z0-9]{1,10}$/.test(name) ? { grade, name } : null;
};
const readTeaches = (value) => value.split(/[;,|/\n]/).map((part) => part.trim()).filter(Boolean).map((part) => {
  const match = /^(?:class\s*)?(\d{1,2}|[IVX]+)[\s-]*([A-Z0-9]{1,10})[\s:-]+(.+)$/i.exec(part);
  const place = match && readPlace(match[1], match[2]);
  const subject = match && SUBJECTS.find((s) => s.toLowerCase() === match[3].trim().toLowerCase());
  if (!place) throw fail(400, `"${part}" is not clear. Write it like 8 A Maths.`);
  if (!subject) throw fail(400, `"${match[3].trim()}" is not one of the subjects.`);
  return { ...place, subject };
});

/** Reads the file and checks every row against the school. Changes nothing. */
const check = async (q, schoolId, { role, csv }) => {
  if (!["student", "teacher"].includes(role)) throw fail(400, "Choose students or teachers.");
  if (typeof csv !== "string" || !csv.trim()) throw fail(400, "Choose a file.", "csv");
  if (csv.includes("\u0000") || csv.startsWith("PK")) throw fail(400, "This is not a CSV file. In Excel, choose Save As and then CSV.", "csv");
  const school = await getSchool(q, schoolId);
  const year = await currentYear(q, schoolId);
  const [heading, ...lines] = parseCsv(csv);
  const titles = heading.cells.map((cell) => cell.toLowerCase().replace(/[^a-z]/g, ""));
  const column = Object.fromEntries(Object.entries(HEADINGS).map(([key, names]) => [key, titles.findIndex((t) => names.includes(t))]));
  if (column.name < 0) throw fail(400, "The first line must have the headings, with one column called Name.", "csv");
  if (role === "student" && column.grade < 0) throw fail(400, "The first line needs a column called Class.", "csv");
  if (!lines.length) throw fail(400, "There are no people in this file.", "csv");
  if (lines.length > MAX) throw fail(400, `One file can have at most ${MAX} people. This one has ${lines.length}.`, "csv");

  const sections = new Map((await q("SELECT s.id, c.grade, s.name FROM sections s JOIN classes c ON c.id = s.class_id WHERE s.school_id = $1", [schoolId])).map((s) => [`${s.grade} ${s.name}`, s.id]));
  const present = await q(`SELECT LOWER(u.name) AS name, e.roll_no, c.grade || ' ' || s.name AS place FROM users u
    LEFT JOIN enrolments e ON e.student_id = u.id AND e.year_id = $2 LEFT JOIN sections s ON s.id = e.section_id LEFT JOIN classes c ON c.id = s.class_id
    WHERE u.school_id = $1 AND u.role = $3`, [schoolId, year.id, role]);
  const names = new Set(present.map((p) => `${p.place ?? ""}/${p.name}`));
  const rolls = new Set(present.filter((p) => p.roll_no).map((p) => `${p.place}/${p.roll_no}`));

  const rows = lines.map(({ line, cells }) => {
    const get = (key) => (column[key] < 0 ? "" : cells[column[key]] ?? "");
    const row = { line, name: get("name"), place: "", roll_no: null, teaches: [] };
    try {
      row.name = text(get("name"), "Name");
      if (role === "teacher") {
        row.teaches = readTeaches(get("teaches"));
      } else {
        const place = readPlace(get("grade"), get("section"));
        if (!place) throw fail(400, get("grade") ? `The class "${`${get("grade")} ${get("section")}`.trim()}" is not clear. Write class 8 and section A.` : "The class is missing.");
        row.place = `${place.grade} ${place.name}`;
        if (get("roll")) {
          row.roll_no = Number(get("roll"));
          if (!Number.isInteger(row.roll_no) || row.roll_no < 1 || row.roll_no > 999) throw fail(400, "The roll number must be from 1 to 999.");
          if (rolls.has(`${row.place}/${row.roll_no}`)) throw fail(400, `Roll number ${row.roll_no} is already used in ${row.place}.`);
          rolls.add(`${row.place}/${row.roll_no}`);
        }
      }
      const key = `${row.place}/${row.name.toLowerCase()}`;
      if (names.has(key)) row.warning = row.place ? `${row.place} already has this name.` : "There is already a teacher with this name.";
      names.add(key);
    } catch (err) {
      if (!err.status) throw err;
      row.problem = err.message;
    }
    return row;
  });
  const wanted = rows.filter((r) => !r.problem).flatMap((r) => (r.place ? [r.place] : r.teaches.map((t) => `${t.grade} ${t.name}`)));
  return { school, year, sections, rows, new_sections: [...new Set(wanted)].filter((s) => !sections.has(s)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })) };
};

/** With `check: true` only says what would happen. Otherwise adds everyone, or nobody when a row is wrong. */
const importPeople = async (user, schoolId, body) => {
  const seen = await asUser(user, (q) => check(q, schoolId, body));
  if (body.check === true) return { rows: seen.rows, new_sections: seen.new_sections };
  const refuse = ({ rows }) => {
    const wrong = rows.find((r) => r.problem);
    if (wrong) throw fail(400, `Line ${wrong.line}: ${wrong.problem}`, "csv");
  };
  refuse(seen);
  const passwords = seen.rows.map(makePassword);
  const hashes = await hashAll(passwords);

  return asUser(user, async (q) => {
    const now = await check(q, schoolId, body); // the school may have changed meanwhile
    refuse(now);
    const { school, year, sections, rows } = now;
    for (const place of now.new_sections) {
      const [grade, name] = place.split(" ");
      await q("INSERT INTO classes (school_id, grade) VALUES ($1, $2) ON CONFLICT DO NOTHING", [schoolId, grade]);
      const [section] = await q("INSERT INTO sections (school_id, class_id, name) SELECT $1, id, $3 FROM classes WHERE school_id = $1 AND grade = $2 RETURNING id", [schoolId, grade, name]);
      sections.set(place, section.id);
      await log(q, user, "Added a section", { school_id: schoolId, target_id: section.id, target: place });
    }
    const taken = new Set((await q("SELECT sign_in_id FROM users WHERE school_id = $1", [schoolId])).map((r) => r.sign_in_id));
    const people = rows.map((row, i) => {
      let id;
      do id = makeSignInId(school.code); while (taken.has(id));
      taken.add(id);
      return { id: crypto.randomUUID(), name: row.name, sign_in_id: id, hash: hashes[i], password: passwords[i], section_id: sections.get(row.place), roll_no: row.roll_no, teaches: row.teaches };
    });
    const put = (sql, list, ...more) => q(sql, [JSON.stringify(list), schoolId, ...more]);
    await put(`INSERT INTO users (id, school_id, role, name, sign_in_id) SELECT id, $2, $3, name, sign_in_id FROM jsonb_to_recordset($1::jsonb) AS p (id UUID, name TEXT, sign_in_id TEXT)`,
      people.map(({ id, name, sign_in_id }) => ({ id, name, sign_in_id })), body.role);
    if (body.role === "student") {
      await put(`INSERT INTO enrolments (school_id, student_id, year_id, section_id, roll_no) SELECT $2, id, $3, section_id, roll_no FROM jsonb_to_recordset($1::jsonb) AS p (id UUID, section_id UUID, roll_no INT)`,
        people.map(({ id, section_id, roll_no }) => ({ id, section_id, roll_no })), year.id);
    } else {
      const teaching = people.flatMap((p) => p.teaches.map((t) => ({ id: p.id, section_id: sections.get(`${t.grade} ${t.name}`), subject: t.subject })));
      await put(`INSERT INTO teaching (school_id, teacher_id, year_id, section_id, subject) SELECT $2, id, $3, section_id, subject FROM jsonb_to_recordset($1::jsonb) AS p (id UUID, section_id UUID, subject TEXT) ON CONFLICT DO NOTHING`, teaching, year.id);
    }
    await q("SELECT set_first_password(id, hash) FROM jsonb_to_recordset($1::jsonb) AS p (id UUID, hash TEXT)", [JSON.stringify(people.map(({ id, hash }) => ({ id, hash })))]);
    await log(q, user, `Added ${body.role}s from a file`, { school_id: schoolId, target: String(people.length) });
    return { cards: await makeCards(q, people) };
  });
};

/** New first passwords for a section, or for the teachers. Unless `all`, only for people who never signed in. */
const newCards = async (user, schoolId, body) => {
  const teachers = body.role === "teacher";
  const sectionId = teachers ? null : uuid(body.section_id, "section", "section_id");
  const find = async (q) => {
    await getSchool(q, schoolId);
    const year = await currentYear(q, schoolId);
    return q(`SELECT u.id, c.grade, s.name AS section FROM users u LEFT JOIN enrolments e ON e.student_id = u.id AND e.year_id = $2
      LEFT JOIN sections s ON s.id = e.section_id LEFT JOIN classes c ON c.id = s.class_id
      WHERE u.school_id = $1 AND u.active AND u.role = $3 AND ($4::uuid IS NULL OR e.section_id = $4) AND ($5 OR u.last_sign_in IS NULL)`,
    [schoolId, year.id, teachers ? "teacher" : "student", sectionId, body.all === true]);
  };
  const found = await asUser(user, find);
  if (!found.length) throw fail(400, body.all === true ? "Nobody is there yet." : "Everybody there has already signed in.");
  if (found.length > MAX) throw fail(400, `That is more than ${MAX} people.`);
  const made = found.map((p) => ({ id: p.id, password: makePassword() }));
  const hashes = await hashAll(made.map((p) => p.password));
  return asUser(user, async (q) => {
    const still = new Set((await find(q)).map((p) => p.id)); // someone may have signed in meanwhile
    const list = made.map((p, i) => ({ ...p, hash: hashes[i] })).filter((p) => still.has(p.id));
    if (!list.length) throw notFound();
    await q("SELECT set_first_password(id, hash) FROM jsonb_to_recordset($1::jsonb) AS p (id UUID, hash TEXT)", [JSON.stringify(list.map(({ id, hash }) => ({ id, hash })))]);
    const where = teachers ? "teachers" : `${found[0].grade} ${found[0].section}`;
    await log(q, user, "Made new sign-in cards", { school_id: schoolId, target_id: sectionId, target: `${where}, ${list.length}` });
    return { cards: await makeCards(q, list) };
  });
};

module.exports = { importPeople, newCards, parseCsv, readPlace };
