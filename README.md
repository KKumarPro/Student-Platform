# School platform

Student platform for local schools: one owner, many schools, and four logins (owner, school admin, teacher, student).
The full plan is in [BLUEPRINT.md](BLUEPRINT.md).

## Try it on this computer

```
npm install
npm run demo
```

Open http://localhost:4100. The practice logins are in `.data/demo/logins.txt`. All people are invented, and nothing leaves this computer.
To start over, stop it and delete the folder `.data/demo`.
The practice version skips two-step sign-in. Set `DEMO_WITHOUT_TWO_STEP=0` to see it.

## Commands

| | |
|---|---|
| `npm test` | Every role tries to reach what isn't theirs, by request and directly in the database |
| `npm run create-owner -- "Name"` | Makes an owner account and shows its first password once |
| `npm run test:postgres` | The same tests over a network connection, with the driver and the limited rights used online |
| `npm run backup` | Saves an encrypted copy of the database and proves that it can be restored |
| `npm run restore -- <file>` | Puts a copy into a new, empty database |
| `npm start` | Starts the platform. Without `DATABASE_URL` it uses `.data/db` on this computer |

## How privacy works

- `src/schema.js` holds the tables and the rules. Requests run as the database role `school_app`, which has no rights except the ones listed there.
- `asUser` in `src/db.js` is the only way for a request to read or change school data. `asSystem` skips the rules and is only for signing in, sessions and setting up.
- A new table needs its own rules. Without them the platform refuses to start.
- Something that isn't yours gives the same answer as something that doesn't exist.

## Where things are

- `src/people.js`: schools, sections and people. `src/bulk.js`: CSV import and new sign-in cards.
- `src/years.js`: starting the next school year, and taking it back. A year with tests, attendance, homework or marks can't be taken back, because marks would be lost. New tables with marks must also refer to `school_years` with `ON DELETE RESTRICT`.
- `src/notices.js`: notices. Who sees one is decided in `src/schema.js`.
- `src/practice.js`: daily five, mistakes, lessons, streak and badges. Choosing and marking happen in database functions in `src/schema.js`, so an answer can't be faked. Students can never read the answer key. Teachers and staff can, to make tests.
- `src/questions.js`: the question bank: writing, CSV import, publishing or approval, and putting questions into chapters. `src/kinds.js`: the kinds of questions and what a right answer looks like. Marking itself is in `is_right` and `marks_for` in `src/schema.js`.
- `src/pictures.js`: pictures of questions and answers. They are in the database, at most 500 kB each.
- `src/syllabus.js`: chapters with topics, the plan of a school year, and what each section has finished. Teachers change the syllabus of their class and subject through a draft (`syllabus_drafts`), which they publish or send for approval.
- `src/work.js`: what waits for approval and what is new from teachers, the work of each teacher, and the growth of each school. What a school wants to approve is in `schools.approvals`; the database checks it (`needs_approval`), not only the page.
- `src/content/`: the shared lessons and questions. New ones are added at every start. A changed one is not updated in a database that already has it.
- `src/tests.js`: tests, from draft to released marks. Starting, saving and handing in happen in database functions in `src/schema.js`. Marks are counted from the answers and the key, so a corrected answer counts at once. Only the marks a teacher gives for paragraphs and pictures are stored.
- `src/records.js`: attendance and homework. Teachers can change the last 7 days of attendance, school admins the last 60.
- `src/marks.js`: marks of tests and exams on paper, from draft to published.
- `src/rank.js`: class rank and the student report. The score is counted in `class_scores` in `src/schema.js` from the records each time, and never stored.
- `src/feedback.js`: notes from a teacher to one student.
- `src/backup.js`: backups. New tables are included by themselves.
- `vercel.json`: online, Vercel sends the pages itself, so the protection headers are repeated there. A test compares them with `src/app.js`.
- `public/app.js`: all pages. `public/ui.js`: fields, forms and dialogs. `public/questions.js`: everything that depends on the kind of a question.
- `public/motion.js`: button to tick, soft shake and page slide, with GSAP (`public/vendor`). Nothing moves when the device asks for less motion.
- `public/theme.js`: light and dark. Every colour that changes is a variable at the top of `public/style.css`.

## Not done yet

- The shared questions are not in chapters yet, and there are no real chapter lists. The owner adds them under Chapters and Questions.
- It has not run on Neon or Vercel yet. The tests use the same driver, but the database behind them is still PGlite.
- Backups are made by hand, and nothing starts them by itself.
- The trial has not started. See [docs/TRIAL.md](docs/TRIAL.md).
