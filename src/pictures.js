"use strict";

const { fail, notFound } = require("./errors");
const { UUID, getSchool } = require("./people");
const limits = require("./limits");

/** Pictures in questions and in answers. The device makes them small before it sends them; the database decides who sees them. */
const LIMIT = 500_000;
const START = { "image/jpeg": /^ffd8ff/, "image/png": /^89504e470d0a1a0a/, "image/webp": /^52494646.{8}57454250/ };

/** What the file really is, not what the sender calls it. */
const readPicture = async (user, body) => {
  if (!Buffer.isBuffer(body) || !body.length) throw fail(400, "Choose a picture.", "picture");
  if (body.length > LIMIT) throw fail(400, "This picture is too large.", "picture");
  const start = body.subarray(0, 12).toString("hex");
  const type = Object.keys(START).find((t) => START[t].test(start));
  if (!type) throw fail(400, "Use a photo or picture (JPG, PNG or WebP).", "picture");
  await limits.hit(`picture:${user.id}`, 120, 60);
  return type;
};

const add = async (q, user, schoolId, type, data) => {
  if (schoolId) await getSchool(q, schoolId);
  const [{ id }] = await q("INSERT INTO pictures (school_id, author_id, type, data) VALUES ($1, $2, $3, DECODE($4, 'base64')) RETURNING id", [schoolId, user.id, type, data.toString("base64")]);
  return { id };
};
const open = async (q, id) => {
  const [picture] = await q("SELECT type, ENCODE(data, 'base64') AS data FROM pictures WHERE id = $1", [id]);
  if (!picture) throw notFound();
  return { type: picture.type, data: Buffer.from(picture.data, "base64") };
};
/** A student's answer in a test. Without a picture the present one is taken away. */
const answer = async (q, testId, number, type, data) => {
  if (!UUID.test(testId) || !/^\d{1,9}$/.test(number)) throw notFound();
  const [{ id }] = await q("SELECT answer_picture($1, $2, $3, DECODE($4, 'base64')) AS id", [testId, Number(number), type, data ? data.toString("base64") : null]);
  if (id === null) throw notFound();
  if (id === "") throw fail(409, "The time is over, or the test was handed in.");
  return { id: id === "none" ? null : id };
};

module.exports = { LIMIT, readPicture, add, open, answer };
