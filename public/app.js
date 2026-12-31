import { h, icon, root, say, count, points, LETTERS, field, button, press, form, dialog, formDialog, confirmDialog, themeSwitch } from "./ui.js";
import { shake, lift, slideIn, slidePage } from "./motion.js";
import { BY_HAND, typeName, picture, questionForm, keyForm, answered, answerInput, keyText, answerView, reveal } from "./questions.js";

const api = async (method, path, body) => {
  let response;
  try {
    response = await fetch("/api" + path, {
      method, body: body && JSON.stringify(body),
      headers: { "X-Requested-With": "school-platform", ...(body && { "Content-Type": "application/json" }) },
    });
  } catch {
    throw new Error("No connection. Check the internet and try again.");
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return data;
  if (response.status === 401 && me) { me = null; start(); }
  throw Object.assign(new Error(data?.error || "Something went wrong. Please try again."), { status: response.status, field: data?.field });
};

let me = null;
const ROLE = { owner: "Owner", admin: "School admin", teacher: "Teacher", student: "Student" };
const initials = (name) => name.split(" ").filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
const face = (name, large) => h(large ? "span.face.large" : "span.face", { "aria-hidden": "true" }, initials(name));
const day = (text) => {
  if (!text) return "Not yet";
  const days = Math.round((new Date(new Date().toDateString()) - new Date(text + "T00:00")) / 864e5);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
};

const showCard = (card) => {
  const box = dialog("Sign-in card", h("p.soft", `Give this to ${card.name}. The password is shown only now, and is changed at the first sign-in.`),
    h("div.login-card", h("div", h("div.mute", "Sign-in ID"), h("code", card.sign_in_id)), h("div", h("div.mute", "First password"), h("code", card.password))),
    h("div.actions.end",
      button("Copy", async () => {
        await navigator.clipboard.writeText(`${card.name}\nSign-in ID: ${card.sign_in_id}\nFirst password: ${card.password}`);
        say("Copied");
      }),
      button("Print", () => { box.close(); cardsPage([card]); }),
      button("Done", () => box.close(), ".main")));
};

/** Cards to print and cut out. Their passwords exist only on this page. */
const cardsPage = (cards) => {
  page("Sign-in cards", `${count(cards.length, "card")} to print and cut out`, [h("a.btn", { href: `${inSchool(cards[0].school_id)}/people`, onclick: (e) => { if (location.hash === e.currentTarget.getAttribute("href")) { e.preventDefault(); route(); } } }, "I am finished"), button("Print", () => print(), ".main")],
    h("p.card.notice", h("b", "Print these before you leave this page. "), "The passwords are shown only now. If you lose them, you can make new cards."),
    h("div.cards", cards.map((c) => h("section.printed", h("div.split", h("b", c.school), h("span", ROLE[c.role])), h("div.who", c.name),
      c.section && h("div", `Class ${c.grade} ${c.section}${c.roll_no ? `, roll number ${c.roll_no}` : ""}`),
      h("dl", h("div", h("dt", "Website"), h("dd", location.host)), h("div", h("dt", "Sign-in ID"), h("dd", h("code", c.sign_in_id))), h("div", h("dt", "First password"), h("dd", h("code", c.password)))),
      h("p", "You choose your own password the first time. Don't show this card to anyone.")))));
  root.querySelector("h1").focus();
  scrollTo(0, 0);
};

// ── Signing in ───────────────────────────────────────────────────────────────
const door = (title, ...content) => {
  closePage();
  document.title = `${title} | Ami-Bridge`;
  delete document.body.dataset.role;
  const before = Boolean(root.querySelector(".door, .shell"));
  root.replaceChildren(h("div.door",
    h("aside", h("div.brand", h("span.mark", { "aria-hidden": "true" }, "A"), h("span.name", "Ami-Bridge")),
      h("p.big", "Five questions a day. See yourself get better."),
      h("p.small", "Accounts are made by your school. You can only open your own school’s pages.")),
    h("main", themeSwitch(), h("div.inside", h("h1", title), content))));
  root.querySelector("input")?.focus({ preventScroll: true });
  if (before) slideIn(root.querySelector(".inside"));
};
const signOut = async () => {
  await api("POST", "/auth/logout");
  me = null;
  history.replaceState(null, "", "#/");
  start();
};
const other = () => h("div", button("Sign in as someone else", signOut));

const signInPage = () => door("Sign in", form("Sign in", async (data) => { await api("POST", "/auth/login", data); return start; },
  field("Sign-in ID", "sign_in_id", { autocomplete: "username", autocapitalize: "characters", spellcheck: "false", placeholder: "GVS-7K4QX", hint: "It is on the card from your school." }),
  field("Password", "password", { type: "password", autocomplete: "current-password" })),
h("p.soft", "Forgot your password? Ask the school office for a new one."));

const codePage = () => door("Enter your code", h("p.soft", "Open your authenticator app and type the 6 numbers it shows. A recovery code works too."),
  form("Continue", async (data) => { await api("POST", "/auth/code", data); return start; }, field("Code", "code", { autocomplete: "one-time-code", maxlength: "14" })), other());

const passwordFields = (role) => [
  field("Present password", "current", { type: "password", autocomplete: "current-password" }),
  field("New password", "password", { type: "password", autocomplete: "new-password",
    hint: `At least ${role === "student" ? 8 : 12} characters. Three words that don't belong together are easy to remember.` }),
  field("New password again", "again", { type: "password", autocomplete: "new-password" }),
];
const sendPassword = async ({ current, password, again }) => {
  if (password !== again) throw Object.assign(new Error("The two new passwords are not the same."), { field: "again" });
  await api("POST", "/auth/password", { current, password });
};
const passwordPage = () => door("Choose your own password", h("p.soft", `Welcome, ${me.name}. The password on your card is only for the first time.`),
  form("Save password", async (data) => { await sendPassword(data); return start; }, passwordFields(me.role)), other());

const twoStepPage = async () => {
  const { secret, qr } = await api("POST", "/auth/two-step/start");
  door("Set up two-step sign-in", h("p.soft", "Your account can open children's records, so it needs a second step. Scan this with an authenticator app such as Google Authenticator."),
    h("img.qr", { src: qr, alt: "QR code for your authenticator app" }),
    h("p.mute", "Can't scan it? Type this key into the app: ", h("code", secret)),
    form("Turn on", async (data) => {
      const { recovery_codes } = await api("POST", "/auth/two-step/enable", data);
      return () => door("Keep these recovery codes", h("p.soft", "Each one signs you in once if you lose your phone. They are shown only now, so write them down or print them."),
        h("ul.codes", recovery_codes.map((c) => h("li", c))), h("div.actions", button("I have kept them", start, ".main")));
    }, field("Code from the app", "code", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "7" })), other());
};

// ── The frame around every page ──────────────────────────────────────────────
const NAV = {
  owner: [["build", "Schools", "#/"], ["ask", "Questions", "#/questions"], ["path", "Chapters", "#/chapters"], ["list", "Activity log", "#/activity"]],
  admin: [["home", "Overview", "#/"], ["check", "Review", "#/approvals"], ["users", "Teachers", "#/teachers"], ["user", "People", "#/people"], ["build", "Classes", "#/classes"], ["path", "Syllabus", "#/syllabus"], ["ask", "Questions", "#/questions"], ["clip", "Tests", "#/tests"], ["sum", "Marks", "#/marks"], ["pen", "Homework", "#/homework"], ["cal", "Attendance", "#/attendance"], ["rank", "Class rank", "#/rank"], ["msg", "Notices", "#/notices"], ["list", "Activity log", "#/activity"]],
  teacher: [["home", "My work", "#/"], ["path", "Syllabus", "#/syllabus"], ["ask", "Questions", "#/questions"], ["clip", "Tests", "#/tests"], ["sum", "Marks", "#/marks"], ["pen", "Homework", "#/homework"], ["cal", "Attendance", "#/attendance"], ["rank", "Class rank", "#/rank"], ["msg", "Notices", "#/notices"]],
  student: [["home", "Today", "#/"], ["book", "Learn", "#/learn"], ["pen", "Homework", "#/homework"], ["clip", "Tests", "#/tests"], ["rank", "Class rank", "#/rank"], ["user", "My report", "#/profile"], ["msg", "Feedback", "#/feedback"], ["bell", "Notices", "#/notices"]],
};
const accountButtons = () => h("div.actions", button("Password", () => formDialog("Change your password", "Save", async (d) => { await sendPassword(d); say("Password changed"); }, passwordFields(me.role)), ".small"),
  button("Sign out", signOut, ".small"));
