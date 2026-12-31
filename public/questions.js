// Everything that depends on the kind of a question: writing one, answering one, and showing it with its answer.
import { h, icon, field, button, dialog, say, LETTERS } from "./ui.js";

export const BY_HAND = ["long", "picture"]; // a teacher gives the marks
const TYPES = [["choice", "One right option", "clip"], ["several", "Several right options", "list"], ["truefalse", "True or false", "check"], ["number", "Number", "hash"],
  ["short", "Word or short answer", "text"], ["long", "Paragraph", "lines"], ["picture", "Photo or drawing", "image"]];
export const typeName = (x) => TYPES.find(([k]) => k === typeOf(x))[1];
const typeOf = (x) => (x.kind === "choice" && x.options.length === 2 && x.options.every((o, n) => (o.text ?? o) === ["True", "False"][n]) ? "truefalse" : x.kind);

// ── Pictures ─────────────────────────────────────────────────────────────────
/** A photo from a phone has several MB. Everything here is readable at a tenth of that. */
const shrink = async (file) => {
  if (file.size > 40e6) throw new Error("This picture is too large.");
  const picture = await createImageBitmap(file).catch(() => { throw new Error("This file can't be opened as a picture. Take a photo, or choose a JPG or PNG."); });
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  let small;
  for (const [side, quality] of [[1400, 0.8], [1200, 0.7], [1000, 0.6], [800, 0.5]]) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    pen.fillStyle = "#fff"; // a drawing without a background stays readable
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    small = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (small && small.size < 180_000) break;
  }
  picture.close();
  if (!small) throw new Error("This picture could not be read. Try another one.");
  return small;
};
const upload = async (path, file) => {
  const body = await shrink(file);
  const response = await fetch(`/api${path}`, { method: "POST", body, headers: { "X-Requested-With": "school-platform", "Content-Type": "image/jpeg" } }).catch(() => { throw new Error("No connection. The picture was not sent. Try again."); });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "The picture was not sent. Try again.");
  return data.id;
};
export const picture = (id, name) => {
  const image = () => h("img", { src: `/api/pictures/${id}`, alt: name });
  return h("button.photo", { type: "button", "aria-label": `${name}. Show it larger`, onclick: () => { const box = dialog(name, image(), h("div.actions.end", button("Close", () => box.close(), ".main"))); box.classList.add("wide"); } }, image());
};
/** Choose, change or remove one picture. It is sent as soon as it is chosen. */
const pictureBox = ({ value, name, choose, path, change, remove }) => {
  const box = h("div.picture-box");
  const file = h("input", { type: "file", accept: "image/*", hidden: true, tabindex: "-1", onchange: async () => {
    const [chosen] = file.files;
    file.value = "";
    if (!chosen) return;
    draw("Sending the picture…");
    try { value = await upload(path, chosen); change(value); } catch (err) { say(err.message); }
    draw();
  } });
  const draw = (busy) => {
    const pick = button(busy || (value ? "Choose another picture" : choose), () => file.click());
    pick.disabled = Boolean(busy);
    box.replaceChildren(...[value && picture(value, name), h("div.actions", pick, value && !busy && button("Remove picture", async () => {
      try { await remove?.(); value = null; change(null); draw(); } catch (err) { say(err.message); }
    })), file].filter(Boolean));
  };
  draw();
  return box;
};

// ── Writing a question ───────────────────────────────────────────────────────
let lastType = "choice"; // people write several of one kind after another
const numberFields = (x) => h("div.pair", field("Right answer", "value", { value: x?.solution?.words ?? x?.solution?.value, maxlength: "40", placeholder: "12.5", hint: "Students can also write 25/2 or add a unit." }),
  field("May be off by", "within", { value: x?.solution?.within || "", maxlength: "20", placeholder: "0", hint: "0.1 also accepts 12.4 and 12.6." }));
