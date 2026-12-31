# School platform blueprint

Status, 30 December 2026: stages 1 to 6 are built and run on this computer (see README.md). Stage 7 is prepared, but the trial itself has not started, and nothing is online yet. Sample screens: https://claude.ai/artifact/QauMDGcdWkuD7exDJp5Mhy

## 1. The rule everything follows

A student opens only their own profile, marks, attendance and activity. The one place students see other students is the class rank, which shows the names, total scores and part scores of the top 10. It never reaches another class or another school. The database enforces this, not only the pages.

## 2. The four logins

| | Owner (you) | School admin | Teacher | Student |
|---|---|---|---|---|
| Schools | Add, pause, delete | Own school's name only | Own school's name only | Own school's name only |
| School admins | Create, reset | No | No | No |
| Teachers | All | Own school: add, reset, remove | No | Names on notes and tests only |
| Students | All | Own school: add, move, reset, remove | View those in their sections | Themselves only |
| Results and reports | All | Own school | Own sections, own subjects | Own only, once released |
| Class rank | All, full list | Own school, full list | Full list for classes they teach | Top 3 and top 10 with names, plus their own place |
| Attendance, homework, exam marks | All | Own school; approve exam marks | Enter for own sections and subjects, publish class tests | Own only, once published |
| Chapters, topics, dates | All | Own school: review, change | Prepare and publish for own classes and subjects | Read only |
| Questions | Shared bank, everything | Own school's bank: review, send back | Write and publish for own classes and subjects | Answer only |
| Tests | All | Any class in the school: review, send back | Prepare, publish and mark for own sections and subjects | Take only |
| Teachers' work and growth | All schools | Own school | Own numbers only | No |
| Activity log | All | Own school | No | No |

- Accounts are created from the top down: owner > school admin > teachers and students. There is no public sign-up.
- Owner and school admins must use two-step sign-in.
- Opening a student's profile, resetting a password, exporting and deleting are written to the activity log.
- Students sign in with a random ID (example `YBN-7K4QX`) and a password from a printed card. No email or phone is needed.

## 3. Class rank

Modelled on Mirai Experience's Rankings page.

- Ranked group: one class in one school, all sections together (8 A + 8 B + 8 C). Never across schools.
- **Student sees:** a podium of the top 3, then the top 10, each with name, section and score. Below it, their own place ("12th of 118"), the points needed to pass the next place, and "next steps to climb".
- **Staff see:** the full list, with search and a section filter.
- Selecting a name does not open that student's profile. It opens the full comparison, as decided on 29 December 2026: both total scores, then attendance, homework, class tests, exams and daily practice side by side. Marks by subject stay private.
- Equal scores share a rank (1, 2, 2, 4). No score means no rank.

Proposed score, adapted from Mirai's readiness score. Each school admin can change the weights:

| Part | Weight | Mirai's version |
|---|---|---|
| Attendance | 10% | 15% |
| Homework | 15% | Assignments 15% |
| Class tests | 20% | Biweekly tests 20% |
| Half-yearly exam | 20% | Midterm 20% |
| Annual exam | 25% | End term 20% |
| Daily practice | 10% | Coding 10% |

A part the class has not had yet is left out and the rest are scaled up. A test the student missed counts as 0. A test counts only if every section of the class had it.

## 4. What each platform contributes

All four were opened signed in, on 29 December 2026.

**Ami-Bridge (main theme)**
- Look: near-black blue background, Plus Jakarta Sans headings (Space Grotesk until 30 December 2026), rounded cards, light/dark switch. One accent per login: student blue, mentor green, admin purple.
- Layout: menu on the left, page title and account at the top, person's card at the bottom left.
- Student: welcome banner, three number tiles, trend chart, badges, streak, practice cards with best score, attempt history, feedback from the mentor, profile.
- Mentor becomes Teacher: cards of assigned students with "View stats" and "Feedback", performance by student, feedback with past messages.
- Admin becomes Owner and School admin: analytics, users with role filter, question bank with explanations, CSV registration with a sample file, System page with feature switches, failed work and errors.
- Under the hood: sign-in security, sessions, database privacy rules, backups.
- Change: companies become subjects; resumes and internships go; assigning mentors one pair at a time becomes teacher + section + subject.
- From the saved `school-version` branch: schools, classes, daily five, mistakes that come back, lessons, timed tests, sign-in cards, printable reports, demo school.

**Mirai Experience**
- Rankings (section 3).
- Student profile: score ring, rank, tiles, "next steps to climb" with the points each could add, then tabs for Marks, Readiness, Attendance and History.
- Marks by subject, opening to every mark; each exam shows place in class, class average and class best.
- Attendance calendar: coloured days, classes of the selected day, current and best streak.
- Marks register: students down, tests across, "A" for absent, CSV and import, approval state on every column.
- Approvals: teachers' marks reach students and scores only after an admin approves.
- Staff list of students with red / amber / green, and filters for class and section; teacher list showing subjects and who has a login; syllabus progress (units planned and completed); "view as" another role.
- "Not held yet" and "-" instead of a false zero.