// Where a page is: [place in the menu, place in the owner's tabs, how deep]. The new page comes from the side it lies on
const PART_OF = { test: "tests", take: "tests", register: "attendance", work: "homework", sheet: "marks", person: "people", import: "people", year: "classes", section: "" };
const placeIn = (hash) => {
  const [path, search] = (hash.slice(1) || "/").split("?"), query = new URLSearchParams(search);
  const parts = path.split("/").filter(Boolean), inside = parts[0] === "school";
  const first = (inside ? parts[2] : parts[0] === "practice" ? (parts[2] ? "learn" : "") : parts[0]) ?? "", name = PART_OF[first] ?? first;
  const extra = ["import", "edit", "id", "role", "bank", "class", ...(name === "syllabus" ? ["grade", "subject"] : [])].map((k) => [k, query.get(k)]).filter(([, v]) => v); // filters are not another page
  const menu = NAV[me.role].findIndex(([, , to]) => to === `#/${name}`), tab = me.role === "owner" && (inside || first !== name) ? TABS.findIndex(([to]) => to.slice(1) === name) : -1;
  return { key: path + extra, at: [tab < 0 ? menu : 0, tab, parts.length + extra.length] };
};
let way = 0; // how the next page comes in: 1 from the right, -1 from the left, 0 at once
const page = (title, sub, extra, ...content) => {
  document.title = `${title} | Ami-Bridge`;
  document.body.dataset.role = me.role;
  const here = (location.hash || "#/").replace("#/import", "#/people").replace("#/year", "#/classes").replace("#/practice/topic", "#/learn").replace("#/practice/chapter", "#/learn").replace(/^#\/(test|take)\//, "#/tests/").replace("#/register/", "#/attendance/").replace("#/work/", "#/homework/").replace("#/sheet/", "#/marks/");
  const known = NAV[me.role].map(([, , to]) => to);
  const current = known.filter((to) => to !== "#/" && here.startsWith(to))[0] || "#/";
  const main = h("main.page", h("div.top", h("div", h("h1", { tabindex: "-1" }, title), sub && h("p.mute", sub)), extra && h("div.actions", extra)), content);
  const go = way, shell = root.querySelector(".shell");
  way = 0;
  if (shell?.dataset.of === me.id) { // the menu stays, only the page changes
    shell.querySelectorAll(".side nav a").forEach((a) => (a.getAttribute("href") === current ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    slidePage(shell.querySelector(".stage"), main, go);
  } else {
    root.replaceChildren(frame(current, main));
    root.firstElementChild.dataset.of = me.id;
    slideIn(main);
  }
  // On a phone the menu is wider than the screen: show where you are
  root.querySelectorAll('.stage > :first-child [aria-current="page"], .side [aria-current="page"]').forEach((a) => (a.parentElement.scrollLeft += a.getBoundingClientRect().left - a.parentElement.getBoundingClientRect().left - 40));
};
const frame = (current, main) => h("div.shell",
    h("header.side",
      h("div.brand", h("span.mark", { "aria-hidden": "true" }, "A"), h("div", h("div.name", "Ami-Bridge"), h("div.role", ROLE[me.role]))),
      h("nav", { "aria-label": "Main" }, NAV[me.role].map(([i, text, to]) => h("a", { href: to, "aria-current": to === current && "page" }, icon(i), text))),
      themeSwitch(),
      h("div.me", h("div", face(me.name), h("div", h("b", me.name), h("div.mute", me.school || "All schools"))), accountButtons())),
    h("div.stage", main));
const tile = (label, value, note) => h("section.card.tile", h("div.mute", label), h("div.big", value), h("div.soft", note));
/** table([["Name"], ["Marks", "right"]], rows of cells) */
const table = (heads, rows) => h("table", h("thead", h("tr", heads.map(([t, c]) => h(c ? `th.${c}` : "th", { scope: "col" }, t)))),
  h("tbody", rows.map(({ cells, paused }) => h(paused ? "tr.paused" : "tr", cells.map((cell, i) =>
    i ? h(heads[i][1] ? `td.${heads[i][1]}` : "td", { "data-label": heads[i][0] === "Actions" ? "" : heads[i][0] }, cell) : h("th", { scope: "row" }, cell))))));
const empty = (text) => h("p.empty", text);

// ── Owner ────────────────────────────────────────────────────────────────────
const schoolsPage = async () => {
  const [schools, growth] = await Promise.all([api("GET", "/schools"), api("GET", "/growth")]);
  const add = () => formDialog("Add a school", "Add school", async (data) => {
    const { card } = await api("POST", "/schools", data);
    return async () => { await route(); showCard(card); };
  }, field("School name", "name"), field("Short code", "code", { maxlength: "6", placeholder: "GVS", hint: "2 to 6 letters. Every sign-in ID of the school starts with it." }),
  field("City", "city", { hint: "You can leave this empty." }), field("Name of the school admin", "admin_name", { hint: "You get a sign-in card for this person." }));
  const sum = (key) => schools.filter((s) => s.active).reduce((n, s) => n + s[key], 0);
  page("All schools", "You can open everything. Schools never see each other.", button("Add school", add, ".main"),
    h("div.grid", tile("Schools", schools.filter((s) => s.active).length, "active"), tile("Students", sum("students").toLocaleString("en-IN"), "in all schools"), tile("Teachers", sum("teachers"), "in all schools")),
    growth.length > 0 && h("section.card", h("h2", "Growth"), table([["School"], ["Students practising", "right"], ["Practice", "right"], ["Results", "right"], ["Teachers this week", "right"], ["Waiting for approval", "right"], ["Actions", "right"]], growth.map((g) => ({ cells: [g.name,
      h("span", `${g.practising} of ${g.students}`, g.practising_change !== 0 && h(g.practising_change > 0 ? "span.good" : "span.bad", ` ${g.practising_change > 0 ? "+" : "−"}${Math.abs(g.practising_change)}`)), trend(g.practice), trend(g.results), `${g.teachers_week} of ${g.teachers}`, g.waiting,
      h("div.actions", h("a.btn.small", { href: `#/school/${g.id}/teachers`, "aria-label": `Teachers of ${g.name}` }, "Teachers"), g.waiting > 0 && h("a.btn.small", { href: `#/school/${g.id}/approvals`, "aria-label": `Review the work of ${g.name}` }, "Review"))] }))), h("p.mute.under", TREND_NOTE)),
    h("section.card", h("h2", "Schools"), schools.length ? table([["School"], ["City"], ["Code"], ["Students", "right"], ["Teachers", "right"], ["Status"], ["Actions", "right"]], schools.map((s) => ({ paused: !s.active, cells: [
      s.name, s.city || "-", s.code, s.students, s.teachers, h(s.active ? "span.pill" : "span.pill.off", s.active ? "Active" : "Paused"),
      h("div.actions", h("a.btn.small", { href: `#/school/${s.id}`, "aria-label": `Open ${s.name}` }, "Open"),
        button(s.active ? "Pause" : "Open again", () => confirmDialog(s.active ? `Pause ${s.name}?` : `Open ${s.name} again?`,
          s.active ? "Everyone of this school is signed out at once and can't sign in. Nothing is deleted." : "Everyone of this school can sign in again.", s.active ? "Pause school" : "Open again",
          async () => { await api("PATCH", `/schools/${s.id}`, { active: !s.active }); await route(); }), ".small")),
    ] }))) : empty("No schools yet. Add the first one.")));
};

// ── School admin, and the owner inside a school ──────────────────────────────
const inSchool = (id) => (me.role === "owner" ? `#/school/${id}` : "#");
/** The owner's tabs inside one school. A school admin has the same pages in the menu. */
const TABS = [["", "Overview"], ["/approvals", "Review"], ["/teachers", "Teachers"], ["/people", "People"], ["/classes", "Classes"], ["/syllabus", "Syllabus"], ["/questions", "Questions"], ["/tests", "Tests"], ["/marks", "Marks"], ["/homework", "Homework"], ["/attendance", "Attendance"], ["/rank", "Class rank"], ["/notices", "Notices"], ["/activity", "Activity log"]];
const tabs = (id, now) => me.role === "owner" && h("nav.tabs", { "aria-label": "This school" }, TABS.map(([to, text]) => h("a", { href: `#/school/${id}${to}`, "aria-current": text === now && "page" }, text)));

const overviewPage = async (id) => {
  const [{ school, year, sections, counts, waiting }, log, weeks] = await Promise.all([api("GET", `/schools/${id}`), api("GET", `/schools/${id}/activity`), api("GET", `/schools/${id}/usage`)]);
  const noTeacher = sections.filter((s) => s.students && !s.teachers.length);
  const to = inSchool(id);
  const untaken = waiting.registers ? sections.filter((s) => s.students).length - waiting.registers : 0; // on a holiday nobody takes attendance
  const unread = waiting.tests + waiting.syllabus + waiting.questions + waiting.marks;
  const jobs = [
    unread > 0 && [`${count(unread, "thing waits", "things wait")} for your approval`, [[waiting.tests, "test"], [waiting.syllabus, "syllabus", "syllabuses"], [waiting.questions, "question"], [waiting.marks, "marks list"]].filter(([n]) => n).map((x) => count(...x)).join(", "), "Review", "/approvals"],
    waiting.fresh > 0 && [`${count(waiting.fresh, "new thing", "new things")} from your teachers`, "Already in use. Look through them when you have time.", "Review", "/approvals"],
    untaken > 0 && [`${count(untaken, "section")} without attendance today`, "The other sections have it.", "Attendance", "/attendance"],
    !sections.length && ["Add your classes", "Start with a class and a section, such as 8 A.", "Classes", "/classes"],
    !counts.teachers && ["Add your teachers", "Each gets a sign-in card.", "People", "/people?role=teacher"],
    sections.length > 0 && !counts.students && ["Add your students", "Import a list from Excel, or add them one by one.", "Import", "/import?role=student"],
    noTeacher.length > 0 && [`${count(noTeacher.length, "section")} without a teacher`, noTeacher.map((s) => `${s.grade} ${s.name}`).join(", "), "Teachers", "/people?role=teacher"],
    counts.never > 0 && [`${count(counts.never, "person has", "people have")} never signed in`, "Print sign-in cards for them.", "People", "/people"],
  ].filter(Boolean);
  page(school.name, `School year ${year}${school.city ? `. ${school.city}` : ""}${school.active ? "" : ". Paused"}`, null, tabs(id, "Overview"),
    h("div.grid", tile("Students", counts.students.toLocaleString("en-IN"), `in ${count(sections.length, "section")}`), tile("Teachers", counts.teachers, "with an account"),
      tile("Signed in this week", counts.week, `of ${count(counts.students + counts.teachers, "person", "people")}`)),
    h("section.card", h("h2", "To do"), h("div.stack", jobs.length ? h("div", jobs.map(([a, b, c, d]) => h("div.row", h("div", h("b", a), h("div.mute", b)), h("a.btn", { href: to + d }, c)))) : empty("Nothing is waiting for you."))),
    h("section.card", h("h2", "Last four weeks"), table([["Week"], ["Students who practised", "right"], ["Answers", "right"], ["Attendance lists", "right"], ["Homework set", "right"], ["Tests taken", "right"]],
      weeks.map((w) => ({ cells: [`${onDay(w.first)} to ${onDay(w.last)}`, `${w.practised} of ${counts.students}`, ...[w.answers, w.registers, w.homework, w.tests].map((n) => n.toLocaleString("en-IN"))] })))),
    h("section.card", h("div.split", h("h2", "Recent activity"), h("a.btn.small", { href: `${to}/activity` }, "See all")), log.length ? logRows(log.slice(0, 5)) : empty("Nothing yet.")));
};

const classesPage = async (id) => {
  const { school, year, sections } = await api("GET", `/schools/${id}`);
  const add = () => formDialog("Add a section", "Add section", async (data) => { await api("POST", `/schools/${id}/sections`, data); await route(); },
    field("Class", "grade", { options: Array.from({ length: 12 }, (_, i) => [i + 1, `Class ${i + 1}`]), value: 8 }), field("Section", "name", { value: "A", maxlength: "10" }));
  const grades = [...new Set(sections.map((s) => s.grade))];
  page("Classes", `${school.name}, school year ${year}`, [grades.length > 0 && h("a.btn", { href: `${inSchool(id)}/year` }, "Next school year"), button("Add section", add, ".main")], tabs(id, "Classes"),
    grades.length ? grades.map((grade) => {
      const list = sections.filter((s) => s.grade === grade);
      return h("section.card", h("div.split", h("h2", `Class ${grade}`), h("span.mute", count(list.reduce((n, s) => n + s.students, 0), "student"))),
        list.map((s) => h("div.row", h("div", h("b", `${s.grade} ${s.name}`), h("div.mute", `${count(s.students, "student")}. ${s.teachers.length ? s.teachers.map((t) => `${t.subject}: ${t.name}`).join(", ") : "No teacher yet"}`)),
          h("div.actions", h("a.btn.small", { href: `${inSchool(id)}/people?section=${s.id}` }, "Students"),
            !s.students && !s.teachers.length && button("Remove", () => confirmDialog(`Remove ${s.grade} ${s.name}?`, "The section is empty, so nothing else is lost.", "Remove section",
              async () => { await api("DELETE", `/schools/${id}/sections/${s.id}`); await route(); }), ".small")))));
    }) : h("section.card", h("h2", "No classes yet"), empty("Add a class and its sections, such as 8 A, 8 B and 8 C."))
  );
};

const peoplePage = async (id, query) => {
  const role = ["teacher", "admin"].includes(query.get("role")) && !(query.get("role") === "admin" && me.role !== "owner") ? query.get("role") : "student";
  const section = query.get("section") || "";
  const search = query.get("search") || "";
  const [{ school, sections, subjects }, { people, total }] = await Promise.all([api("GET", `/schools/${id}`), api("GET", `/schools/${id}/people?${new URLSearchParams({ role, section, search })}`)]);
  const sectionOptions = sections.map((s) => [s.id, `${s.grade} ${s.name}`]);
  const go = (changes) => { location.hash = `${inSchool(id).slice(1)}/people?${new URLSearchParams({ role, section, search, ...changes })}`; };
  const reload = () => route();

  const add = (kind) => {
    if (kind === "student" && !sections.length) return say("Add a class first.");
    formDialog(`Add a ${kind === "admin" ? "school admin" : kind}`, "Add", async (data) => {
      const card = await api("POST", `/schools/${id}/people`, { ...data, role: kind });
      return async () => { await reload(); showCard(card); };
    }, field("Full name", "name"), kind === "student" && [field("Section", "section_id", { options: sectionOptions, value: section || sectionOptions[0][0] }),
      field("Roll number", "roll_no", { inputmode: "numeric", hint: "You can add this later." })]);
  };
  const edit = (p) => formDialog(`Edit ${p.name}`, "Save", async (data) => { await api("PATCH", `/people/${p.id}`, data); await reload(); say("Saved"); },
    field("Full name", "name", { value: p.name }), p.role === "student" && [field("Section", "section_id", { options: sectionOptions, value: p.section_id }), field("Roll number", "roll_no", { inputmode: "numeric", value: p.roll_no })]);
  const teaching = (p) => {
    let items = p.teaches.map((t) => ({ ...t }));
    const list = h("div.stack");
    const draw = () => list.replaceChildren(...(items.length ? items.map((t, i) => h("div.row", h("b", `${sectionOptions.find(([v]) => v === t.section_id)?.[1]}, ${t.subject}`),
      button("Remove", () => { items.splice(i, 1); draw(); }, ".small"))) : [empty("Teaches nothing yet.")]));
    const where = field("Section", "s", { options: sectionOptions }), what = field("Subject", "x", { options: subjects.map((s) => [s, s]) });
    draw();
    formDialog(`What ${p.name} teaches`, "Save", async () => { await api("PUT", `/people/${p.id}/teaching`, { items }); await reload(); say("Saved"); }, h("p.soft", "A teacher sees only the students of these sections."), list,
      h("div.subjects", where, what, button("Add", () => {
        const next = { section_id: where.querySelector("select").value, subject: what.querySelector("select").value };
        if (next.section_id && !items.some((t) => t.section_id === next.section_id && t.subject === next.subject)) items.push(next);
        draw();
      })));
  };
  const reset = (p) => confirmDialog(`New password for ${p.name}?`, "The present password stops working and they are signed out everywhere. You get a new sign-in card.", "Make new password", async () => { const card = await api("POST", `/people/${p.id}/reset`); return () => showCard(card); });
  const pause = (p) => confirmDialog(p.active ? `Pause ${p.name}?` : `Open ${p.name}'s account again?`, p.active ? "They are signed out at once and can't sign in. Nothing is deleted." : "They can sign in again with their present password.",
    p.active ? "Pause account" : "Open again", async () => { await api("PATCH", `/people/${p.id}`, { active: !p.active }); await reload(); });
  const erase = (p) => formDialog(`Delete ${p.name} for good?`, "Delete for good", async (data) => { await api("DELETE", `/people/${p.id}`, data); await reload(); say("Deleted"); },
    h("p", p.role === "student" ? "Their account, answers, attendance, marks and feedback are deleted. This can't be undone." : "Their account is deleted. This can't be undone. Tests, homework and questions they made stay, with their name."),
    p.role === "student" && h("p.soft", "Class rank is counted again without them."), field(`Write ${p.name} to confirm`, "name", { autocomplete: "off" }));
  const manage = (p) => {
    const act = (work) => () => { box.close(); work(p); };
    const box = dialog(p.name, h("div.stack", p.role === "student" && h("a.btn", { href: `#/person/${p.id}`, onclick: () => box.close() }, "Open profile"), p.active && button(p.role === "student" ? "Edit name, section or roll number" : "Edit name", act(edit)),
      p.role === "teacher" && p.active && button("Sections and subjects", act(teaching)), p.active && button("New password", act(reset)), button(p.active ? "Pause account" : "Open account again", act(pause), p.active ? ".danger" : ""), !p.active && button("Delete for good", act(erase), ".danger"), button("Close", () => box.close())));
  };

  const middle = { student: ["Section"], teacher: ["Teaches"], admin: [] }[role];
  const cells = { student: (p) => [p.section ? `${p.grade} ${p.section}${p.roll_no ? `, roll ${p.roll_no}` : ""}` : "None"],
    teacher: (p) => [p.teaches.length ? p.teaches.map((t) => `${t.grade} ${t.section} ${t.subject}`).join(", ") : h("span.warn", "Nothing yet")], admin: () => [] }[role];
  page("People", school.name, [role !== "admin" && button("Sign-in cards", () => cardsDialog(id, role, section, sectionOptions)), role !== "admin" && h("a.btn", { href: `${inSchool(id)}/import?role=${role}` }, "Import from file"), role === "student" && button("Add student", () => add("student"), ".main"), role === "teacher" && button("Add teacher", () => add("teacher"), ".main"), role === "admin" && button("Add school admin", () => add("admin"), ".main")], tabs(id, "People"),
    h("section.card",
      h("div.filters",
        h("select", { "aria-label": "Show", onchange: (e) => go({ role: e.target.value, section: "" }) }, [["student", "Students"], ["teacher", "Teachers"], me.role === "owner" && ["admin", "School admins"]].filter(Boolean).map(([v, t]) => h("option", { value: v, selected: v === role }, t))),
        role === "student" && h("select", { "aria-label": "Section", onchange: (e) => go({ section: e.target.value }) }, [["", "All sections"], ...sectionOptions].map(([v, t]) => h("option", { value: v, selected: v === section }, t))),
        h("input", { type: "search", "aria-label": "Search a name or ID, then press Enter", placeholder: "Search a name or ID", value: search, onchange: (e) => go({ search: e.target.value }) })),
      people.length ? table([["Name"], ...middle.map((m) => [m]), ["Sign-in ID"], ["Last sign-in"], ["Actions", "right"]], people.map((p) => ({ paused: !p.active, cells: [
        p.name, ...cells(p), h("span.id", p.sign_in_id), p.active ? (p.last_sign_in ? day(p.last_sign_in) : h("span.warn", "Not yet")) : h("span.pill.off", "Paused"), h("div.actions", h("button.btn.small", { type: "button", "aria-label": `Manage ${p.name}`, onclick: () => manage(p) }, "Manage")),
      ] }))) : empty(search || section ? "Nobody matches." : "Nobody here yet."),
      total > people.length && h("p.mute", `Showing ${people.length} of ${total}. Choose a section or search to see the others.`)));
};

const logRows = (log) => h("div", log.map((l) => h("div.row", h("div", h("b", l.action), l.target && `: ${l.target}`, h("div.mute", `${l.actor_name}, ${ROLE[l.actor_role].toLowerCase()}`)),
  h("span.mute", new Date(l.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })))));
const activityPage = async (id) => {
  const path = id ? `/schools/${id}/activity` : "/activity";
  const log = await api("GET", path);
  const box = h("div", logRows(log));
  const more = button("Show older", async () => {
    const next = await api("GET", `${path}?before=${log.at(-1).id}`);
    log.push(...next);
    box.append(logRows(next));
    more.hidden = next.length < 50;
  });
  more.hidden = log.length < 50;
  page("Activity log", "Opened profiles, new accounts, password resets and changes. Nobody can edit it. When a person is deleted for good, their name is taken out.", null, id && tabs(id, "Activity log"), h("section.card", log.length ? box : empty("Nothing yet."), more));
};

const cardsDialog = (id, role, section, sections) => {
  if (role === "student" && !sections.length) return say("Add a class first.");
  formDialog("Make sign-in cards", "Make cards", async (data) => {
    const { cards } = await api("POST", `/schools/${id}/cards`, { role, section_id: data.section_id, all: data.all === "yes" });
    return () => cardsPage(cards);
  }, h("p.soft", "Each person gets a new first password, so older cards stop working."),
  role === "student" && field("Section", "section_id", { options: sections, value: section || sections[0][0] }),
  field("For", "all", { options: [["no", "Only people who never signed in"], ["yes", "Everyone, also those who chose a password"]], hint: "Everyone who gets a new card is signed out." }));
};

// ── Import ───────────────────────────────────────────────────────────────────
const SAMPLE = {
  student: "Name,Class,Section,Roll Number\r\nAsha Rao,8,A,1\r\nRavi Das,8,A,2\r\n",
  teacher: "Name,Teaches\r\nArun Bose,8 A Maths; 8 B Maths\r\nMina Paul,7 C Science\r\n",
};
const download = (name, text) => {
  const url = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const readFile = async (file, max = 90_000, tooLarge = "This file is too large. Import at most 500 people at a time.") => {
  if (!file?.size) throw Object.assign(new Error("Choose a file."), { field: "file" });
  if (/\.(xlsx?|ods|numbers)$/i.test(file.name)) throw Object.assign(new Error("Save it as CSV first: in Excel, choose Save As and then CSV."), { field: "file" });
  if (file.size > max) throw Object.assign(new Error(tooLarge), { field: "file" });
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes); // older Excel
  }
};
const importPage = async (id, query) => {
  const role = query.get("role") === "teacher" ? "teacher" : "student";
  const { school } = await api("GET", `/schools/${id}`);
  const result = h("div.stack", { "aria-live": "polite" });
  const look = form("Check the file", async ({ file }) => {
    result.replaceChildren();
    const csv = await readFile(file);
    const { rows, new_sections } = await api("POST", `/schools/${id}/import`, { role, csv, check: true }).catch((err) => { throw Object.assign(err, { field: err.field === "csv" ? "file" : err.field }); });
    const wrong = rows.filter((x) => x.problem);
    const sorted = [...wrong, ...rows.filter((x) => !x.problem && x.warning), ...rows.filter((x) => !x.problem && !x.warning)];
    const add = press(`Add ${count(rows.length, role)}`, async () => {
      const { cards } = await api("POST", `/schools/${id}/import`, { role, csv });
      return () => cardsPage(cards);
    }, ".main");
    result.replaceChildren(h("section.card.stack",
      h("h2", wrong.length ? `${count(wrong.length, "line")} to correct` : `Ready to add ${count(rows.length, role)}`),
      h("p.soft", wrong.length ? "Correct these lines in your file and choose it again. Nobody has been added." : "Nobody has been added yet. After this you can print the sign-in cards."),
      !wrong.length && new_sections.length > 0 && h("p", h("b", "New sections: "), `${new_sections.join(", ")}. If one is a typing mistake, correct the file first.`),
      table([["Name"], ["Line"], [role === "student" ? "Section" : "Teaches"], ["Check"]], sorted.slice(0, 100).map((x) => ({ cells: [x.name || "-", x.line,
        role === "student" ? (x.place ? `${x.place}${x.roll_no ? `, roll ${x.roll_no}` : ""}` : "-") : x.teaches.map((t) => `${t.grade} ${t.name} ${t.subject}`).join(", ") || "-",
        x.problem ? h("span.bad", x.problem) : x.warning ? h("span.warn", x.warning) : h("span.good", "Good")] }))),
      sorted.length > 100 && h("p.mute", `Showing 100 of ${sorted.length} lines.`),
      !wrong.length && h("div.actions", add)));
    result.scrollIntoView({ behavior: "smooth" });
  }, field("CSV file", "file", { type: "file", accept: ".csv,text/csv,.txt" }));
  page(`Import ${role}s`, school.name, h("a.btn", { href: `${inSchool(id)}/people?role=${role}` }, "Back to people"), tabs(id, "People"),
    h("section.card.stack", h("h2", "Choose your list"),
      h("p.soft", role === "student" ? "The first line needs the headings Name, Class and Section. Roll Number is optional. Up to 500 students in one file." : "The first line needs the headings Name and Teaches. Write what they teach like this: 8 A Maths; 8 B Maths. You can leave it empty."),
      h("div", button("Download a sample file", () => download(`${role}s-sample.csv`, SAMPLE[role]))), look), result);
};

// ── Next school year ─────────────────────────────────────────────────────────
const yearPage = async (id) => {
  const plan = await api("GET", `/schools/${id}/next-year`);
  const back = h("a.btn", { href: `${inSchool(id)}/classes` }, "Back to classes");
  const undo = plan.undo && h("section.card.stack", h("h2", `Go back to ${plan.undo.to}`),
    h("p.soft", `You started ${plan.undo.from} less than two weeks ago. Going back returns every student to their earlier section and opens the accounts of those who left. Changes to classes and teachers made in ${plan.undo.from} are lost.`),
    h("div.actions", button(`Go back to ${plan.undo.to}`, () => confirmDialog(`Go back to ${plan.undo.to}?`, `What was changed in ${plan.undo.from} is lost.`, "Go back", async () => { await api("DELETE", `/schools/${id}/next-year`); await route(); say(`The school is back in ${plan.undo.to}`); }), ".danger")));
  if (!plan.ready) return page("Next school year", `The school is in ${plan.year}.`, back, tabs(id, "Classes"), undo, h("section.card", h("h2", `It is too early for ${plan.next}`), empty("You can start it up to six months before April.")));

  const full = plan.sections.filter((s) => s.students.length);
  const stay = new Set();
  const names = [...new Set([...plan.sections.map((s) => `${s.grade} ${s.name}`), ...full.filter((s) => s.grade < 12).map((s) => `${s.grade + 1} ${s.name}`)])].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const total = h("p", { "aria-live": "polite" });
  const choices = new Map();
  const sum = () => {
    let up = 0, left = 0, open = 0;
    for (const s of full) for (const x of s.students) if (!stay.has(x.id)) {
      const to = choices.get(s.id).value;
      if (to === "?") open++; else if (to) up++; else left++;
    }
    total.textContent = `${count(up, "student")} move up, ${stay.size} kept back, ${left} leave the school.${open ? ` Not chosen yet: ${open}.` : ""}`;
    return { up, left, open };
  };
  const rows = full.map((s) => {
    const select = h("select", { "aria-label": `Where ${s.grade} ${s.name} goes`, onchange: sum }, [s.to === null && s.grade < 12 && ["?", "Choose…"], ["", "Leaves the school"], ...names.filter((n) => n !== `${s.grade} ${s.name}`).map((n) => [n, `Goes to ${n}`])].filter(Boolean).map(([v, t]) => h("option", { value: v, selected: v === (s.to ?? (s.grade < 12 ? "?" : "")) }, t)));
    choices.set(s.id, select);
    const kept = h("span");
    return h("div.row.move", h("div", h("b", `${s.grade} ${s.name}`), h("div.mute", count(s.students.length, "student"), kept)), select,
      h("details", h("summary", "Keep students back"), h("div.checks", s.students.map((x) => h("label", h("input", { type: "checkbox", onchange: (e) => {
        e.target.checked ? stay.add(x.id) : stay.delete(x.id);
        const n = s.students.filter((y) => stay.has(y.id)).length;
        kept.textContent = n ? `, ${n} kept back` : "";
        sum();
      } }), `${x.roll_no ? `${x.roll_no}. ` : ""}${x.name}`)))));
  });
  const keep = h("input", { type: "checkbox", checked: true });
  const begin = () => {
    const { up, left, open } = sum();
    if (open) {
      const first = [...choices.values()].find((x) => x.value === "?");
      first.focus();
      return say("Choose where this section goes.");
    }
    formDialog(`Start ${plan.next}?`, `Start ${plan.next}`, async (data) => {
      if (data.typed.trim() !== plan.next) throw Object.assign(new Error(`Type ${plan.next} exactly.`), { field: "typed" });
      await api("POST", `/schools/${id}/next-year`, { next: plan.next, moves: full.map((s) => ({ section_id: s.id, to: choices.get(s.id).value || null })), stay: [...stay], keep_teachers: keep.checked });
      location.hash = `${inSchool(id).slice(1)}/classes`;
      say(`${plan.next} has started`);
    }, h("p.soft", `${count(up, "student")} move up, ${stay.size} are kept back and ${left} leave. The accounts of those who leave are paused, not deleted. You can take this back for two weeks.`), field(`Type ${plan.next} to confirm`, "typed"));
  };
  page("Next school year", `From ${plan.year} to ${plan.next}. Nothing changes until you start it.`, back, tabs(id, "Classes"), undo,
    h("section.card", h("h2", "Where each section goes"), rows.length ? rows : empty("There are no students yet.")),
    rows.length > 0 && h("section.card.stack", h("label.check", keep, "Teachers keep the same sections and subjects"), plan.unplaced > 0 && h("p.warn", `${count(plan.unplaced, "student has", "students have")} no section and will not be moved.`), total,
      h("div.actions", button(`Start ${plan.next}`, begin, ".main"))));
  if (rows.length) sum();
};

// ── Notices ──────────────────────────────────────────────────────────────────
const AUDIENCE = { everyone: "Everyone in the school", teachers: "All teachers", students: "All students", sections: "Some sections" };
const noticesPage = async (id) => {
  const mine = ["teacher", "student"].includes(me.role);
  const path = mine ? "/my/notices" : `/schools/${id}/notices`;
  const [list, sections] = await Promise.all([api("GET", path), me.role === "student" ? [] : mine ? api("GET", "/my/sections") : api("GET", `/schools/${id}`).then((x) => x.sections)]);
  const write = () => {
    const boxes = h("fieldset.field", { hidden: me.role !== "teacher" }, h("legend", "Sections"), h("div.checks", sections.map((s) => h("label", h("input", { type: "checkbox", value: s.id }), `${s.grade} ${s.name}`))));
    formDialog("Write a notice", "Post notice", async (data) => {
      await api("POST", path, { ...data, sections: [...boxes.querySelectorAll(":checked")].map((x) => x.value) });
      await route();
      say("Notice posted");
    }, field("Title", "title", { maxlength: "120" }), field("Notice", "body", { rows: "6", maxlength: "2000" }),
    me.role !== "teacher" && field("For", "audience", { options: Object.entries(AUDIENCE), onchange: (e) => (boxes.hidden = e.target.value !== "sections") }), boxes);
  };
  const canWrite = me.role !== "student" && (me.role !== "teacher" || sections.length > 0);
  page("Notices", me.role === "student" ? "From your school and your teachers." : me.role === "teacher" ? "You can write to the sections you teach." : "Teachers and students see only the notices meant for them.", canWrite && button("Write a notice", write, ".main"), id && tabs(id, "Notices"),
    list.length ? list.map((n) => h("article.card.stack", h("div.split", h("div", h("h2", n.title), h("div.mute", `${n.author_name}, ${new Date(n.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}${me.role === "student" ? "" : `. For ${n.audience === "sections" ? n.sections.join(", ") : AUDIENCE[n.audience].toLowerCase()}`}`)),
      n.can_remove && h("button.btn.small", { type: "button", "aria-label": `Remove ${n.title}`, onclick: () => confirmDialog("Remove this notice?", `"${n.title}" disappears for everyone and can't be brought back.`, "Remove notice", async () => { await api("DELETE", `/notices/${n.id}`); await route(); }) }, "Remove")), h("p.words", n.body)))
      : h("section.card", h("h2", "No notices yet"), empty(canWrite ? "Write the first one." : "New ones appear here.")));
};

// ── Tests: making them ───────────────────────────────────────────────────────
const STATES = { draft: "Draft", sent: "Waiting for approval", upcoming: "Upcoming", open: "Open now", finished: "Finished", released: "Marks shown" };
const clock = (time) => new Date(time).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const localTime = (time) => new Date(new Date(time) - new Date(time).getTimezoneOffset() * 60e3).toISOString().slice(0, 16); // for datetime-local
const sendTime = (value) => (value ? new Date(value).toISOString() : null);

const act = (path, title, text, yes, after) => () => confirmDialog(title, text, yes, async () => { await api("POST", path); await route(); if (after) say(after); });

/** What this person may choose from: [{ id, label, subjects }] and all subjects. */
const testChoices = async (schoolId) => {
  if (me.role !== "teacher") {
    const { sections, subjects } = await api("GET", `/schools/${schoolId}`);
    return { sections: sections.map((s) => ({ id: s.id, label: `${s.grade} ${s.name}` })), subjects };
  }
  const sections = (await api("GET", "/my/sections")).map((s) => ({ id: s.id, label: `${s.grade} ${s.name}`, subjects: s.subjects }));
  return { sections, subjects: [...new Set(sections.flatMap((s) => s.subjects))].sort() };
};
const testDialog = ({ sections, subjects }, test, send) => {
  const hour = Math.ceil(Date.now() / 36e5 + 0.1) * 36e5;
  const boxes = h("div.checks");
  const draw = (subject) => boxes.replaceChildren(...sections.filter((s) => !s.subjects || s.subjects.includes(subject)).map((s) =>
    h("label", h("input", { type: "checkbox", value: s.id, checked: Boolean(test?.section_ids.includes(s.id)) }), s.label)));
  draw(test?.subject || subjects[0]);
  formDialog(test ? "Edit the test" : "New test", test ? "Save" : "Make the test", async (data) => send({ ...data, opens_at: sendTime(data.opens_at), closes_at: sendTime(data.closes_at),
    wrong_marks: Number(data.wrong_marks), sections: [...boxes.querySelectorAll(":checked")].map((x) => x.value) }),
  field("Title", "title", { maxlength: "120", value: test?.title, placeholder: "Fractions, unit test 1" }),
  !test && field("Subject", "subject", { options: subjects.map((s) => [s, s]), onchange: (e) => draw(e.target.value) }),
  h("fieldset.field", h("legend", "Sections"), boxes),
  h("div.pair", field("Opens", "opens_at", { type: "datetime-local", value: localTime(test?.opens_at || hour) }), field("Closes", "closes_at", { type: "datetime-local", value: localTime(test?.closes_at || hour + 36e5) })),
  h("div.pair", field("Minutes to write", "minutes", { inputmode: "numeric", value: test?.minutes || 40 }), field("Sets", "sets", { options: [[1, "1, the same for all"], [2, "2 sets, A and B"], [3, "3 sets, A to C"], [4, "4 sets, A to D"]], value: test?.sets || 2 })),
  h("p.mute", "Every set has the same questions in a different order. Neighbours in the register get different sets."),
  field("For a wrong answer", "wrong_marks", { options: [[0, "Take nothing off"], [0.25, "Take off a quarter mark"], [0.5, "Take off half a mark"], [1, "Take off 1 mark"]], value: test?.wrong_marks ?? 0 }));
};
const testsPage = async (id) => {
  const mine = me.role === "teacher";
  const path = mine ? "/my/tests" : `/schools/${id}/tests`;
  const [list, choices] = await Promise.all([api("GET", path), testChoices(id)]);
  const add = () => testDialog(choices, null, async (data) => { const { id: made } = await api("POST", path, data); location.hash = `/test/${made}`; });
  page("Tests", mine ? "Tests for the sections and subjects you teach." : "Tests of all classes. Teachers make them, and you can too.", choices.sections.length > 0 && button("New test", add, ".main"), !mine && tabs(id, "Tests"),
    list.length ? ["sent", "open", "finished", "upcoming", "draft", "released"].map((state) => [state, list.filter((t) => t.state === state)]).filter(([, tests]) => tests.length).map(([state, tests]) => h("section.card",
      h("h2", state === "finished" ? "Finished, marks not shown yet" : STATES[state]), tests.map((t) => h("div.row", h("div", h("b", t.title), h("div.mute", `${t.subject}, ${t.sections.join(", ")}. ${count(t.questions, "question")}. `,
        { draft: `Made by ${t.author_name}`, sent: `Made by ${t.author_name}. Opens ${clock(t.opens_at)}`, upcoming: `Opens ${clock(t.opens_at)}`, open: `Closes ${clock(t.closes_at)}. ${t.started} started, ${t.finished} finished` }[state] || `Closed ${clock(t.closes_at)}. ${count(t.started, "student")} took it`), t.state === "draft" && t.reason && h("div.warn", `Sent back: ${t.reason}`), t.unmarked > 0 && h("div.warn", `${count(t.unmarked, "answer")} to mark`)),
      h("a.btn.small", { href: `#/test/${t.id}`, "aria-label": `Open ${t.title}` }, "Open")))))
      : h("section.card", h("h2", "No tests yet"), empty(choices.sections.length ? "Make the first one." : mine ? "Your school admin chooses which sections you teach." : "Add your classes first.")));
};

const asked = (x) => [h("p.asked", x.text), x.picture && picture(x.picture, "Picture of the question")];
const faulty = (x) => x.answer === null && !x.solution;
/** A marked paper, question by question. `more` adds the fields for the marks. */
const review = (questions, whose, more) => questions.map((x, i) => h("section.card.stack", h("div.split", h("span.mute", `Question ${i + 1}`), x.got === null ? h("b.warn", `Not marked yet, of ${points(x.marks)}`) : h(x.got > 0 ? "b.good" : !answered(x) ? "b.soft" : "b.bad", `${x.got} of ${points(x.marks)}`)),
  asked(x), answerView(x, whose), !answered(x) && h("p.soft", "No answer."), faulty(x) && h("p.warn", "There was a mistake in this question, so everyone gets the marks."),
  x.corrected && !faulty(x) && h("p.warn", "The right answer was corrected after the test."), x.explanation && h("p.soft", x.explanation), more?.(x) || (x.remark && h("div.explain", h("b", x.given_by ? `From ${x.given_by}` : "From your teacher"), h("p.words", x.remark)))));

const LOOKS_GOOD = "Looks good";
/** Only the school: this work of a teacher is in use, and somebody has looked at it now. */
const lookedAt = (schoolId, kind, ids, name) => press(LOOKS_GOOD, async () => { await api("POST", `/schools/${schoolId}/checked`, { kind, ids: ids.map(String), name }); return route; }, ".small");

const testPage = async (id) => {
  const { test, questions, total, students } = await api("GET", `/tests/${id}`);
  const teacher = me.role === "teacher", early = ["draft", "sent"].includes(test.state);
  const path = `/tests/${id}`, draft = early && !(teacher && test.state === "sent"), can = test.can_change;
  const decide = (step, done) => async (data) => { await api("POST", `${path}/${step}`, { ...data, sent_at: test.sent_at }); await route(); say(done); };
  const summary = `${count(questions.length, "question")}, ${points(total)}. It opens ${clock(test.opens_at)}.`;
  const back = me.role === "teacher" ? "#/tests" : `${inSchool(test.school_id)}/tests`;
  const edit = async () => testDialog(await testChoices(test.school_id).then((c) => ({ ...c, sections: c.sections.filter((s) => !s.subjects || s.subjects.includes(test.subject)) })), test, async (data) => { await api("PATCH", path, data); await route(); say("Saved"); });
  const moreTime = () => formDialog("Change the time", "Save", async (data) => { await api("PATCH", path, { minutes: data.minutes, closes_at: sendTime(data.closes_at) }); await route(); say("Saved"); },
    h("p.soft", "You can give more time, also to those who are writing now."), field("Closes", "closes_at", { type: "datetime-local", value: localTime(test.closes_at) }), field("Minutes to write", "minutes", { inputmode: "numeric", value: test.minutes }));
  const askQuestion = (x, marks = 1) => {
    const q = questionForm(x, { path: teacher ? "/my/picture" : `/schools/${test.school_id}/picture` });
    formDialog(x ? "Edit the question" : `Question ${questions.length + 1}`, x ? "Save" : "Add", async (data) => {
      await api(x ? "PATCH" : "POST", x ? `${path}/questions/${x.id}` : `${path}/questions`, { ...q.read(), marks: data.marks });
      return async () => {
        await route();
        say(x ? "Saved" : "Question added");
        if (!x) document.getElementById("next-question")?.click(); // most tests need more than one
      };
    }, q.el, field("Marks", "marks", { inputmode: "numeric", value: x?.marks || marks })).classList.add("wide");
  };
  const fromBank = async () => {
    const topics = await api("GET", `${path}/bank`);
    if (!topics.length) return say(`There are no shared ${test.subject} questions for this class yet. Write your own.`);
    const chosen = h("p.soft", { "aria-live": "polite" }, "Nothing chosen yet.");
    const list = h("div", { onchange: () => (chosen.textContent = `${count(list.querySelectorAll(":checked:enabled").length, "question")} chosen.`) }, topics.map((t) => h("details", h("summary", `${t.topic} (${t.questions.length})`), h("div", t.questions.map((x) =>
      h("label.check.pick", h("input", { type: "checkbox", value: String(x.id), checked: x.used, disabled: x.used }), h("span", x.text, h("span.mute", `${typeName(x)}${BY_HAND.includes(x.kind) ? "" : `: ${keyText(x)}`}`, x.used && " (in this test)"))))))));
    formDialog("Choose from the question bank", "Add to the test", async (data) => {
      const { added } = await api("POST", `${path}/questions`, { bank: [...list.querySelectorAll(":checked:enabled")].map((x) => Number(x.value)), marks: data.marks });
      return async () => { await route(); say(`${count(added, "question")} added`); };
    }, h("p.soft", "Students also meet these in their daily practice, with the answers. Write your own questions for a test that matters."), list, chosen, field("Marks for each", "marks", { inputmode: "numeric", value: 1 }));
  };
  const correct = (x) => {
    const key = keyForm(x);
    formDialog("Correct the right answer", "Correct and mark again", async (data) => {
      const { changed } = await api("PATCH", `${path}/questions/${x.id}`, { ...key.read(), explanation: data.explanation });
      return async () => { await route(); say(changed ? `The marks of ${count(changed, "student")} changed` : "Corrected. Nobody's marks changed"); };
    }, h("p.words", x.text), key.el, field("Why it is right", "explanation", { rows: "2", maxlength: "1000", hint: "The old explanation is removed." }),
    h("p.soft", `${BY_HAND.includes(x.kind) ? "The marks you gave stay." : "All papers are marked again at once."}${test.state === "released" ? " Students see the change." : ""}`));
  };
  const csv = () => {
    const cell = (value) => `"${String(value ?? "").replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`; // a spreadsheet must not run a name as a formula
    download(`${test.title.replace(/[^\p{L}\p{N}]+/gu, "-")}-marks.csv`, [["Name", "Roll number", "Section", "Set", "Status", "Marks", "Out of"], ...students.map((s) => [s.name, s.roll_no, s.section, s.set_no && LETTERS[s.set_no - 1], s.status, s.score, total])].map((r) => r.map(cell).join(",")).join("\r\n"));
  };
  const marked = students.filter((s) => s.score !== null), unmarked = students.filter((s) => s.unmarked), left = unmarked.reduce((n, s) => n + s.unmarked, 0), nobody = !students.some((s) => s.set_no), out = ["upcoming", "open", "finished"].includes(test.state);
  page(test.title, `${test.subject}, ${test.sections.join(", ")}. Made by ${test.author_name}`, [h("a.btn", { href: back }, "All tests"),
    can && draft && button("Edit details", edit), can && draft && button("Delete", () => confirmDialog("Delete this draft?", "The test and its questions are lost.", "Delete", async () => { await api("DELETE", path); location.hash = back.slice(1); }), ".danger"),
    can && teacher && !test.direct && test.state === "draft" && button("Send for approval", act(`${path}/send`, "Send this test for approval?", `${summary} Students see it after your school approves it.`, "Send", "Sent to your school for approval"), ".main"),
    can && teacher && test.state === "sent" && button("Take back", act(`${path}/take-back`, "Take the test back?", "You can change it and send it again.", "Take back", "Taken back")),
    can && !teacher && (test.state === "sent" || (out && nobody)) && button("Send back", () => formDialog("Send this test back?", "Send back", decide("send-back", "Sent back to the teacher"), out && h("p.soft", "Students no longer see it until the teacher publishes it again."), field("Reason", "reason", { maxlength: "300", hint: "The teacher reads this." }))),
    can && !teacher && out && !test.checked && lookedAt(test.school_id, "tests", [id], test.title),
    can && test.direct && early && button(test.state === "sent" && !teacher ? "Approve" : "Publish", () => confirmDialog(test.state === "sent" ? "Approve this test?" : "Publish this test?", `${summary} Students see the questions only when they start.`, test.state === "sent" ? "Approve and publish" : "Publish", decide("publish", "The test is published")), ".main"),
    can && out && nobody && button("Back to draft", act(`${path}/unpublish`, "Take the test back?", "Students no longer see it, and you can change it. This works only while nobody has started.", "Back to draft")),
    can && out && button("Change time", moreTime),
    can && test.state === "open" && button("Close now", act(`${path}/close`, "Close the test now?", students.some((s) => s.status === "writing") ? `${count(students.filter((s) => s.status === "writing").length, "student is", "students are")} still writing. Their saved answers are collected.` : "Nobody is writing now. Nobody can start any more.", "Close now", "The test is closed")),
    can && test.state === "finished" && !left && button("Show marks to students", act(`${path}/release`, "Show the marks?", "Every student sees their own marks and the right answers. This can't be taken back, but you can still correct an answer.", "Show marks", "Students can see their marks"), ".main"),
    can && left > 0 && h("a.btn.main", { href: `#/test/${id}/${unmarked[0].id}` }, "Mark the answers")],
  me.role === "owner" && tabs(test.school_id, "Tests"), test.state === "draft" && test.reason && h("section.card", h("p.warn", `Sent back: ${test.reason}`)),
  h("section.card", h("dl.facts", [["Status", STATES[test.state]], ["Opens", clock(test.opens_at)], ["Closes", clock(test.closes_at)], ["Time to write", `${test.minutes} minutes`], ["Sets", test.sets], ["Total", points(total)], ["Wrong answer", test.wrong_marks ? `${test.wrong_marks} off` : "Nothing off"]].map(([a, b]) => h("div", h("dt", a), h("dd", b))))),
  left > 0 && h("section.card.notice", h("b", `${count(left, "answer")} to mark. `), `Paragraphs and pictures of ${count(unmarked.length, "student")} wait for your marks. After that you can show the marks to the class.`),
  !early && h("section.card", h("div.split", h("div", h("h2", "Students"), h("p.mute", marked.length ? `${marked.length} finished. Average ${Math.round(marked.reduce((n, s) => n + s.score, 0) / marked.length * 10) / 10} of ${total}` : "Nobody has finished yet.")), h("div.actions", button("Refresh", route, ".small"), marked.length > 0 && button("Download marks", csv, ".small"))),
    students.length ? table([["Name"], ["Section"], ["Set"], ["Status"], ["Marks", "right"], ["Actions", "right"]], students.map((s) => ({ cells: [s.name, `${s.section}${s.roll_no ? `, roll ${s.roll_no}` : ""}`, s.set_no ? LETTERS[s.set_no - 1] : "-",
      h({ writing: "span.good", missed: "span.warn" }[s.status] || "span", { waiting: "Not started", writing: "Writing", "handed in": "Handed in", "time over": "Time ended", missed: "Missed" }[s.status]), s.score === null ? "-" : h("span", `${s.score} of ${total}`, s.unmarked > 0 && h("span.warn", ` ${s.unmarked} to mark`)),
      h("div.actions", s.score !== null && h("a.btn.small", { href: `#/test/${id}/${s.id}`, "aria-label": `${s.unmarked ? "Mark" : "Open"} the paper of ${s.name}` }, s.unmarked ? "Mark" : "Paper"))] }))) : empty("No students in these sections.")),
  h("section.card", h("div.split", h("h2", count(questions.length, "question")), can && draft && h("div.actions", button("From the question bank", fromBank), h("button.btn.main", { type: "button", id: "next-question", onclick: () => askQuestion(null, questions.at(-1)?.marks) }, "Write a question"))),
    questions.length ? questions.map((x, i) => h("article.item", h("div.split", h("b", `${i + 1}. `, h("span.asked", x.text)), h("span.mute", points(x.marks))), x.picture && picture(x.picture, `Picture of question ${i + 1}`), answerView(x), faulty(x) && h("p.warn", "Faulty question: everyone gets the marks."), x.explanation && h("p.mute", x.explanation),
      h("div.split", h("span.mute", !early && marked.length ? `${BY_HAND.includes(x.kind) ? `${x.marked} of ${count(x.answered, "answer")} marked${x.average === null ? "" : `. Average ${x.average}`}` : `${x.right} of ${count(x.answered, "answer")} right`}${x.corrected ? ". Corrected" : ""}` : typeName(x)), can && h("div.actions", draft ? [button("Edit", () => askQuestion(x), ".small"),
        button("Remove", async () => { await api("DELETE", `${path}/questions/${x.id}`).catch((err) => say(err.message)); await route(); }, ".small")] : button("Correct the answer", () => correct(x), ".small")))))
      : empty(draft ? "Write questions, or choose some from the question bank." : "No questions.")));
};
/** One paper. Paragraphs and pictures get their marks here. */
const paperPage = async (id, studentId) => {
  const p = await api("GET", `/tests/${id}/students/${studentId}`), path = `/tests/${id}/students/${studentId}/marks`;
  const hand = p.questions.filter((x) => BY_HAND.includes(x.kind) && answered(x) && !faulty(x));
  const cards = review(p.questions, "Student's answer", (x) => hand.includes(x) && h("div.give", field(`Marks, 0 to ${x.marks}`, `marks_${x.id}`, { inputmode: "decimal", maxlength: "4", value: x.got }), field("Remark for the student", `remark_${x.id}`, { maxlength: "300", value: x.remark, placeholder: "You can leave this empty" })));
  const total = p.questions.reduce((n, x) => n + x.marks, 0);
  const body = !hand.length ? cards : form("Save marks", async (data) => {
    await api("PUT", path, { items: hand.map((x) => ({ id: x.id, marks: data[`marks_${x.id}`], remark: data[`remark_${x.id}`] })) });
    return async () => { if (p.next) location.hash = `/test/${id}/${p.next.id}`; else { await route(); say(p.released ? "Saved. The student sees the new marks" : "Saved. No other paper is waiting"); } };
  }, cards);
  if (hand.length) {
    const bar = body.querySelector(":scope > .actions.end");
    bar.className = "save card";
    bar.prepend(h("p.soft", p.unmarked ? `${count(p.unmarked, "answer")} to mark here.${p.next ? ` After this: ${p.next.name}.` : ""}` : p.next ? `Marked. Next: ${p.next.name}.` : "This paper is marked."));
  }
  page(p.name, `Set ${LETTERS[p.set_no - 1]}. ${p.score} of ${points(total)}${p.unmarked ? " so far" : ""}`, h("a.btn", { href: `#/test/${id}` }, "Back to the test"), body);
};

// ── Tests: taking them ───────────────────────────────────────────────────────
const STEPS = { writing: "Continue", open: "Open test", released: "See marks" };
const testRow = (t) => h("div.row", h("div", h("b", `${t.subject}: ${t.title}`), h("div.mute", { upcoming: `Opens ${clock(t.opens_at)}. ${t.minutes} minutes`, open: `${count(t.questions, "question")}, ${t.minutes} minutes. Open until ${clock(t.closes_at)}`, writing: "You have started. Your time is running",
  done: "Finished. The marks come later", released: `You have ${t.score} of ${points(t.marks)}`, missed: `You did not take it. It closed ${clock(t.closes_at)}` }[t.step])),
STEPS[t.step] ? h(t.step === "released" ? "a.btn" : "a.btn.main", { href: `#/take/${t.id}`, "aria-label": `${STEPS[t.step]}: ${t.title}` }, STEPS[t.step]) : t.step === "upcoming" && h("span.pill.off", "Upcoming"));
const myTestsPage = async () => {
  const list = await api("GET", "/my/tests");
  const groups = [["To do", ["writing", "open"]], ["Coming", ["upcoming"]], ["Waiting for marks", ["done"]], ["Marks", ["released"]], ["Missed", ["missed"]]].map(([name, steps]) => [name, list.filter((t) => steps.includes(t.step))]).filter(([, tests]) => tests.length);
  page("Tests", "Only you and your teachers see your marks.", null, groups.length ? groups.map(([name, tests]) => h("section.card", h("h2", name), tests.map(testRow))) : h("section.card", h("h2", "No tests yet"), empty("When a teacher gives your class a test, it appears here.")));
};
const takePage = async (id) => {
  const paper = await api("GET", `/my/tests/${id}`);
  const t = paper.test, back = h("a.btn", { href: "#/tests" }, "All tests");
  if (t.step === "writing") return writePage(paper);
  if (t.step === "released") return page(t.title, t.subject, back, h("section.card", h("div.mute", "Your marks"), h("div.big.score", `${t.score} of ${t.marks}`)), review(paper.questions));
  if (t.step !== "open") return page(t.title, t.subject, back, h("section.card", h("h2", { upcoming: `Opens ${clock(t.opens_at)}`, done: "You have finished this test", missed: "You did not take this test" }[t.step]),
    empty({ upcoming: `You will have ${t.minutes} minutes.`, done: "Your answers are saved. You see your marks here when your teacher shows them.", missed: "Talk to your teacher if you think this is wrong." }[t.step])));
  const start = button("Start now", async () => {
    start.disabled = true;
    try { await api("POST", `/my/tests/${id}/start`); await route(); } catch (err) { say(err.message); start.disabled = false; }
  }, ".main");
  page(t.title, t.subject, back, h("section.card.stack.lesson", h("h2", "Before you start"), h("ul", h("li", `${count(t.questions, "question")}, ${points(t.marks)}.`), h("li", `You have ${t.minutes} minutes from the moment you start, but not longer than ${clock(t.closes_at)}. The time runs on when you leave the page.`),
    h("li", t.wrong_marks ? `A wrong answer takes off ${points(t.wrong_marks)}. No answer takes off nothing.` : "Nothing is taken off for a wrong answer."), h("li", "Every answer is saved as you choose or write it. You can change it until you hand in.")), h("div", start)));
};

/** Writing a test. Each answer is kept on this device until the server has it, so a lost connection loses nothing. */
let closePage = () => {};
const writePage = ({ test, questions }) => {
  const key = `test-${test.id}-${me.id}`, path = `/my/tests/${test.id}`, end = Date.now() + test.seconds * 1000;
  let typing, waiting = {}, now = 0, sending = null, retry, closed = false, warned = test.seconds < 300;
  try { waiting = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* storage may be off */ }
  const store = () => { try { Object.keys(waiting).length ? localStorage.setItem(key, JSON.stringify(waiting)) : localStorage.removeItem(key); } catch { /* the page still has them */ } };
  for (const x of questions) Object.assign(x, waiting[x.id]);
  const status = h("p.mute", { role: "status" }), left = h("div.big"), box = h("section.card"), grid = h("div.numbers"), sum = h("p.mute");

  const send = () => {
    clearTimeout(retry);
    return sending ||= (async () => {
      await null; // so that "sending" is set before this can end
      try {
        while (Object.keys(waiting).length) {
          const batch = { ...waiting };
          await api("PUT", `${path}/answers`, { items: Object.entries(batch).map(([id, x]) => ({ id: Number(id), ...x })) });
          for (const id in batch) if (waiting[id] === batch[id]) delete waiting[id]; // unless it changed meanwhile
          store();
        }
        status.textContent = "All answers are saved.";
        return true;
      } catch (err) {
        if (closed || err.status === 401) return false;
        if (err.status === 409) { waiting = {}; store(); say(err.message); finish(); return false; }
        status.textContent = "No connection. Keep going: your answers are on this device and are sent when the internet returns.";
        retry = setTimeout(send, 4000);
        return false;
      } finally {
        sending = null;
      }
    })();
  };
  const finish = () => { closePage(); document.querySelectorAll("dialog").forEach((d) => d.close()); return route(); };
  const change = (x, values) => {
    Object.assign(x, values);
    if ("photo" in values) return drawGrid(); // it has reached the server already
    waiting[x.id] = { choice: x.choice, written: x.written, flagged: x.flagged };
    store(); // every letter is safe on this device, and goes out when the writing stops for a moment
    status.textContent = "Saving…";
    clearTimeout(typing);
    if ("written" in values && x.kind !== "several") typing = setTimeout(send, 1000); else send();
    drawGrid();
  };
  const drawGrid = () => {
    const done = questions.filter(answered).length, check = questions.filter((x) => x.flagged).length;
    sum.textContent = `${done} answered${check ? `, ${check} to check` : ""}, ${questions.length - done} left`;
    grid.replaceChildren(...questions.map((x, i) => h(`button${x.flagged ? ".flag" : answered(x) ? ".done" : ""}`, { type: "button", "aria-current": i === now && "true", "aria-label": `Question ${i + 1}${answered(x) ? ", answered" : ""}${x.flagged ? ", to check" : ""}`, onclick: () => go(i) }, i + 1)));
  };
  const go = (i) => { const way = Math.sign(i - now); now = i; draw(); if (way) slideIn(box.querySelector("fieldset"), way); box.querySelector("[tabindex]").focus(); if (box.getBoundingClientRect().top < 0) scrollTo(0, 0); };
  const draw = () => {
    const x = questions[now];
    const flag = h("button.btn.later", { type: "button", "aria-pressed": String(x.flagged), onclick: () => { change(x, { flagged: !x.flagged }); flag.setAttribute("aria-pressed", String(x.flagged)); } }, "Check later");
    box.replaceChildren(h("div.mute", { tabindex: "-1" }, `Question ${now + 1} of ${questions.length}, ${points(x.marks)}`), h("fieldset", h("legend.question", x.text), x.picture && picture(x.picture, "Picture of the question"),
      answerInput(x, (values) => { change(x, values); clear.hidden = x.kind !== "choice" || !answered(x); }, `${path}/questions/${x.id}/picture`)));
    const clear = h("button.btn", { type: "button", hidden: x.kind !== "choice" || !answered(x), onclick: () => { change(x, { choice: null }); go(now); } }, "Clear answer");
    box.append(h("div.steps", flag, clear, h("button.btn.previous", { type: "button", disabled: now === 0, onclick: () => go(now - 1) }, "Previous"), now + 1 < questions.length ? button("Next", () => go(now + 1), ".main") : button("Hand in", handIn, ".main")));
    drawGrid();
  };
  const handIn = () => {
    const open = questions.filter((x) => !answered(x)).length;
    confirmDialog("Hand in the test?", `${open ? `${count(open, "question has", "questions have")} no answer. ` : ""}You can't change anything afterwards.`, "Hand in", async () => {
      if (!(await send())) throw new Error("No connection. Your answers are safe on this device. Try again in a moment.");
      await api("POST", `${path}/hand-in`);
      return async () => { await finish(); say("Handed in"); };
    });
  };
  const tick = async () => {
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    left.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    left.classList.toggle("bad", seconds < 300);
    if (seconds < 300 && !warned) { warned = true; say("5 minutes left"); }
    if (seconds) return;
    clearInterval(timer);
    document.querySelectorAll("dialog").forEach((d) => d.close());
    box.replaceChildren(h("h2", "The time is over"), h("p.soft", "Your last answers are being sent. Keep this page open."));
    grid.replaceChildren();
    hand.remove();
    while (!closed && !(await send())) await new Promise((resolve) => setTimeout(resolve, 3000));
    if (!closed) finish();
  };
  const hand = button("Hand in", handIn, ".main");
  document.title = `${test.title} | Ami-Bridge`;
  document.body.dataset.role = me.role;
  root.replaceChildren(h("div.writing", h("header", h("div", h("h1", { tabindex: "-1" }, `${test.subject}: ${test.title}`), test.sets > 1 && h("div.mute", `Set ${LETTERS[test.set_no - 1]}`)), h("div.actions", h("div.left", h("div.mute", "Time left"), left), hand), status),
    h("main", box, h("section.card", h("h2", "Questions"), sum, grid))));
  const timer = setInterval(tick, 500);
  const online = () => send();
  addEventListener("online", online);
  closePage = () => { closed = true; clearInterval(timer); clearTimeout(retry); clearTimeout(typing); removeEventListener("online", online); closePage = () => {}; };
  draw();
  slideIn(root.querySelector(".writing main"));
  tick();
  status.textContent = "Every answer is saved as you choose or write it.";
  if (Object.keys(waiting).length) send();
};

// ── Attendance, homework and marks: teachers and staff ──────────────────────
const base = (id) => (me.role === "teacher" ? "/my" : `/schools/${id}`);
const homeOf = (id, name) => `${me.role === "teacher" ? "#" : inSchool(id)}/${name}`;
const onDay = (text) => new Date(`${text}T00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const todayText = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
/** One choice for one student: a row of small radio buttons. */
const pickOne = (id, name, options, value, readOnly) => h("div.pick-one", { role: "radiogroup", "aria-label": name }, options.map(([v, text]) =>
  h(`label.${v}`, h("input", { type: "radio", name: id, value: v, checked: v === value, disabled: Boolean(readOnly) }), h("span", text))));
const picked = (list, students) => students.map((s) => ({ id: s.id, status: list.querySelector(`input[name="${s.id}"]:checked`)?.value }));
const person = (s, extra) => h("div", h("b", s.name), h("div.mute", s.roll_no ? `Roll ${s.roll_no}` : "No roll number", extra));

const attendancePage = async (id, query) => {
  const { day: on, today, sections } = await api("GET", `${base(id)}/attendance${query.get("day") ? `?day=${encodeURIComponent(query.get("day"))}` : ""}`);
  const pick = field("Day", "day", { type: "date", value: on, max: today, onchange: (e) => { if (e.target.value) location.hash = `${homeOf(id, "attendance").slice(1)}?day=${e.target.value}`; } });
  const list = sections.filter((s) => s.students);
  page("Attendance", `${on === today ? "Today, " : ""}${onDay(on)}. A day without attendance is not a school day.`, null, me.role !== "teacher" && tabs(id, "Attendance"),
    h("section.card", h("div.filters", pick), list.length ? list.map((s) => h("div.row", h("div", h("b", `${s.grade} ${s.name}`), h("div.mute", `${count(s.students, "student")}. ${s.taken_by ? `${s.away ? `${s.away} not here` : "Everyone is here"}. Taken by ${s.taken_by}` : "Not taken"}`)),
      h(s.taken_by ? "a.btn" : "a.btn.main", { href: `#/register/${s.id}?day=${on}`, "aria-label": `${s.taken_by ? "Open" : "Take"} attendance of ${s.grade} ${s.name}` }, s.taken_by ? "Open" : "Take attendance"))) : empty(me.role === "teacher" ? "Your school admin chooses which sections you teach." : "Add classes and students first.")));
};
const STATUSES = [["present", "Present"], ["late", "Late"], ["absent", "Absent"], ["leave", "Leave"]];
const registerPage = async (id, query) => {
  const r = await api("GET", `/sections/${id}/register${query.get("day") ? `?day=${encodeURIComponent(query.get("day"))}` : ""}`);
  const back = `${homeOf(r.section.school_id, "attendance")}?day=${r.day}`;
  const sum = h("p.soft", { role: "status" });
  const list = h("div", { onchange: () => draw() }, r.students.map((s) => h("div.row.person", person(s, s.percent === null ? "" : `. ${s.percent}% this year`), pickOne(s.id, s.name, STATUSES, s.status || "present"))));
  const draw = () => { sum.textContent = STATUSES.map(([v, text]) => [text.toLowerCase(), list.querySelectorAll(`.${v} :checked`).length]).filter(([, n]) => n).map(([text, n]) => `${n} ${text}`).join(", "); };
  draw();
  const save = press(r.taken ? "Save changes" : "Save attendance", async () => {
    await api("PUT", `/sections/${id}/register`, { day: r.day, items: picked(list, r.students) });
    return () => { location.hash = back.slice(1); say(`Attendance of ${r.section.label} is saved`); };
  }, ".main");
  page(`Attendance ${r.section.label}`, `${onDay(r.day)}. ${r.taken ? `Taken by ${r.taken.taken_by}` : "Everyone starts as present. Change those who are not"}`, [h("a.btn", { href: back }, "All sections"),
    r.taken && button("Remove this day", () => confirmDialog("Remove attendance of this day?", `Use this when ${onDay(r.day)} was not a school day. What was entered is lost.`, "Remove", async () => { await api("DELETE", `/sections/${id}/register?day=${r.day}`); location.hash = back.slice(1); }), ".danger")],
  h("section.card", r.students.length ? [h("p.mute", "Late counts as present. Leave is approved by the school and doesn't count."), list, h("div.save", sum, save)] : empty("No students in this section.")));
};

// Homework
const homeworkPage = async (id) => {
  const [list, { sections, subjects }] = await Promise.all([api("GET", `${base(id)}/homework-list`), testChoices(id)]);
  const add = () => {
    const boxes = h("div.checks");
    const draw = (subject) => boxes.replaceChildren(...sections.filter((s) => !s.subjects || s.subjects.includes(subject)).map((s) => h("label", h("input", { type: "checkbox", value: s.id }), s.label)));
    draw(subjects[0]);
    formDialog("Give homework", "Give homework", async (data) => { await api("POST", `${base(id)}/homework-list`, { ...data, sections: [...boxes.querySelectorAll(":checked")].map((x) => x.value) }); await route(); say("Homework given"); },
      field("Title", "title", { maxlength: "120", placeholder: "Exercise 4.2" }), field("What to do", "details", { rows: "3", maxlength: "1000", hint: "You can leave this empty." }),
      h("div.pair", field("Subject", "subject", { options: subjects.map((s) => [s, s]), onchange: (e) => draw(e.target.value) }), field("Due", "due", { type: "date", value: todayText(), min: todayText() })), h("fieldset.field", h("legend", "Sections"), boxes));
  };
  const groups = [["To check", (w) => !w.checked && w.is_due], ["Not due yet", (w) => !w.checked && !w.is_due], ["Checked", (w) => w.checked]].map(([name, test]) => [name, list.filter(test)]).filter(([, works]) => works.length);
  page("Homework", "It counts for the class rank when it is checked.", sections.length > 0 && button("Give homework", add, ".main"), me.role !== "teacher" && tabs(id, "Homework"),
    groups.length ? groups.map(([name, works]) => h("section.card", h("h2", name), works.map((w) => h("div.row", h("div", h("b", `${w.section} ${w.subject}: ${w.title}`), h("div.mute", `Due ${onDay(w.due)}. Given by ${w.author_name}${w.checked ? `. ${w.missing ? `${w.missing} missing` : "Nobody missing"}` : ""}`)),
      h(name === "To check" ? "a.btn.main" : "a.btn", { href: `#/work/${w.id}`, "aria-label": `${name === "To check" ? "Check" : "Open"} ${w.title}, ${w.section}` }, name === "To check" ? "Check" : "Open")))))
      : h("section.card", h("h2", "No homework yet"), empty(sections.length ? "Give the first one." : me.role === "teacher" ? "Your school admin chooses which sections you teach." : "Add classes first.")));
};
const WORKED = [["done", "Done"], ["part", "Partly"], ["missing", "Missing"]];
const workPage = async (id) => {
  const w = await api("GET", `/homework/${id}`);
  const back = homeOf(w.school_id, "homework");
  const list = h("div", w.students.map((s) => h("div.row.person", person(s), pickOne(s.id, s.name, WORKED, s.status))));
  const save = press(w.checked_at ? "Save changes" : "Save", async () => {
    await api("PUT", `/homework/${id}/checked`, { items: picked(list, w.students) });
    return () => { location.hash = back.slice(1); say("Homework is checked"); };
  }, ".main");
  page(w.title, `${w.section} ${w.subject}, due ${onDay(w.due)}. Given by ${w.author_name}`, [h("a.btn", { href: back }, "All homework"),
    button("Edit", () => formDialog("Edit homework", "Save", async (data) => { await api("PATCH", `/homework/${id}`, data); await route(); say("Saved"); }, field("Title", "title", { value: w.title, maxlength: "120" }), field("What to do", "details", { rows: "3", maxlength: "1000", value: w.details }), field("Due", "due", { type: "date", value: w.due }))),
    button("Remove", () => confirmDialog("Remove this homework?", w.checked_at ? "It no longer counts for anyone, and what you checked is lost." : "Students no longer see it.", "Remove", async () => { await api("DELETE", `/homework/${id}`); location.hash = back.slice(1); }), ".danger")],
  w.details && h("section.card", h("p.words", w.details)),
  h("section.card", h("div.split", h("h2", w.checked_at ? "Checked" : "Who has done it?"), w.students.length > 0 && button("All done", () => list.querySelectorAll('[value="done"]').forEach((x) => (x.checked = true)), ".small")),
    w.students.length ? [list, h("div.save", h("p.soft", "Students see their own result."), save)] : empty("No students in this section.")));
};

// Marks on paper, with approval
const KINDS = { test: "Class test", half: "Half-yearly exam", annual: "Annual exam" };
const SHEET = { draft: ["Not sent", "span.pill.plain"], sent: ["Waits for approval", "span.pill.off"], returned: ["Sent back", "span.pill.back"], approved: ["Shown to students", "span.pill"] };
const marksPage = async (id) => {
  const [list, { sections, subjects }] = await Promise.all([api("GET", `${base(id)}/marks`), testChoices(id)]);
  const add = () => {
    const where = field("For", "sections", { options: [] }), cls = field("Class", "grade", { options: [], onchange: () => fill() }), title = field("Title", "title", { maxlength: "80", placeholder: "Unit test 3" });
    const [whereBox, clsBox] = [where, cls].map((f) => f.querySelector("select"));
    const set = (box, options) => box.replaceChildren(...options.map(([v, t]) => h("option", { value: String(v) }, t)));
    const mine = () => sections.filter((s) => !s.subjects || s.subjects.includes(el.querySelector("[name=subject]").value));
    const fill = () => {
      const kind = el.querySelector("[name=kind]").value;
      title.hidden = where.hidden = kind !== "test";
      set(whereBox, [["", `Every section of Class ${clsBox.value}`], ...mine().filter((s) => s.label.split(" ")[0] === clsBox.value).map((s) => [s.id, `Only ${s.label}`])]);
    };
    const classes = () => { set(clsBox, [...new Set(mine().map((s) => s.label.split(" ")[0]))].map((g) => [g, `Class ${g}`])); fill(); };
    const el = h("div.stack", field("What", "kind", { options: Object.entries(KINDS), onchange: () => fill() }), title, h("div.pair", field("Subject", "subject", { options: subjects.map((s) => [s, s]), onchange: () => classes() }), cls), where,
      h("div.pair", field("Full marks", "out_of", { inputmode: "numeric", value: 100 }), field("Held on", "held_on", { type: "date", value: todayText() })),
      h("p.mute", "Marks count for the class rank when every section has them and students can see them. Each section's own teacher enters its marks."));
    classes();
    formDialog("New marks list", "Make the list", async (data) => { await api("POST", `${base(id)}/marks`, { ...data, sections: data.sections ? [data.sections] : [] }); await route(); say("Marks list added"); }, el);
  };
  const sheets = list.flatMap((e) => e.sheets.map((s) => ({ ...e, ...s, exam: e.id })));
  const row = (s) => h("div.row", h("div", h("b", `${s.section} ${s.subject}: ${s.title}`), h("div.mute", `${s.kind === "test" ? "Class test" : "Exam"}, ${onDay(s.held_on)}, out of ${s.out_of}. ${s.state === "returned" ? `Reason: ${s.reason}` : s.state === "sent" ? `Sent by ${s.sent_by}` : `${s.filled} of ${s.students} entered`}`)),
    h("div.actions.middle", h(SHEET[s.state][1], SHEET[s.state][0]), h("a.btn", { href: `#/sheet/${s.exam}/${s.id}`, "aria-label": `Open ${s.title}, ${s.section} ${s.subject}` }, "Open")));
  const staff = me.role !== "teacher";
  const groups = [[staff ? "Waiting for your approval" : "Waiting for approval", ["sent"]], ["To enter", ["returned", "draft"]], ["Shown to students", ["approved"]]].map(([name, states]) => [name, sheets.filter((s) => states.includes(s.state))]).filter(([, l]) => l.length);
  page("Marks", staff ? "Tests and exams on paper. Teachers enter the marks." : "Tests and exams on paper, for the classes and subjects you teach.", sections.length > 0 && button("New marks list", add, ".main"), staff && tabs(id, "Marks"),
    groups.length ? groups.map(([name, l]) => h("section.card", h("h2", name), l.map(row))) : h("section.card", h("h2", "No marks yet"), empty(sections.length ? "Make a list for a class test or an exam." : "There are no classes yet.")));
};
const sheetPage = async (id, sectionId) => {
  const { sheet: s, students } = await api("GET", `/marks/${id}/${sectionId}`);
  const path = `/marks/${id}/${sectionId}`, back = homeOf(s.school_id, "marks"), staff = me.role !== "teacher", open = ["draft", "returned"].includes(s.state);
  const text = (x) => (!x.entered ? "" : x.marks === null ? "A" : String(x.marks));
  const box = h("div", students.map((x) => {
    const can = open && x.here && !x.elsewhere;
    return h("div.row.person", person(x, x.here ? (x.elsewhere ? ". Marked in the earlier section" : "") : ". No longer in this section"), h("div.mark-in", h("input", { name: x.id, value: text(x), maxlength: "5", autocomplete: "off", autocapitalize: "characters", "aria-label": `Marks of ${x.name}`, disabled: !can,
      onkeydown: (e) => { if (e.key !== "Enter") return; e.preventDefault(); const all = [...box.querySelectorAll("input:enabled")]; all[all.indexOf(e.target) + 1]?.select(); } }), h("span.mute", `of ${s.out_of}`)));
  }));
  const wrong = h("p.bad", { role: "alert" });
  const save = async () => {
    wrong.textContent = "";
    box.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    try {
      await api("PUT", path, { items: [...box.querySelectorAll("input:enabled")].map((x) => ({ id: x.name, value: x.value })) });
    } catch (err) {
      const input = err.field && box.querySelector(`[name="${err.field}"]`);
      input?.setAttribute("aria-invalid", "true");
      input?.focus();
      wrong.textContent = err.message;
      return false;
    }
    return true;
  };
  const move = async (body, done) => { await api("POST", path, body); return async () => { await route(); say(done); }; };
  const saved = (after) => async () => ((await save()) ? after() : undefined);
  const numbers = students.filter((x) => x.entered && x.marks !== null).map((x) => Number(x.marks));
  const cell = (value) => `"${String(value ?? "").replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const saveFile = () => download(`${`${s.section}-${s.subject}-${s.title}`.replace(/[^\p{L}\p{N}]+/gu, "-")}.csv`, [["Roll Number", "Name", "Marks"], ...students.map((x) => [x.roll_no, x.name, text(x)])].map((r) => r.map(cell).join(",")).join("\r\n"));
  const readSheet = () => formDialog("Read marks from a file", "Read the file", async (data) => {
    const lines = (await readFile(data.file)).split(/\r?\n/).map((l) => l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""))).filter((l) => l.some(Boolean));
    const heads = (lines[0] || []).map((c) => c.replace(/^\uFEFF"?/, "").toLowerCase()), roll = heads.findIndex((c) => c.startsWith("roll")), mark = heads.findIndex((c) => c.startsWith("mark"));
    if (roll < 0 || mark < 0) throw Object.assign(new Error("The first line must have the columns Roll Number and Marks."), { field: "file" });
    let filled = 0;
    const unknown = [];
    for (const l of lines.slice(1)) {
      const input = box.querySelector(`input[name="${students.find((x) => String(x.roll_no) === l[roll])?.id}"]:enabled`);
      if (input) { input.value = l[mark] ?? ""; filled++; } else unknown.push(l[roll] || "empty");
    }
    say(`${count(filled, "student")} filled in. Check them, then save.${unknown.length ? ` Not found: roll ${unknown.slice(0, 5).join(", ")}` : ""}`);
  }, h("p.soft", "Download the list, fill in the Marks column in Excel and save it as CSV. Nothing is saved until you press Save."), field("File", "file", { type: "file", accept: ".csv,text/csv" }));
  page(`${s.title}, ${s.section}`, `${s.subject}, ${onDay(s.held_on)}, out of ${s.out_of}. ${s.whole_class ? "Every section has it" : "Not for every section, so it doesn't count for the class rank"}`, [h("a.btn", { href: back }, "All marks"),
    open && !s.sent_at && (staff || s.author_name === me.name) && button("Remove list", () => confirmDialog("Remove this marks list?", "It is removed for every section, with the marks entered so far.", "Remove", async () => { await api("DELETE", `/marks/${id}`); location.hash = back.slice(1); }), ".danger")],
  s.state === "returned" && h("p.card.notice", h("b", `Sent back by ${s.decided_by}. `), s.reason),
  h("section.card", h("div.split", h("div", h(SHEET[s.state][1], SHEET[s.state][0]), h("p.mute", open ? "Write A for absent. Enter goes to the next student." : `${numbers.length ? `Average ${Math.round(numbers.reduce((a, b) => a + b, 0) / numbers.length * 10) / 10}, highest ${Math.max(...numbers)}, lowest ${Math.min(...numbers)}. ` : ""}${s.state === "sent" ? `Sent by ${s.sent_by}` : `${s.direct && !staff ? "Published" : "Approved"} by ${s.decided_by}`}`)),
    h("div.actions", open && button("Read from file", readSheet, ".small"), button("Download list", saveFile, ".small"))),
  students.length ? box : empty("No students in this section."), wrong, h("div.save", h("p.soft", open ? (s.direct ? "Students see their marks as soon as you publish them." : "After you send them, the school admin checks and approves.") : s.state === "approved" ? "Students can see these marks." : "Students can't see these marks yet."), h("div.actions",
    open && [press("Save", saved(() => async () => { await route(); say("Saved"); })), s.direct && !staff ? press("Publish", saved(() => move({ to: "approved" }, "Students can see their marks now")), ".main") : press("Send for approval", saved(() => move({ to: "sent" }, "Sent for approval")), ".main")],
    (s.state === "sent" || (s.state === "approved" && s.direct && !staff)) && press(s.state === "sent" ? "Take back" : "Change marks", () => move({ to: "draft" }, "You can change the marks again")),
    staff && s.state === "approved" && !s.checked && lookedAt(s.school_id, "marks", [`${id}/${sectionId}`], `${s.title}, ${s.section} ${s.subject}`),
    staff && ["sent", "approved"].includes(s.state) && button("Send back", () => formDialog("Send the marks back?", "Send back", (data) => move({ to: "returned", ...data }, "Sent back"), h("p.soft", s.state === "approved" ? "Students no longer see them until you approve them again." : "The teacher can change them and send them again."), field("Reason", "reason", { maxlength: "300" }))),
    staff && s.state === "sent" && press("Approve", () => move({ to: "approved" }, "Approved. Students can see them now"), ".main")))));
};

const SUBJECTS = ["Maths", "Science", "English", "Hindi", "Social Science", "Computers", "Sanskrit", "Physics", "Chemistry", "Biology",
  "History", "Geography", "Economics", "Accounts", "Business Studies", "General Knowledge"]; // as in src/people.js

// ── Work and growth ──────────────────────────────────────────────────────────
const trend = ({ now, change }) => (now === null ? "-" : h("span", `${now}%`, change !== null && change !== 0 && h(change > 0 ? "span.good" : "span.bad", ` ${change > 0 ? "+" : "−"}${Math.abs(change)}`)));
const TREND_NOTE = "Practice and results: right answers and marks in percent over the last four weeks, with the change from the four weeks before.";
const syllabusText = (w) => (w.chapters ? h("span", `${w.done} of ${w.chapters}`, w.late > 0 && h("span.warn", `, ${w.late} late`)) : h("span.warn", "No chapters"));

const WORK = { syllabus: "Changes to the syllabus", questions: "Questions for practice and tests", tests: "Tests", marks: "Marks of class tests", exams: "Marks of half-yearly and annual exams" };
/** The school decides which work waits for it. Everything else a teacher puts into use alone. */
const approvalsDialog = (id, needed) => {
  const boxes = h("fieldset", h("legend", "Wait for approval"), Object.entries(WORK).map(([k, name]) => h("label.check", h("input", { type: "checkbox", value: k, checked: needed.includes(k) }), h("span", name))));
  formDialog("What needs your approval?", "Save", async () => {
    await api("PUT", `/schools/${id}/approvals`, { approvals: [...boxes.querySelectorAll(":checked")].map((b) => b.value) });
    return async () => { await route(); say("Saved. It counts from now on"); };
  }, h("p.soft", "Students get this work only after you approve it. What you don't tick, the teachers publish themselves, and you see it here afterwards."), boxes);
};
/** What waits for the school, and what teachers have put into use since somebody last looked. */
const approvalsPage = async (id) => {
  const a = await api("GET", `/schools/${id}/approvals`), to = inSchool(id), f = a.fresh;
  const syllabus = (d) => `${to}/syllabus?${new URLSearchParams({ grade: d.grade, subject: d.subject })}`;
  const questions = (x, more) => `${to}/questions?${new URLSearchParams({ ...more, grade: x.grade, subject: x.subject })}`;
  const line = (title, detail, href, soon, done) => h("div.row", h("div", h("b", title), h("div.mute", detail), soon && h("div.warn", soon)), h("div.actions", h(done ? "a.btn.small" : "a.btn", { href, "aria-label": `Open ${title}` }, "Open"), done));
  const groups = (list) => list.filter(([, rows]) => rows.length).map(([name, rows]) => h("section.card", h("h2", name), rows));
  const waiting = groups([
    ["Tests to approve", a.tests.map((t) => line(t.title, `${t.subject}, ${t.sections.join(", ")}. ${count(t.questions, "question")}. By ${t.author_name}. Opens ${clock(t.opens_at)}`, `#/test/${t.id}`, new Date(t.opens_at) - Date.now() < 864e5 && (new Date(t.opens_at) < Date.now() ? "It should be open already" : "Opens within a day")))],
    ["Syllabus to approve", a.syllabus.map((d) => line(`Class ${d.grade} ${d.subject}`, `By ${d.author_name}, ${when(d.since)}`, syllabus(d)))],
    ["Questions to approve", a.questions.map((x) => line(`${count(x.questions, "question")}, Class ${x.grade} ${x.subject}`, `By ${x.author_name}`, questions(x, { show: "sent" })))],
    ["Marks to approve", a.marks.map((m) => line(`${m.section} ${m.subject}: ${m.title}`, `By ${m.author_name}, ${when(m.since)}`, `#/sheet/${m.exam_id}/${m.section_id}`))],
  ]);
  const fresh = [
    ...f.tests.map((t) => line(`Test: ${t.title}`, `${t.subject}, ${t.sections.join(", ")}. ${count(t.questions, "question")}. By ${t.author_name}. Opens ${clock(t.opens_at)}`, `#/test/${t.id}`, null, lookedAt(id, "tests", [t.id], t.title))),
    ...f.syllabus.map((d) => line(`Syllabus: Class ${d.grade} ${d.subject}`, `Changed by ${d.author_name}, ${when(d.since)}`, syllabus(d), null, lookedAt(id, "syllabus", [`${d.grade}/${d.subject}`], `Class ${d.grade} ${d.subject}`))),
    ...f.questions.map((x) => line(`${count(x.questions, "question")}, Class ${x.grade} ${x.subject}`, `By ${x.author_name}`, questions(x, { show: "approved", fresh: "1" }), null, lookedAt(id, "questions", x.ids, `${count(x.questions, "question")}, Class ${x.grade} ${x.subject}`))),
    ...f.marks.map((m) => line(`Marks: ${m.title}, ${m.section} ${m.subject}`, `By ${m.author_name}, ${when(m.since)}`, `#/sheet/${m.exam_id}/${m.section_id}`, null, lookedAt(id, "marks", [`${m.exam_id}/${m.section_id}`], `${m.title}, ${m.section} ${m.subject}`))),
  ];
  page("Review", a.needed.length ? `Waits for your approval: ${a.needed.map((k) => WORK[k].toLowerCase()).join(", ")}. Teachers publish everything else themselves.` : "Teachers publish everything themselves. You see it here.", button("What needs approval", () => approvalsDialog(id, a.needed)), tabs(id, "Review"),
    waiting, h("section.card", h("h2", "New from your teachers"), fresh.length ? [h("p.mute", "Already in use. Open it to check it, or to send it back with a reason."), h("div", fresh)] : empty(waiting.length ? "Nothing else is new." : "You have seen everything, and nothing waits for you.")));
};

