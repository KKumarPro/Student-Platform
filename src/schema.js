"use strict";

/**
 * The tables, and who may see or change each row.
 *
 * Requests run as the role school_app. It starts with no rights at all: a table that is not
 * granted, or a row that no rule allows, does not exist for it. Every link between two rows
 * carries the school, so a link from one school to another can't even be stored.
 */
const ME = "(SELECT my_id())";
const SCHOOL = "(SELECT my_school())";
const OWNER = "(SELECT my_role()) = 'owner'";
const ADMIN = `((SELECT my_role()) = 'admin' AND school_id = ${SCHOOL})`;
const STAFF = `(${OWNER} OR ${ADMIN})`;

const secured = ["schools", "school_years", "classes", "sections", "users", "enrolments", "teaching", "activity_log",
  "notices", "notice_sections", "lessons", "questions", "answer_keys", "daily_sets", "practice_answers", "review_items", "feedback",
  "tests", "test_sections", "test_questions", "test_keys", "test_attempts", "test_answers",
  "registers", "attendance", "homework", "homework_marks", "exams", "exam_sheets", "exam_marks", "rank_weights", "chapters", "chapter_plans", "chapter_progress", "syllabus_drafts", "pictures", "credentials", "sessions", "two_factor", "rate_limits"];
// What requests may call, and what only other functions may call
const callable = [
  "my_sections()", "my_classes()", "my_students()", "my_notices()", "my_questions()", "my_lessons()", "todays_five()", "answer_question(INT, INT, TEXT)",
  "my_tests()", "my_own_tests()", "my_papers()", "my_results()", "my_test_students()", "test_size(UUID)", "start_test(UUID)",
  "save_answers(UUID, JSON)", "hand_in(UUID)", "set_first_password(UUID, TEXT)", "delete_person(UUID)", "my_teaching()", "may_record(UUID, TEXT)", "my_homework()",
  "my_sheets()", "my_marks()", "save_register(UUID, DATE, JSON)", "remove_register(UUID, DATE)", "check_homework(UUID, JSON)",
  "add_exam(UUID, TEXT, TEXT, TEXT, INT, DATE, UUID[])", "save_marks(UUID, UUID, JSON)", "move_sheet(UUID, UUID, TEXT, TEXT)", "remove_exam(UUID)",
  "class_rank(UUID)", "chapter_fits(INT, UUID)", "my_open_questions()", "mark_chapter(UUID, INT, DATE)", "teaches(INT, TEXT)", "rework_questions(INT[])",
  "needs_approval(UUID, TEXT)", "set_approvals(UUID, TEXT[])", "mark_checked(UUID, TEXT, TEXT[])", "answer_picture(UUID, INT, TEXT, BYTEA)", "give_marks(UUID, UUID, JSON)",
];
const internal = ["covers_class(UUID[])", "weights_of(UUID)", "class_scores(UUID)", "note_whole_class()", "note_new_class()", "note_question()", "may_write(UUID)"];
/** This part of a teacher's work doesn't wait for the school. */
const FREE = (what) => `(SELECT NOT needs_approval(my_school(), '${what}'))`;
const TEACHES = `((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND ${FREE("syllabus")} AND teaches(grade, subject))`;
const rule = (table, name, body) => `
  DROP POLICY IF EXISTS ${name} ON ${table};
  CREATE POLICY ${name} ON ${table} ${body};`;
const staffManage = (table) => rule(table, "staff", `USING (${STAFF}) WITH CHECK (${STAFF})`);