const acceptField = (x) => field("Right answers", "accept", { rows: "3", value: x?.solution?.accept?.join("\n"), hint: "One in each line, if more than one is right. Capitals, spaces and the full stop don't matter." });
const modelField = (x, kind) => field(kind === "long" ? "Model answer" : "What a right picture shows", "model", { rows: "4", maxlength: "3000", value: x?.solution?.model, hint: "It helps with the marking, and students read it with their marks. You can leave it empty." });
const get = (el, name) => el.querySelector(`[name="${name}"]`)?.value;

/** The fields of one question, and `read` for what was filled in. `needsWhy`: students see the explanation at once in practice. */
export const questionForm = (x, { path, needsWhy }) => {
  let type = x ? typeOf(x) : lastType, photo = x?.picture ?? null;
  let options = x?.options.length ? x.options.map((text, n) => ({ text, right: x.kind === "several" ? x.solution.right.includes(n) : n === x.answer })) : Array.from({ length: 4 }, () => ({ text: "", right: false }));
  let truth = type === "truefalse" ? x?.answer : undefined;
  const key = h("div.stack"), whyLabel = h("span"), why = field(whyLabel, "explanation", { rows: "2", maxlength: "1000", value: x?.explanation, hint: needsWhy ? "Students read this after they answer." : "Students read this with their marks. You can leave it empty." });
  const keep = () => key.querySelectorAll(".choice-row").forEach((row, n) => { options[n] = { text: row.querySelector("[type=text]").value, right: row.querySelector(".is-right").checked }; });
  const rows = () => {
    const several = type === "several";
    if (!several && options.filter((o) => o.right).length > 1) options = options.map((o) => ({ ...o, right: false }));
    return [h("fieldset", h("legend", "Options"), h("p.mute", several ? "Tick every option that is right." : "Choose the one that is right."), options.map((o, n) => h("div.field.choice-row",
      h("label.right-pick", h("input.is-right", { type: several ? "checkbox" : "radio", name: "right", checked: o.right, "aria-label": `Option ${LETTERS[n]} is right` }), h("span", LETTERS[n])),
      h("input", { type: "text", id: `option-${n}`, name: `option_${n}`, value: o.text, maxlength: "300", autocomplete: "off", "aria-label": `Option ${LETTERS[n]}` }),
      options.length > 2 && h("button.btn.small.icon-only", { type: "button", "aria-label": `Remove option ${LETTERS[n]}`, onclick: () => { keep(); options.splice(n, 1); draw(); } }, icon("cross"))))),
    options.length < LETTERS.length && h("div", button("Add an option", () => { keep(); options.push({ text: "", right: false }); draw(); key.querySelector(".choice-row:last-of-type [type=text]")?.focus(); }, ".small"))];
  };
  const draw = () => {
    key.replaceChildren(...[{ choice: rows, several: rows, number: () => numberFields(x), short: () => acceptField(x), long: () => modelField(x, "long"), picture: () => modelField(x, "picture"),
      truefalse: () => h("fieldset", h("legend", "The right answer"), h("div.pick-one", ["True", "False"].map((text, n) => h("label", h("input", { type: "radio", name: "truth", value: String(n), checked: truth === n, onchange: () => (truth = n) }), h("span", text))))) }[type]()].flat().filter(Boolean),
    ...(BY_HAND.includes(type) ? [h("p.note-line", "A teacher reads each answer and gives the marks. These come in tests, not in daily practice.")] : []));
    whyLabel.textContent = BY_HAND.includes(type) ? "Explanation" : "Why it is right";
    why.querySelector(".hint").textContent = needsWhy && !BY_HAND.includes(type) ? "Students read this after they answer." : "Students read this with their marks. You can leave it empty.";
  };
  draw();
  const kinds = h("fieldset", h("legend", "How do students answer?"), h("div.kinds", TYPES.map(([k, name, sign]) => h("label", h("input", { type: "radio", name: "type", value: k, checked: k === type, onchange: () => { keep(); type = k; draw(); } }), h("span", icon(sign), name)))));
  const el = h("div.stack", kinds, field("Question", "text", { rows: "3", maxlength: "1000", value: x?.text }), pictureBox({ value: photo, name: "Picture of the question", choose: "Add a picture", path, change: (id) => (photo = id) }), key, why);
  return { el, read: () => {
    keep();
    lastType = type;
    const right = options.flatMap((o, n) => (o.right ? [n] : []));
    return { kind: type === "truefalse" ? "choice" : type, text: get(el, "text"), explanation: get(el, "explanation"), picture: photo,
      ...{ choice: { options: options.map((o) => o.text), answer: right[0] ?? null }, several: { options: options.map((o) => o.text), right }, truefalse: { options: ["True", "False"], answer: truth ?? null },
        number: { value: get(el, "value"), within: get(el, "within") }, short: { accept: get(el, "accept") }, long: { model: get(el, "model") }, picture: { model: get(el, "model") } }[type] };
  } };
};
/** Another key for a question that students have answered already. */
export const keyForm = (x) => {
  const several = x.kind === "several", isRight = (n) => (several ? x.solution?.right.includes(n) : n === x.answer);
  const key = h("div.stack", { choice: null, several: null, number: () => numberFields(x), short: () => acceptField(x), long: () => modelField(x, "long"), picture: () => modelField(x, "picture") }[x.kind]?.()
    ?? h("fieldset", h("legend", several ? "Every right answer" : "Right answer"), x.options.map((text, n) => h("label.check", h("input", { type: several ? "checkbox" : "radio", name: "right", value: String(n), checked: Boolean(isRight(n)) }), h("span", `${LETTERS[n]}: ${text}`)))));
  const faulty = h("input", { type: "checkbox", checked: x.answer === null && !x.solution, onchange: () => (key.hidden = faulty.checked) });
  key.hidden = faulty.checked;
  return { el: h("div.stack", key, h("label.check", faulty, h("span", "The question is faulty: everyone gets the marks"))), read: () => {
    if (faulty.checked) return { faulty: true };
    const right = [...key.querySelectorAll("[name=right]:checked")].map((b) => Number(b.value));
    return { choice: { answer: right[0] ?? null }, several: { right }, number: { value: get(key, "value"), within: get(key, "within") }, short: { accept: get(key, "accept") }, long: { model: get(key, "model") }, picture: { model: get(key, "model") } }[x.kind];
  } };
};