/** What a teacher has to do next: [title, detail, button, address] */
const openWork = (w) => [
  w.syllabus.returned > 0 && [`${count(w.syllabus.returned, "syllabus was", "syllabuses were")} sent back`, "Read the reason, correct it and send it again.", "Syllabus", "/syllabus"],
  w.tests.returned > 0 && [`${count(w.tests.returned, "test was", "tests were")} sent back`, "Read the reason, correct it and send it again.", "Tests", "/tests"],
  w.questions.returned > 0 && [`${count(w.questions.returned, "question was", "questions were")} sent back`, "Read the reason, correct it and send it again.", "Questions", "/questions?show=draft"],
  w.classes.some((c) => !c.chapters) && ["A syllabus is missing", [...new Set(w.classes.filter((c) => !c.chapters).map((c) => `Class ${c.grade} ${c.subject}`))].join(", "), "Syllabus", "/syllabus"],
  w.late > 0 && [`${count(w.late, "chapter is", "chapters are")} late`, w.classes.filter((c) => c.late).map((c) => `${c.grade} ${c.section} ${c.subject}: ${c.late}`).join(", "), "Syllabus", "/syllabus"],
  w.homework.unchecked > 0 && [`${count(w.homework.unchecked, "homework", "homeworks")} to check`, "It counts for the class rank only after you check it.", "Homework", "/homework"],
  w.tests.unreleased > 0 && [`${count(w.tests.unreleased, "finished test", "finished tests")} without marks shown`, "Show the marks to the students.", "Tests", "/tests"],
].filter(Boolean);
const classRows = (w) => (w.classes.length ? table([["Class"], ["Subject"], ["Chapters finished"], ["Practice", "right"], ["Results", "right"]], w.classes.map((c) => ({ cells: [`${c.grade} ${c.section}`, c.subject, syllabusText(c), trend(c.practice), trend(c.results)] }))) : empty("Teaches nothing yet."));

