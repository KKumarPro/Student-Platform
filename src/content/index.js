"use strict";

/**
 * The shared lessons and questions. From the school version of Ami-Bridge.
 * A key never changes and never gets another question, because answers refer to it.
 */
const generated = require("./generated");
const written = require("./written");

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const topics = [
  ...generated,
  ...written.map((t) => ({ ...t, questions: t.questions.map(([text, right, wrong, why]) => ({ text, right, wrong, why })) })),
].map((t) => ({ ...t, slug: slug(`${t.subject}-${t.topic}`) }));

const lessons = topics.map((t, position) => ({ slug: t.slug, subject: t.subject, topic: t.topic, grade_min: t.grades[0], grade_max: t.grades[1], position, ...t.lesson }));

const questions = topics.flatMap((t) => t.questions.map((q, i) => {
  // The right option moves through A, B, C and D, the same way every time
  const answer = [...`${t.slug}${i}`].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7) % 4;
  const options = q.wrong.map(String);
  options.splice(answer, 0, String(q.right));
  return { key: `${t.slug}/${i + 1}`, lesson: t.slug, text: q.text, options, answer, explanation: q.why };
}));

module.exports = { lessons, questions };
