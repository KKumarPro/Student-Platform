"use strict";

const { fail } = require("./errors");
const { UUID } = require("./people");
const { longText } = require("./notices");

/**
 * Kinds of questions. The platform marks choice, several, number and short; a teacher marks long and picture.
 * A choice has its right option in `answer`. The others have a `solution` (see schema.js, which does the marking).
 */
const KINDS = ["choice", "several", "number", "short", "long", "picture"];
const BY_HAND = ["long", "picture"];
const MAX_OPTIONS = 6;

const readOptions = (body) => {
  const list = Array.isArray(body.options) ? body.options : [];
  if (list.length < 2) throw fail(400, "Write at least two options.", "option_1");
  if (list.length > MAX_OPTIONS) throw fail(400, `A question can have at most ${MAX_OPTIONS} options.`);
  const options = list.map((x, i) => longText(x, { name: `text of option ${"ABCDEF"[i]}`, max: 300, field: `option_${i}` }));
  if (new Set(options).size < options.length) throw fail(400, "The options must be different.", `option_${options.length - 1}`);
  return options;
};
const plainNumber = (value) => {
  const words = String(value ?? "").trim().replace(/,/g, "").replace("−", "-");
  const part = /^(-?\d{1,9})\s*\/\s*(\d{1,9})$/.exec(words);
  if (part) return Number(part[2]) ? Number(part[1]) / Number(part[2]) : NaN;
  return /^-?(\d{1,12}(\.\d{0,6})?|\.\d{1,6})$/.test(words) ? Number(words) : NaN;
};

/** The right answer: { answer } for a choice, { solution } for the others. */
const readKey = (kind, count, body) => {
  const place = (n) => Number.isInteger(n) && n >= 0 && n < count;
  if (kind === "choice") {
    if (!place(body.answer)) throw fail(400, "Choose the right answer.", "answer");
    return { answer: body.answer, solution: null };
  }
  const of = (solution) => ({ answer: null, solution });
  if (kind === "several") {
    const right = [...new Set(Array.isArray(body.right) ? body.right : [])].sort((a, b) => a - b);
    if (!right.length || !right.every(place)) throw fail(400, "Choose every right answer.", "answer");
    return of({ right });
  }
  if (kind === "number") {
    const value = plainNumber(body.value), within = String(body.within ?? "").trim() ? plainNumber(body.within) : 0;
    if (Number.isNaN(value)) throw fail(400, "Write a number, such as 12.5 or 3/4.", "value");
    if (!(within >= 0)) throw fail(400, "Write how far off an answer may be, such as 0.1. Leave it empty for exactly this number.", "within");
    return of({ value, within, words: String(body.value).trim().slice(0, 40) });
  }
  if (kind === "short") {
    const lines = Array.isArray(body.accept) ? body.accept : String(body.accept ?? "").split(/\r?\n/);
    const accept = [...new Set(lines.filter((x) => String(x).trim()).map((x) => longText(x, { name: "right answer", max: 200, field: "accept" })))];
    if (!accept.length) throw fail(400, "Write the right answer.", "accept");
    if (accept.length > 12) throw fail(400, "Write at most 12 answers that are right.", "accept");
    return of({ accept });
  }
  return of({ model: String(body.model ?? "").trim() ? longText(body.model, { name: "model answer", max: 3000, field: "model" }) : "" });
};
const readExplanation = (body) => (String(body.explanation ?? "").trim() ? longText(body.explanation, { name: "explanation", max: 1000, field: "explanation" }) : null);

const readQuestion = (body) => {
  const kind = body.kind ?? "choice";
  if (!KINDS.includes(kind)) throw fail(400, "Choose the kind of question.", "kind");
  if (body.picture != null && !UUID.test(body.picture)) throw fail(400, "This picture could not be read.", "picture");
  const words = longText(body.text, { name: "question", max: 1000, field: "text" });
  const options = ["choice", "several"].includes(kind) ? readOptions(body) : [];
  return { kind, text: words, options, ...readKey(kind, options.length, body), explanation: readExplanation(body), picture: body.picture ?? null };
};

/** Only a picture this person can see. */
const checkPicture = async (q, id) => {
  if (id && !(await q("SELECT 1 FROM pictures WHERE id = $1 AND student_id IS NULL", [id])).length) throw fail(400, "Choose the picture again.", "picture");
};

module.exports = { KINDS, BY_HAND, MAX_OPTIONS, readQuestion, readKey, readExplanation, checkPicture };