const teachersPage = async (id, query) => {
  const list = await api("GET", `/schools/${id}/teachers`), home = `${inSchool(id)}/teachers`;
  const one = query.get("id") && list.find((w) => w.id === query.get("id"));
  if (one) {
    const jobs = openWork(one);
    return page(one.name, `Last sign-in: ${one.last_sign_in ? day(one.last_sign_in).toLowerCase() : "not yet"}`, h("a.btn", { href: home }, "All teachers"), tabs(id, "Teachers"),
      h("div.grid", tile("Questions", one.questions.approved, `in use, ${one.questions.sent} waiting`), tile("Tests this year", one.tests.approved, `published, ${one.tests.sent} waiting`), tile("Homework", one.homework.set, "set in four weeks")),
      h("section.card", h("h2", "Classes"), classRows(one), h("p.mute.under", TREND_NOTE)),
      h("section.card", h("h2", "Still open for this teacher"), jobs.length ? jobs.map(([a, b]) => h("div.row", h("div", h("b", a), h("div.mute", b)))) : empty("Nothing is open.")));
  }
  page("Teachers", "What each teacher has done, and how their classes grow.", h("a.btn", { href: `${inSchool(id)}/people?role=teacher` }, "Accounts and classes"), tabs(id, "Teachers"),
    h("section.card", list.length ? [table([["Name"], ["Chapters finished"], ["Questions", "right"], ["Tests", "right"], ["Homework", "right"], ["Practice", "right"], ["Results", "right"], ["Actions", "right"]], list.map((w) => ({ cells: [w.name, w.classes.length ? syllabusText(w) : h("span.warn", "No classes"),
      w.questions.approved, w.tests.approved, w.homework.set, trend(w.practice), trend(w.results), h("div.actions", h("a.btn.small", { href: `${home}?id=${w.id}`, "aria-label": `Open ${w.name}` }, "Open"))] }))),
    h("p.mute.under", `Questions: in use. Tests: published this year. Homework: set in the last four weeks. ${TREND_NOTE} Classes start at different levels, so look at the change and talk to the teacher before you judge.`)] : empty("No teachers yet.")));
};

