# The trial

One real class, four weeks, then a decision. Everything the platform needs is built. The steps marked **You** need a person.

## 1. Decide (You)

- The school, the class and its sections, and the start date. Avoid weeks with exams or long holidays.
- The subjects. One or two are enough.
- One teacher for each subject, who also checks the questions, and one school admin.
- How long records are kept after a student leaves. Suggestion: one year, then delete.

## 2. Permission (You)

- Have a lawyer check [the letter to parents](parent-letter.md) and [the privacy page](privacy.md) against the DPDP Act. Ask about three points: consent for children, following children's activity (practice, attendance, rank), and storing data outside India. The nearest place that Neon offers is Singapore.
- Get a signed letter for each student. A student without one gets no account.
- Get the school's agreement in writing.

## 3. Put it online (You sign in, Claude can help)

1. **Database:** in Neon, make a new project in Singapore, used only for this platform. Copy its address (`DATABASE_URL`).
2. **Secrets:** make two different random values, `APP_SECRET` and `BACKUP_KEY`. Run this once for each:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Keep both in a password manager. Without `BACKUP_KEY` no backup can be opened. Without `APP_SECRET` nobody with two-step sign-in can get in.
3. **Settings on this computer:** copy `.env.example` to `.env` and fill in all three. From then on `npm start` on this computer uses the real database. `npm run demo` never does.
4. **Your account:** `npm run create-owner -- "Your Name"`. It shows your first password once.
5. **Hosting:** in Vercel, make a new project from this folder with `DATABASE_URL` and `APP_SECRET`. Do not reuse the Ami-Bridge project. Before a school pays, check which Vercel plan its terms ask for.
6. **Check:** sign in on the real address, set up two-step sign-in, and add a school with invented people. Try all four logins on a phone. Then pause those accounts and delete them for good.

## 4. Backups

- `npm run backup` saves an encrypted copy in `.data/backups` and proves that it can be restored. Copies older than 30 days are deleted.
- Do it every school day of the trial, and copy the newest file to a second place each week.
- Neon can also go back in time by itself: 6 hours on the free plan, up to 7 days on the cheapest paid one (30 December 2026).
- To restore: make a new, empty database, put its address in `.env`, and run `npm run restore -- <file>`. Then change the address in Vercel. Everyone signs in again.

## 5. Get the class ready (one week before)

1. Add the school, sections and teachers. Import the students from a CSV file.
2. Each teacher prepares the syllabus of their subject (chapters, topics, dates) and puts it into use. The school admin looks at it under Review, and chooses there what should wait for approval.
3. The teacher writes or imports and checks the questions for the first four weeks' chapters. With five questions a day, a student needs about 100 new ones in four weeks (20 school days). Without questions of its own, a class gets shared ones that are meant for several classes.
4. Print the sign-in cards. Show the teachers attendance, homework and marks: about 30 minutes.
5. Let every student sign in once at school, with help.

## 6. The four weeks

| Week | What the class does | What you check |
|---|---|---|
| 1 | Sign in, daily five, attendance | Who has never signed in (Overview, To do) |
| 2 | Homework too | Questions that students or teachers call wrong |
| 3 | One short test with one paragraph or photo question, published by the teacher and looked at by the admin a day before | Starting, saving, sending a photo and handing in on slow phones |
| 4 | Marks and class rank | Whether the rank is right for three students, counted by hand |

Each Friday: read "Last four weeks" on the school's Overview, ask the teacher and three students what annoyed them, and write it down below.

| Week | Practised | Attendance lists | Problems | What we changed |
|---|---|---|---|---|
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |
| 4 | | | | |

## 7. Stop at once if

- anyone sees something that belongs to another person or school,
- marks or attendance are lost,
- or a parent takes back permission: pause that student's account, then delete it for good.

To stop for everyone: pause the school (Schools, Pause). Nobody there can sign in, and nothing is lost.

## 8. More schools, if

These numbers are suggestions. Change them before the trial starts, not after.

- [ ] At least 6 of 10 students practised in week 4
- [ ] Attendance was taken on at least 9 of 10 school days
- [ ] Nobody saw anything that wasn't theirs
- [ ] A backup was restored once into a test database
- [ ] The teachers want to go on
- [ ] No student ran out of questions

Then add schools one at a time, a week apart. Each needs its own agreement, letters and checked questions.