**Web-Evaluator**
- Tests as cards grouped by day: Open now, Upcoming, Finished, with counts of students, handed in and graded.
- "New exam with sets": name, number of sets, questions in each set. Sets are shared out evenly.
- "Show marks to students" as a separate button; submissions with Not graded / Graded and CSV.
- Exam attendance, automatic collection when time ends, one-time temporary passwords.
- From its code: answer key stored apart from the question, question navigator, autosave, negative marks, "try as a student", re-marking after a corrected answer.

**Mirai Console**
- One master library used by every campus; choose class and subject once, then work in it; Pending / Approved / Rejected with a reason; short guided tours; a home page listing what needs doing.

Left out on purpose: camera monitoring, locked browser, fees, admissions, placements, resumes, internships, and any AI service receiving children's data. Ideas only from the Mirai platforms; no code, logos or data.

## 5. Gaps found in the saved school version

Tested on a throwaway copy. Its 14 school tests pass, and every attempt to open another class or an admin page was refused. These must change:

| # | Gap | Fix |
|---|---|---|
| 1 | The ranking shows only first names and practice points for the top five | Podium, top 10, own place and a fairer score (section 3) |
| 2 | The ranking covers one section | Whole class, all sections |
| 3 | Sign-in is about 160 ms for a real ID and 50 ms for a made-up one, so users can be discovered | Same work and same time for both |
| 4 | "No account found for that email" and "already has an account" | One neutral message; no public sign-up |
| 5 | IDs count up (`DEMO-101`, `102`), revealing who and how many | Random IDs |
| 6 | If the privacy rules fail to load, the app carries on with weaker checks | Refuse to run |
| 7 | At database level, a student could read every test of the school and which teacher has which class | Limit to their own section |
| 8 | At database level, any teacher could delete another teacher's test | Limit to its creator and the school admin |
| 9 | Marks appear by themselves when a test closes | Staff release them |
| 10 | A teacher is linked to a section, not to a subject | Section + subject |
| 11 | A test is for one section | One, several or all sections |
| 12 | No school years, promotion or roll numbers | Yearly enrolment |
| 13 | No activity log | Add |
| 14 | A new password is not changed at first sign-in | Ask for it |
| 15 | Removing a student deletes everything at once | Deactivate first, delete later |
| 16 | Teachers can't add questions | Editor, CSV import, approval |
| 17 | The college pages and data sit in the same app and database | Separate project and database |

## 6. Content is the biggest practical limit

There are 358 questions and 45 lessons for classes 5 to 12.

- Classes 5-8 share one pool of 208 questions, and classes 9-12 share one of 190. Class 5 and class 8 get the same level.
- Five a day uses up a pool in about 40 days. The daily pick is random, so repeats start sooner.
- English, Social Science and Computers have only 12-18 questions per class.
- Nothing exists for classes 1-4, and everything is in English.

Before launch: tag each question with an exact class and chapter, avoid repeats for each student, and start with the trial class's syllabus. A teacher should check every question.

## 7. Main data