// ── Question bank ────────────────────────────────────────────────────────────
// Without a school (`id` is null) these are the owner's shared questions and chapters
const bankPath = (id) => (id ? base(id) : "/shared");
const bankHome = (id, name) => (id ? homeOf(id, name) : `#/${name}`);
const placeOf = (h) => `Class ${h.grade} ${h.subject}: ${h.name}`;
const LISTS = { sent: "Waiting for approval", draft: "Not in use yet", approved: "In use", off: "Out of use" };

const questionDialog = (id, chapters, x, chapterId, save) => {
  const q = questionForm(x, { path: `${bankPath(id)}/picture`, needsWhy: true });
  formDialog(x ? "Edit the question" : "New question", x ? "Save" : "Add", (data) => save({ ...q.read(), chapter_id: data.chapter_id }),
    field("Chapter", "chapter_id", { options: [["", x?.topic ? "Not in a chapter yet" : "Choose…"], ...chapters.map((c) => [c.id, placeOf(c)])], value: x ? x.chapter_id ?? "" : chapterId }), q.el).classList.add("wide");
};

const questionsPage = async (id, query) => {
  if (query.get("import")) return importQuestionsPage(id);
  const teacher = me.role === "teacher", shared = !id || query.get("bank") === "shared", home = bankHome(id, "questions");
  const path = `${bankPath(id)}/questions`;
  const load = (show) => api("GET", `${path}?${new URLSearchParams({ ...Object.fromEntries(query), show })}`);
  const [chapters, first] = await Promise.all([api("GET", `${bankPath(id)}/chapters`), load(query.get("show") || (shared ? "approved" : teacher ? "draft" : "sent"))]);
  const data = query.get("show") || first.list.length ? first : await load("approved"); // nothing is waiting: show what is in use
  const { show, list, counts, more, direct } = data, fresh = query.get("fresh") === "1";
  const go = (changes) => { const next = new URLSearchParams(query); next.delete("skip"); for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k); location.hash = `${home.slice(1)}?${next}`; };
  const pick = (label, name, options) => field(label, name, { options, value: name === "show" ? show : query.get(name) || "", onchange: (e) => go({ [name]: e.target.value, ...(name === "bank" && { show: "", chapter: "" }), ...(["grade", "subject"].includes(name) && { chapter: "" }) }) });
  const grade = query.get("grade") || "", subject = query.get("subject") || "";
  const subjects = [...new Set([...chapters.map((c) => c.subject), ...list.map((x) => x.subject), ...(subject ? [subject] : [])])].sort();

  const write = (chapterId) => chapters.length ? questionDialog(id, chapters, null, chapterId, async (body) => {
    await api("POST", path, body);
    return async () => {
      await route();
      say(direct ? "Added. It is in use now" : "Added. Send it for approval when you are ready");
      write(body.chapter_id); // most people write more than one
    };
  }) : say(teacher ? "There are no chapters for your classes yet. Add them under Syllabus first." : "Add chapters first, so that each question has its place.");
  const edit = (x) => questionDialog(id, chapters, x, null, async (body) => { await api("PATCH", `/questions/${x.id}`, body); return async () => { await route(); say("Saved"); }; });
  const mayChange = (x) => !id || (!shared && (!teacher || show === "draft" || (direct && x.mine && show !== "sent")));
  const mayChoose = (x) => !id || (!shared && (teacher ? ["draft", "sent"].includes(show) || (direct && x.mine) : show !== "draft")), some = list.some(mayChoose);

  const items = h("div", { onchange: () => draw() }, list.map((x) => h("article.item", h("div.split", h("b", mayChoose(x) ? h("label.check.pick", h("input", { type: "checkbox", value: String(x.id) }), h("span.asked", x.text)) : h("span.asked", x.text)), mayChange(x) ? button("Edit", () => edit(x), ".small") : teacher && !shared && show === "approved" && x.mine && button("Correct", () => confirmDialog("Correct this question?", "Students don't get it until you send it again and your school approves it.", "Take out and correct", async () => { await api("POST", "/questions/move", { step: "rework", ids: [x.id] }); go({ show: "draft" }); }), ".small")),
    h("p.mute", `${typeName(x)}. Class ${x.grade} ${x.subject}, ${x.chapter || `${x.topic} (not in a chapter yet)`}. ${x.author_name ? `By ${x.author_name}` : "Came with the platform"}`, !teacher && !x.checked && show === "approved" && h("b.good", ". New")), x.picture && picture(x.picture, "Picture of the question"), x.state === "returned" && h("p.warn", `Sent back by ${x.decided_by}: ${x.reason}`), answerView(x), x.explanation && h("p.soft", x.explanation))));
  const boxes = () => [...items.querySelectorAll("[type=checkbox]")], ids = () => boxes().filter((b) => b.checked).map((b) => Number(b.value));
  const step = (name, done, more = {}) => async () => { const { changed } = await api("POST", "/questions/move", { step: name, ids: ids(), ...more }); return async () => { await route(); say(`${count(changed, "question")} ${done}`); }; };
  const chapterStep = async () => formDialog("Put into a chapter", "Put into the chapter", async (d) => { const { changed } = await api("POST", "/questions/tag", { ids: ids(), chapter_id: d.chapter_id }); return async () => { await route(); say(`${count(changed, "question")} changed`); }; },
    h("p.soft", shared ? "Students of exactly this class get these questions." : `${count(ids().length, "question")} chosen.`), field("Chapter", "chapter_id", { options: chapters.map((c) => [c.id, placeOf(c)]), value: query.get("chapter") }));
  const sendBack = () => press("Send back", async () => { formDialog("Send back?", "Send back", (d) => step("return", "sent back", { reason: d.reason })(), h("p.soft", show === "approved" ? "They are out of use until the teachers have corrected them. Tests that have them already keep their copy." : "The teachers can correct them and send them again."), field("Reason", "reason", { maxlength: "300" })); });
  const seen = () => press(LOOKS_GOOD, async () => { await api("POST", `/schools/${id}/checked`, { kind: "questions", ids: ids().map(String), name: count(ids().length, "question") }); return route; }, ".main");
  const actions = !some ? [] : {
    sent: teacher ? [press("Take back", step("take_back", "taken back"))] : [sendBack(), press("Approve", step("approve", "approved"), ".main")],
    draft: [button("Remove", () => confirmDialog("Remove these questions?", `${count(ids().length, "question")} will be gone.`, "Remove", () => step("remove", "removed")()), ".danger"), button("Chapter", chapterStep), direct ? press("Put into use", step("send", "in use"), ".main") : press("Send for approval", step("send", "sent"), ".main")],
    approved: [press("Take out of use", step("off", "out of use")), !teacher && button("Put into a chapter", chapterStep), id && !teacher && sendBack(), id && !teacher && list.some((x) => !x.checked) && seen()].filter(Boolean),
    off: [press("Put back into use", step("on", "in use again"), ".main")],
  }[show];
  const sum = h("p.soft", { role: "status" });
  const all = button("Choose all", () => { const on = ids().length < boxes().length; boxes().forEach((b) => (b.checked = on)); draw(); }, ".small");
  const draw = () => { const n = ids().length; sum.textContent = n ? `${count(n, "question")} chosen` : "Choose questions first."; actions.forEach((b) => (b.disabled = !n)); all.textContent = n && n === boxes().length ? "Choose none" : "Choose all"; };
  draw();
  const skip = Number(query.get("skip")) || 0;
  page("Questions", !id ? "All schools share these. Students get them in practice." : teacher ? (direct ? "Students get your questions in practice, and you can put them into tests." : "Students and tests get your questions after the school approves them.") : "What students get in practice, and teachers can put into tests.",
    [h("a.btn", { href: `${home}?import=1` }, "Import from file"), button("Write a question", () => write(query.get("chapter")), ".main")], id && !teacher && tabs(id, "Questions"),
    h("section.card", h("div.filters", !shared && pick("Show", "show", Object.entries(LISTS).filter(([k]) => !teacher || (direct ? k === "approved" || k === show || counts[k] : k !== "off")).map(([k, name]) => [k, `${name} (${counts[k]})`])), !id && pick("Show", "show", ["approved", "off"].map((k) => [k, `${LISTS[k]} (${counts[k]})`])),
      id && pick("From", "bank", [["", me.role === "owner" ? "This school" : "Our school"], ["shared", "Shared by all schools"]]), pick("Class", "grade", [["", "All classes"], ...Array.from({ length: 12 }, (_, i) => [i + 1, `Class ${i + 1}`])]), pick("Subject", "subject", [["", "All subjects"], ...subjects.map((s) => [s, s])]),
      pick("Chapter", "chapter", [["", "All chapters"], ...(shared ? [["none", "Not in a chapter yet"]] : []), ...chapters.filter((c) => (!grade || String(c.grade) === grade) && (!subject || c.subject === subject) && (!shared || c.shared)).map((c) => [c.id, placeOf(c)])]),
      field("Search", "search", { type: "search", value: query.get("search"), placeholder: "Words, then Enter", onchange: (e) => go({ search: e.target.value.trim() }) })),
    fresh && h("p.note-line", "Only questions that nobody has looked at yet. ", h("a", { href: `${home}?${new URLSearchParams([...query].filter(([k]) => k !== "fresh"))}` }, "Show all in use")),
    list.length ? [h("div.split", h("p.soft", `${skip + 1} to ${skip + list.length} of ${counts[show].toLocaleString("en-IN")}`), some && all), items, h("div.actions", skip > 0 && button("Earlier ones", () => go({ skip: skip > 100 ? String(skip - 100) : "" })), more && button("Next ones", () => go({ skip: String(skip + 100) }))), some && h("div.save", sum, h("div.actions", actions))]
      : empty(fresh ? "You have looked at all of them." : query.get("search") || grade || subject || query.get("chapter") ? "No question matches." : { sent: "Nothing is waiting for approval.", draft: "Nothing here. All your questions are in use or on their way.", approved: shared ? "No shared questions." : "The school has no questions of its own yet.", off: "Nothing is out of use." }[show])));
};