// ── Answering ────────────────────────────────────────────────────────────────
export const answered = (x) => (x.choice ?? null) !== null || Boolean(x.written) || Boolean(x.photo);
const places = (written) => (written ? written.split(",").map(Number) : []);
const optionsOf = (x) => x.options.map((o, n) => (typeof o === "string" ? { n, text: o } : o)); // a test has them in the order of the student's set
/** What the student fills in. change({ choice }) or change({ written }) after every change; `path` is where a photo goes. */
export const answerInput = (x, change, path) => {
  if (["choice", "several"].includes(x.kind)) {
    const several = x.kind === "several", now = several ? places(x.written) : [x.choice ?? null];
    const box = h("div.options", optionsOf(x).map((o, place) => h("label.option", h("input", { type: several ? "checkbox" : "radio", name: "choice", value: String(o.n), checked: now.includes(o.n), onchange: () => {
      const chosen = [...box.querySelectorAll(":checked")].map((b) => Number(b.value)).sort((a, b) => a - b);
      change(several ? { written: chosen.join(",") || null } : { choice: chosen[0] });
    } }), h("span.letter", LETTERS[place]), h("span", o.text))));
    return several ? [h("p.mute", "Several can be right. Choose all of them."), box] : box;
  }
  if (x.kind === "picture") return pictureBox({ value: x.photo, name: "Your picture", choose: "Take or choose a picture", path, change: (photo) => change({ photo }), remove: async () => {
    const response = await fetch(`/api${path}`, { method: "DELETE", headers: { "X-Requested-With": "school-platform" } }).catch(() => null);
    if (!response?.ok) throw new Error("The picture was not removed. Try again.");
  } });
  const say = { number: "A number, such as 12.5 or 3/4.", short: "A word or a few words. Capitals don't matter.", long: "Write in full sentences." }[x.kind];
  const attrs = { name: "written", maxlength: x.kind === "long" ? "5000" : "200", autocomplete: "off", oninput: (e) => change({ written: e.target.value.trim() ? e.target.value : null }), ...(x.kind === "long" ? { rows: "10" } : { autocapitalize: "off", spellcheck: "false", onkeydown: (e) => { if (e.key === "Enter" && !e.target.form) e.preventDefault(); } }) };
  return h("div.answer-in", field("Your answer", "written", { ...attrs, value: x.written, hint: say }));
};