- `schools`, `school_years`, `classes` (school + grade), `sections` (A, B, C)
- `users` (role, school, random sign-in ID, active or not), `enrolments` (student, section, year, roll number)
- `teaching` (teacher, section, subject)
- `questions` (shared or one school's; class, subject, chapter; status), `answer_keys` (kept apart; staff only)
- `lessons`, `practice_answers`, `review_items`
- `tests`, `test_sections`, `test_sets`, `test_attempts`, `released_at`
- `attendance`, `homework`, `marks` (with approval state and history)
- `class_ranks` (a student reads the top 10 of their own class, with total and part scores, and their own row)
- `notes`, `notices`, `activity_log`

Every row about a person carries its school, and the database checks it on every request.

## 8. Technology

Keep what already works: Node, Express, Neon Postgres and Vercel, in a new project with its own database and address. Rebuilding in another framework would throw away tested security for no gain to schools.

- Phone first, and light enough for slow internet. Test answers are kept on the device if the connection drops.
- Vercel's free plan is for non-commercial use, so charging schools needs a paid plan.

## 9. Build order

Each stage ends with something you can try.

1. **Foundation:** new project, Ami-Bridge look, four logins, schools, classes, sections, all privacy fixes, break-in tests for every role. **Built.** Of the gaps in section 5, this closes 3, 4, 5, 6, 10, 13, 14, 15 and 17. Stage 2 closed gap 12. The others belong to later stages.
2. **School admin and teacher:** CSV import, printed sign-in cards, moving to the next school year, notices. **Built.** Starting a year can be taken back for two weeks. (Accounts, subjects and the activity log came with stage 1.)
3. **Student:** daily five, lessons, mistakes, feedback, badges, streak. **Built,** with the 45 lessons and 358 questions of the saved school version. No question repeats while a student still has new ones. A day counts for the streak after five answers. A mistake comes back at once, after 2 days and after 5 more. The student's own teachers and the school see the practice results in the student's report.
4. **Tests:** several sections, sets, autosave, release of marks, re-marking. **Built.** This closes gaps 7, 8, 9 and 11. Sets have the same questions and options in a different order. Teachers and staff see marks when a student finishes; students see theirs only after the release. An answer sent up to two minutes late still counts, for slow connections; anything later is lost. Once a student has started, the test can't be deleted and its questions can't change, but the right answer can be corrected and the time extended. All sections of a test belong to one class. Bank questions also appear in daily practice, so teachers should write their own for tests that matter.
5. **Records and rank:** attendance, homework, marks register with approval, student profile, class rank with names. **Built.** This closes gaps 1 and 2. The rules of the score:
   - Late counts as present. Approved leave is left out. Homework counts once it is checked: done 100, partly 50, missing 0.
   - A class test or exam counts when all sections had it and its marks are released or approved everywhere. Absent or missed is 0. Someone who joined later is not counted for what came before.
   - Daily practice is full with five answers on five days a week, over the last 28 days. Right or wrong makes no difference.
   - A part the whole class doesn't have yet is left out, and the others count for more. A student with less than half of what the class has gets no score yet.
   - Each school can change the weights.
   - Teachers enter marks, the school admin approves or sends back with a reason. Changes after the first sending are in the activity log.
6. **Questions:** editor, import, approval, class and chapter tags, syllabus progress. **Built.** This closes gap 16. The rules:
   - A question belongs to one chapter, and a chapter to one class and subject. Every question needs an explanation.
   - A teacher's question reaches students and tests only after a school admin or the owner approves it. Teachers' imported files go straight to approval. Questions written or imported by staff are in use at once.
   - Chapters are shared by all schools (owner) or belong to one school. A school can leave chapters out and set dates. Teachers tick off chapters for each of their sections.
   - The daily five puts chapters that a section hasn't finished yet last.
   - Since 30 December 2026 the work is shared (the owner's decision): **teachers prepare, the school admin approves and supervises, the owner sees everything.** Teachers propose chapters, topics and dates, and nothing changes until the school approves. Tests of teachers need approval too. After approval a teacher can still give more time, close the test, correct a wrong answer and show the marks.
   - An approval counts only for what the admin has read: if the teacher changed it meanwhile, the page must be loaded again.
   - The admin sees everything that waits on one page, and each teacher's chapters, questions, tests, homework, and the practice and results of their classes, compared with the four weeks before. A teacher sees their own numbers.
   - Adding people stays with the admin.
   - Since 31 December 2026 **teachers publish, and the school admin looks at it afterwards** (the owner's decision: admins had too much to approve). The school chooses under Review what still waits for approval: syllabus, questions, tests, class test marks, exam marks. At the start only half-yearly and annual exam marks wait. This replaces the approval rules above wherever the school has not switched them on.
   - Review shows what waits and what teachers have put into use since the school last looked. The admin marks it "Looks good" or sends it back with a reason: a test until the first student starts it, a question at any time.
   - Kinds of questions: one right option (also true or false), several right options, number, word or short answer, paragraph, photo or drawing. Every question can have a picture. The platform marks the first four. A teacher marks paragraphs and photos with a remark, and marks can't be shown before all are marked. Daily practice has only what the platform can mark.
   - Pictures are made small on the device (under about 200 kB) and are stored in the database for now. They belong in object storage before many schools use them.
   - Still open: the 358 shared questions are not in chapters yet, and no real syllabus is included. Both need a person who knows the textbooks.
7. **Trial:** demo school, one real class for four weeks, then more schools. **Prepared, not started.** The steps are in [docs/TRIAL.md](docs/TRIAL.md). Added for it: encrypted backups with a tested restore, deleting a person for good, weekly numbers for each school, settings for Vercel, and all tests over a real Postgres connection.

Done means: a student, teacher or school admin who edits addresses or requests still gets nothing that isn't theirs, and automated tests prove it.

## 10. Before real children use it

- Parents' consent, which should mention that classmates see the names, total and part scores of the top 10, and a legal check against India's data protection law (DPDP).
- A privacy page in plain language, and a rule for how long data is kept after a student leaves.
- Automatic daily backups with a tested restore. `npm run backup` does this by hand; nothing starts it by itself yet.
- Drafts of the letter to parents and the privacy page are in `docs/`. They need a lawyer and the missing details.
- Decide what happens when a parent agrees to the platform but not to the class rank. The rank can't leave one student out yet.

## 11. What was not opened

- Ami-Bridge: "AI OCR" (opening it may send resumes to an AI service).
- Mirai Experience: fees, tickets, mood meter, portfolios, and the student view through "view as". What students get in Rankings was read from its code.
- Web-Evaluator: a student's test screen, and grading a submission.
- Mirai Console: student records, fees, admissions and placement pages. Subject and exam details need a campus to be chosen and were not opened further.

No records or settings were changed on any of the sites.

## 12. Noticed on the live sites

- Ami-Bridge's home page says "2,000+ students placed", "92% placement rate" and "150+ partner companies"; its admin page shows 19 students and 5 companies set up. The school platform should show only true numbers.
- Ami-Bridge's System page lists one open error on the admin dashboard (`Cannot read properties of null (reading 'scrollHeight')`).
- Web-Evaluator: two-factor login is off for the admin account used, and "New accounts" lets anyone create a student account.