const QUESTION_SAMPLE = ["Type,Class,Subject,Chapter,Question,Option A,Option B,Option C,Option D,Answer,Explanation", 'choice,8,Maths,Linear equations,"If x + 5 = 12, what is x?",5,7,12,17,B,Take 5 away from both sides.',
  'several,8,Maths,Linear equations,Which are linear equations?,x + 1 = 3,x² = 4,2x = 10,x³ = 8,"A, C",In a linear equation x has no higher power.', "number,8,Maths,Linear equations,Solve 2x = 7.,,,,,3.5,Divide both sides by 2.",
  "short,8,Maths,Linear equations,What is the letter in an equation called?,,,,,variable|unknown,Its value is not known at first.", "paragraph,8,Maths,Linear equations,Explain how you check a solution.,,,,,Put the value into the equation.,", "picture,8,Maths,Linear equations,Draw x = 3 on a number line.,,,,,,", ""].join("\r\n");
const importQuestionsPage = async (id) => {
  const teacher = me.role === "teacher", path = `${bankPath(id)}/questions/import`, home = bankHome(id, "questions");
  const result = h("div.stack", { "aria-live": "polite" });
  const look = form("Check the file", async ({ file }) => {
    result.replaceChildren();
    const csv = await readFile(file, 700_000, "This file is too large. Import at most 500 questions at a time.");
    const { rows, new_chapters } = await api("POST", path, { csv, check: true }).catch((err) => { throw Object.assign(err, { field: err.field === "csv" ? "file" : err.field }); });
    const wrong = rows.filter((x) => x.problem), good = rows.filter((x) => !x.problem && !x.skip);
    const add = press(`Add ${count(good.length, "question")}`, async () => {
      const { added, waits } = await api("POST", path, { csv });
      return () => { location.hash = `${home.slice(1)}?show=${waits ? "sent" : "approved"}`; say(`${count(added, "question")} ${waits ? "sent for approval" : "added"}`); };
    }, ".main");
    result.replaceChildren(h("section.card.stack", h("h2", wrong.length ? `${count(wrong.length, "line")} to correct` : good.length ? `Ready to add ${count(good.length, "question")}` : "Nothing new in this file"),
      h("p.soft", wrong.length ? "Correct these lines in your file and choose it again. Nothing has been added." : "Look at the right answers before you add them."),
      !wrong.length && new_chapters.length > 0 && h("p", h("b", "New chapters: "), `${new_chapters.join("; ")}. If one is a typing mistake, correct the file first.`),
      table([["Question"], ["Line"], ["Chapter"], ["Right answer"], ["Check"]], [...wrong, ...rows.filter((x) => !x.problem)].slice(0, 200).map((x) => ({ cells: [x.text || "-", x.line, x.place || "-", x.answer || "-", x.problem ? h("span.bad", x.problem) : x.warning ? h("span.warn", x.warning) : h("span.good", "Good")] }))),
      rows.length > 200 && h("p.mute", `Showing 200 of ${rows.length} lines.`), !wrong.length && good.length > 0 && h("div.actions", add)));
    result.scrollIntoView({ behavior: "smooth" });
  }, field("CSV file", "file", { type: "file", accept: ".csv,text/csv,.txt" }));
  page("Import questions", "From Excel or Google Sheets, saved as CSV.", h("a.btn", { href: home }, "Back to questions"), id && !teacher && tabs(id, "Questions"),
    h("section.card.stack", h("h2", "Choose your file"), h("p.soft", "The first line needs the headings Class, Subject, Chapter, Question, Option A, Option B, Option C, Option D, Answer and Explanation. The answer is A, B, C or D. Up to 500 questions in one file."),
      h("p.soft", "A column Type is needed only for other kinds: several (answer A, C), number, short (right answers with | between them), paragraph and picture. The sample file has one of each."),
      h("p.soft", teacher ? "Write the chapters as they are named in the syllabus." : "Chapters that don't exist yet are added."), h("div", button("Download a sample file", () => download("questions-sample.csv", QUESTION_SAMPLE))), look), result);
};

