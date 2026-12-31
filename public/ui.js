import { ticked } from "./motion.js";

// ── Building the page ────────────────────────────────────────────────────────
/** h("p.mute", { onclick }, "text", child). Text is always text, never HTML, so names can't carry code. */
export const h = (tag, ...rest) => {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(" ");
  for (const part of rest.flat(Infinity)) {
    if (part == null || part === false) continue;
    if (part instanceof Node || typeof part !== "object") el.append(part);
    else for (const [key, value] of Object.entries(part)) {
      if (value == null || value === false) continue;
      if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else if (key in el && typeof value !== "string") el[key] = value;
      else el.setAttribute(key, value);
    }
  }
  return el;
};
export const ICONS = {
  home: "M3 11l9-8 9 8M5 10v10h14V10", user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6",
  users: "M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 010 7M18 15c3 1 4 3 4 6",
  build: "M4 21V4h10v17M14 9h6v12M8 8h2M8 12h2M8 16h2", list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  msg: "M4 4h16v12H9l-5 4z", book: "M4 5a2 2 0 012-2h13v18H6a2 2 0 01-2-2zM8 7h7", bell: "M6 16V10a6 6 0 0112 0v6l2 2H4zM10 21h4",
  cal: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", pen: "M4 20l1-5L16 4l4 4L9 19zM13 7l4 4", sum: "M5 4h14v16H5zM9 9h6M9 13h6M9 17h3", rank: "M9 21V8h6v13M3 21v-8h6M15 11h6v10M2 21h20",
  ask: "M9 9a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.7M12 17v.5M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0", path: "M4 6l1.5 1.5L8 5M4 13l1.5 1.5L8 12M4 20l1.5 1.5L8 19M12 6h8M12 13h8M12 20h8",
  hash: "M9 4L7 20M17 4l-2 16M4 9h16M3 15h16", text: "M5 7V5h14v2M12 5v14M9 19h6", lines: "M4 6h16M4 11h16M4 16h10", image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
  sun: "M12 16a4 4 0 1 0 0-8a4 4 0 0 0 0 8M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4", moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  clip: "M9 3h6v3H9zM7 5H5v16h14V5h-2M9 13l2 2 4-4", check: "M5 12l5 5 9-10", cross: "M6 6l12 12M18 6L6 18", star: "M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.5l6.3-.7z",
};
export const icon = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
};
export const root = document.getElementById("app");
export const say = (text) => {
  const box = document.getElementById("say");
  box.textContent = text;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => (box.textContent = ""), 5000);
};

export const count = (n, one, many = one + "s") => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
export const points = (n) => `${n} ${n === 1 ? "mark" : "marks"}`;
export const LETTERS = "ABCDEF";
/** Light or dark. The work is in theme.js, which runs before the page is painted. */
export const themeSwitch = () => h("button.theme", { type: "button", role: "switch", "aria-checked": String(document.documentElement.dataset.theme !== "light"), onclick: () => window.switchTheme() },
  h("span", "Dark theme"), h("span.track", { "aria-hidden": "true" }, h("span.knob", icon("sun"), icon("moon"))));

// ── Forms ────────────────────────────────────────────────────────────────────
let fieldId = 0;
/** field("Name", "name", { hint, options, ...attributes }) */
export const field = (label, name, { hint, options, value, ...attrs } = {}) => {
  const id = `f${++fieldId}`;
  const input = attrs.rows ? h("textarea", { id, name, ...attrs }, value ?? "") : options
    ? h("select", { id, name, ...attrs }, options.map(([v, t]) => h("option", { value: String(v), selected: String(v) === String(value ?? "") }, t)))
    : h("input", { id, name, type: "text", autocomplete: "off", ...attrs, ...(value != null && { value: String(value) }) });
  if (hint) input.setAttribute("aria-describedby", id + "h");
  return h("div.field", h("label", { for: id }, label), input, hint && h("div.hint", { id: id + "h" }, hint));
};
export const button = (text, onclick, kind = "") => h(`button.btn${kind}`, { type: "button", onclick }, text);

/** A button that does its work at once. When `work` gives back a function, the button ticks first, then the function shows the new state. */
export const press = (text, work, kind = "") => {
  const el = button(text, async () => {
    el.disabled = true;
    try {
      const after = await work();
      if (typeof after === "function") { await ticked(el); await after(); }
    } catch (err) { say(err.message); }
    el.disabled = false;
  }, kind);
  return el;
};

/** A form that shows each problem next to its field and can't be sent twice. When `send` gives back a function, the button ticks before it runs. */
export const form = (submit, send, ...content) => {
  const errorBox = h("div.form-error", { role: "alert", hidden: true });
  const main = h("button.btn.main", { type: "submit" }, submit);
  const el = h("form", { noValidate: true, onsubmit: async (event) => {
    event.preventDefault();
    el.querySelectorAll(".wrong").forEach((x) => x.remove());
    el.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    errorBox.hidden = true;
    main.disabled = true;
    try {
      const after = await send(Object.fromEntries(new FormData(el)));
      if (typeof after === "function") { await ticked(main); await after(); }
    } catch (err) {
      const input = err.field && el.elements[err.field];
      if (input?.closest) {
        const id = `${input.id}e`;
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-errormessage", id);
        input.closest(".field").append(h("div.wrong", { id, role: "alert" }, err.message));
        input.focus();
      } else {
        errorBox.textContent = err.message;
        errorBox.hidden = false;
      }
    } finally {
      main.disabled = false;
    }
  } }, content, errorBox);
  el.append(h("div.actions.end", main));
  return el;
};

export const dialog = (title, ...content) => {
  const box = h("dialog", { "aria-label": title }, h("h2", title), content);
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
};
export const formDialog = (title, submit, send, ...content) => {
  const box = dialog(title, form(submit, async (data) => {
    const after = await send(data);
    return async () => { box.close(); if (typeof after === "function") await after(); };
  }, ...content));
  box.querySelector("form > .actions.end").prepend(button("Cancel", () => box.close()));
  box.querySelector("input:not([hidden], [type=radio]), select, textarea")?.focus();
  return box;
};
export const confirmDialog = (title, text, yes, act) => formDialog(title, yes, act, h("p.soft", text));