// ── Showing answers ──────────────────────────────────────────────────────────
/** The right answer in words. */
export const keyText = (x) => ({ choice: () => { const o = x.options[x.answer]; return o?.text ?? o; }, several: () => x.solution.right.map((n) => optionsOf(x).find((o) => o.n === n).text).join("; "),
  number: () => `${x.solution.words ?? x.solution.value}${x.solution.within ? ` (up to ${x.solution.within} off)` : ""}`, short: () => x.solution.accept.join(" or "), long: () => x.solution.model, picture: () => x.solution.model })[x.kind]();
const isFaulty = (x) => x.answer === null && !x.solution;

/** A question with its key, and with an answer when there is one (`choice`, `written` or `photo`). */
export const answerView = (x, whose = "Your answer") => {
  const taken = "choice" in x, faulty = isFaulty(x);
  if (["choice", "several"].includes(x.kind)) {
    const picks = !taken ? [] : x.kind === "several" ? places(x.written) : [x.choice], right = faulty ? null : x.kind === "several" ? x.solution.right : [x.answer];
    return h("ul.answers", optionsOf(x).map((o, place) => {
      const good = !right || right.includes(o.n), chosen = picks.includes(o.n);
      return h(good ? "li.right" : chosen ? "li.not" : "li", h("span.letter", LETTERS[place]), h("span", o.text), right && good && h("span.mark", icon("check"), chosen ? whose : "Right answer"), (!right || !good) && chosen && h("span.mark", right && icon("cross"), whose));
    }));
  }
  const words = !faulty && keyText(x), hand = BY_HAND.includes(x.kind);
  return h("dl.given", taken && answered(x) && h("div", h("dt", whose), h("dd", x.photo ? picture(x.photo, whose) : h(`span.words${hand || faulty ? "" : x.got > 0 ? ".good" : ".bad"}`, x.written))),
    words && h("div", h("dt", hand ? (x.kind === "long" ? "Model answer" : "What it should show") : "Right answer"), h("dd", h("span.words", words))),
    !taken && hand && !words && h("div", h("dt", "Marks"), h("dd", "Given by a teacher")));
};
/** Shows in the open answer box of practice what was right. Returns what was wrong, to shake it, and how to show the right one. */
export const reveal = (x, el, r, chosen) => {
  el.querySelectorAll("input").forEach((b) => (b.disabled = true));
  if (["choice", "several"].includes(x.kind)) {
    const right = x.kind === "several" ? r.solution.right : [r.answer], all = [...el.querySelectorAll(".option")], n = (o) => Number(o.querySelector("input").value), picks = x.kind === "several" ? places(chosen.written) : [chosen.choice];
    const wrong = all.filter((o) => picks.includes(n(o)) && !right.includes(n(o)));
    wrong.forEach((o) => { o.classList.add("not"); o.append(h("span.mark", icon("cross"), "Your answer")); });
    const missing = !r.correct && !wrong.length; // some right ones were not chosen
    return { wrong: r.correct ? [] : missing ? all.filter((o) => picks.includes(n(o))) : wrong, show: () => {
      const rights = all.filter((o) => right.includes(n(o)));
      rights.forEach((o) => { o.classList.add("right"); o.append(h("span.mark", icon("check"), x.kind === "several" && !r.correct ? (picks.includes(n(o)) ? "Right, chosen" : "Also right") : "Right answer")); });
      return rights;
    } };
  }
  const box = el.querySelector(".field");
  if (!r.correct) box.classList.add("not");
  return { wrong: r.correct ? [] : [box], show: () => {
    if (r.correct) box.classList.add("right"); else box.append(h("p.right-words", h("span", "Right answer: "), h("b", keyText({ ...x, ...r }))));
    return [box];
  } };
};