// ── Syllabus ─────────────────────────────────────────────────────────────────
const addChapters = async (id, grade, subject) => {
  const { sections, subjects } = id ? await testChoices(id) : { sections: null, subjects: SUBJECTS };
  const grades = sections ? [...new Set(sections.map((s) => s.label.split(" ")[0]))] : Array.from({ length: 12 }, (_, i) => i + 1);
  if (!grades.length) return say("Add your classes first.");
  formDialog("Add chapters", "Add", async (data) => {
    const { added } = await api("POST", id ? `/schools/${id}/chapters` : "/shared/chapters", data);
    const to = `${bankHome(id, id ? "syllabus" : "chapters").slice(1)}?${new URLSearchParams({ grade: data.grade, subject: data.subject })}`;
    if (location.hash === `#${to}`) await route(); else location.hash = to;
    say(`${count(added, "chapter")} added`);
  }, h("div.pair", field("Class", "grade", { options: grades.map((g) => [g, `Class ${g}`]), value: grade || 8 }), field("Subject", "subject", { options: subjects.map((s) => [s, s]), value: subject })),
  field("Chapters", "names", { rows: "8", hint: "One chapter in each line, in the order you teach them. You can paste the list from the textbook." }));
};
const editChapter = (c) => {
  const act = (work, done) => async () => { try { await work(); box.close(); await route(); if (done) say(done); } catch (err) { say(err.message); } };
  const box = dialog(c.name, h("div.stack", button("Name and topics", () => { box.close(); formDialog("Name and topics", "Save", async (d) => { await api("PATCH", `/chapters/${c.id}`, d); await route(); say("Saved"); }, field("Chapter", "name", { value: c.name, maxlength: "120" }), field("Topics", "topics", { rows: "5", value: c.topics.join("\n"), hint: "One topic in each line." })); }),
    button("Move up", act(() => api("PATCH", `/chapters/${c.id}`, { move: "up" }))), button("Move down", act(() => api("PATCH", `/chapters/${c.id}`, { move: "down" }))),
    button("Remove", act(() => api("DELETE", `/chapters/${c.id}`), "Chapter removed"), ".danger"), button("Close", () => box.close())));
};
/** The teachers of a class and subject prepare its syllabus: chapters in order, topics, dates. */
const editSyllabusPage = async (id, grade, subject) => {
  const here = `#/syllabus?${new URLSearchParams({ grade, subject })}`;
  const { chapters, draft, direct } = await api("GET", `/my/syllabus?${new URLSearchParams({ grade, subject })}`);
  if (draft?.state === "sent") return void (location.hash = here.slice(1));
  const live = new Map(chapters.map((c) => [c.id, c]));
  const items = draft ? draft.items : chapters.map(({ id: n, name, topics, due, left_out }) => ({ id: n, name, topics, due, left_out, removed: false }));
  const box = h("div");
  const read = () => items.forEach((x, i) => {
    const get = (name) => box.children[i].querySelector(`[name=${name}]`);
    if (x.removed) return;
    if (get("name")) { x.name = get("name").value; x.topics = get("topics").value.split("\n").filter((t) => t.trim()); }
    x.due = get("due").value || null;
    x.left_out = get("left_out").checked;
  });
  const shared = (x) => Boolean(live.get(x.id)?.shared);
  const change = (work) => () => { read(); work(); draw(); };
  const draw = () => box.replaceChildren(...items.map((x, i) => {
    const swap = (to) => change(() => { [items[i], items[to]] = [items[to], items[i]]; });
    const named = (text, onclick, disabled, kind = "") => h(`button.btn.small${kind}`, { type: "button", "aria-label": `${text}: ${x.name || "new chapter"}`, disabled, onclick }, text);
    if (x.removed) return h("article.item", h("div.split", h("s", x.name), named("Keep it", change(() => { x.removed = false; }))));
    return h("article.item", h("div.split", h("b", `Chapter ${i + 1}`), h("div.actions", !shared(x) && [named("Up", swap(i - 1), i === 0 || shared(items[i - 1])), named("Down", swap(i + 1), i === items.length - 1),
      named("Remove", change(() => { if (x.id === null) items.splice(i, 1); else x.removed = true; }), false, ".danger")])),
    shared(x) ? h("div", h("p", h("b", x.name)), h("p.mute", `Shared by all schools, so only its date can change.${x.topics.length ? ` Topics: ${x.topics.join(", ")}` : ""}`))
      : h("div.pair", field("Name", "name", { value: x.name, maxlength: "120" }), field("Topics, one in each line", "topics", { rows: "3", value: x.topics.join("\n") })),
    h("div.plan", field("Finish by", "due", { type: "date", value: x.due }), h("label.check", h("input", { type: "checkbox", name: "left_out", checked: x.left_out }), h("span", "Leave out this year"))));
  }));
  const add = () => { read(); formDialog("Add chapters", "Add", async ({ names }) => {
    const list = names.split("\n").map((n) => n.trim()).filter(Boolean);
    if (!list.length) throw Object.assign(new Error("Write at least one chapter."), { field: "names" });
    items.push(...list.map((name) => ({ id: null, name, topics: [], due: null, left_out: false, removed: false })));
    draw();
  }, field("Chapters", "names", { rows: "8", hint: "One chapter in each line. You can paste the list from the textbook. Add topics and dates after that." })); };
  const save = (step) => async () => {
    read();
    await api("PUT", "/my/syllabus", { grade: Number(grade), subject, items });
    if (step) await api("POST", "/my/syllabus/step", { grade: Number(grade), subject, step });
    return () => { location.hash = here.slice(1); say({ send: "Sent to your school for approval", publish: "The new syllabus is in use" }[step] || "Saved for later. Nothing has changed for the students"); };
  };
  draw();
  page(`Prepare Class ${grade} ${subject}`, direct ? "Students see it as soon as you put it into use." : "Your school approves it first. Until then the present syllabus stays.", [h("a.btn", { href: here }, "Back"), button("Add chapters", add)],
    draft?.state === "returned" && h("section.card", h("p.warn", `Sent back by ${draft.decided_by}: ${draft.reason}`)),
    h("section.card", !items.length && empty("Add the chapters of the textbook first."), box, h("div.save", h("p.soft", "Everyone who teaches this class and subject works on the same plan."), h("div.actions", press("Save for later", save()), direct ? press("Put into use", save("publish"), ".main") : press("Send for approval", save("send"), ".main")))));
};
/** What a proposal would change, in words. */
const proposed = (chapters, items, gone = "It goes only if it has no questions and no section has finished it.") => {
  const live = new Map(chapters.map((c) => [c.id, c])), date = (d) => (d ? onDay(d) : "no date");
  const order = (list) => list.join();
  const lines = items.flatMap((x) => {
    const old = live.get(x.id), topics = x.topics.length ? `Topics: ${x.topics.join(", ")}` : "No topics";
    if (!old) return [["New", x.name, `${x.left_out ? "Left out this year" : `Finish by: ${date(x.due)}`}. ${topics}`]];
    if (x.removed) return [["Removed", x.name, gone]];
    const what = [old.name !== x.name && `Name, before: ${old.name}`, old.due !== x.due && `Finish by: ${date(x.due)}, before: ${date(old.due)}`, old.left_out !== x.left_out && (x.left_out ? "Left out this year. Students get no questions from it" : "Taught again this year"), order(old.topics) !== order(x.topics) && topics].filter(Boolean);
    return what.length ? [["Changed", x.name, what.join(". ")]] : [];
  });
  const kept = items.filter((x) => live.has(x.id) && !x.removed).map((x) => x.id);
  if (order(kept) !== order(chapters.map((c) => c.id).filter((n) => kept.includes(n)))) lines.push(["Order", "The chapters are in a new order", items.filter((x) => !x.removed).map((x) => x.name).join(", ")]);
  return lines;
};
/** What a teacher has changed since the school last looked. */
const changedCard = (id, grade, subject, chapters, { author_name, changed_at, earlier }) => {
  const ids = new Set(chapters.map((c) => c.id)), items = [...chapters, ...earlier.filter((c) => !ids.has(c.id)).map((c) => ({ ...c, removed: true }))];
  return h("section.card", h("div.split", h("div", h("h2", "Changed by a teacher"), h("p.mute", `${author_name}, ${when(changed_at)}. Already in use. You can change it yourself, or talk to the teacher.`)), lookedAt(id, "syllabus", [`${grade}/${subject}`], `Class ${grade} ${subject}`)),
    proposed(earlier, items, "It had no questions, and no section had finished it.").map(([kind, name, detail]) => h("div.row", h("div", h("b", name), h("div.mute", detail)), h("span.pill", kind))));
};
const proposalCard = (id, grade, subject, chapters, draft, direct) => {
  const teacher = me.role === "teacher", place = { grade: Number(grade), subject };
  const step = async (name, done, more) => { await api("POST", `${base(id)}/syllabus/step`, { ...place, step: name, ...more }); return async () => { await route(); say(done); }; };
  if (!teacher && draft.state !== "sent") return h("section.card", h("p.soft", `${draft.author_name} is preparing changes to this syllabus.`));
  return h("section.card", h("div.split", h("h2", { sent: "Waiting for approval", returned: "Sent back", draft: direct ? "Not in use yet" : "Not sent yet" }[draft.state]), h("span.mute", `By ${draft.author_name}`)),
    draft.state === "returned" && h("p.warn", `${draft.decided_by}: ${draft.reason}`),
    proposed(chapters, draft.items).map(([kind, name, detail]) => h("div.row", h("div", h("b", name), h("div.mute", detail)), h("span.pill", kind))),
    h("div.actions.end.under", teacher ? (draft.state === "sent" ? press("Take back", () => step("take_back", "Taken back")) : [button("Discard", () => confirmDialog("Discard these changes?", "The present syllabus stays as it is.", "Discard", () => step("discard", "Discarded")), ".danger"), direct ? press("Put into use", () => step("publish", "The new syllabus is in use"), ".main") : press("Send for approval", () => step("send", "Sent to your school for approval"), ".main")])
      : [button("Send back", () => formDialog("Send back?", "Send back", ({ reason }) => step("return", "Sent back", { reason, changed_at: draft.changed_at }), field("Reason", "reason", { maxlength: "300", hint: "The teacher reads this." }))), press("Approve", () => step("approve", "The new syllabus is in use", { changed_at: draft.changed_at }), ".main")]));
};
const syllabusPage = async (id, query) => {
  const teacher = me.role === "teacher", home = homeOf(id, "syllabus"), grade = query.get("grade"), subject = query.get("subject");
  if (teacher && grade && subject && query.get("edit")) return editSyllabusPage(id, grade, subject);
  if (!grade || !subject) {
    const list = await api("GET", `${base(id)}/syllabus`);
    return page("Syllabus", teacher ? "Prepare the chapters of your subjects, and tick them off as you finish them." : "Teachers prepare the chapters of their subjects. You can change everything too.", !teacher && button("Add chapters", () => addChapters(id), ".main"), !teacher && tabs(id, "Syllabus"),
      list.length ? [...new Set(list.map((g) => g.grade))].map((n) => h("section.card", h("h2", `Class ${n}`), list.filter((g) => g.grade === n).map((g) => h("div.row.course", h("div", h("b", g.subject), h("div.mute", count(g.chapters, "chapter")), g.draft === "sent" ? h("div.warn", "Waiting for approval") : g.draft && teacher && h("div.warn", g.draft === "returned" ? "Sent back" : "Changes not in use yet")),
        h("div.bars", !g.chapters ? h("p.mute", "No chapters yet.") : g.sections.length ? g.sections.map((s) => h("div.bar.wide", h("span", `${n} ${s.name}`), h("progress", { max: g.chapters, value: s.done, "aria-hidden": "true" }), h("span", h("b", `${s.done} of ${g.chapters}`), s.late > 0 && h("span.warn", ` ${s.late} late`)))) : h("p.mute", "No students in this class.")),
        h("a.btn", { href: `${home}?${new URLSearchParams({ grade: n, subject: g.subject })}`, "aria-label": `Open Class ${n} ${g.subject}` }, "Open")))))
        : h("section.card", h("h2", "No chapters yet"), empty(teacher ? "Your school admin chooses which classes and subjects you teach." : "Paste the chapter list of a textbook to start.")));
  }
  const { sections, chapters, draft, fresh, direct } = await api("GET", `${base(id)}/syllabus?${new URLSearchParams({ grade, subject })}`);
  const taught = chapters.filter((c) => !c.left_out), out = chapters.filter((c) => c.left_out);
  const mark = (c, s, done) => {
    const send = async (on, text) => { await api("PUT", `/sections/${s.id}/chapters/${c.id}`, { day: on }); await route(); say(text); };
    formDialog(`${c.name}, ${s.grade} ${s.name}`, done ? "Save" : "Finished", (d) => send(d.day, "Saved"), field("Finished on", "day", { type: "date", value: done?.day || todayText(), max: todayText() }),
      done && h("div", h("p.mute", `Ticked off by ${done.marked_by}.`), button("Not finished yet", async (e) => { const box = e.target.closest("dialog"); try { await send(null, "Taken back"); box.close(); } catch (err) { say(err.message); } }, ".small")));
  };
  const dates = () => formDialog(`Plan for Class ${grade} ${subject}`, "Save", async (d) => { await api("PUT", `/schools/${id}/syllabus`, { grade, subject, items: chapters.map((c) => ({ id: c.id, due: d[`due_${c.id}`] || null, left_out: d[`out_${c.id}`] === "on" })) }); await route(); say("The plan is saved"); },
    h("p.soft", "When should every section have finished? Students get no questions from a chapter you leave out."), chapters.map((c) => h("div.plan", field(c.name, `due_${c.id}`, { type: "date", value: c.due }), h("label.check", h("input", { type: "checkbox", name: `out_${c.id}`, checked: c.left_out }), h("span", "Leave out")))));
  const own = (c) => !teacher && !c.shared && h("button.btn.small", { type: "button", "aria-label": `Edit ${c.name}`, onclick: () => editChapter(c) }, "Edit");
  page(`Class ${grade} ${subject}`, teacher ? "Tick off a chapter when your section has finished it." : "Teachers prepare this and tick off chapters. You can do both too.", [h("a.btn", { href: home }, "All subjects"), teacher && draft?.state !== "sent" && h("a.btn.main", { href: `${home}?${new URLSearchParams({ grade, subject, edit: 1 })}` }, chapters.length || draft ? "Change the syllabus" : "Prepare the syllabus"), !teacher && chapters.length > 0 && button("Set dates", dates), !teacher && button("Add chapters", () => addChapters(id, grade, subject), ".main")], !teacher && tabs(id, "Syllabus"), draft && proposalCard(id, grade, subject, chapters, draft, direct), fresh && changedCard(id, grade, subject, chapters, fresh),
    h("section.card", draft && h("h2", "Present syllabus"), taught.length ? taught.map((c, i) => h("div.row", h("div", h("b", `${i + 1}. ${c.name}`), h("div.mute", [c.due ? `Finish by ${onDay(c.due)}` : "No date", count(c.questions, "question"), ...(c.shared && !teacher ? ["Shared by all schools"] : [])].join(". ")), c.topics.length > 0 && h("div.mute", `Topics: ${c.topics.join(", ")}`)),
      h("div.actions.middle", sections.map((s) => { const done = c.done.find((d) => d.section_id === s.id); return h(`button.btn.small.tick${done ? ".done" : c.past ? ".late" : ""}`, { type: "button", onclick: () => mark(c, s, done) }, done && icon("check"), `${s.grade} ${s.name}: ${done ? new Date(`${done.day}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : c.past ? "late" : "not yet"}`); }), own(c)))) : empty("No chapters yet.")),
    out.length > 0 && h("section.card", h("h2", "Left out"), out.map((c) => h("div.row", h("b", c.name), own(c)))));
};
/** The owner's chapters for all schools. */
const chaptersPage = async (_id, query) => {
  const list = await api("GET", "/shared/chapters");
  const groups = [...new Set(list.map((c) => `${c.grade}/${c.subject}`))];
  page("Chapters", "All schools share these. A school can leave some out and add its own.", button("Add chapters", () => addChapters(null, query.get("grade"), query.get("subject")), ".main"),
    groups.length ? groups.map((g) => { const [grade, subject] = g.split("/"); return h("section.card", h("div.split", h("h2", `Class ${grade} ${subject}`), button("Add", () => addChapters(null, grade, subject), ".small")), list.filter((c) => `${c.grade}/${c.subject}` === g).map((c, i) => h("div.row", h("div", h("b", `${i + 1}. ${c.name}`), h("div.mute", count(c.questions, "question"))),
      h("div.actions", h("a.btn.small", { href: `#/questions?chapter=${c.id}`, "aria-label": `Questions of ${c.name}` }, "Questions"), h("button.btn.small", { type: "button", "aria-label": `Edit ${c.name}`, onclick: () => editChapter(c) }, "Edit"))))); })
      : h("section.card", h("h2", "No chapters yet"), empty("Add the chapters of a class, then put the shared questions into them.")));
};

// ── Class rank ───────────────────────────────────────────────────────────────
const PARTS = { attendance: "Attendance", homework: "Homework", tests: "Class tests", half: "Half-yearly exam", annual: "Annual exam", practice: "Daily practice" };
const percent = (n) => (n === null ? "-" : `${Math.round(n)}%`);
const one = (n) => (Math.round(n * 10) / 10).toLocaleString("en-IN", { minimumFractionDigits: 1 });
const nth = (n) => n + (n % 100 > 10 && n % 100 < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
const usedWeight = (parts, weights) => Object.keys(PARTS).reduce((sum, k) => sum + (parts[k] === null ? 0 : weights[k]), 0);
const howCounted = (weights, held) => {
  const off = Object.keys(PARTS).filter((k) => weights[k] && !held(k));
  return h("details", h("summary", "How the score is counted"), h("div.stack", h("ul.plain", Object.keys(PARTS).filter((k) => weights[k]).map((k) => h("li", `${PARTS[k]}: ${weights[k]}%`))),
    off.length > 0 && h("p.soft", `Nothing yet for: ${off.map((k) => PARTS[k].toLowerCase()).join(", ")}. The other parts count for more until then.`),
    h("p.soft", "A missed test or exam is 0. Tests and exams count when every section had them and the marks are out. Daily practice is full with five questions on five days a week, over the last 28 days. Equal scores share a place.")));
};
/** Two people side by side. `left` may be the class average. */
const compare = (left, right, weights, names) => {
  const total = usedWeight(left.parts, weights) || 1;
  const rows = Object.keys(PARTS).filter((k) => weights[k] && (left.parts[k] !== null || right.parts[k] !== null)).map((k) => ({ k, mine: left.parts[k], theirs: right.parts[k], gap: (right.parts[k] ?? 0) - (left.parts[k] ?? 0) }));
  const behind = rows.filter((r) => r.gap >= 0.5 && r.mine !== null && r.theirs !== null).map((r) => ({ ...r, points: weights[r.k] * r.gap / total })).sort((a, b) => b.points - a.points).slice(0, 3);
  const bar = (who, n) => h("div.bar", h("span", who), h("progress", { max: 100, value: n ?? 0, "aria-hidden": "true" }), h("b", percent(n)));
  return h("div.stack", h("div.versus", [[names[0], left.score], [names[1], right.score]].map(([name, score]) => h("div", h("div.mute", name), h("div.big", score === null ? "-" : one(score)))), h("div", h("div.mute", "Difference"), h("div.big", left.score === null || right.score === null ? "-" : one(Math.abs(right.score - left.score))))),
    rows.map((r) => h("div.part", h("div.part-head", h("b", PARTS[r.k]), h("span.mute", `${weights[r.k]}% of the score`)), bar(names[0], r.mine), bar(names[1], r.theirs))),
    behind.length > 0 && h("div", h("h3", "Where the gap is biggest"), behind.map((r) => h("div.row", h("span", PARTS[r.k]), h("b", `${one(r.points)} points`)))));
};
const myRankPage = async () => {
  const r = await api("GET", "/my/rank");
  if (!r) return page("Class rank", null, null, h("section.card", h("h2", "No class yet"), empty("Your school has not put you in a section yet.")));
  const { me: mine, top, weights } = r;
  const panel = h("section.card.compare", { "aria-live": "polite" });
  const rows = [];
  const choose = (them) => {
    rows.forEach(([x, el]) => el.setAttribute("aria-pressed", String(x === them)));
    panel.replaceChildren(h("h2", { tabindex: "-1" }, `You and ${them.name}`), compare(mine, them, weights, ["You", them.name.split(" ")[0]]));
    if (panel.getBoundingClientRect().top > innerHeight - 160) panel.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const person = (x, tag) => {
    const inside = [h("span.place", x.place), h("span.who", h("b", x.me ? `${x.name} (you)` : x.name), h("span.mute", x.section)), h("b.points", one(x.score))];
    if (x.me) return h(`div.${tag}.me-row`, inside);
    const el = h(`button.${tag}`, { type: "button", "aria-pressed": "false", onclick: () => choose(x) }, inside);
    rows.push([x, el]);
    return el;
  };
  const shown = top.some((x) => x.me);
  const need = mine.next_score !== null && mine.score !== null ? `${one(mine.next_score - mine.score)} more ${mine.next_score - mine.score === 1 ? "point" : "points"} to reach the next place${!shown && mine.top_score > mine.next_score ? `, and ${one(mine.top_score - mine.score)} for the top ${top.length}` : ""}.` : mine.place === 1 ? "You are at the top. Keep going." : "";
  const first = top.find((x) => !x.me);
  page(`Class ${r.grade} rank`, `All sections together. ${count(r.total, "student")}.`, null,
    h("section.hero", h("div", h("p", "Your place"), h("div.big", mine.place ? `${nth(mine.place)} of ${r.total}` : "No place yet"), h("p", mine.place ? need : "You get a place when there is enough to count.")), mine.score !== null && h("div.own-score", h("p", "Your score"), h("div.big", one(mine.score)))),
    h("div.ranking", h("section.card", h("h2", "Top 10"), top.length ? [h("p.mute", first ? "Choose a name to compare your score with theirs." : ""), h("div.podium", top.filter((x) => x.place <= 3).map((x) => person(x, "step"))), h("div.list", top.filter((x) => x.place > 3).map((x) => person(x, "line"))), !shown && mine.place && h("div.list.apart", person(mine, "line")),
      top.length < 10 && r.total > top.length && h("p.mute", "Several students share the next place, so the list stops here.")] : empty(r.total ? "Many students have the same score, so there is no top 10 yet." : "The rank starts when there is attendance, homework, a test or practice to count.")), first && panel),
    h("section.card", howCounted(weights, (k) => [mine, ...top].some((x) => x.parts[k] !== null))));
  if (first) choose(first);
  scrollTo(0, 0);
};
const rankPage = async (id, query) => {
  const [classes, teaching] = await Promise.all([api("GET", `${base(id)}/classes`), me.role === "teacher" ? api("GET", "/my/sections") : null]);
  const cls = classes.find((c) => c.id === query.get("class")) || classes[0];
  const staff = me.role !== "teacher";
  if (!cls) return page("Class rank", null, null, staff && tabs(id, "Class rank"), h("section.card", empty("There are no classes yet.")));
  const r = await api("GET", `/classes/${cls.id}/rank`);
  const { list, weights } = r;
  const average = { score: null, parts: {} };
  for (const k of Object.keys(PARTS)) { const known = list.map((x) => x.parts[k]).filter((n) => n !== null); average.parts[k] = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null; }
  const scored = list.filter((x) => x.score !== null);
  if (scored.length) average.score = scored.reduce((n, x) => n + x.score, 0) / scored.length;
  const reach = (x) => staff || teaching.some((s) => `${s.grade} ${s.name}` === x.section);
  const show = (x) => { const box = dialog(x.name, h("p.mute", `${x.section}. ${x.place ? `${nth(x.place)} of ${r.total}` : "No place yet"}`), compare(average, x, weights, ["Average", x.name.split(" ")[0]]),
    h("div.actions.end", reach(x) && h("a.btn", { href: `#/person/${x.id}`, onclick: () => box.close() }, "Open profile"), button("Close", () => box.close(), ".main"))); box.scrollTop = 0; };
  const held = Object.keys(PARTS).filter((k) => weights[k] && average.parts[k] !== null);
  const body = h("div.rank-list");
  let section = "", search = "";
  const draw = () => {
    const rows = list.filter((x) => (!section || x.section === section) && x.name.toLowerCase().includes(search));
    body.replaceChildren(rows.length ? table([["Name"], ["Place", "right"], ["Section"], ["Score", "right"], ...held.map((k) => [PARTS[k], "right"])], rows.map((x) => ({ cells: [h("button.link", { type: "button", onclick: () => show(x) }, x.name), x.place ?? "-", x.section, x.score === null ? "-" : h("b", one(x.score)), ...held.map((k) => percent(x.parts[k]))] }))) : empty("Nobody matches."));
  };
  draw();
  const setWeights = async () => {
    const now = await api("GET", `/schools/${id}/weights`);
    formDialog("How the rank is counted", "Save", async (data) => { await api("PUT", `/schools/${id}/weights`, data); await route(); say("Saved. The rank is counted anew"); },
      h("p.soft", "For all classes of the school. Together they must be 100. Write 0 to leave a part out."), h("div.pair", Object.entries(PARTS).map(([k, name]) => field(name, k, { inputmode: "numeric", value: now[k] }))));
  };
  page(`Class ${r.grade} rank`, `All sections together. ${count(r.total, "student")} with a score. Students see only the top 10 and their own place.`, staff && button("Change how it is counted", setWeights), staff && tabs(id, "Class rank"),
    h("section.card", h("div.filters", classes.length > 1 && field("Class", "class", { options: classes.map((c) => [c.id, `Class ${c.grade}`]), value: cls.id, onchange: (e) => (location.hash = `${homeOf(id, "rank").slice(1)}?class=${e.target.value}`) }),
      field("Section", "section", { options: [["", "All sections"], ...r.sections.map((s) => [`${r.grade} ${s}`, `${r.grade} ${s}`])], onchange: (e) => { section = e.target.value; draw(); } }), field("Name", "search", { type: "search", oninput: (e) => { search = e.target.value.trim().toLowerCase(); draw(); } })),
    list.length ? body : empty("No students in this class.")), h("section.card", howCounted(weights, (k) => average.parts[k] !== null)));
};

// ── A student's report ───────────────────────────────────────────────────────
const calendar = (list) => {
  if (!list.length) return empty("No attendance yet.");
  const by = new Map(list.map((a) => [a.day, a.status]));
  const months = [...new Set(list.map((a) => a.day.slice(0, 7)))];
  let at = months.length - 1;
  const box = h("div.stack");
  const draw = () => {
    const [y, m] = months[at].split("-").map(Number);
    const days = new Date(y, m, 0).getDate(), blank = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const mine = list.filter((a) => a.day.startsWith(months[at])), n = (...s) => mine.filter((a) => s.includes(a.status)).length;
    const before = button("Earlier", () => { at--; draw(); }, ".small"), after = button("Later", () => { at++; draw(); }, ".small");
    before.disabled = at === 0; after.disabled = at === months.length - 1;
    box.replaceChildren(h("div.split", h("div", h("b", new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" })), h("div.mute", `Present ${n("present", "late")} of ${count(mine.length, "school day")}${n("late") ? `, ${n("late")} late` : ""}${n("leave") ? `, ${n("leave")} on leave` : ""}`)), h("div.actions", before, after)),
      h("ol.calendar", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => h("li.head", { "aria-hidden": "true" }, d)), Array.from({ length: blank }, () => h("li", { "aria-hidden": "true" })), Array.from({ length: days }, (_, i) => {
        const status = by.get(`${months[at]}-${String(i + 1).padStart(2, "0")}`);
        return h(status ? `li.${status}` : "li", h("span", i + 1), status && h("small", { present: "Here", late: "Late", absent: "Absent", leave: "Leave" }[status]));
      })));
  };
  draw();
  return box;
};
const reportCards = (r, mine) => {
  const total = usedWeight(r.parts, r.weights) || 1;
  const lowest = r.subjects.map(({ subject, marks }) => {
    const held = marks.filter((x) => x.kind === "test" && x.counts);
    return { subject, tests: held.length ? held.reduce((n, x) => n + 100 * (x.got ?? 0) / x.out_of, 0) / held.length : null };
  }).filter((s) => s.tests !== null).sort((a, b) => a.tests - b.tests)[0];
  const tips = { attendance: "Every school day counts. Leave that the school approves doesn't count against you.", homework: r.missing.length ? `Not fully done: ${r.missing.slice(0, 3).map((w) => `${w.subject}, ${w.title}`).join("; ")}.` : "Hand in every homework.",
    tests: lowest ? `Lowest: ${lowest.subject}, ${percent(lowest.tests)}.` : "Prepare for the next test.", practice: "Answer all five questions on at least five days a week." };
  const next = Object.keys(tips).filter((k) => r.parts[k] !== null && r.parts[k] < 99.5 && r.weights[k]).map((k) => [k, r.weights[k] * (100 - r.parts[k]) / total]).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const shown = Object.keys(PARTS).filter((k) => r.weights[k]);
  return [
    h("div.ranking", h("section.card.stack", h("div.split", h("div", h("div.mute", "Score"), h("div.big.score", r.score === null ? "-" : one(r.score)), h("div.soft", r.place ? `${nth(r.place)} of ${r.total} in Class ${r.grade}, all sections` : "No place yet")), mine && h("a.btn", { href: "#/rank" }, "See class rank")),
      shown.map((k) => h("div.bar.wide", h("span", PARTS[k]), h("progress", { max: 100, value: r.parts[k] ?? 0, "aria-hidden": "true" }), h("b", r.parts[k] === null ? "Not yet" : percent(r.parts[k]))))),
    mine ? h("section.card", h("h2", "Next steps to climb"), next.length ? [h("p.mute", "The most points you can still gain, biggest first."), next.map(([k, n]) => h("div.row", h("div", h("b", PARTS[k]), h("div.mute", tips[k])), h("b.good", `up to +${one(n)}`)))] : empty("Your next steps appear when there is something to count."))
      : h("section.card", h("h2", "Daily practice"), h("p.mute", "The last 28 days"), r.practice.answered ? h("dl.facts", [["Days with five questions", r.practice.days], ["Questions answered", r.practice.answered], ["Right", percent(100 * r.practice.right / r.practice.answered)]].map(([a, b]) => h("div", h("dt", a), h("dd", b)))) : empty("No practice in this time."))),
    h("section.card", h("h2", "Marks by subject"), h("p.mute", mine ? "Marks appear when your teacher or your school shows them." : me.role === "teacher" ? "Marks in the subjects you teach here, as the student sees them." : "Marks as the student sees them."), r.subjects.length ? [
      table([["Subject"], ["Homework", "right"], ["Class tests", "right"], ["Half-yearly", "right"], ["Annual", "right"], ["Total", "right"]], r.subjects.map((s) => ({ cells: [s.subject, ...["homework", "tests", "half", "annual"].map((k) => (s[k] === null ? "Not yet" : percent(s[k]))), h("b", percent(s.total))] }))),
      r.subjects.some((s) => s.marks.length) && h("details", h("summary", "Every test and exam"), r.subjects.filter((s) => s.marks.length).map((s) => s.marks.map((x) => h("div.row", h("div", h("b", `${s.subject}: ${x.title}`), h("div.mute", `${onDay(x.day)}${x.counts ? "" : ". Not for every section, so it doesn't count for the class rank"}`)), h("b", x.got === null ? `Absent, 0 of ${x.out_of}` : `${x.got} of ${x.out_of}`)))))] : empty("No marks yet.")),
    h("section.card", h("h2", "Attendance"), h("div.stack", calendar(r.attendance))),
  ];
};
const myHomeworkPage = async () => {
  const list = await api("GET", "/my/homework");
  const row = (w) => h("div.row", h("div", h("b", `${w.subject}: ${w.title}`), h("div.mute", `Due ${onDay(w.due)}. From ${w.author_name}`), w.details && h("p.words.soft", w.details)), w.checked && w.status && h({ done: "span.pill", part: "span.pill.off", missing: "span.pill.back" }[w.status], { done: "Done", part: "Partly done", missing: "Missing" }[w.status]));
  const groups = [["To do", (w) => !w.checked && !w.over], ["Your teacher will check these", (w) => !w.checked && w.over], ["Checked", (w) => w.checked]].map(([name, test]) => [name, list.filter(test)]);
  groups[0][1].reverse(); // the next one first
  page("Homework", "Only you and your teachers see your results.", null, list.length ? groups.filter(([, l]) => l.length).map(([name, l]) => h("section.card", h("h2", name), l.map(row))) : h("section.card", h("h2", "No homework yet"), empty("When a teacher gives your class homework, it appears here.")));
};

// ── Teacher ──────────────────────────────────────────────────────────────────
const myClassesPage = async () => {
  const [sections, w] = await Promise.all([api("GET", "/my/sections"), api("GET", "/my/work")]), jobs = openWork(w);
  const waiting = w.syllabus.sent + w.tests.sent + w.questions.sent;
  page("My work", "Everything of the classes and subjects you teach.", null, sections.length > 0 && h("section.card", h("h2", "To do"), jobs.length ? jobs.map(([a, b, c, to]) => h("div.row", h("div", h("b", a), h("div.mute", b)), h("a.btn", { href: `#${to}` }, c))) : empty("Nothing is open."), waiting > 0 && h("p.mute.under", `${count(waiting, "thing waits", "things wait")} for your school's approval.`)), sections.length ? h("div.grid.wide", sections.map((s) => h("section.card.stack",
    h("div", h("h2", `${s.grade} ${s.name}`), h("div.mute", s.subjects.join(", "))), h("p.soft", count(s.students, "student")), h("div.actions", h("a.btn.main", { href: `#/section/${s.id}` }, "Open class")))))
    : h("section.card", h("h2", "No classes yet"), empty("Your school admin chooses which sections you teach.")),
    sections.length > 0 && h("section.card", h("h2", "How my classes grow"), classRows(w), h("p.mute.under", `${TREND_NOTE} Your school sees the same numbers.`)));
};
const sectionPage = async (id) => {
  const { section, students } = await api("GET", `/my/sections/${id}/students`);
  page(`${section.grade} ${section.name}`, `${section.subjects.join(", ")}. ${count(students.length, "student")}`, [h("a.btn", { href: "#/" }, "My work"), h("a.btn.main", { href: `#/register/${id}` }, "Attendance")],
    h("section.card", students.length ? table([["Name"], ["Roll number"], ["Last sign-in"], ["Actions", "right"]], students.map((s) => ({ cells: [s.name, s.roll_no ?? "-", day(s.last_sign_in),
      h("div.actions", h("a.btn.small", { href: `#/person/${s.id}`, "aria-label": `Open ${s.name}` }, "Open"))] }))) : empty("No students yet.")));
};

// ── Student ──────────────────────────────────────────────────────────────────
const when = (time) => day(new Date(time).toLocaleDateString("en-CA")).toLowerCase();
const note = (n, extra) => h("article.note", face(n.author_name), h("div.stack", h("div.split", h("div", h("b", `${n.author_name}, ${n.subject} `), h("span.mute", when(n.created_at))), extra && h("div.actions", extra)), h("p.words", n.body)));
const badgeCard = (badges) => h("section.card", h("div.split", h("h2", "Badges"), h("span.mute", `${badges.filter((b) => b.earned).length} of ${badges.length}`)),
  h("ul.badges", badges.map((b) => h(b.earned ? "li.earned" : "li", h("span.medal", icon("star")), h("div", h("b", b.name), h("div.mute", b.how), b.earned ? h("div.good", "Earned") : b.goal > 1 && h("div.soft", `${b.now} of ${b.goal}`))))));
const WORDS = ["None", "One", "Two", "Three", "Four"];

const todayPage = async () => {
  const [t, tests, rank, homework] = await Promise.all([api("GET", "/my/today"), api("GET", "/my/tests"), api("GET", "/my/rank"), api("GET", "/my/homework")]);
  const todo = homework.filter((w) => !w.checked && !w.over).reverse();
  const soon = ["writing", "open", "upcoming", "released"].flatMap((step) => tests.filter((x) => x.step === step && (step !== "released" || Date.now() - new Date(x.closes_at) < 7 * 864e5))).slice(0, 4);
  const total = t.five.length, done = t.five.filter((x) => x !== null).length, right = t.five.filter(Boolean).length;
  const hour = new Date().getHours();
  const again = t.again.reduce((n, a) => n + a.questions, 0);
  const title = done === total ? "Today’s five are done" : done ? `${WORDS[done]} of today’s five ${done === 1 ? "is" : "are"} done` : "Your five for today";
  page(`Good ${hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"}, ${me.name.split(" ")[0]}`, `${new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}${t.section ? `. Class ${t.grade} ${t.section}` : ""}`, null,
    total ? h("section.hero", h("div", h("h2", title), h("p", done === total ? `You got ${right} of ${total} right. Five new ones come tomorrow.` : "Each question is explained as soon as you answer."),
      done === total ? h("a.btn", { href: "#/learn" }, "Practise more") : h("a.btn", { href: "#/practice/daily" }, done ? "Continue" : "Start")),
    h("ol.five", { "aria-label": "Today’s five questions" }, t.five.map((x, i) => h(x === null ? "li" : "li.done", { "aria-label": `Question ${i + 1}: ${x === null ? "not answered" : x ? "right" : "wrong"}` }, x === null ? i + 1 : icon(x ? "check" : "cross")))))
      : h("section.card", h("h2", "No questions yet"), empty(t.grade ? `There are no practice questions for Class ${t.grade} yet.` : "Your school has not put you in a section yet. Ask the school office.")),
    soon.length > 0 && h("section.card", h("div.split", h("h2", "Tests"), h("a.btn.small", { href: "#/tests" }, "See all")), soon.map(testRow)),
    todo.length > 0 && h("section.card", h("div.split", h("h2", "Homework"), h("a.btn.small", { href: "#/homework" }, "See all")), todo.slice(0, 3).map((w) => h("div.row", h("div", h("b", `${w.subject}: ${w.title}`), h("div.mute", `Due ${w.due === todayText() ? "today" : onDay(w.due)}`))))),
    h("div.grid", rank && h("a.card.tile", { href: "#/rank" }, h("div.mute", "Class rank"), h("div.big", rank.me.place ? nth(rank.me.place) : "-"), h("div.soft", rank.me.place ? `of ${rank.total} in Class ${rank.grade}` : "No place yet")), tile("Practice streak", count(t.streak, "day"), t.streak && !t.today_counts ? "Answer five today to keep it" : t.best > t.streak ? `Your best is ${count(t.best, "day")}` : t.streak ? "This is your best so far" : "Answer five questions to start one"),
      tile("Last 7 days", t.week, t.week ? `questions answered, ${t.week_right} right` : "questions answered"), h("a.card.tile", { href: "#/profile" }, h("div.mute", "Badges"), h("div.big", t.badges.filter((b) => b.earned).length), h("div.soft", `of ${t.badges.length}`))),
    !todo.length && homework.length > 0 && h("section.card", h("div.split", h("div", h("b", "Homework"), h("div.mute", "Nothing to do right now.")), h("a.btn.small", { href: "#/homework" }, "See all"))),
    h("div.grid.wide", h("section.card.stack", h("div", h("h2", "Try these again"), h("p.mute", "Questions you got wrong come back until you know them.")),
      again ? [h("div", t.again.map((a) => h("div.row", h("div", h("b", a.subject), h("div.mute", `${count(a.questions, "question")}: ${a.topics.join(", ")}`))))), h("div", h("a.btn", { href: "#/practice/mistakes" }, "Practise again"))] : empty(t.answered ? "Nothing to repeat today." : "Nothing here yet.")),
    h("section.card.stack", h("div.split", h("h2", "From your teachers"), h("a.btn.small", { href: "#/feedback" }, t.feedback?.unread ? `${t.feedback.unread} new` : "See all")), t.feedback ? note(t.feedback) : empty("No feedback yet."))),
    h("section.card", h("div.split", t.notice ? h("div", h("div.mute", `Notice from ${t.notice.author_name}, ${when(t.notice.created_at)}`), h("b", t.notice.title)) : h("div", h("b", "Notices"), h("div.mute", "Nothing new this week.")), h("a.btn.small", { href: "#/notices" }, t.notice ? "Read" : "See all"))));
};

const learnPage = async () => {
  const [list, chapters] = await Promise.all([api("GET", "/my/lessons"), api("GET", "/my/chapters-list")]);
  const tried = (l) => (l.tried ? `${l.tried} of ${l.questions} questions tried, ${l.percent}% right` : count(l.questions, "question"));
  page("Learn", "Your chapters, and short lessons with practice.", null, list.length || chapters.length ? h("div.grid.wide", [...new Set([...chapters, ...list].map((l) => l.subject))].sort().map((subject) => h("section.card", h("h2", subject),
    chapters.filter((c) => c.subject === subject).map((c) => h(c.questions ? "a.row.topic" : "div.row.topic", c.questions ? { href: `#/practice/chapter/${c.id}` } : {}, h("div", h("b", c.name), h("div.mute", c.questions ? tried(c) : "No questions yet"), c.topics.length > 0 && h("div.mute", c.topics.join(", "))), h("span.actions.middle", c.done && h("span.pill", "Done in class"), c.questions > 0 && h("span", { "aria-hidden": "true" }, "›")))),
    chapters.some((c) => c.subject === subject) && list.some((l) => l.subject === subject) && h("h3", "Short lessons"), list.filter((l) => l.subject === subject).map((l) =>
    h("a.row.topic", { href: `#/learn/${l.slug}` }, h("div", h("b", l.topic), h("div.mute", tried(l))), h("span", { "aria-hidden": "true" }, "›"))))))
    : h("section.card", h("h2", "No lessons yet"), empty("There are no lessons for your class yet.")));
};
const lessonPage = async (slug) => {
  const l = await api("GET", `/my/lessons/${encodeURIComponent(slug)}`);
  page(l.topic, l.subject, h("a.btn", { href: "#/learn" }, "All topics"), h("section.card.stack.lesson", h("p.lead", l.idea), h("ul", l.points.map((x) => h("li", x))),
    h("div.example", h("b", "Example"), h("p", l.example)), h("div", h("a.btn.main", { href: `#/practice/topic/${l.slug}` }, "Practise this topic"))));
};

/** One question at a time. Each is marked and explained before the next one. */
const practicePage = async (kind, topic) => {
  const { questions, badges } = await api("GET", `/my/practice?${new URLSearchParams({ kind, ...(topic && { topic }) })}`);
  const name = { daily: "Today’s five", mistakes: "Try these again", topic: questions[0]?.topic, chapter: questions[0]?.topic }[kind];
  const box = h("div.practice");
  const leave = h("a.btn", { href: kind === "topic" ? `#/learn/${topic}` : topic ? "#/learn" : "#/" }, "Stop");
  page(name, null, questions.length > 0 && leave, box);
  if (!questions.length) return box.replaceChildren(h("section.card.stack", h("h2", kind === "mistakes" ? "Nothing to repeat today" : "No questions yet"), h("div", h("a.btn.main", { href: "#/" }, "Back to today"))));
  let right = questions.filter((q) => q.correct).length;

  const finish = async () => {
    leave.remove();
    const p = await api("GET", "/my/progress").catch(() => null); // the answers are saved already
    const fresh = p ? p.badges.filter((b) => b.earned && !badges.includes(b.id)) : [];
    box.replaceChildren(h("section.card.stack", h("h2", { tabindex: "-1" }, `${right} of ${questions.length} right`),
      p && h("p.soft", p.today_counts ? `Today counts for your streak: ${count(p.streak, "day")}.` : "Answer five questions in a day to make it count for your streak."),
      right < questions.length && h("p.soft", "The ones you got wrong wait for you under “Try these again”."),
      fresh.length > 0 && h("ul.badges", fresh.map((b) => h("li.earned", h("span.medal", icon("star")), h("div", h("b", `New badge: ${b.name}`), h("div.mute", b.how))))),
      h("div.actions", h("a.btn.main", { href: "#/" }, "Back to today"), topic ? h("a.btn", { href: "#/learn" }, "Other topics") : right < questions.length && kind === "daily" && h("a.btn", { href: "#/practice/mistakes" }, "Try again now"))));
    box.querySelector("h2").focus();
  };
  const ask = (i) => {
    if (i === questions.length) return finish();
    const q = questions[i], given = { choice: null, written: null };
    const answer = h("div", answerInput(q, (values) => Object.assign(given, values)));
    const result = h("div", { role: "status" });
    const el = form("Check", async () => {
      if (!answered(given)) throw new Error(q.options.length ? "Choose an answer first." : "Write an answer first.");
      const r = await api("POST", "/my/answers", { question_id: q.id, ...(q.kind === "choice" ? { choice: given.choice } : { written: given.written }) });
      if (r.correct) right++;
      const { wrong, show } = reveal(q, answer, r, given);
      await Promise.all(wrong.map(shake)); // first the soft shake, then what was right
      const good = show();
      if (r.correct) good.forEach(lift);
      el.querySelector(":scope > .actions").remove();
      const next = button(i + 1 === questions.length ? "Finish" : "Next question", () => ask(i + 1), ".main");
      result.append(h("div.explain", h(r.correct ? "b.good" : "b.bad", r.correct ? "Right" : "Not right"), h("p", r.explanation), !r.correct && !topic && q.slug && h("p", h("a", { href: `#/learn/${q.slug}` }, "Read the lesson"))));
      el.append(h("div.actions.end", next));
      next.focus();
    }, h("fieldset", { onchange: () => (el.querySelector(".form-error").hidden = true) }, h("legend.question", q.text), q.picture && picture(q.picture, "Picture of the question"), answer), result);
    const bar = h("progress", { max: questions.length, value: i, "aria-hidden": "true" });
    box.replaceChildren(h("section.card.stack", h("div.split", h("span.mute", { tabindex: "-1" }, `Question ${i + 1} of ${questions.length}`), h("span.mute", `${q.subject}, ${q.topic}`)), bar, el));
    if (box.dataset.asked) slideIn(el);
    box.dataset.asked = i;
    if (i) { box.querySelector("[tabindex]").focus(); scrollTo(0, 0); }
  };
  const open = questions.findIndex((q) => q.correct == null);
  ask(open < 0 ? questions.length : open);
};

const feedbackPage = async () => {
  const list = await api("GET", "/my/feedback");
  page("Feedback", "Only you, the teacher who wrote it and your school admin can read this.", null, h("section.card", list.length ? list.map((n) => note(n, !n.read_at && h("span.pill", "New")))
    : [h("h2", "No feedback yet"), empty("When a teacher writes to you, it appears here.")]));
};

// ── One person ───────────────────────────────────────────────────────────────
const profilePage = async (id) => {
  const p = await api("GET", `/people/${id}`);
  const mine = p.id === me.id;
  const facts = [["School", p.school], ["Class", p.section && `${p.grade} ${p.section}`], ["Roll number", p.roll_no], ["School year", p.year], ["Sign-in ID", p.sign_in_id], !mine && ["Last sign-in", day(p.last_sign_in)]].filter((f) => f && f[1]);
  const notes = p.feedback && h("section.card.stack", h("div.split", h("h2", "Feedback"), p.feedback.subjects.length > 0 && button("Write feedback", () => formDialog(`Feedback for ${p.name}`, "Send", async (data) => {
    await api("POST", `/people/${p.id}/feedback`, data);
    await route();
    say("Feedback sent");
  }, field("Subject", "subject", { options: p.feedback.subjects.map((s) => [s, s]) }), field("What went well, and what to do next", "body", { rows: "6", maxlength: "1000", hint: "The student and the school admin can read this." })), ".main")),
  p.feedback.list.length ? h("div", p.feedback.list.map((n) => note(n, [h("span.mute", n.read_at ? "Read" : "Not read yet"), h("button.btn.small", { type: "button", "aria-label": `Remove the feedback on ${n.subject}`, onclick: () => confirmDialog("Remove this feedback?", "The student can't read it any more. It can't be brought back.", "Remove feedback",
    async () => { await api("DELETE", `/feedback/${n.id}`); await route(); }) }, "Remove")]))) : empty(me.role === "teacher" ? "You have not written to this student yet." : "No feedback yet."));
  const [{ badges } = {}, report] = mine && p.role === "student" ? await Promise.all([api("GET", "/my/progress"), api("GET", "/my/report")]) : [undefined, p.report];
  page(mine ? "My report" : p.name, mine ? "Only you, your teachers and your school can open this page." : "This visit is written in the school's activity log.", !mine && button("Back", () => history.back()),
    h("section.card.stack", h("div.brand", face(p.name, true), h("div", h("h2", p.name), h("div.mute", p.section ? `Class ${p.grade} ${p.section}` : ROLE[p.role]))),
      h("dl.facts", facts.map(([a, b]) => h("div", h("dt", a), h("dd", b))))), report && reportCards(report, mine), notes, badges && badgeCard(badges), badges && h("section.card.stack", h("h2", "My account"), accountButtons()));
};

// ── Which page to show ───────────────────────────────────────────────────────
/** One page at a time, so a slow one can't cover the page opened after it. */
let last = Promise.resolve();
const route = () => (last = last.then(show));
const show = async () => {
  closePage();
  if (!me || me.next) return;
  const [path, search] = (location.hash.slice(1) || "/").split("?");
  const query = new URLSearchParams(search);
  const parts = path.split("/").filter(Boolean);
  const school = { "": overviewPage, people: peoplePage, classes: classesPage, activity: activityPage, import: importPage, year: yearPage, notices: noticesPage, tests: testsPage, attendance: attendancePage, homework: homeworkPage, marks: marksPage, rank: rankPage, questions: questionsPage, syllabus: syllabusPage, approvals: approvalsPage, teachers: teachersPage };
  let open = null;
  if (path === "/notices" && ["teacher", "student"].includes(me.role)) open = () => noticesPage(null);
  else if (parts[0] === "test" && parts[1] && me.role !== "student") open = () => (parts[2] ? paperPage(parts[1], parts[2]) : testPage(parts[1]));
  else if (parts[1] && me.role !== "student" && ["register", "work", "sheet"].includes(parts[0])) open = () => ({ register: () => registerPage(parts[1], query), work: () => workPage(parts[1]), sheet: () => sheetPage(parts[1], parts[2]) })[parts[0]]();
  else if (parts[0] === "person" && me.role !== "student") open = () => profilePage(parts[1]);
  else if (me.role === "owner") {
    if (!parts.length) open = schoolsPage;
    else if (path === "/activity") open = () => activityPage(null);
    else if (path === "/questions" || path === "/chapters") open = () => (path === "/questions" ? questionsPage : chaptersPage)(null, query);
    else if (parts[0] === "school") open = school[parts[2] || ""] && (() => school[parts[2] || ""](parts[1], query));
  } else if (me.role === "admin") open = school[parts[0] || ""] && (() => school[parts[0] || ""](me.school_id, query));
  else if (me.role === "teacher") open = !parts.length ? myClassesPage : parts[0] === "section" ? () => sectionPage(parts[1]) : ["tests", "attendance", "homework", "marks", "rank", "questions", "syllabus"].includes(parts[0]) ? () => school[parts[0]](me.school_id, query) : null;
  else if (!parts.length) open = todayPage;
  else if (parts[0] === "learn") open = parts[1] ? () => lessonPage(parts[1]) : learnPage;
  else if (parts[0] === "take" && parts[1]) open = () => takePage(parts[1]);
  else if (parts[0] === "practice") open = () => practicePage(parts[1], parts[2]);
  else open = { "/tests": myTestsPage, "/homework": myHomeworkPage, "/rank": myRankPage, "/feedback": feedbackPage, "/profile": () => profilePage(me.id) }[path];
  try {
    if (!open) throw Object.assign(new Error("Not found."), { status: 404 });
    await open();
  } catch (err) {
    if (!me) return;
    page(err.status === 404 ? "Page not found" : "That did not work", err.status === 404 ? "It is not there, or it is not yours to open." : err.message, h("a.btn", { href: "#/" }, "Go to the start"));
  }
};
const start = async () => {
  try {
    me = await api("GET", "/auth/me");
  } catch (err) {
    return door("Not available", h("p.soft", err.message), h("div", button("Try again", start, ".main")));
  }
  if (!me) return signInPage();
  if (me.next) return ({ code: codePage, password: passwordPage, two_step: twoStepPage })[me.next]();
  await route();
};
let now = location.hash;
addEventListener("hashchange", async () => {
  if (me && !me.next) {
    const a = placeIn(now), b = placeIn(location.hash), n = a.at.findIndex((x, i) => x !== b.at[i]);
    way = a.key === b.key ? 0 : n >= 0 && b.at[n] < a.at[n] ? -1 : 1;
  }
  now = location.hash;
  await route();
  root.querySelector("h1")?.focus({ preventScroll: true });
  scrollTo(0, 0);
});
start();
