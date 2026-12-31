"use strict";

const { fail, notFound } = require("./errors");
const { UUID, log, getSchool, text } = require("./people");

/** The database decides who sees a notice (see schema.js); this only sorts and labels. */
const list = async (q, user, schoolId) => {
  await getSchool(q, schoolId);
  const rows = await q(`
    SELECT n.id, n.title, n.body, n.audience, n.author_name, n.created_at, n.author_id = $2 AS mine,
      ARRAY(SELECT c.grade || ' ' || s.name FROM notice_sections x JOIN sections s ON s.id = x.section_id JOIN classes c ON c.id = s.class_id
        WHERE x.notice_id = n.id ORDER BY c.grade, s.name) AS sections
    FROM notices n WHERE n.school_id = $1 ORDER BY n.created_at DESC LIMIT 100`, [schoolId, user.id]);
  return rows.map(({ mine, ...n }) => ({ ...n, can_remove: user.role !== "student" && (mine || user.role !== "teacher") }));
};

/** Text with line breaks. */
const longText = (value, { name, max, field = "body" }) => {
  const clean = typeof value === "string" ? value.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : "";
  if (!clean) throw fail(400, `Write the ${name}.`, field);
  if (clean.length > max) throw fail(400, `The ${name} can have at most ${max.toLocaleString("en-IN")} characters.`, field);
  if (/[^\P{Cc}\n\t]/u.test(clean)) throw fail(400, `The ${name} has characters that can't be used.`, field);
  return clean;
};

const post = async (q, user, schoolId, body) => {
  await getSchool(q, schoolId);
  const title = text(body.title, "Title", "title", { max: 120 });
  const words = longText(body.body, { name: "notice", max: 2000 });
  const audience = user.role === "teacher" ? "sections" : body.audience;
  if (!["everyone", "teachers", "students", "sections"].includes(audience)) throw fail(400, "Choose who it is for.", "audience");
  const sections = audience === "sections" ? [...new Set(Array.isArray(body.sections) ? body.sections : [])] : [];
  if (audience === "sections" && !sections.length) throw fail(400, "Choose at least one section.", "audience");
  // Teachers see only the sections they teach, so others count as unknown
  const known = sections.every((id) => UUID.test(id)) && (await q("SELECT id FROM sections WHERE school_id = $1 AND id = ANY($2::uuid[])", [schoolId, sections])).length === sections.length;
  if (!known) throw fail(400, "Choose at least one section.", "audience");
  const [notice] = await q("INSERT INTO notices (school_id, author_id, author_name, title, body, audience) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    [schoolId, user.id, user.name, title, words, audience]);
  await q("INSERT INTO notice_sections (school_id, notice_id, section_id) SELECT $1, $2, UNNEST($3::uuid[])", [schoolId, notice.id, sections]);
  await log(q, user, "Posted a notice", { school_id: schoolId, target_id: notice.id, target: title });
  return notice;
};

const remove = async (q, user, id) => {
  const [gone] = await q("DELETE FROM notices WHERE id = $1 RETURNING school_id, title", [id]);
  if (!gone) throw notFound();
  await log(q, user, "Removed a notice", { school_id: gone.school_id, target_id: id, target: gone.title });
};

module.exports = { list, post, remove, longText };