module.exports = `
BEGIN;
SELECT pg_advisory_xact_lock(724001);

-- ── Tables ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS schools (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2,6}$' AND code <> 'OWN'),
  city       TEXT,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS school_years (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (school_id, name), UNIQUE (id, school_id)
);
ALTER TABLE school_years ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS one_current_year ON school_years (school_id) WHERE is_current;
CREATE TABLE IF NOT EXISTS classes (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  grade     INT NOT NULL CHECK (grade BETWEEN 1 AND 12),
  UNIQUE (school_id, grade), UNIQUE (id, school_id)
);
CREATE TABLE IF NOT EXISTS sections (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL,
  class_id  UUID NOT NULL,
  name      TEXT NOT NULL CHECK (name ~ '^[A-Z0-9]{1,10}$'),
  UNIQUE (class_id, name), UNIQUE (id, school_id),
  FOREIGN KEY (class_id, school_id) REFERENCES classes (id, school_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS users (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  UUID REFERENCES schools(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'teacher', 'student')),
  name       TEXT NOT NULL,
  sign_in_id TEXT NOT NULL UNIQUE,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_sign_in DATE,
  UNIQUE (id, school_id),
  CHECK ((role = 'owner') = (school_id IS NULL))
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ; -- when a new school year began without them
CREATE INDEX IF NOT EXISTS users_school ON users (school_id, role);
CREATE TABLE IF NOT EXISTS enrolments (
  school_id  UUID NOT NULL,
  student_id UUID NOT NULL,
  year_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  roll_no    INT CHECK (roll_no BETWEEN 1 AND 999),
  PRIMARY KEY (student_id, year_id),
  UNIQUE (section_id, year_id, roll_no),
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (year_id, school_id)    REFERENCES school_years (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS teaching (
  school_id  UUID NOT NULL,
  teacher_id UUID NOT NULL,
  year_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  subject    TEXT NOT NULL,
  PRIMARY KEY (teacher_id, year_id, section_id, subject),
  FOREIGN KEY (teacher_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (year_id, school_id)    REFERENCES school_years (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS teaching_section ON teaching (section_id, year_id);
CREATE TABLE IF NOT EXISTS activity_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id  UUID REFERENCES schools(id) ON DELETE CASCADE,
  actor_id   UUID,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action     TEXT NOT NULL,
  target_id  UUID,
  target     TEXT,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS activity_school ON activity_log (school_id, id DESC);
CREATE TABLE IF NOT EXISTS notices (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  audience    TEXT NOT NULL CHECK (audience IN ('everyone', 'teachers', 'students', 'sections')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, school_id)
);
CREATE INDEX IF NOT EXISTS notices_school ON notices (school_id, created_at DESC);
CREATE TABLE IF NOT EXISTS notice_sections (
  school_id  UUID NOT NULL,
  notice_id  UUID NOT NULL,
  section_id UUID NOT NULL,
  PRIMARY KEY (notice_id, section_id),
  FOREIGN KEY (notice_id, school_id)  REFERENCES notices (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS notice_sections_section ON notice_sections (section_id);

-- Lessons and questions belong to no school
CREATE TABLE IF NOT EXISTS lessons (
  slug      TEXT PRIMARY KEY,
  subject   TEXT NOT NULL,
  topic     TEXT NOT NULL,
  grade_min INT NOT NULL,
  grade_max INT NOT NULL CHECK (grade_min BETWEEN 1 AND grade_max AND grade_max <= 12),
  position  INT NOT NULL,
  idea      TEXT NOT NULL,
  points    TEXT[] NOT NULL,
  example   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  id      INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key     TEXT NOT NULL UNIQUE,
  lesson  TEXT NOT NULL REFERENCES lessons(slug),
  text    TEXT NOT NULL,
  options TEXT[] NOT NULL CHECK (CARDINALITY(options) = 4),
  active  BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS questions_lesson ON questions (lesson);

-- What one student did. Days are Indian days
CREATE TABLE IF NOT EXISTS daily_sets (
  school_id  UUID NOT NULL,
  student_id UUID NOT NULL,
  day        DATE NOT NULL,
  questions  INT[] NOT NULL,
  PRIMARY KEY (student_id, day),
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS practice_answers ( -- the first try of a question on a day
  school_id   UUID NOT NULL,
  student_id  UUID NOT NULL,
  question_id INT NOT NULL REFERENCES questions(id),
  day         DATE NOT NULL,
  choice      INT NOT NULL,
  correct     BOOLEAN NOT NULL,
  PRIMARY KEY (student_id, day, question_id),
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS review_items ( -- mistakes, which come back until they are known
  school_id   UUID NOT NULL,
  student_id  UUID NOT NULL,
  question_id INT NOT NULL REFERENCES questions(id),
  stage       INT NOT NULL DEFAULT 0,
  due         DATE, -- empty when known
  times_known INT NOT NULL DEFAULT 0,
  PRIMARY KEY (student_id, question_id),
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS feedback (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   UUID NOT NULL,
  student_id  UUID NOT NULL,
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at     TIMESTAMPTZ,
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS feedback_student ON feedback (student_id, created_at DESC);

-- Tests. Marks are never stored: they are counted from the answers and the key, so they can't be out of date
CREATE TABLE IF NOT EXISTS tests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  year_id      UUID NOT NULL,
  author_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name  TEXT NOT NULL,
  title        TEXT NOT NULL,
  subject      TEXT NOT NULL,
  sets         INT NOT NULL CHECK (sets BETWEEN 1 AND 4),
  minutes      INT NOT NULL CHECK (minutes BETWEEN 5 AND 300),
  wrong_marks  NUMERIC(4, 2) NOT NULL DEFAULT 0 CHECK (wrong_marks BETWEEN 0 AND 5), -- taken off for a wrong answer
  opens_at     TIMESTAMPTZ NOT NULL,
  closes_at    TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ, -- empty: a draft, which no student sees
  released_at  TIMESTAMPTZ, -- empty: students don't see marks or answers
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, school_id),
  FOREIGN KEY (year_id, school_id) REFERENCES school_years (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS tests_school ON tests (school_id, year_id);
CREATE TABLE IF NOT EXISTS test_sections (
  school_id  UUID NOT NULL,
  test_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  PRIMARY KEY (test_id, section_id),
  FOREIGN KEY (test_id, school_id)    REFERENCES tests (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS test_sections_section ON test_sections (section_id);
CREATE TABLE IF NOT EXISTS test_questions ( -- copies, so that a change in the question bank never changes a test
  id        INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id UUID NOT NULL,
  test_id   UUID NOT NULL,
  bank_id   INT REFERENCES questions(id),
  text      TEXT NOT NULL,
  options   TEXT[] NOT NULL CHECK (CARDINALITY(options) = 4),
  marks     INT NOT NULL CHECK (marks BETWEEN 1 AND 20),
  UNIQUE (id, test_id), UNIQUE (test_id, bank_id),
  FOREIGN KEY (test_id, school_id) REFERENCES tests (id, school_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS test_keys ( -- apart from the question, because students read it only after the release
  question_id  INT PRIMARY KEY,
  test_id      UUID NOT NULL,
  answer       INT CHECK (answer BETWEEN 0 AND 3), -- empty: the question was faulty and everyone gets the marks
  explanation  TEXT,
  corrected_at TIMESTAMPTZ,
  FOREIGN KEY (question_id, test_id) REFERENCES test_questions (id, test_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS test_keys_test ON test_keys (test_id);
CREATE TABLE IF NOT EXISTS test_attempts ( -- a test that someone has started can't be deleted
  school_id    UUID NOT NULL,
  test_id      UUID NOT NULL,
  student_id   UUID NOT NULL,
  set_no       INT NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handed_in_at TIMESTAMPTZ,
  PRIMARY KEY (test_id, student_id),
  FOREIGN KEY (test_id, school_id)    REFERENCES tests (id, school_id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS test_attempts_student ON test_attempts (student_id);
CREATE TABLE IF NOT EXISTS test_answers (
  test_id     UUID NOT NULL,
  student_id  UUID NOT NULL,
  question_id INT NOT NULL,
  choice      INT CHECK (choice BETWEEN 0 AND 3),
  flagged     BOOLEAN NOT NULL DEFAULT FALSE, -- the student wants to check it later
  PRIMARY KEY (test_id, student_id, question_id),
  FOREIGN KEY (test_id, student_id)  REFERENCES test_attempts (test_id, student_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id, test_id) REFERENCES test_questions (id, test_id) ON DELETE RESTRICT
);

-- Attendance: one register for a section and a day. A day without a register is not a school day
CREATE TABLE IF NOT EXISTS registers (
  school_id  UUID NOT NULL,
  year_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  day        DATE NOT NULL,
  taken_by   TEXT NOT NULL,
  taken_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (section_id, day),
  FOREIGN KEY (year_id, school_id)    REFERENCES school_years (id, school_id) ON DELETE RESTRICT,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS registers_school ON registers (school_id, day);
CREATE TABLE IF NOT EXISTS attendance (
  school_id  UUID NOT NULL,
  year_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  day        DATE NOT NULL,
  student_id UUID NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'leave')), -- late counts as present, leave doesn't count
  PRIMARY KEY (student_id, day),
  FOREIGN KEY (section_id, day)       REFERENCES registers (section_id, day) ON DELETE CASCADE,
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS attendance_register ON attendance (section_id, day);

CREATE TABLE IF NOT EXISTS homework (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   UUID NOT NULL,
  year_id     UUID NOT NULL,
  section_id  UUID NOT NULL,
  subject     TEXT NOT NULL,
  title       TEXT NOT NULL,
  details     TEXT,
  due         DATE NOT NULL,
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_at  TIMESTAMPTZ, -- empty: it doesn't count yet
  FOREIGN KEY (year_id, school_id)    REFERENCES school_years (id, school_id) ON DELETE RESTRICT,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS homework_section ON homework (section_id, year_id, due DESC);
CREATE TABLE IF NOT EXISTS homework_marks (
  school_id   UUID NOT NULL,
  homework_id UUID NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  student_id  UUID NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('done', 'part', 'missing')),
  PRIMARY KEY (homework_id, student_id),
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS homework_marks_student ON homework_marks (student_id);

-- Marks of tests and exams on paper. Each section has its own sheet, which the school approves
CREATE TABLE IF NOT EXISTS exams (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   UUID NOT NULL,
  year_id     UUID NOT NULL,
  class_id    UUID NOT NULL,
  subject     TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('test', 'half', 'annual')),
  title       TEXT NOT NULL,
  out_of      INT NOT NULL CHECK (out_of BETWEEN 5 AND 200),
  held_on     DATE NOT NULL,
  whole_class BOOLEAN NOT NULL, -- only then it counts for the rank
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, school_id),
  FOREIGN KEY (year_id, school_id)  REFERENCES school_years (id, school_id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id, school_id) REFERENCES classes (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS exams_class ON exams (class_id, year_id);
CREATE UNIQUE INDEX IF NOT EXISTS one_exam ON exams (class_id, year_id, subject, kind) WHERE kind <> 'test';
CREATE TABLE IF NOT EXISTS exam_sheets (
  school_id  UUID NOT NULL,
  exam_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  state      TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'sent', 'returned', 'approved')),
  reason     TEXT, -- why it was sent back
  sent_by    TEXT,
  sent_at    TIMESTAMPTZ,
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  PRIMARY KEY (exam_id, section_id),
  FOREIGN KEY (exam_id, school_id)    REFERENCES exams (id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS exam_sheets_section ON exam_sheets (section_id);
CREATE TABLE IF NOT EXISTS exam_marks (
  school_id  UUID NOT NULL,
  exam_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  student_id UUID NOT NULL,
  marks      NUMERIC(4, 1) CHECK (marks >= 0), -- empty: absent
  PRIMARY KEY (exam_id, student_id),
  FOREIGN KEY (exam_id, section_id)   REFERENCES exam_sheets (exam_id, section_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, school_id) REFERENCES users (id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS exam_marks_student ON exam_marks (student_id);

-- Attendance, homework, class tests, half-yearly exam, annual exam, daily practice, in percent
CREATE TABLE IF NOT EXISTS rank_weights (
  school_id UUID PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
  weights   INT[] NOT NULL CHECK (CARDINALITY(weights) = 6 AND 0 <= ALL (weights) AND weights[1] + weights[2] + weights[3] + weights[4] + weights[5] + weights[6] = 100)
);
ALTER TABLE tests ADD COLUMN IF NOT EXISTS whole_class BOOLEAN NOT NULL DEFAULT FALSE; -- set by a trigger when it is published
ALTER TABLE enrolments ADD COLUMN IF NOT EXISTS joined_at TIMESTAMPTZ; -- in this class. Empty: from the start
ALTER TABLE enrolments ALTER COLUMN joined_at SET DEFAULT NOW();

-- Chapters give a question its exact class and subject. Without a school they are shared by all schools
CREATE TABLE IF NOT EXISTS chapters (
  id        INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  grade     INT NOT NULL CHECK (grade BETWEEN 1 AND 12),
  subject   TEXT NOT NULL,
  name      TEXT NOT NULL,
  position  INT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS chapters_name ON chapters (COALESCE(school_id, '00000000-0000-0000-0000-000000000000'), grade, subject, LOWER(name));
CREATE TABLE IF NOT EXISTS chapter_plans ( -- what a school wants in a year. No row: taught, without a date
  school_id  UUID NOT NULL,
  year_id    UUID NOT NULL,
  chapter_id INT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  due        DATE,
  left_out   BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (year_id, chapter_id),
  FOREIGN KEY (year_id, school_id) REFERENCES school_years (id, school_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS chapter_progress ( -- chapters a section has finished
  school_id  UUID NOT NULL,
  year_id    UUID NOT NULL,
  section_id UUID NOT NULL,
  chapter_id INT NOT NULL REFERENCES chapters(id) ON DELETE RESTRICT,
  day        DATE NOT NULL,
  marked_by  TEXT NOT NULL,
  PRIMARY KEY (year_id, section_id, chapter_id),
  FOREIGN KEY (year_id, school_id)    REFERENCES school_years (id, school_id) ON DELETE RESTRICT,
  FOREIGN KEY (section_id, school_id) REFERENCES sections (id, school_id) ON DELETE RESTRICT
);
ALTER TABLE chapters ADD COLUMN IF NOT EXISTS topics TEXT[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS syllabus_drafts ( -- what the teachers of a class and subject propose. The syllabus itself changes only when the school approves
  school_id   UUID NOT NULL,
  year_id     UUID NOT NULL,
  grade       INT NOT NULL CHECK (grade BETWEEN 1 AND 12),
  subject     TEXT NOT NULL,
  items       JSONB NOT NULL, -- [{ id, name, topics, due, left_out, removed }], in order. Without an id: a new chapter
  state       TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'sent', 'returned')),
  reason      TEXT,
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  decided_by  TEXT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (year_id, grade, subject),
  FOREIGN KEY (year_id, school_id) REFERENCES school_years (id, school_id) ON DELETE CASCADE
);
-- A teacher sends a test, the school publishes it. Without a time: not sent, or sent back with a reason
ALTER TABLE tests ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE tests ADD COLUMN IF NOT EXISTS reason TEXT;
-- A shared question has no school and a lesson, a chapter or both. A school's question always has a chapter
ALTER TABLE questions ALTER COLUMN lesson DROP NOT NULL;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS school_id UUID REFERENCES schools(id) ON DELETE CASCADE;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS chapter_id INT REFERENCES chapters(id) ON DELETE RESTRICT;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'approved' CHECK (state IN ('draft', 'sent', 'returned', 'approved'));
ALTER TABLE questions ADD COLUMN IF NOT EXISTS reason TEXT; -- why it was sent back
ALTER TABLE questions ADD COLUMN IF NOT EXISTS author_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS author_name TEXT; -- empty: came with the platform
ALTER TABLE questions ADD COLUMN IF NOT EXISTS decided_by TEXT;
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_place;
ALTER TABLE questions ADD CONSTRAINT questions_place CHECK (chapter_id IS NOT NULL OR (lesson IS NOT NULL AND school_id IS NULL));

CREATE INDEX IF NOT EXISTS questions_chapter ON questions (chapter_id);
CREATE INDEX IF NOT EXISTS questions_school ON questions (school_id, state);

-- Never readable by a student
CREATE TABLE IF NOT EXISTS answer_keys (
  question_id INT PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  answer      INT NOT NULL CHECK (answer BETWEEN 0 AND 3),
  explanation TEXT NOT NULL
);

-- What a teacher may finish without the school's approval. The list has what does need it
ALTER TABLE schools ADD COLUMN IF NOT EXISTS approvals TEXT[] NOT NULL DEFAULT '{exams}' CHECK (approvals <@ '{syllabus,questions,tests,marks,exams}');
-- Has the school looked at what a teacher put into use? Earlier work was approved, so it was seen
ALTER TABLE questions ADD COLUMN IF NOT EXISTS checked BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE tests ADD COLUMN IF NOT EXISTS checked BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE exam_sheets ADD COLUMN IF NOT EXISTS checked BOOLEAN NOT NULL DEFAULT TRUE;
-- A syllabus that a teacher put into use stays here as 'live' until the school has looked at it. The column "earlier" has what the school saw last
ALTER TABLE syllabus_drafts ADD COLUMN IF NOT EXISTS earlier JSONB;
ALTER TABLE syllabus_drafts DROP CONSTRAINT IF EXISTS syllabus_drafts_state_check;
ALTER TABLE syllabus_drafts ADD CONSTRAINT syllabus_drafts_state_check CHECK (state IN ('draft', 'sent', 'returned', 'live'));

-- Pictures: in a question, or a student's answer. Small ones, made smaller on the device before they are sent
CREATE TABLE IF NOT EXISTS pictures (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  UUID REFERENCES schools(id) ON DELETE CASCADE, -- empty: in a question shared by all schools
  author_id  UUID REFERENCES users(id) ON DELETE SET NULL,  -- who added it to a question
  student_id UUID REFERENCES users(id) ON DELETE CASCADE,   -- or whose answer it is
  type       TEXT NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp')),
  data       BYTEA NOT NULL CHECK (OCTET_LENGTH(data) <= 500000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pictures_author ON pictures (author_id);
CREATE INDEX IF NOT EXISTS pictures_student ON pictures (student_id);

-- Kinds of questions. choice: one right option. several: all right options. number and short: marked by the platform
-- from what is accepted. long and picture: marked by a teacher, so only for tests
ALTER TABLE questions ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'choice' CHECK (kind IN ('choice', 'several', 'number', 'short', 'long', 'picture'));
ALTER TABLE questions ADD COLUMN IF NOT EXISTS picture_id UUID REFERENCES pictures(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS questions_picture ON questions (picture_id) WHERE picture_id IS NOT NULL;
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_options_check;
ALTER TABLE questions ADD CONSTRAINT questions_options_check CHECK (CARDINALITY(options) BETWEEN CASE WHEN kind IN ('choice', 'several') THEN 2 ELSE 0 END AND CASE WHEN kind IN ('choice', 'several') THEN 6 ELSE 0 END);
ALTER TABLE test_questions ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'choice' CHECK (kind IN ('choice', 'several', 'number', 'short', 'long', 'picture'));
ALTER TABLE test_questions ADD COLUMN IF NOT EXISTS picture_id UUID REFERENCES pictures(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS test_questions_picture ON test_questions (picture_id) WHERE picture_id IS NOT NULL;
ALTER TABLE test_questions DROP CONSTRAINT IF EXISTS test_questions_options_check;
ALTER TABLE test_questions ADD CONSTRAINT test_questions_options_check CHECK (CARDINALITY(options) BETWEEN CASE WHEN kind IN ('choice', 'several') THEN 2 ELSE 0 END AND CASE WHEN kind IN ('choice', 'several') THEN 6 ELSE 0 END);
-- The key of the other kinds: { right: [0, 2] }, { value, within }, { accept: ["..."] } or { model: "..." }
ALTER TABLE answer_keys ADD COLUMN IF NOT EXISTS solution JSONB;
ALTER TABLE answer_keys DROP CONSTRAINT IF EXISTS answer_keys_answer_check;
ALTER TABLE answer_keys ADD CONSTRAINT answer_keys_answer_check CHECK (answer BETWEEN 0 AND 5 AND solution IS NULL OR answer IS NULL AND solution IS NOT NULL);
ALTER TABLE test_keys ADD COLUMN IF NOT EXISTS solution JSONB;
ALTER TABLE test_keys DROP CONSTRAINT IF EXISTS test_keys_answer_check;
ALTER TABLE test_keys ADD CONSTRAINT test_keys_answer_check CHECK (answer BETWEEN 0 AND 5 AND solution IS NULL OR answer IS NULL);
ALTER TABLE answer_keys ALTER COLUMN answer DROP NOT NULL;
ALTER TABLE practice_answers ALTER COLUMN choice DROP NOT NULL;
ALTER TABLE practice_answers ADD COLUMN IF NOT EXISTS written TEXT;
ALTER TABLE test_answers DROP CONSTRAINT IF EXISTS test_answers_choice_check;
ALTER TABLE test_answers ADD CONSTRAINT test_answers_choice_check CHECK (choice BETWEEN 0 AND 5);
ALTER TABLE test_answers ADD COLUMN IF NOT EXISTS written TEXT CHECK (LENGTH(written) <= 6000); -- words, a number, or the chosen options as 0,2
ALTER TABLE test_answers ADD COLUMN IF NOT EXISTS picture_id UUID REFERENCES pictures(id) ON DELETE SET NULL;
ALTER TABLE test_answers ADD COLUMN IF NOT EXISTS given NUMERIC(4, 1) CHECK (given >= 0); -- marks from a teacher
ALTER TABLE test_answers ADD COLUMN IF NOT EXISTS remark TEXT;
ALTER TABLE test_answers ADD COLUMN IF NOT EXISTS given_by TEXT;
CREATE INDEX IF NOT EXISTS test_answers_picture ON test_answers (picture_id) WHERE picture_id IS NOT NULL;

-- Never readable by school_app
CREATE TABLE IF NOT EXISTS credentials (
  user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  password    TEXT NOT NULL,
  must_change BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS sessions (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    TEXT NOT NULL,
  previous_hash TEXT,
  confirmed     BOOLEAN NOT NULL DEFAULT FALSE,
  code_ok       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rotated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE TABLE IF NOT EXISTS two_factor (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret     TEXT NOT NULL,
  enabled_at TIMESTAMPTZ,
  last_step  BIGINT NOT NULL DEFAULT 0,
  recovery_codes TEXT[] NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  hits     INT NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);

-- ── The role that requests run as ───────────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'school_app') THEN CREATE ROLE school_app NOLOGIN; END IF;
END $$;
GRANT school_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO school_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM school_app, PUBLIC;
GRANT SELECT ON schools, school_years, classes, sections, users, enrolments, teaching, activity_log, notices, notice_sections,
  lessons, questions, daily_sets, practice_answers, review_items, feedback, answer_keys,
  tests, test_sections, test_questions, test_keys, test_attempts, test_answers,
  registers, attendance, homework, homework_marks, exams, exam_sheets, exam_marks, rank_weights, chapters, chapter_plans, chapter_progress, syllabus_drafts, pictures TO school_app; -- practice, attempts, attendance and marks are written only by the functions below
GRANT INSERT, UPDATE ON schools TO school_app;
GRANT INSERT ON school_years, activity_log, notice_sections TO school_app;
GRANT UPDATE (is_current), DELETE ON school_years TO school_app;
GRANT INSERT, DELETE ON notices, feedback TO school_app;
GRANT UPDATE (read_at) ON feedback TO school_app;
GRANT INSERT, DELETE ON tests, test_sections, test_questions TO school_app;
GRANT INSERT ON test_keys TO school_app;
GRANT UPDATE (title, sets, minutes, wrong_marks, opens_at, closes_at, published_at, released_at, sent_at, reason) ON tests TO school_app;
GRANT UPDATE (text, options, marks, kind, picture_id) ON test_questions TO school_app;
GRANT UPDATE (answer, solution, explanation, corrected_at) ON test_keys TO school_app;
GRANT INSERT (school_id, author_id, type, data) ON pictures TO school_app;
GRANT INSERT (school_id, year_id, section_id, subject, title, details, due, author_id, author_name), UPDATE (title, details, due), DELETE ON homework TO school_app;
GRANT INSERT, UPDATE ON rank_weights TO school_app;
GRANT INSERT (school_id, grade, subject, name, position, topics), UPDATE (name, position, topics), DELETE ON chapters TO school_app;
GRANT INSERT, UPDATE (items, state, reason, author_id, author_name, decided_by, changed_at, earlier), DELETE ON syllabus_drafts TO school_app;
GRANT INSERT, UPDATE ON chapter_plans TO school_app;
GRANT INSERT (key, school_id, chapter_id, text, options, kind, picture_id, state, author_id, author_name), UPDATE (chapter_id, text, options, kind, picture_id, state, reason, decided_by, active), DELETE ON questions TO school_app;
GRANT INSERT, UPDATE (answer, solution, explanation) ON answer_keys TO school_app;
GRANT INSERT, DELETE ON classes, sections, teaching TO school_app;
GRANT INSERT ON users TO school_app;
GRANT UPDATE (name, active, left_at) ON users TO school_app; -- role, school and sign-in ID never change
GRANT INSERT (school_id, student_id, year_id, section_id, roll_no), UPDATE (school_id, student_id, year_id, section_id, roll_no) ON enrolments TO school_app;

-- ── Who is asking ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION my_id() RETURNS UUID LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.user_id', TRUE), '')::uuid $$;
CREATE OR REPLACE FUNCTION my_role() RETURNS TEXT LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.role', TRUE), '') $$;
CREATE OR REPLACE FUNCTION my_school() RETURNS UUID LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.school_id', TRUE), '')::uuid $$;

-- These read past the rules, so they answer only about the person who asks
CREATE OR REPLACE FUNCTION my_sections() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.section_id FROM teaching t JOIN school_years y ON y.id = t.year_id AND y.is_current
    WHERE t.teacher_id = my_id() AND my_role() = 'teacher'
  UNION SELECT e.section_id FROM enrolments e JOIN school_years y ON y.id = e.year_id AND y.is_current
    WHERE e.student_id = my_id() AND my_role() = 'student' $$;
CREATE OR REPLACE FUNCTION my_classes() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT class_id FROM sections WHERE id IN (SELECT my_sections()) $$;
CREATE OR REPLACE FUNCTION my_students() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.student_id FROM enrolments e JOIN school_years y ON y.id = e.year_id AND y.is_current
    WHERE my_role() = 'teacher' AND e.section_id IN (SELECT my_sections()) $$;
CREATE OR REPLACE FUNCTION my_notices() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT notice_id FROM notice_sections WHERE section_id IN (SELECT my_sections()) $$;

CREATE OR REPLACE FUNCTION today() RETURNS DATE LANGUAGE sql STABLE AS $$ SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date $$;

/* Does this kind of a teacher's work wait for the school? syllabus, questions, tests, marks (class tests) or exams */
CREATE OR REPLACE FUNCTION needs_approval(school UUID, what TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE((SELECT what = ANY(s.approvals) FROM schools s WHERE s.id = school), TRUE) $$;
CREATE OR REPLACE FUNCTION set_approvals(school UUID, list TEXT[]) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT COALESCE(my_role() = 'owner' OR (my_role() = 'admin' AND school = my_school()), FALSE) THEN RETURN NULL; END IF;
  UPDATE schools SET approvals = list WHERE id = school;
  RETURN CASE WHEN FOUND THEN TRUE END;
END $$;
/* The school has looked at work that teachers put into use. A syllabus is named by its class and subject: 8/Maths */
CREATE OR REPLACE FUNCTION mark_checked(school UUID, what TEXT, ids TEXT[]) RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n INT;
BEGIN
  IF NOT COALESCE(my_role() = 'owner' OR (my_role() = 'admin' AND school = my_school()), FALSE) THEN RETURN NULL; END IF;
  CASE what
    WHEN 'questions' THEN UPDATE questions SET checked = TRUE WHERE school_id = school AND id::text = ANY(ids) AND NOT checked;
    WHEN 'tests' THEN UPDATE tests SET checked = TRUE WHERE school_id = school AND id::text = ANY(ids) AND NOT checked;
    WHEN 'marks' THEN UPDATE exam_sheets SET checked = TRUE WHERE school_id = school AND exam_id || '/' || section_id = ANY(ids) AND NOT checked;
    WHEN 'syllabus' THEN
      DELETE FROM syllabus_drafts WHERE school_id = school AND state = 'live' AND grade || '/' || subject = ANY(ids);
      UPDATE syllabus_drafts SET earlier = NULL WHERE school_id = school AND earlier IS NOT NULL AND grade || '/' || subject = ANY(ids); -- a teacher is preparing the next change already
      RETURN 1;
  END CASE;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
/* New or changed by a teacher: the school has not seen it */
CREATE OR REPLACE FUNCTION note_question() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  NEW.checked := my_role() IS DISTINCT FROM 'teacher';
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER seen BEFORE INSERT OR UPDATE OF text, options, kind, picture_id, state ON questions FOR EACH ROW EXECUTE FUNCTION note_question();

/* ── Marking. The only place where it is decided what an answer is worth ── */
/* The number somebody wrote: 1,250.5 or -3/4 or 1 1/2 or 12 cm. Empty when it is no number */
CREATE OR REPLACE FUNCTION as_number(words TEXT) RETURNS NUMERIC LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE t TEXT := REGEXP_REPLACE(BTRIM(REPLACE(REPLACE(words, ',', ''), '−', '-')), '\\s+', ' ', 'g'); p TEXT[]; n NUMERIC;
BEGIN
  p := REGEXP_MATCH(t, '^([+-]?) ?(?:(\\d{1,9}) )?(\\d{1,9}) ?/ ?(\\d{1,9})(?: ?[^\\d\\s./]\\D{0,19})?$');
  IF p IS NOT NULL THEN
    IF p[4]::numeric = 0 THEN RETURN NULL; END IF;
    n := COALESCE(p[2], '0')::numeric + p[3]::numeric / p[4]::numeric;
    RETURN CASE p[1] WHEN '-' THEN -n ELSE n END;
  END IF;
  p := REGEXP_MATCH(t, '^([+-]?) ?(\\d{1,15}(?:\\.\\d{0,10})?|\\.\\d{1,10})(?: ?[^\\d\\s./]\\D{0,19})?$');
  RETURN CASE WHEN p IS NOT NULL THEN (p[1] || p[2])::numeric END;
END $$;
/* Words without what doesn't matter: capitals, spaces and punctuation at the ends */
CREATE OR REPLACE FUNCTION plain_words(words TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS
  $$ SELECT LOWER(BTRIM(REGEXP_REPLACE(words, '\\s+', ' ', 'g'), ' .,;:!?"''()“”‘’।')) $$;
/* Is it right? Empty for the kinds that a teacher marks */
CREATE OR REPLACE FUNCTION is_right(kind TEXT, answer INT, solution JSONB, choice INT, written TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE kind WHEN 'choice' THEN COALESCE(choice = answer, FALSE)
    WHEN 'several' THEN COALESCE(written = (SELECT STRING_AGG(r, ',' ORDER BY r::int) FROM JSONB_ARRAY_ELEMENTS_TEXT(solution -> 'right') r), FALSE)
    WHEN 'number' THEN COALESCE(ABS(as_number(written) - (solution ->> 'value')::numeric) <= (solution ->> 'within')::numeric + 0.000000001, FALSE) -- 1/3 has no end
    WHEN 'short' THEN COALESCE(plain_words(written) <> '' AND (EXISTS (SELECT 1 FROM JSONB_ARRAY_ELEMENTS_TEXT(solution -> 'accept') a WHERE plain_words(a) = plain_words(written))), FALSE) END $$;
/* The marks of one answer. A question without any key was faulty, so everyone gets the marks. Nothing is taken off where there are
   no options to guess from. Empty: a teacher still has to mark it */
CREATE OR REPLACE FUNCTION marks_for(kind TEXT, marks INT, wrong NUMERIC, answer INT, solution JSONB, choice INT, written TEXT, picture UUID, given NUMERIC) RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN answer IS NULL AND solution IS NULL THEN marks WHEN choice IS NULL AND COALESCE(written, '') = '' AND picture IS NULL THEN 0
    WHEN kind IN ('long', 'picture') THEN given WHEN is_right(kind, answer, solution, choice, written) THEN marks WHEN kind IN ('choice', 'several') THEN -wrong ELSE 0 END $$;

/* What a student may be asked: questions for their class, today's five, and their open mistakes, also from an earlier class */
CREATE OR REPLACE FUNCTION my_questions() RETURNS SETOF INT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.id FROM questions q WHERE q.active AND q.state = 'approved' AND q.kind NOT IN ('long', 'picture') AND my_role() = 'student' AND (q.school_id IS NULL OR q.school_id = my_school()) AND (
    q.chapter_id IN (SELECT h.id FROM chapters h JOIN classes c ON c.grade = h.grade WHERE c.id IN (SELECT my_classes()) AND NOT EXISTS (
      SELECT 1 FROM chapter_plans p JOIN school_years y ON y.id = p.year_id AND y.is_current WHERE p.chapter_id = h.id AND p.school_id = my_school() AND p.left_out))
    OR q.chapter_id IS NULL AND q.lesson IN (SELECT l.slug FROM lessons l JOIN classes c ON c.grade BETWEEN l.grade_min AND l.grade_max WHERE c.id IN (SELECT my_classes()))
    OR q.id IN (SELECT UNNEST(d.questions) FROM daily_sets d WHERE d.student_id = my_id() AND d.day = today())
    OR q.id IN (SELECT r.question_id FROM review_items r WHERE r.student_id = my_id() AND r.due IS NOT NULL)) $$;
CREATE OR REPLACE FUNCTION my_lessons() RETURNS SETOF TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT lesson FROM questions WHERE id IN (SELECT my_questions()) $$;

/* Today's five questions, chosen once a day: new ones first, from different subjects. Then those not seen for longest.
   Once a section ticks off the chapters of a subject, questions of its other chapters come last */
CREATE OR REPLACE FUNCTION todays_five() RETURNS INT[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE five INT[];
BEGIN
  IF my_role() IS DISTINCT FROM 'student' THEN RETURN '{}'; END IF;
  SELECT d.questions INTO five FROM daily_sets d WHERE d.student_id = my_id() AND d.day = today();
  IF FOUND THEN RETURN five; END IF;
  WITH taught AS MATERIALIZED (SELECT g.chapter_id, h.subject FROM chapter_progress g JOIN school_years y ON y.id = g.year_id AND y.is_current JOIN chapters h ON h.id = g.chapter_id WHERE g.section_id IN (SELECT my_sections()))
  SELECT ARRAY_AGG(id) INTO five FROM (
    SELECT id FROM (
      SELECT q.id, seen.day, early.is, ROW_NUMBER() OVER (PARTITION BY COALESCE(h.subject, l.subject), early.is, seen.day IS NULL ORDER BY RANDOM()) AS n
      FROM questions q LEFT JOIN lessons l ON l.slug = q.lesson LEFT JOIN chapters h ON h.id = q.chapter_id
      CROSS JOIN LATERAL (SELECT h.id IS NOT NULL AND h.id NOT IN (SELECT t.chapter_id FROM taught t) AND h.subject IN (SELECT t.subject FROM taught t) AS is) early
      LEFT JOIN (SELECT a.question_id, MAX(a.day) AS day FROM practice_answers a WHERE a.student_id = my_id() GROUP BY 1) seen ON seen.question_id = q.id
      WHERE q.id IN (SELECT my_questions())) x
    ORDER BY x.is, day NULLS FIRST, n, RANDOM() LIMIT 5) chosen;
  IF five IS NULL THEN RETURN '{}'; END IF; -- nothing for this class yet
  INSERT INTO daily_sets (school_id, student_id, day, questions) VALUES (my_school(), my_id(), today(), five) ON CONFLICT DO NOTHING;
  SELECT d.questions INTO five FROM daily_sets d WHERE d.student_id = my_id() AND d.day = today(); -- another request may have been first
  RETURN five;
END $$;

/* Marks an answer and explains it. Only the first try of a day counts. A mistake comes back at once,
   after 2 days and after 5 more, and is known when it was right each time. Empty when the question isn't theirs */
DROP FUNCTION IF EXISTS answer_question(INT, INT);
CREATE OR REPLACE FUNCTION answer_question(which INT, picked INT, words TEXT DEFAULT NULL) RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k answer_keys; good BOOLEAN; counted BOOLEAN; sort TEXT; many INT;
BEGIN
  IF my_role() IS DISTINCT FROM 'student' OR NOT EXISTS (SELECT 1 FROM my_questions() m WHERE m = which) THEN RETURN NULL; END IF;
  SELECT q.kind, CARDINALITY(q.options) INTO sort, many FROM questions q WHERE q.id = which;
  IF (CASE sort WHEN 'choice' THEN COALESCE(picked NOT BETWEEN 0 AND many - 1, TRUE) ELSE COALESCE(words, '') = '' END) THEN RETURN NULL; END IF;
  SELECT * INTO k FROM answer_keys WHERE question_id = which;
  good := is_right(sort, k.answer, k.solution, picked, words);
  INSERT INTO practice_answers (school_id, student_id, question_id, day, choice, written, correct) VALUES (my_school(), my_id(), which, today(), CASE sort WHEN 'choice' THEN picked END, CASE WHEN sort <> 'choice' THEN words END, good) ON CONFLICT DO NOTHING;
  counted := FOUND;
  IF good THEN
    UPDATE review_items r SET stage = r.stage + 1, due = CASE r.stage WHEN 0 THEN today() + 2 WHEN 1 THEN today() + 5 END,
      times_known = r.times_known + (r.stage >= 2)::int WHERE r.student_id = my_id() AND r.question_id = which AND r.due <= today();
  ELSE
    INSERT INTO review_items (school_id, student_id, question_id, due) VALUES (my_school(), my_id(), which, today())
      ON CONFLICT (student_id, question_id) DO UPDATE SET stage = 0, due = today();
  END IF;
  RETURN json_build_object('correct', good, 'answer', k.answer, 'solution', k.solution, 'explanation', k.explanation, 'counted', counted);
END $$;

/* May this person put a question or a plan of this school (or a shared one) into this chapter? A teacher: only for a class and subject they teach */
CREATE OR REPLACE FUNCTION chapter_fits(which INT, of_school UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM chapters h WHERE h.id = which AND (h.school_id IS NULL OR h.school_id = of_school) AND (my_role() IN ('owner', 'admin') OR (my_role() = 'teacher' AND EXISTS (
    SELECT 1 FROM teaching t JOIN school_years y ON y.id = t.year_id AND y.is_current JOIN sections s ON s.id = t.section_id JOIN classes c ON c.id = s.class_id
    WHERE t.teacher_id = my_id() AND t.subject = h.subject AND c.grade = h.grade)))) $$;
/* Does this teacher teach the subject in any section of the class? */
CREATE OR REPLACE FUNCTION teaches(which INT, what TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM teaching t JOIN school_years y ON y.id = t.year_id AND y.is_current JOIN sections s ON s.id = t.section_id JOIN classes c ON c.id = s.class_id
    WHERE my_role() = 'teacher' AND t.teacher_id = my_id() AND t.subject = what AND c.grade = which) $$;
/* A teacher takes own questions out of use to correct them. They need a new approval */
CREATE OR REPLACE FUNCTION rework_questions(ids INT[]) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n INT;
BEGIN
  IF my_role() IS DISTINCT FROM 'teacher' THEN RETURN NULL; END IF;
  SELECT COUNT(*) INTO n FROM questions q WHERE q.id = ANY(ids) AND q.author_id = my_id() AND q.school_id = my_school() AND q.state = 'approved' AND q.active AND chapter_fits(q.chapter_id, q.school_id);
  IF n = 0 OR n <> CARDINALITY(ids) THEN RETURN NULL; END IF;
  UPDATE questions SET state = 'draft', decided_by = NULL WHERE id = ANY(ids);
  RETURN TRUE;
END $$;
/* Questions whose answer this person may write: a teacher their own, until they are sent. Without approval: always */
CREATE OR REPLACE FUNCTION my_open_questions() RETURNS SETOF INT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM questions WHERE my_role() = 'owner' OR (my_role() = 'admin' AND school_id = my_school())
    OR (my_role() = 'teacher' AND school_id = my_school() AND author_id = my_id() AND (state IN ('draft', 'returned') OR NOT needs_approval(my_school(), 'questions'))) $$;
/* A section has finished a chapter. Without a day: it has not */
CREATE OR REPLACE FUNCTION mark_chapter(which UUID, chapter INT, the_day DATE) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h chapters; s RECORD;
BEGIN
  SELECT x.school_id, c.grade, y.id AS year_id INTO s FROM sections x JOIN classes c ON c.id = x.class_id JOIN school_years y ON y.school_id = x.school_id AND y.is_current WHERE x.id = which;
  SELECT * INTO h FROM chapters WHERE id = chapter AND grade = s.grade AND (school_id IS NULL OR school_id = s.school_id);
  IF h.id IS NULL OR NOT may_record(which, h.subject) THEN RETURN NULL; END IF;
  IF the_day IS NULL THEN DELETE FROM chapter_progress WHERE year_id = s.year_id AND section_id = which AND chapter_id = chapter; RETURN TRUE; END IF;
  IF the_day > today() OR the_day < today() - 366 THEN RETURN FALSE; END IF;
  INSERT INTO chapter_progress (school_id, year_id, section_id, chapter_id, day, marked_by) SELECT s.school_id, s.year_id, which, chapter, the_day, u.name FROM users u WHERE u.id = my_id()
    ON CONFLICT (year_id, section_id, chapter_id) DO UPDATE SET day = EXCLUDED.day, marked_by = EXCLUDED.marked_by;
  RETURN TRUE;
END $$;

/* Tests of this school year. A student: published ones of their section, and those they took. A teacher: published ones
   for a section and subject they teach */
CREATE OR REPLACE FUNCTION my_tests() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT x.test_id FROM test_sections x JOIN tests t ON t.id = x.test_id AND t.published_at IS NOT NULL JOIN school_years y ON y.id = t.year_id AND y.is_current
    WHERE x.section_id IN (SELECT my_sections()) AND (my_role() = 'student' OR EXISTS (
      SELECT 1 FROM teaching g WHERE g.teacher_id = my_id() AND g.year_id = t.year_id AND g.section_id = x.section_id AND g.subject = t.subject))
  UNION SELECT a.test_id FROM test_attempts a JOIN tests t ON t.id = a.test_id JOIN school_years y ON y.id = t.year_id AND y.is_current
    WHERE a.student_id = my_id() AND my_role() = 'student' $$;
/* Tests this person may change: a teacher their own, a school admin all of the school */
CREATE OR REPLACE FUNCTION my_own_tests() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM tests WHERE my_role() = 'owner' OR (my_role() = 'admin' AND school_id = my_school()) OR (my_role() = 'teacher' AND author_id = my_id()) $$;
/* Whose work a teacher sees: students of the sections where they teach the subject of the test */
CREATE OR REPLACE FUNCTION my_test_students() RETURNS TABLE (test_id UUID, student_id UUID) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, e.student_id FROM teaching g JOIN school_years y ON y.id = g.year_id AND y.is_current
    JOIN tests t ON t.year_id = g.year_id AND t.subject = g.subject JOIN test_sections x ON x.test_id = t.id AND x.section_id = g.section_id
    JOIN enrolments e ON e.section_id = g.section_id AND e.year_id = g.year_id WHERE g.teacher_id = my_id() AND my_role() = 'teacher' $$;

/* When a student's time ends */
CREATE OR REPLACE FUNCTION ends(started TIMESTAMPTZ, minutes INT, closes TIMESTAMPTZ) RETURNS TIMESTAMPTZ LANGUAGE sql IMMUTABLE STRICT AS -- empty when not started
  $$ SELECT LEAST(started + minutes * INTERVAL '1 minute', closes) $$;
/* Tests whose marks and answers a student may see: taken and released */
CREATE OR REPLACE FUNCTION my_results() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.test_id FROM test_attempts a JOIN tests t ON t.id = a.test_id WHERE a.student_id = my_id() AND my_role() = 'student' AND t.released_at IS NOT NULL $$;
/* Tests whose questions a student may see: while they write it, and after the release */
CREATE OR REPLACE FUNCTION my_papers() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT my_results() UNION SELECT a.test_id FROM test_attempts a JOIN tests t ON t.id = a.test_id
    WHERE a.student_id = my_id() AND my_role() = 'student' AND a.handed_in_at IS NULL AND NOW() < ends(a.started_at, t.minutes, t.closes_at) $$;
CREATE OR REPLACE FUNCTION test_size(which UUID) RETURNS TABLE (questions INT, marks INT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COUNT(*)::int, COALESCE(SUM(q.marks), 0)::int FROM test_questions q WHERE q.test_id = which AND which IN (SELECT my_tests()) $$;

/* Starts a test, or does nothing when it was started before. Neighbours in the register get different sets */
CREATE OR REPLACE FUNCTION start_test(which UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t tests; place INT;
BEGIN
  IF my_role() IS DISTINCT FROM 'student' OR NOT EXISTS (SELECT 1 FROM my_tests() m WHERE m = which) THEN RETURN NULL; END IF;
  SELECT * INTO t FROM tests WHERE id = which FOR SHARE; -- waits when the teacher is just changing it
  IF t.published_at IS NULL OR t.released_at IS NOT NULL OR clock_timestamp() < t.opens_at OR clock_timestamp() >= t.closes_at THEN RETURN FALSE; END IF;
  SELECT x.n INTO place FROM (SELECT e.student_id, ROW_NUMBER() OVER (ORDER BY e.section_id, e.roll_no, e.student_id) AS n FROM enrolments e
    WHERE e.year_id = t.year_id AND e.section_id IN (SELECT s.section_id FROM test_sections s WHERE s.test_id = which)) x WHERE x.student_id = my_id();
  INSERT INTO test_attempts (school_id, test_id, student_id, set_no) VALUES (t.school_id, which, my_id(), (COALESCE(place, 1) - 1) % t.sets + 1) ON CONFLICT DO NOTHING;
  RETURN TRUE;
END $$;

/* May this student still write in this test? Two minutes of patience for a slow connection, but never after handing in or the release. Keeps the attempt locked */
CREATE OR REPLACE FUNCTION may_write(which UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t tests; a test_attempts;
BEGIN
  IF my_role() IS DISTINCT FROM 'student' THEN RETURN NULL; END IF;
  SELECT * INTO a FROM test_attempts x WHERE x.test_id = which AND x.student_id = my_id() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO t FROM tests WHERE id = which FOR SHARE;
  IF a.handed_in_at IS NOT NULL OR t.released_at IS NOT NULL OR clock_timestamp() > ends(a.started_at, t.minutes, t.closes_at) + INTERVAL '2 minutes' THEN RETURN FALSE; END IF;
  RETURN TRUE;
END $$;
/* Saves [{ id, choice, written, flagged }] */
CREATE OR REPLACE FUNCTION save_answers(which UUID, items JSON) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE can BOOLEAN := may_write(which);
BEGIN
  IF NOT COALESCE(can, FALSE) THEN RETURN can; END IF;
  INSERT INTO test_answers (test_id, student_id, question_id, choice, written, flagged)
    SELECT which, my_id(), q.id, CASE WHEN q.kind = 'choice' AND i.choice < CARDINALITY(q.options) THEN i.choice END, CASE WHEN q.kind NOT IN ('choice', 'picture') THEN NULLIF(i.written, '') END, COALESCE(i.flagged, FALSE)
    FROM json_to_recordset(items) AS i (id INT, choice INT, written TEXT, flagged BOOLEAN) JOIN test_questions q ON q.id = i.id AND q.test_id = which
    ON CONFLICT (test_id, student_id, question_id) DO UPDATE SET choice = EXCLUDED.choice, written = EXCLUDED.written, flagged = EXCLUDED.flagged;
  RETURN TRUE;
END $$;
/* The picture that answers a question, in place of an earlier one. Without data it is only taken away. Returns its id; '' = not possible now */
CREATE OR REPLACE FUNCTION answer_picture(which UUID, question INT, sort TEXT, bytes BYTEA) RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE can BOOLEAN := may_write(which); old UUID; made UUID;
BEGIN
  IF can IS NULL OR NOT EXISTS (SELECT 1 FROM test_questions q WHERE q.id = question AND q.test_id = which AND q.kind = 'picture') THEN RETURN NULL; END IF;
  IF NOT can THEN RETURN ''; END IF;
  SELECT w.picture_id INTO old FROM test_answers w WHERE w.test_id = which AND w.student_id = my_id() AND w.question_id = question;
  IF bytes IS NOT NULL THEN INSERT INTO pictures (school_id, student_id, type, data) VALUES (my_school(), my_id(), sort, bytes) RETURNING id INTO made; END IF;
  INSERT INTO test_answers (test_id, student_id, question_id, picture_id) VALUES (which, my_id(), question, made)
    ON CONFLICT (test_id, student_id, question_id) DO UPDATE SET picture_id = EXCLUDED.picture_id;
  DELETE FROM pictures WHERE id = old;
  RETURN COALESCE(made::text, 'none');
END $$;
/* Marks by hand: [{ id, marks, remark }]. The teachers of the section and subject, and staff, once the student has finished */
CREATE OR REPLACE FUNCTION give_marks(which UUID, student UUID, items JSON) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t tests; a test_attempts; who TEXT;
BEGIN
  SELECT * INTO t FROM tests WHERE id = which;
  SELECT * INTO a FROM test_attempts x WHERE x.test_id = which AND x.student_id = student;
  IF t.id IS NULL OR a.test_id IS NULL OR NOT COALESCE(my_role() = 'owner' OR (my_role() = 'admin' AND t.school_id = my_school())
      OR (my_role() = 'teacher' AND EXISTS (SELECT 1 FROM my_test_students() m WHERE m.test_id = which AND m.student_id = student)), FALSE) THEN RETURN NULL; END IF;
  IF a.handed_in_at IS NULL AND NOW() < ends(a.started_at, t.minutes, t.closes_at) + INTERVAL '2 minutes' THEN RETURN FALSE; END IF;
  SELECT name INTO who FROM users WHERE id = my_id();
  UPDATE test_answers w SET given = LEAST(i.marks, q.marks), remark = NULLIF(i.remark, ''), given_by = who FROM json_to_recordset(items) AS i (id INT, marks NUMERIC, remark TEXT) JOIN test_questions q ON q.id = i.id AND q.kind IN ('long', 'picture')
    WHERE w.test_id = which AND w.student_id = student AND w.question_id = q.id AND q.test_id = which;
  RETURN TRUE;
END $$;
CREATE OR REPLACE FUNCTION hand_in(which UUID) RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE test_attempts SET handed_in_at = NOW() WHERE test_id = which AND student_id = my_id() AND my_role() = 'student' AND handed_in_at IS NULL $$;

/* What a teacher teaches this year */
CREATE OR REPLACE FUNCTION my_teaching() RETURNS TABLE (year_id UUID, section_id UUID, subject TEXT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.year_id, t.section_id, t.subject FROM teaching t JOIN school_years y ON y.id = t.year_id AND y.is_current WHERE t.teacher_id = my_id() AND my_role() = 'teacher' $$;
/* May this person write attendance (no subject), homework or marks for a section? */
CREATE OR REPLACE FUNCTION may_record(which UUID, what TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM sections s WHERE s.id = which AND (my_role() = 'owner' OR (my_role() = 'admin' AND s.school_id = my_school())))
    OR EXISTS (SELECT 1 FROM my_teaching() t WHERE t.section_id = which AND (what IS NULL OR t.subject = what)) $$;
/* Homework a student sees: of their section this year, and what was checked for them */
CREATE OR REPLACE FUNCTION my_homework() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT h.id FROM homework h JOIN school_years y ON y.id = h.year_id AND y.is_current WHERE my_role() = 'student'
    AND (h.section_id IN (SELECT my_sections()) OR h.id IN (SELECT m.homework_id FROM homework_marks m WHERE m.student_id = my_id())) $$;
/* The sheets of a teacher: own sections, own subjects */
CREATE OR REPLACE FUNCTION my_sheets() RETURNS TABLE (exam_id UUID, section_id UUID) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT h.exam_id, h.section_id FROM my_teaching() t JOIN exams e ON e.year_id = t.year_id AND e.subject = t.subject JOIN exam_sheets h ON h.exam_id = e.id AND h.section_id = t.section_id $$;
/* Exams whose marks a student may see: approved */
CREATE OR REPLACE FUNCTION my_marks() RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.exam_id FROM exam_marks m JOIN exam_sheets h ON h.exam_id = m.exam_id AND h.section_id = m.section_id AND h.state = 'approved' WHERE m.student_id = my_id() AND my_role() = 'student' $$;

/* The functions below that change something return: empty = not theirs, false = not possible now */

/* Saves a register: [{ id, status }]. A teacher can change the last 7 days, staff the last 60 */
CREATE OR REPLACE FUNCTION save_register(which UUID, the_day DATE, items JSON) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s sections; y UUID;
BEGIN
  IF NOT may_record(which, NULL) THEN RETURN NULL; END IF;
  IF the_day > today() OR the_day <= today() - (CASE my_role() WHEN 'teacher' THEN 7 ELSE 60 END) THEN RETURN FALSE; END IF;
  SELECT * INTO s FROM sections WHERE id = which;
  SELECT id INTO y FROM school_years WHERE school_id = s.school_id AND is_current;
  INSERT INTO registers (school_id, year_id, section_id, day, taken_by) VALUES (s.school_id, y, which, the_day, (SELECT name FROM users WHERE id = my_id()))
    ON CONFLICT (section_id, day) DO UPDATE SET taken_by = EXCLUDED.taken_by, taken_at = NOW() WHERE registers.year_id = y;
  IF NOT FOUND THEN RETURN FALSE; END IF; -- a day of last year
  INSERT INTO attendance (school_id, year_id, section_id, day, student_id, status)
    SELECT s.school_id, y, which, the_day, e.student_id, i.status FROM json_to_recordset(items) AS i (id UUID, status TEXT) JOIN enrolments e ON e.student_id = i.id AND e.year_id = y AND e.section_id = which
    ON CONFLICT (student_id, day) DO UPDATE SET status = EXCLUDED.status, section_id = EXCLUDED.section_id;
  RETURN TRUE;
END $$;
CREATE OR REPLACE FUNCTION remove_register(which UUID, the_day DATE) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT may_record(which, NULL) THEN RETURN NULL; END IF;
  IF the_day <= today() - (CASE my_role() WHEN 'teacher' THEN 7 ELSE 60 END) THEN RETURN FALSE; END IF;
  DELETE FROM registers r USING school_years y WHERE r.section_id = which AND r.day = the_day AND y.id = r.year_id AND y.is_current;
  RETURN FOUND;
END $$;

/* Checks homework: [{ id, status }] */
CREATE OR REPLACE FUNCTION check_homework(which UUID, items JSON) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w homework;
BEGIN
  SELECT h.* INTO w FROM homework h JOIN school_years y ON y.id = h.year_id AND y.is_current WHERE h.id = which FOR UPDATE OF h;
  IF NOT FOUND OR NOT may_record(w.section_id, w.subject) THEN RETURN NULL; END IF;
  INSERT INTO homework_marks (school_id, homework_id, student_id, status)
    SELECT w.school_id, which, e.student_id, i.status FROM json_to_recordset(items) AS i (id UUID, status TEXT) JOIN enrolments e ON e.student_id = i.id AND e.year_id = w.year_id AND e.section_id = w.section_id
    ON CONFLICT (homework_id, student_id) DO UPDATE SET status = EXCLUDED.status;
  UPDATE homework SET checked_at = NOW() WHERE id = which;
  RETURN TRUE;
END $$;

/* Do these sections make up their whole class? Sections without students don't matter */
CREATE OR REPLACE FUNCTION covers_class(ids UUID[]) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM sections s JOIN enrolments e ON e.section_id = s.id JOIN school_years y ON y.id = e.year_id AND y.is_current JOIN users u ON u.id = e.student_id AND u.active
    WHERE s.class_id IN (SELECT x.class_id FROM sections x WHERE x.id = ANY(ids)) AND s.id <> ALL(ids)) $$;
CREATE OR REPLACE FUNCTION note_whole_class() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF my_role() = 'teacher' AND NEW.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at AND needs_approval(NEW.school_id, 'tests') THEN
    RAISE insufficient_privilege USING MESSAGE = 'only the school publishes a test';
  END IF;
  NEW.checked := NEW.published_at IS NULL OR my_role() IS DISTINCT FROM 'teacher';
  NEW.whole_class := NEW.published_at IS NOT NULL AND covers_class(ARRAY(SELECT x.section_id FROM test_sections x WHERE x.test_id = NEW.id));
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER whole_class BEFORE UPDATE OF published_at ON tests FOR EACH ROW EXECUTE FUNCTION note_whole_class();
/* Someone who changes the class in the middle of a year has not missed its earlier tests */
CREATE OR REPLACE FUNCTION note_new_class() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (SELECT class_id FROM sections WHERE id = NEW.section_id) <> (SELECT class_id FROM sections WHERE id = OLD.section_id) THEN NEW.joined_at := NOW(); END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER new_class BEFORE UPDATE OF section_id ON enrolments FOR EACH ROW EXECUTE FUNCTION note_new_class();

/* Adds an exam with a sheet for each section: the given ones, or every section with students. Half-yearly and annual exams are for the whole class */
CREATE OR REPLACE FUNCTION add_exam(which UUID, what TEXT, sort TEXT, name TEXT, top INT, on_day DATE, chosen UUID[]) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c classes; y UUID; made UUID;
BEGIN
  SELECT * INTO c FROM classes WHERE id = which;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF sort <> 'test' THEN chosen := NULL; END IF;
  IF chosen IS NULL AND NOT EXISTS (SELECT 1 FROM sections s WHERE s.class_id = which AND may_record(s.id, what)) THEN RETURN NULL; END IF;
  IF chosen IS NOT NULL AND (CARDINALITY(chosen) = 0 OR EXISTS (SELECT 1 FROM UNNEST(chosen) o WHERE NOT EXISTS (SELECT 1 FROM sections s WHERE s.id = o AND s.class_id = which AND may_record(o, what)))) THEN RETURN NULL; END IF;
  SELECT id INTO y FROM school_years WHERE school_id = c.school_id AND is_current;
  chosen := COALESCE(chosen, ARRAY(SELECT DISTINCT e.section_id FROM enrolments e JOIN sections s ON s.id = e.section_id AND s.class_id = which JOIN users u ON u.id = e.student_id AND u.active WHERE e.year_id = y));
  INSERT INTO exams (school_id, year_id, class_id, subject, kind, title, out_of, held_on, whole_class, author_id, author_name)
    VALUES (c.school_id, y, which, what, sort, name, top, on_day, covers_class(chosen) AND CARDINALITY(chosen) > 0, my_id(), (SELECT u.name FROM users u WHERE u.id = my_id())) RETURNING id INTO made;
  INSERT INTO exam_sheets (school_id, exam_id, section_id) SELECT c.school_id, made, UNNEST(chosen);
  RETURN made;
END $$;
/* Saves marks: [{ id, marks, absent }]. Neither marks nor absent: takes them away. Only before they are sent */
CREATE OR REPLACE FUNCTION save_marks(which UUID, part UUID, items JSON) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e exams; h exam_sheets;
BEGIN
  SELECT x.* INTO e FROM exams x JOIN school_years y ON y.id = x.year_id AND y.is_current WHERE x.id = which;
  SELECT * INTO h FROM exam_sheets x WHERE x.exam_id = which AND x.section_id = part FOR UPDATE;
  IF e.id IS NULL OR h.exam_id IS NULL OR NOT may_record(part, e.subject) THEN RETURN NULL; END IF;
  IF h.state NOT IN ('draft', 'returned') OR EXISTS (SELECT 1 FROM json_to_recordset(items) AS i (marks NUMERIC) WHERE i.marks > e.out_of) THEN RETURN FALSE; END IF;
  DELETE FROM exam_marks m USING json_to_recordset(items) AS i (id UUID, marks NUMERIC, absent BOOLEAN) WHERE m.exam_id = which AND m.section_id = part AND m.student_id = i.id AND i.marks IS NULL AND i.absent IS NOT TRUE;
  INSERT INTO exam_marks (school_id, exam_id, section_id, student_id, marks)
    SELECT e.school_id, which, part, i.id, CASE WHEN i.absent THEN NULL ELSE i.marks END FROM json_to_recordset(items) AS i (id UUID, marks NUMERIC, absent BOOLEAN)
      JOIN enrolments n ON n.student_id = i.id AND n.year_id = e.year_id AND n.section_id = part WHERE i.marks IS NOT NULL OR i.absent
    ON CONFLICT (exam_id, student_id) DO UPDATE SET marks = EXCLUDED.marks WHERE exam_marks.section_id = part; -- not the mark from an earlier section
  RETURN TRUE;
END $$;
/* draft or returned > sent, by who enters the marks > approved or returned, by the school admin or owner. Sent marks can be taken back */
CREATE OR REPLACE FUNCTION move_sheet(which UUID, part UUID, next TEXT, why TEXT) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e exams; h exam_sheets; who TEXT; free BOOLEAN;
BEGIN
  SELECT x.* INTO e FROM exams x JOIN school_years y ON y.id = x.year_id AND y.is_current WHERE x.id = which;
  SELECT * INTO h FROM exam_sheets x WHERE x.exam_id = which AND x.section_id = part FOR UPDATE;
  IF e.id IS NULL OR h.exam_id IS NULL OR NOT may_record(part, e.subject) OR (next = 'returned' AND my_role() = 'teacher') THEN RETURN NULL; END IF;
  free := my_role() = 'teacher' AND NOT needs_approval(e.school_id, CASE e.kind WHEN 'test' THEN 'marks' ELSE 'exams' END);
  IF next = 'approved' AND my_role() = 'teacher' AND NOT free THEN RETURN NULL; END IF;
  SELECT name INTO who FROM users WHERE id = my_id();
  IF (next = 'sent' OR (next = 'approved' AND free)) AND h.state IN ('draft', 'returned') AND NOT EXISTS (SELECT 1 FROM enrolments n JOIN users u ON u.id = n.student_id AND u.active WHERE n.section_id = part AND n.year_id = e.year_id
      AND NOT EXISTS (SELECT 1 FROM exam_marks m WHERE m.exam_id = which AND m.student_id = n.student_id)) THEN
    UPDATE exam_sheets SET state = next, reason = NULL, sent_by = who, sent_at = NOW(), decided_by = CASE next WHEN 'approved' THEN who END, decided_at = CASE next WHEN 'approved' THEN NOW() END,
      checked = next = 'sent' WHERE exam_id = which AND section_id = part;
  ELSIF next = 'draft' AND (h.state = 'sent' OR (h.state = 'approved' AND free)) THEN
    UPDATE exam_sheets SET state = 'draft' WHERE exam_id = which AND section_id = part;
  ELSIF next = 'approved' AND h.state = 'sent' OR next = 'returned' AND h.state IN ('sent', 'approved') AND why IS NOT NULL THEN
    UPDATE exam_sheets SET state = next, reason = CASE next WHEN 'returned' THEN why END, decided_by = who, decided_at = NOW(), checked = NOT free WHERE exam_id = which AND section_id = part;
  ELSE RETURN FALSE;
  END IF;
  RETURN TRUE;
END $$;
/* Removes an exam that was never sent. A teacher: only their own, and never with marks from another teacher's section */
CREATE OR REPLACE FUNCTION remove_exam(which UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e exams;
BEGIN
  SELECT * INTO e FROM exams WHERE id = which FOR UPDATE;
  IF NOT FOUND OR NOT (my_role() = 'owner' OR (my_role() = 'admin' AND e.school_id = my_school()) OR (my_role() = 'teacher' AND e.author_id = my_id())) THEN RETURN NULL; END IF;
  PERFORM 1 FROM exam_sheets h WHERE h.exam_id = which FOR UPDATE;
  IF EXISTS (SELECT 1 FROM exam_sheets h WHERE h.exam_id = which AND (h.sent_at IS NOT NULL OR (NOT may_record(h.section_id, e.subject)
      AND EXISTS (SELECT 1 FROM exam_marks m WHERE m.exam_id = which AND m.section_id = h.section_id)))) THEN RETURN FALSE; END IF;
  DELETE FROM exams WHERE id = which;
  RETURN TRUE;
END $$;

/* ── Class rank ── */
CREATE OR REPLACE FUNCTION weights_of(which UUID) RETURNS INT[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT COALESCE((SELECT w.weights FROM rank_weights w WHERE w.school_id = which), '{10,15,20,20,25,10}') $$;
/* The six parts (0 to 100, empty when there is nothing yet) and the score of each student of a class. Only for the function below: it reads everyone.
   A missed test or exam is 0. Practice is full with five questions on 5 of 7 days, over the last 28 days */
CREATE OR REPLACE FUNCTION class_scores(which UUID) RETURNS TABLE (student_id UUID, section_id UUID, parts NUMERIC[], score NUMERIC) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH c AS (SELECT c.id, c.grade, y.id AS year_id, (y.created_at AT TIME ZONE 'Asia/Kolkata')::date AS began, weights_of(c.school_id) AS weights
      FROM classes c JOIN school_years y ON y.school_id = c.school_id AND y.is_current WHERE c.id = which),
    s AS MATERIALIZED (SELECT e.student_id, e.section_id, e.joined_at, (u.created_at AT TIME ZONE 'Asia/Kolkata')::date AS made
      FROM c JOIN sections x ON x.class_id = c.id JOIN enrolments e ON e.section_id = x.id AND e.year_id = c.year_id JOIN users u ON u.id = e.student_id AND u.active),
    came AS (SELECT a.student_id, 100.0 * COUNT(*) FILTER (WHERE a.status IN ('present', 'late')) / NULLIF(COUNT(*) FILTER (WHERE a.status <> 'leave'), 0) AS v
      FROM c JOIN attendance a ON a.year_id = c.year_id WHERE a.student_id IN (SELECT s.student_id FROM s) GROUP BY 1),
    did AS (SELECT m.student_id, 100.0 * AVG(CASE m.status WHEN 'done' THEN 1 WHEN 'part' THEN 0.5 ELSE 0 END) AS v
      FROM c JOIN homework h ON h.year_id = c.year_id AND h.checked_at IS NOT NULL JOIN homework_marks m ON m.homework_id = h.id WHERE m.student_id IN (SELECT s.student_id FROM s) GROUP BY 1),
    t AS MATERIALIZED (SELECT t.id, t.wrong_marks, t.closes_at, (SELECT SUM(n.marks) FROM test_questions n WHERE n.test_id = t.id) AS total FROM c JOIN tests t ON t.year_id = c.year_id AND t.whole_class AND t.released_at IS NOT NULL
      WHERE EXISTS (SELECT 1 FROM test_sections x JOIN sections z ON z.id = x.section_id WHERE x.test_id = t.id AND z.class_id = c.id)),
    got AS (SELECT a.test_id, a.student_id, GREATEST(0, COALESCE(SUM(marks_for(n.kind, n.marks, t.wrong_marks, k.answer, k.solution, w.choice, w.written, w.picture_id, w.given)), 0)) AS marks
      FROM t JOIN test_attempts a ON a.test_id = t.id JOIN test_questions n ON n.test_id = t.id JOIN test_keys k ON k.question_id = n.id
      LEFT JOIN test_answers w ON w.test_id = a.test_id AND w.student_id = a.student_id AND w.question_id = n.id GROUP BY 1, 2),
    written AS (SELECT s.student_id, 'test' AS kind, 100.0 * COALESCE(g.marks, 0) / t.total AS v FROM s JOIN t ON s.joined_at IS NULL OR s.joined_at <= t.closes_at LEFT JOIN got g ON g.test_id = t.id AND g.student_id = s.student_id
      UNION ALL SELECT m.student_id, e.kind, 100.0 * COALESCE(m.marks, 0) / e.out_of FROM c JOIN exams e ON e.class_id = c.id AND e.year_id = c.year_id AND e.whole_class JOIN exam_marks m ON m.exam_id = e.id
        WHERE NOT EXISTS (SELECT 1 FROM exam_sheets h WHERE h.exam_id = e.id AND h.state <> 'approved')),
    wrote AS (SELECT w.student_id, AVG(w.v) FILTER (WHERE w.kind = 'test') AS test, AVG(w.v) FILTER (WHERE w.kind = 'half') AS half, AVG(w.v) FILTER (WHERE w.kind = 'annual') AS annual FROM written w GROUP BY 1),
    days AS (SELECT d.student_id, COUNT(*) AS n FROM (SELECT p.student_id, p.day FROM practice_answers p WHERE p.day > today() - 28 AND p.student_id IN (SELECT s.student_id FROM s) GROUP BY 1, 2 HAVING COUNT(*) >= 5) d GROUP BY 1),
    tried AS (SELECT s.student_id, LEAST(100, 100.0 * COALESCE(d.n, 0) / CEIL(LEAST(28, today() - GREATEST(s.made, c.began) + 1) * 5 / 7.0)) AS v
      FROM c CROSS JOIN s LEFT JOIN days d ON d.student_id = s.student_id WHERE EXISTS (SELECT 1 FROM days)),
    p AS MATERIALIZED (SELECT s.student_id, s.section_id, ARRAY[came.v, did.v, wrote.test, wrote.half, wrote.annual, tried.v] AS parts
      FROM s LEFT JOIN came USING (student_id) LEFT JOIN did USING (student_id) LEFT JOIN wrote USING (student_id) LEFT JOIN tried USING (student_id)),
    has AS (SELECT COALESCE(SUM(x.w), 0) AS w FROM (SELECT (SELECT c.weights[i] FROM c) AS w FROM GENERATE_SERIES(1, 6) i WHERE EXISTS (SELECT 1 FROM p WHERE p.parts[i] IS NOT NULL)) x)
  SELECT p.student_id, p.section_id, p.parts, (SELECT CASE WHEN SUM(c.weights[i]) > 0 AND SUM(c.weights[i]) * 2 >= (SELECT has.w FROM has) THEN ROUND(SUM(c.weights[i] * p.parts[i]) / SUM(c.weights[i]), 1) END
    FROM c, GENERATE_SERIES(1, 6) i WHERE p.parts[i] IS NOT NULL) FROM p $$; -- no score with less than half of what the class has

/* The rank of a class. Staff and its teachers: everyone. A student of the class: the top 10 without their ids, and themselves.
   Equal scores share a place. A group of equals that doesn't fit into the top 10 is not shown to students */
CREATE OR REPLACE FUNCTION class_rank(which UUID) RETURNS TABLE (student_id UUID, name TEXT, section TEXT, place INT, score NUMERIC, parts NUMERIC[], me BOOLEAN, total INT, next_score NUMERIC, top_score NUMERIC)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE everyone BOOLEAN := COALESCE(my_role() = 'owner' OR (my_role() = 'admin' AND EXISTS (SELECT 1 FROM classes c WHERE c.id = which AND c.school_id = my_school()))
  OR (my_role() = 'teacher' AND which IN (SELECT my_classes())), FALSE);
BEGIN
  IF NOT everyone AND NOT COALESCE(my_role() = 'student' AND which IN (SELECT my_classes()), FALSE) THEN RETURN; END IF;
  RETURN QUERY WITH r AS MATERIALIZED (SELECT x.*, RANK() OVER (ORDER BY x.score DESC NULLS LAST) AS n, COUNT(*) OVER (ORDER BY x.score DESC NULLS LAST) AS upto FROM class_scores(which) x)
    SELECT CASE WHEN everyone OR r.student_id = my_id() THEN r.student_id END, u.name, c.grade || ' ' || s.name, CASE WHEN r.score IS NOT NULL THEN r.n::int END, r.score, r.parts, COALESCE(r.student_id = my_id(), FALSE),
      (SELECT COUNT(o.score)::int FROM r o), CASE WHEN r.student_id = my_id() THEN (SELECT MIN(o.score) FROM r o WHERE o.score > r.score) END, (SELECT MIN(o.score) FROM r o WHERE o.upto <= 10)
    FROM r JOIN users u ON u.id = r.student_id JOIN sections s ON s.id = r.section_id JOIN classes c ON c.id = s.class_id
    WHERE everyone OR r.student_id = my_id() OR (r.score IS NOT NULL AND r.upto <= 10) ORDER BY r.n, u.name;
END $$;

/* Gives someone else a new first password. The owner: anyone. A school admin: their teachers and students. */
CREATE OR REPLACE FUNCTION set_first_password(target UUID, new_hash TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = target AND u.id <> my_id()
      AND (my_role() = 'owner' OR (my_role() = 'admin' AND u.school_id = my_school() AND u.role IN ('teacher', 'student')))) THEN
    RAISE insufficient_privilege USING MESSAGE = 'not allowed to set this password';
  END IF;
  INSERT INTO credentials (user_id, password) VALUES (target, new_hash)
    ON CONFLICT (user_id) DO UPDATE SET password = new_hash, must_change = TRUE;
  DELETE FROM sessions WHERE user_id = target;
  DELETE FROM two_factor WHERE user_id = target;
END $$;
-- For good, with all records. Only a paused account. The log keeps what was done, without the name
CREATE OR REPLACE FUNCTION delete_person(target UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE person users;
BEGIN
  SELECT * INTO person FROM users u WHERE u.id = $1 AND u.id <> my_id()
    AND ((my_role() = 'owner' AND u.role <> 'owner') OR (my_role() = 'admin' AND u.school_id = my_school() AND u.role IN ('teacher', 'student'))) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF person.active THEN RETURN FALSE; END IF;
  UPDATE activity_log l SET target = 'Deleted person' WHERE l.target_id = $1;
  DELETE FROM users u WHERE u.id = $1;
  RETURN TRUE;
END $$;
REVOKE ALL ON FUNCTION ${[...callable, ...internal].join(", ")} FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ${callable.join(", ")} TO school_app;

-- ── Rules ───────────────────────────────────────────────────────────────────
${secured.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join("\n")}
${rule("schools", "own", `FOR SELECT USING (${OWNER} OR id = ${SCHOOL})`)}
${rule("schools", "owner", `USING (${OWNER}) WITH CHECK (${OWNER})`)}
${rule("school_years", "own", `FOR SELECT USING (school_id = ${SCHOOL})`)}
${staffManage("school_years")}
${staffManage("classes")}
${rule("classes", "mine", "FOR SELECT USING (id IN (SELECT my_classes()))")}
${staffManage("sections")}
${rule("sections", "mine", "FOR SELECT USING (id IN (SELECT my_sections()))")}

${rule("users", "self", `FOR SELECT USING (id = ${ME})`)}
${rule("users", "staff_read", `FOR SELECT USING (${STAFF})`)}
${rule("users", "my_students", "FOR SELECT USING (id IN (SELECT my_students()))")}
${rule("users", "add", `FOR INSERT WITH CHECK ((${OWNER} AND role <> 'owner') OR (${ADMIN} AND role IN ('teacher', 'student')))`)}
${rule("users", "change", `FOR UPDATE USING (id <> ${ME} AND (${OWNER} OR (${ADMIN} AND role IN ('teacher', 'student'))))`)}

${rule("enrolments", "own", `FOR SELECT USING (student_id = ${ME})`)}
${rule("enrolments", "my_sections", "FOR SELECT USING ((SELECT my_role()) = 'teacher' AND student_id IN (SELECT my_students()) AND section_id IN (SELECT my_sections()))")}
${rule("enrolments", "staff", `USING (${STAFF}) WITH CHECK (${STAFF} AND student_id IN (SELECT id FROM users WHERE role = 'student'))`)}
${rule("teaching", "own", `FOR SELECT USING (teacher_id = ${ME})`)}
${rule("teaching", "staff", `USING (${STAFF}) WITH CHECK (${STAFF} AND teacher_id IN (SELECT id FROM users WHERE role = 'teacher'))`)}

-- A teacher writes only to sections they teach. Staff write to anyone in the school. Nobody writes in another's name
${rule("notices", "read", `FOR SELECT USING (${STAFF} OR (school_id = ${SCHOOL} AND (author_id = ${ME} OR audience = 'everyone'
  OR (audience = 'teachers' AND (SELECT my_role()) = 'teacher') OR (audience = 'students' AND (SELECT my_role()) = 'student')
  OR (audience = 'sections' AND id IN (SELECT my_notices())))))`)}
${rule("notices", "write", `FOR INSERT WITH CHECK (author_id = ${ME} AND (${STAFF}
  OR ((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND audience = 'sections')))`)}
${rule("notices", "remove", `FOR DELETE USING (${STAFF} OR ((SELECT my_role()) = 'teacher' AND author_id = ${ME}))`)}
${rule("notice_sections", "read", `FOR SELECT USING (${STAFF} OR section_id IN (SELECT my_sections()))`)}
${rule("notice_sections", "write", `FOR INSERT WITH CHECK (notice_id IN (SELECT id FROM notices WHERE author_id = ${ME})
  AND (${STAFF} OR ((SELECT my_role()) = 'teacher' AND section_id IN (SELECT my_sections()))))`)}

-- Questions. Teachers and staff read the approved ones with their answers. A teacher sees unapproved ones only of their own, and can't approve
${rule("lessons", "staff_read", "FOR SELECT USING ((SELECT my_role()) IN ('owner', 'admin', 'teacher'))")}
${rule("questions", "staff_read", `FOR SELECT USING (${STAFF} OR ((SELECT my_role()) IN ('admin', 'teacher') AND school_id IS NULL)
  OR ((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND (state = 'approved' OR author_id = ${ME})))`)}
${rule("questions", "add", `FOR INSERT WITH CHECK (author_id = ${ME} AND chapter_fits(chapter_id, school_id) AND (${STAFF} OR ((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND (state = 'draft' OR ${FREE("questions")}))))`)}
${rule("questions", "change", `FOR UPDATE USING (${STAFF} OR ((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND author_id = ${ME} AND (state <> 'approved' OR ${FREE("questions")})))
  WITH CHECK ((${STAFF} OR ((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND author_id = ${ME} AND (state <> 'approved' OR ${FREE("questions")}))) AND (chapter_id IS NULL OR chapter_fits(chapter_id, school_id)))`)}
${rule("questions", "remove", `FOR DELETE USING (state <> 'approved' AND (${STAFF} OR ((SELECT my_role()) = 'teacher' AND author_id = ${ME})))`)}
${rule("answer_keys", "staff_read", "FOR SELECT USING ((SELECT my_role()) IN ('owner', 'admin', 'teacher') AND question_id IN (SELECT id FROM questions))")}
${rule("answer_keys", "add", "FOR INSERT WITH CHECK (question_id IN (SELECT my_open_questions()))")}
${rule("answer_keys", "change", "FOR UPDATE USING (question_id IN (SELECT my_open_questions()))")}

-- Syllabus. Everyone in a school reads its chapters and dates. Progress: the people of the section
${rule("chapters", "read", `FOR SELECT USING (${OWNER} OR school_id IS NULL OR school_id = ${SCHOOL})`)}
${staffManage("chapters")}
${rule("chapters", "teachers", `USING (${TEACHES}) WITH CHECK (${TEACHES})`)}
${rule("chapter_plans", "read", `FOR SELECT USING (${OWNER} OR school_id = ${SCHOOL})`)}
${rule("chapter_plans", "staff", `USING (${STAFF}) WITH CHECK (${STAFF} AND chapter_fits(chapter_id, school_id))`)}
${["INSERT", "UPDATE"].map((what) => rule("chapter_plans", `teachers_${what.toLowerCase()}`, `FOR ${what} ${what === "UPDATE" ? `USING (school_id = ${SCHOOL} AND ${FREE("syllabus")} AND chapter_fits(chapter_id, school_id)) ` : ""}WITH CHECK (
  (SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL} AND ${FREE("syllabus")} AND chapter_fits(chapter_id, school_id) AND year_id IN (SELECT id FROM school_years WHERE is_current))`)).join("")}
${rule("chapter_progress", "read", `FOR SELECT USING (${STAFF} OR section_id IN (SELECT my_sections()))`)}

-- A proposal belongs to the teachers of the class and subject together. They can write and send it, never decide
${rule("syllabus_drafts", "staff", `USING (${STAFF}) WITH CHECK (${STAFF})`)}
${rule("syllabus_drafts", "teachers", `USING (school_id = ${SCHOOL} AND teaches(grade, subject)) WITH CHECK (school_id = ${SCHOOL} AND teaches(grade, subject) AND author_id = ${ME}
  AND year_id IN (SELECT id FROM school_years WHERE is_current))`)}

-- Pictures. Who may see the question or the answer may see its picture
${rule("pictures", "read", `FOR SELECT USING (${OWNER} OR ${ADMIN} OR author_id = ${ME} OR student_id = ${ME} OR EXISTS (SELECT 1 FROM questions x WHERE x.picture_id = pictures.id)
  OR EXISTS (SELECT 1 FROM test_questions x WHERE x.picture_id = pictures.id) OR EXISTS (SELECT 1 FROM test_answers x WHERE x.picture_id = pictures.id))`)}
${rule("pictures", "add", `FOR INSERT WITH CHECK (author_id = ${ME} AND (${OWNER} OR ((SELECT my_role()) IN ('admin', 'teacher') AND school_id = ${SCHOOL})))`)}

-- Tests. A teacher makes them for sections where they teach the subject, and changes only their own
${rule("tests", "read", `FOR SELECT USING (${STAFF} OR (author_id = ${ME} AND (SELECT my_role()) = 'teacher') OR id IN (SELECT my_tests()))`)}
${rule("tests", "add", `FOR INSERT WITH CHECK (author_id = ${ME} AND published_at IS NULL AND released_at IS NULL AND (${STAFF} OR ((SELECT my_role()) = 'teacher' AND school_id = ${SCHOOL}
  AND subject IN (SELECT g.subject FROM teaching g WHERE g.teacher_id = ${ME}))))`)}
${rule("tests", "change", "FOR UPDATE USING (id IN (SELECT my_own_tests()))")}
${rule("tests", "remove", "FOR DELETE USING (id IN (SELECT my_own_tests()))")}
${rule("test_sections", "read", `FOR SELECT USING (${STAFF} OR section_id IN (SELECT my_sections()))`)}
${rule("test_sections", "add", `FOR INSERT WITH CHECK (test_id IN (SELECT my_own_tests()) AND ((SELECT my_role()) IN ('owner', 'admin') OR EXISTS (
  SELECT 1 FROM teaching g JOIN tests t ON t.year_id = g.year_id AND t.subject = g.subject WHERE t.id = test_sections.test_id AND g.teacher_id = ${ME} AND g.section_id = test_sections.section_id)))`)}
${rule("test_sections", "remove", "FOR DELETE USING (test_id IN (SELECT my_own_tests()))")}
${["test_questions", "test_keys"].map((t) => rule(t, "manage", "USING (test_id IN (SELECT my_own_tests())) WITH CHECK (test_id IN (SELECT my_own_tests()))")
  + rule(t, "teacher_read", "FOR SELECT USING ((SELECT my_role()) = 'teacher' AND test_id IN (SELECT my_tests()))")
  + rule(t, "student_read", `FOR SELECT USING (test_id IN (SELECT ${t === "test_keys" ? "my_results" : "my_papers"}()))`)).join("")}
${rule("test_attempts", "read", `FOR SELECT USING (${STAFF} OR student_id = ${ME} OR (test_id, student_id) IN (SELECT m.test_id, m.student_id FROM my_test_students() m))`)}
${rule("test_answers", "read", `FOR SELECT USING (student_id = ${ME} OR ((SELECT my_role()) <> 'student' AND (test_id, student_id) IN (SELECT a.test_id, a.student_id FROM test_attempts a)))`)}

-- Attendance, homework and marks. A teacher: own sections, and for homework and marks own subjects. Almost everything is written by the functions above
${rule("registers", "read", `FOR SELECT USING (${STAFF} OR (year_id, section_id) IN (SELECT t.year_id, t.section_id FROM my_teaching() t))`)}
${rule("attendance", "read", `FOR SELECT USING (${STAFF} OR student_id = ${ME} OR student_id IN (SELECT my_students()) OR (year_id, section_id) IN (SELECT t.year_id, t.section_id FROM my_teaching() t))`)}
${rule("homework", "read", `FOR SELECT USING (${STAFF} OR (year_id, section_id, subject) IN (SELECT * FROM my_teaching()) OR id IN (SELECT my_homework()))`)}
${rule("homework", "add", `FOR INSERT WITH CHECK (author_id = ${ME} AND checked_at IS NULL AND year_id IN (SELECT id FROM school_years WHERE is_current) AND may_record(section_id, subject))`)}
${["UPDATE", "DELETE"].map((what) => rule("homework", what === "UPDATE" ? "change" : "remove", `FOR ${what} USING (${STAFF} OR (year_id, section_id, subject) IN (SELECT * FROM my_teaching()))`)).join("")}
${rule("homework_marks", "read", `FOR SELECT USING (student_id = ${ME} OR ((SELECT my_role()) <> 'student' AND homework_id IN (SELECT id FROM homework)))`)}
${rule("exams", "read", `FOR SELECT USING (${STAFF} OR id IN (SELECT m.exam_id FROM my_sheets() m) OR id IN (SELECT my_marks()))`)}
${rule("exam_sheets", "read", `FOR SELECT USING (${STAFF} OR (exam_id, section_id) IN (SELECT * FROM my_sheets()))`)}
${rule("exam_marks", "read", `FOR SELECT USING (${STAFF} OR (exam_id, section_id) IN (SELECT * FROM my_sheets()) OR (student_id = ${ME} AND exam_id IN (SELECT my_marks())))`)}
${rule("rank_weights", "read", `FOR SELECT USING (${OWNER} OR school_id = ${SCHOOL})`)}
${staffManage("rank_weights")}

-- Practice: the student. Teachers and staff read the answers, for the student's profile
${rule("lessons", "mine", "FOR SELECT USING (slug IN (SELECT my_lessons()))")}
${rule("questions", "mine", "FOR SELECT USING (id IN (SELECT my_questions()))")}
${["daily_sets", "practice_answers", "review_items"].map((t) => rule(t, "own", `FOR SELECT USING (student_id = ${ME})`)).join("")}
${rule("practice_answers", "teachers", `FOR SELECT USING (${STAFF} OR student_id IN (SELECT my_students()))`)}

-- Feedback: the student, the teacher who wrote it while they teach the student, and staff
${rule("feedback", "read", `FOR SELECT USING (${STAFF} OR student_id = ${ME} OR (author_id = ${ME} AND student_id IN (SELECT my_students())))`)}
${rule("feedback", "write", `FOR INSERT WITH CHECK ((SELECT my_role()) = 'teacher' AND author_id = ${ME} AND read_at IS NULL AND EXISTS (
  SELECT 1 FROM teaching t JOIN enrolments e ON e.section_id = t.section_id AND e.year_id = t.year_id JOIN school_years y ON y.id = t.year_id AND y.is_current
  WHERE t.teacher_id = ${ME} AND e.student_id = feedback.student_id AND t.subject = feedback.subject))`)}
${rule("feedback", "seen", `FOR UPDATE USING (student_id = ${ME})`)}
${rule("feedback", "remove", `FOR DELETE USING (${STAFF} OR (author_id = ${ME} AND student_id IN (SELECT my_students())))`)}

-- Nobody can change or remove a line of the log
${rule("activity_log", "staff_read", `FOR SELECT USING (${STAFF})`)}
${rule("activity_log", "add", `FOR INSERT WITH CHECK (actor_id = ${ME} AND actor_role = (SELECT my_role()) AND (${OWNER} OR school_id = ${SCHOOL}))`)}
COMMIT;
`;
