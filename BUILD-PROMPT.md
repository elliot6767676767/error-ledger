# Build prompt: Error Ledger

Copy everything below the line into your AI coding tool. Where it says "Do not" or "Must", treat it as a hard requirement.

---

You are building **Error Ledger**, a web app for students that turns every question they get wrong into a study item. Students log mistakes, classify why they happened, review them on a spaced-repetition schedule until they are mastered, and see patterns in their errors. A virtual pet that the student adopts stays healthy only while they keep studying, and dies if they stop.

Read this entire prompt before writing code. Build exactly what is described. If something is ambiguous, choose the simplest option that matches the rest of the spec and write the decision down in `DECISIONS.md`. Do not add features that are not listed here.

## 1. Tech stack (use exactly this)

- **Frontend:** React 18 + TypeScript (strict mode) + Vite. React Router for routes. Tailwind CSS for styling.
- **Backend:** Supabase: Auth (email + password), Postgres database with Row Level Security, Storage (question photos), Edge Functions (AI calls and scheduled jobs).
- **AI:** Anthropic Claude API, called **only** from a Supabase Edge Function. The API key lives in Edge Function secrets. It must never appear in frontend code, the browser bundle, or the repository. Use model `claude-sonnet-5-5` for diagnosis, explanations, variants and coaching, and `claude-haiku-5-5` for quiz question generation.
- **Testing:** Vitest for unit tests, Playwright for end-to-end tests.
- **Dates:** `date-fns` and `date-fns-tz`. All "day" logic uses the **student's own timezone**, stored on their profile.
- Mobile-first, responsive from 360px to 1440px wide. No horizontal scrolling at any width.

## 2. Data model (Postgres)

Every table has `id uuid primary key default gen_random_uuid()`, `created_at timestamptz default now()`, `updated_at timestamptz default now()`. Every table except `animals` has `user_id uuid references auth.users not null` and an RLS policy so a user can only select, insert, update and delete **their own rows**. Write the RLS policies in the migration and test them.

### `profiles`
| column | type | notes |
|---|---|---|
| user_id | uuid PK | = auth user id |
| first_name | text | required, 1–40 chars |
| level | enum | `P1`–`P6`, `S1`–`S4`, `JC1`, `JC2`; required |
| subjects | text[] | 1+ of: English, Chinese, Higher Chinese, Math, Science, History, Literature, Geography, Physics, Chemistry, Biology |
| timezone | text | IANA name, detected from the browser at sign-up, editable in settings |
| reminders_enabled | boolean | default false |
| vacation_days_used | int | default 0, resets each term (see 8.6) |
| term_start | date | default the sign-up date |
| onboarding_done | boolean | default false |

### `mistakes`
| column | type | notes |
|---|---|---|
| subject | text | required, one of the student's subjects (see `profiles.subjects`) |
| topic | text | optional, max 80 |
| source | text | optional, max 120 (e.g. "Practice test 3, Q14") |
| question | text | required, max 4000 |
| question_image_path | text | optional, Supabase Storage path |
| my_answer | text | optional, max 2000 |
| correct_answer | text | required, max 4000 |
| error_type | enum | `concept`, `method`, `careless`, `misread`, `memory`, `time`; nullable (filled in at first review if skipped) |
| root_cause | text | optional, max 1000 |
| fix | text | optional, max 1000 |
| confidence | enum | `sure`, `unsure`, `guessed`; nullable |
| is_near_miss | boolean | default false (got it right but guessed) |
| origin | enum | `manual`, `quiz`, `bulk`, `import`, `example` |
| status | enum | `active`, `mastered`, `draft` |
| interval_days | numeric | default 0 |
| ease | numeric | default 2.5 |
| reps | int | default 0 |
| lapses | int | default 0 |
| due_at | timestamptz | default now() |
| last_reviewed_at | timestamptz | nullable |

### `reviews`
One row per grading event: `mistake_id` (FK, cascade delete), `grade` int 0–3, `reviewed_at` timestamptz, `session_id` uuid.

### `exams`
`name` text required, `subject` text required (matched case-insensitively against `mistakes.subject`), `exam_date` date required.

### `animals` (seed table, read-only for users)
`id` text PK, `name`, `emoji`, `trait_text`, `decay_per_day` int, `gain_multiplier` numeric, `unlock_rule` text nullable. Seed with the rows in section 8.2.

### `pets`
`animal_id` FK, `name` text 1–20 chars, `health` int 0–100, `status` enum `alive`, `dying` (health 0, inside the rescue window), `dead`, `rescue_deadline` timestamptz nullable, `adopted_at`, `died_at` nullable, `last_decay_date` date (the last local date decay was applied). **A user has at most one pet with status `alive` or `dying`.** Enforce it with a partial unique index.

### `activity_days`
`local_date` date, `reviews_count` int, `mistakes_logged` int, `quizzes_completed` int, `sessions_completed` int. Unique on `(user_id, local_date)`. Updated whenever activity happens; this is what pet decay and streaks read.

### `drafts`
One per user: `payload jsonb` (the unfinished log form), `updated_at`.

## 3. Authentication and login page

### Routes
`/login`, `/signup`, `/forgot-password`, `/reset-password`, `/onboarding/level`, `/onboarding/pet`. Every other route requires a session; without one, redirect to `/login?next=<original path>` and return there after login.

### Log in (`/login`)
- Tabs at the top: **Log in** | **Create account**.
- Fields: Email, Password (with a **Show/Hide** toggle), "Keep me logged in" checkbox (checked by default; when unchecked, the session ends when the browser closes), "Forgot password?" link.
- Validation runs on submit, then on every change after the first failed submit:
  - Email empty or invalid: "Enter an email like name@school.edu."
  - Password empty: "Enter your password."
  - Wrong credentials: show **one** message under the form: "That email and password don't match. Try again or reset your password." Never say which one was wrong.
  - After 5 failed attempts in 10 minutes, disable the button for 60 seconds and show a countdown.
- Submit button shows a spinner and is disabled while the request runs. It must never double-submit.
- Left half on desktop (top on mobile): brand panel with the tagline "Get it ~~wrong~~ once. Get it **right** for good." and an animated pet.

### Create account (`/signup`)
- Step label: "Step 1 of 3 · Account".
- Fields: First name, Email, Password (Show/Hide toggle, strength meter with 4 segments: Weak / Fair / Good / Strong).
- Rules: first name 1–40 chars; valid email; password at least 8 characters. Email already registered: "An account with this email already exists. Log in instead?" with a link.
- Supabase email confirmation is **on**. After sign-up, show "Check your inbox to confirm your email." Once confirmed, the first login goes to `/onboarding/pet`.
- Save the browser's timezone (`Intl.DateTimeFormat().resolvedOptions().timeZone`) to the profile.

### Forgot / reset password
- `/forgot-password`: email field, then **always** show "If an account exists for that email, we've sent a reset link." (never reveal whether an account exists).
- `/reset-password`: new password + confirm, same rules as sign-up, then log in and go to `/today`.

### Level and subjects (`/onboarding/level`)
- "Step 2 of 3 · Level and subjects".
- Level: chip buttons grouped as Primary (P1–P6), Secondary (S1–S4), Junior College (JC1, JC2). Exactly one must be chosen ("Choose your level.").
- Subjects: toggle chips for English, Chinese, Higher Chinese, Math, Science, History, Literature, Geography, Physics, Chemistry, Biology. At least one ("Pick at least one subject.").
- Picking a level pre-selects defaults until the student changes a subject themselves: P1–P2 English, Chinese, Math; P3–P6 adds Science; S1–S2 English, Chinese, Math, Science, History, Literature, Geography; S3–S4 and JC English, Chinese, Math, Physics, Chemistry, Biology.
- Editable later in Settings. Review questions, quizzes and subject pickers all use these.

### Pick your animal (`/onboarding/pet`)
- "Step 3 of 3 · Your study pet".
- Grid of all 8 animals (4 columns on desktop, 2 on mobile). Each tile shows emoji, name and trait. Locked animals are greyed out with a "LOCKED" label and their unlock rule; clicking one shows the rule, never selects it.
- Name field (1–20 chars, defaults to the animal's name if left blank; strip leading and trailing spaces; block names that are only spaces).
- **Adopt [name]** button creates the pet at health 100, sets `onboarding_done = true`, goes to `/today`.
- A user cannot reach any app page until `onboarding_done` is true.

## 4. App layout

**This section overrides any other navigation described elsewhere in this prompt.** Where other sections mention Today, Log, Review or Library, they live inside these five tabs: Today → Dashboard, Log + Library → Mistakes, Review + Quiz → Revise.

- A sticky **top tab bar** on every signed-in page: logo on the left, then five tabs, then a pet chip (emoji + health /100) on the right that opens the Dashboard. On phones the tabs scroll sideways inside the bar; the wordmark hides below 640px. Each tab has its own route: `/dashboard`, `/notes`, `/revise`, `/mistakes`, `/insights`.
- **Dashboard:** "Hi [name]" with level, age and subjects and a **Change level, age or subjects** link (opens the same level chips, age field and subject chips as sign-up, inline, with Save and Cancel). Then one row with the streak counter, the last-7-days squares and, right beside them, the pet with its health box (health /100, bar, state, Change pet). Then a rescue banner or "dies in N days" line, buttons **Start a review session** and **Log a mistake**, a "How to improve" card (up to 3 tips) and a "How [pet] stays alive" rules card. Log out at the bottom.
- **My notes:** notes for things the student doesn't understand. (1) "What don't you understand?": subject dropdown + text box + **Make a note with Claude**, which streams a note with exactly four headings (In simple words / Step by step / Example / Common mistake to avoid, max 220 words, pitched at the student's level and age, Chinese notes in Chinese) and offers Save or Discard. (2) **Write my own note**: title, subject, text. (3) Saved notes as expandable cards (subject, date, "By Claude" tag) with Delete (in-page confirm). Every mistake card has **Make a note**, which opens this tab with "Explain how to do this question: …" prefilled.
- **Revise:** quizzes and questions. Cards for **Review session** (5 questions: the student's own mistakes first, then fresh AI questions across all subjects) and **Subject quiz** (dropdown + 5 questions from one subject). When the pet is dead, only **Rescue session** (20 cards) is offered. The session itself follows 5.2.
- **Mistakes:** all past mistakes, newest first, with filters for subject and reason. **Upload a mistake** opens the logging form (5.1) at the top, with **Take photo** and **Upload image or PDF**, and a **"Why did you get it wrong?" dropdown** listing the six reasons with their one-line descriptions. Each mistake card shows subject, topic, date, reason chip, question, photo, "You wrote" (struck through), a tip for its reason, its own **Why did you make this mistake?** dropdown (changing it saves immediately), Make a note, and Delete. The tab label shows a count badge.
- **Insights:** tiles (mistakes logged, cards revised, % Good or Easy, streak); "Your most common error" with its share, **Why it happens** and **What to do**; "Why you make mistakes": one bar per reason (counts from logged mistakes plus cards rated Again or Hard), each expandable to show why and the fix; "Mistakes by subject" bars; "Topics to work on" (top 5) with a link to make notes. With no data, show an empty state with an Upload a mistake button.
- **Profile:** `profiles` also stores `age` (int, optional, 5–25). Sign-up step 2 has an optional Age field under the subjects. Age is passed to the AI so questions and notes match the student.

## 5. Core features

### 5.1 Log a mistake (`/log`)
- At the top: an upload area with **Take photo** and **Upload image or PDF** (see 5.2 for file rules). Thumbnails of up to 3 pages, with Remove.
- **Read it with Claude** (shown once a file is added): AI function 7.8 fills Subject, Topic, Question, What you wrote, Correct answer and Error type for the student to check. The uploaded image is saved to Storage as `question_image_path` and shown on the review card.
- Question text is optional when a photo is attached (store "(The question is in the photo.)").
Two modes, toggled at the top: **Quick** (default) and **Full**.

- **Quick:** Subject, Question, My answer, Correct answer. Saves in one tap.
- **Full:** adds Topic, Source, Question photo upload (JPEG/PNG/WebP, max 10 MB, stored in a private bucket at `{user_id}/{mistake_id}.{ext}`), Error type (6 large selectable chips with a one-line hint each), Root cause, Fix for next time, Confidence (Sure / Unsure / Guessed), "I got this right but guessed" checkbox (sets `is_near_miss`).
- Error type chips and hints:
  - Concept gap: "Didn't understand the idea"
  - Wrong method: "Knew the idea, picked the wrong approach"
  - Careless slip: "Arithmetic, sign or copying error"
  - Misread question: "Answered a different question"
  - Forgot a fact: "Formula, date or definition"
  - Ran out of time: "Rushed or skipped"
- Subject and Topic inputs autocomplete from the user's existing values (case-insensitive, most-used first).
- Required: Subject, Question, Correct answer. Show errors inline next to each field.
- Buttons: **Save** (goes to Today with a toast "Logged. It's due for review tomorrow.") and **Save and log another** (clears everything except Subject and Source and focuses Question).
- **Diagnose with Claude** button (enabled once Question and Correct answer are filled): calls the AI function (section 7.1) and fills Error type, Root cause, Fix and Topic **only where those fields are empty**. Shows the suggestion highlighted so the user can edit it before saving. It never saves automatically.
- **Draft autosave:** every 2 seconds after typing stops, save the form to `drafts`. On opening `/log` with a draft that has a question, show: "You have an unfinished entry from [day]: '[first 60 chars]…' [Finish it] [Discard]".
- **Bulk mode** (link: "Log a whole test"): Source field plus a list of question numbers ("4, 9, 14"). Creates one `draft` status mistake per number with question text "Q4 from [source]". These show in Library under "To finish" and are not reviewed until completed.
- A new mistake gets `due_at` = start of tomorrow in the user's timezone.

### 5.2 Review (`/review`)
- **Show your work (photo upload):** every card's front side has an upload area labelled "Upload a photo of your work", where the student uploads a photo of their working on paper. It supports tap-to-choose (opens the camera roll or camera on phones), drag and drop, and paste. Accepts JPEG, PNG, WebP and GIF up to 10 MB; anything else shows "That file isn't a photo. Use a JPG, PNG or WebP image." It shows a preview with Replace and Remove buttons. Below it is an optional "Your final answer" text box.
- **Check my work with Claude** (enabled once a photo or typed answer exists): sends the question, correct answer, typed answer and photo to AI function 7.6 and shows a verdict (Looks right / Partly right / Not quite), one or two sentences of feedback, and the step where it went wrong. The grade buttons appear only after the check finishes (or straight away if Claude is unavailable or the check fails, with the note "Claude isn't available here, so mark your own work honestly").
- **The correct answer is never shown in review. There is no Reveal button.** After the check, the card shows "You wrote last time" (the old wrong answer, struck through in red) and the tip from last time.
- Upload buttons everywhere (review and logging): **Take photo** (`<input type="file" accept="image/*" capture="environment">`, opens the camera on phones) and **Upload image or PDF** (JPEG, PNG, WebP, GIF, PDF, max 20 MB). PDFs are converted page by page to PNG in the browser with pdf.js (max 3 pages; show "Using the first 3 of N pages."). Drag and drop and paste also work.
- Work photos from review are **not stored** unless the student taps "Save this photo to the mistake".
- The queue is every `active` mistake with `due_at` ≤ end of today (user's timezone), ordered by: mistakes in a subject with an exam in the next 7 days first, then by `due_at` ascending.
- If more than 10 are due, the start screen offers **Review all (N)** and **Just 5** (5 highest-priority items).
- **Card, front side:** subject · topic, error-type chip, lapse count if > 0, question text (preserve line breaks), photo if any, and an optional "Work it out" scratch textarea that is never saved.
- If the mistake has no error type yet, the card asks for one before grading (one tap on a chip) and saves it.
- **Fresh questions:** at the start of every session, after the student's own due mistakes, fill the rest of the queue with new questions generated by AI function 7.7 for the student's level and subjects, never repeating a question they've seen in the last 30 days. If the AI call fails, use the built-in question bank (at least 3 questions per subject per level group), unseen questions first. Show "Getting fresh questions…" with a "Use example questions instead" button while it loads.
- **Grade buttons** with keyboard shortcuts 1–4, each labelled with when the card will return: Again (10 min) · Hard · Good · Easy, using the algorithm in section 6 for the preview.
- "Again" puts the card back at the end of the current session queue.
- **Practice a variant** button on the back side: calls AI function 7.2 and shows a new similar question, checked the same way with Check my work (its answer is never shown). Variants are not saved.
- A session ends when the queue is empty or the user taps End. Summary screen: cards reviewed, % Good or Easy, pet health gained, and a "Back to Today" button.
- A **session** counts toward the pet once it has at least 5 graded cards (3 for Fox).
- **Cram mode:** from Exams or Library, review every `active` mistake in one subject regardless of due date. Cram grades **do not** change the schedule (no writes to interval, ease or due_at) but do count as reviews for the pet and streak.

### 5.3 Library (`/library`)
- Search box (matches question, answers, topic, root cause; case-insensitive; debounced 250ms).
- Filters: Subject, Error type, Status (Active / Mastered / To finish / All), Origin. Sort: Due soonest, Newest, Most missed.
- Each row: error-type chip, subject · topic, first line of the question, due label ("Due today", "In 3 days", "Mastered").
- Opening a row shows full details, review history as coloured dots (red Again, amber Hard, blue Good, green Easy), and buttons: Edit, Explain with Claude (7.3), Mark mastered / Reopen, Delete.
- Delete uses an **in-page confirmation** ("Delete this mistake for good? This can't be undone." [Delete] [Cancel]). Never use `window.confirm`.
- **Backup** section: Export all as JSON (downloads a file), Import JSON (validates every row; shows "Imported 42, skipped 3" and lists why each was skipped).

### 5.4 Insights (`/insights`)
- Locked until the user has 5 non-example mistakes: show "Insights unlock after 5 mistakes. You have N." with a progress bar. Weak topics and readiness unlock at 20.
- Top row: Active, Due today, Mastered, 30-day retention (= reviews graded 2 or 3 in the last 30 days ÷ all reviews in the last 30 days; show "–" if there are fewer than 10 reviews).
- Error-type breakdown (horizontal bars, % and count).
- By subject: stacked bars, active vs mastered.
- Activity heatmap: last 16 weeks, one square per day, 5 shades by (reviews + mistakes logged): 0, 1, 2–3, 4–6, 7+.
- Weakest topics (20+ mistakes required): top 5 by `sum(lapses) + count(active)`.
- Confidence check: % of mistakes marked "Sure" (shown as "Sure but wrong").
- **Coach me** button: AI function 7.4, streamed into a panel. Cached for 24 hours; a Refresh button regenerates it.

### 5.5 Exams (`/exams`)
- Add exam: name, subject (autocomplete), date (must be today or later).
- Each exam card: days left ("Tomorrow", "In 5 days", "Today"), active mistakes in that subject, due count, **readiness** = mastered ÷ (active + mastered) in that subject, shown as a %; "–" when there are no mistakes.
- Warning style when the exam is ≤ 7 days away and readiness is under 60%.
- Buttons: Cram this subject, Take a warm-up quiz, Delete (in-page confirm).
- Past exams move to a collapsed "Past" section the day after.

### 5.6 Today (`/today`)
In this order:
1. Pet card: emoji with the animation for its state, name, health bar, state label, one sentence from the pet (section 8.4).
2. Due card: big number of due items with **Start review**, or "All caught up. Next review [weekday]."
3. Next exam countdown (if any) with readiness.
4. This week's pattern: the most common error type in the last 7 days with its hint (needs 3+ mistakes that week; hide otherwise).
5. Last 5 mistakes logged.

### 5.7 Warm-up quiz (`/quiz`)
- User picks Subject (free text or from existing), Level (free text, e.g. "AP Chemistry Unit 3"), and number of questions (5, 10 or 15).
- AI function 7.5 returns multiple-choice questions. Show one at a time, 4 options, no going back.
- Each wrong answer is **automatically logged** as a mistake with `origin = quiz`, the question, the option chosen as `my_answer`, the correct option plus explanation as `correct_answer`, and an `error_type` of null.
- End screen: score, "N mistakes added to your ledger", pet health gained.
- Completing a quiz means answering every question. Abandoning it gives no pet health but still keeps the mistakes already logged.

## 6. Spaced repetition algorithm (implement exactly, with unit tests)

Input: the mistake's `interval_days`, `ease`, `reps`, `lapses`, and a grade g ∈ {0 Again, 1 Hard, 2 Good, 3 Easy}. "now" is the grading time.

```
if g == 0:  lapses += 1; reps = 0; interval = 0; ease = max(1.3, ease - 0.20)
if g == 1:  interval = (reps == 0) ? 1 : max(interval + 1, round(interval * 1.2)); ease = max(1.3, ease - 0.15); reps += 1
if g == 2:  interval = (reps == 0) ? 1 : (reps == 1) ? 3 : round(interval * ease); reps += 1
if g == 3:  interval = (reps == 0) ? 3 : (reps == 1) ? 5 : round(interval * ease * 1.3); ease = ease + 0.15; reps += 1

due_at = (interval == 0) ? now + 10 minutes : startOfDay(now, userTZ) + interval days
status = (interval >= 30) ? 'mastered' : 'active'
round ease to 2 decimals
```
- Insert a `reviews` row for every grade.
- Interval labels: 0 → "10 min", 1–6 → "Nd", 7–29 → "Nw" (rounded), ≥ 30 → "Nmo".
- **Leech:** a mistake with `lapses >= 4` shows a "Re-learn this" flag in Review and Library.
- **Overdue reset:** any active mistake more than 30 days overdue is reset to `due_at` = today with interval 1, and the Today screen shows "We moved N old reviews to today so they don't pile up."
- Write unit tests for every branch above, including the ease floor at 1.3, the mastered threshold, and timezone boundaries (e.g. a review at 23:59 and 00:01 local time).

## 7. AI functions (Supabase Edge Function `ai`)

General rules for every call:
- Authenticate the caller with their Supabase JWT. Reject unauthenticated requests with 401.
- Rate limit: 60 AI calls per user per day. Over the limit, return 429 and show "You've used today's Claude help. It resets at midnight."
- Truncate user text to 4000 characters per field before sending.
- Ask for JSON where stated, validate it with Zod, and if it fails, retry once; if it fails again, show "Claude's answer didn't come through. Try again."
- Never send another user's data. Never send email addresses or names to the model.
- Show a "Thinking…" state and a Cancel button on every AI action.

### 7.1 Diagnose
Input: subject, question, my_answer, correct_answer. Output JSON:
`{"error_type": "concept|method|careless|misread|memory|time", "root_cause": "≤ 25 words", "fix": "≤ 20 words, starts with a verb", "topic": "≤ 4 words"}`

### 7.2 Variant
Input: subject, topic, question, correct_answer. Output JSON: `{"question": "...", "answer": "...", "hint": "≤ 15 words"}`. The variant must test the same skill with different numbers or wording, and must not repeat the original question.

### 7.3 Explain
Input: subject, question, correct_answer, my_answer. Output: plain text, a numbered step-by-step explanation in ≤ 200 words, ending with one line naming the step where the student's answer went wrong. Streamed.

### 7.4 Coach
Input: counts per error type, per subject, top 5 weak topics, last 15 mistakes (subject, topic, error type, root cause only). Output: plain text, ≤ 220 words, three sections: "Patterns" (3 bullets), "This week" (3 concrete actions), "One thing to stop doing" (1 line). Streamed.

### 7.5 Quiz
Input: subject, level, count. Output JSON array of `{"question": "...", "options": ["A","B","C","D"], "correct_index": 0-3, "explanation": "≤ 40 words"}`. Validate there are exactly 4 distinct options and the index is in range; drop invalid questions and top up with one more call if fewer than `count` remain.

### 7.6 Check my work
Input: subject, topic, question, correct_answer, typed answer (may be empty), and the work photo (image, downscaled to max 1600px on the long side before sending). Output JSON:
`{"verdict": "correct|partly|incorrect", "feedback": "≤ 40 words, addressed to the student", "wrong_step": "≤ 15 words, or empty string"}`. The model must judge the method in the photo, not only the final answer, and must never state the correct answer or final result in `feedback`; if the student is wrong, give a hint toward the right method. If the mistake has its own question photo, send it as the first image and the work photo second.

### 7.7 Fresh questions
Input: level (e.g. S3), level group (primary / secondary / junior college), subjects, count (≤ 10), and the last 25 question texts the student has seen. Output JSON array of `{"subject", "topic", "q", "answer", "type", "tip"}`, following the Singapore MOE syllabus for that level, spread across the subjects, answerable on paper in 1–3 minutes, Chinese questions written in Chinese. Use `claude-haiku-5-5`. Validate every item; drop bad ones.

### 7.8 Read a mistake from a photo
Input: up to 3 page images of marked work, the student's level and subjects. Output JSON `{"found", "subject", "topic", "question", "my_answer", "correct_answer", "type"}` for ONE wrong answer (the first if several). If none is visible, copy the first question and set `found: false`. The form is filled for the student to check; it is never saved automatically.

## 8. Study pet

### 8.1 Concept
The pet's health goes up when the student studies and goes down on days they don't. At 0 it starts dying; if not rescued in 48 hours it dies for good and moves to the Memorial.

### 8.2 Animals (seed data)
| id | name | emoji | trait | decay/day | gain × | unlock |
|---|---|---|---|---|---|---|
| fox | Fox | 🦊 | Quick learner. Review sessions count from 3 cards. | 34 | 1.0 | – |
| owl | Owl | 🦉 | Night owl. Reviews after 9pm give 1.5× health. | 34 | 1.0 | – |
| axolotl | Axolotl | 🦎 | Forgiving. Revives at 60 health instead of 40. | 34 | 1.0 | – |
| panda | Panda | 🐼 | Loves streaks. +5 bonus each day of a 3+ day streak. | 34 | 1.0 | – |
| turtle | Turtle | 🐢 | Slow and steady. +5 for a session with no Again grades. | 34 | 1.0 | – |
| hedgehog | Hedgehog | 🦔 | Shy, but gains double from every session. | 34 | 2.0 | – |
| penguin | Penguin | 🐧 | Unlocks after a 14-day study streak. | 34 | 1.0 | streak_14 |
| dragon | Dragon | 🐉 | Unlocks after mastering 50 mistakes. | 34 | 1.0 | mastered_50 |

Every animal loses 34 health per inactive day, so **every pet dies after exactly 3 full days with no studying** (100 → 66 → 32 → 0). This applies even when health is below 100: the pet always dies on the 3rd consecutive inactive day, and health is set to 0 on that day regardless of what is left.

### 8.3 Health rules
Health is an integer, clamped to 0–100.

**Gains** (multiplied by the animal's gain multiplier, then rounded):
- Review session completed (5+ graded cards, 3 for Fox): **+10**
- Each mistake logged (manual or bulk-completed): **+5**, at most +15 per day from logging
- Warm-up quiz completed: **+15**
- Maximum total gain per day: **+40** (so a student can't bank a week of health in one night)

**Decay:** for each **full local calendar day** with zero activity (no graded review, no mistake logged, no quiz completed), subtract the animal's `decay_per_day`.
- Days with any activity never decay.
- Vacation days (8.6) never decay.
- Decay is calculated **lazily**: when the user opens the app, and also by a daily scheduled Edge Function at 00:30 UTC that processes every pet (so pets can die and reminders can fire even if the student never opens the app). Both use the same function, which walks each date from `last_decay_date + 1` up to yesterday (user's timezone), applies decay for inactive days, and then sets `last_decay_date` to yesterday. It must be **idempotent**: running it twice in a row changes nothing.

### 8.4 States (shown everywhere the pet appears)
| health | state | animation | pet says |
|---|---|---|---|
| 70–100 | Thriving | bouncy, fast bob | "[Name] is bouncing around. Nice work!" |
| 40–69 | Okay | slow bob | "[Name] is fine, but would love a review." |
| 15–39 | Hungry | slow, desaturated | "[Name] is hungry. Five reviews would help." |
| 1–14 | Sick | still, tilted, greyish | "[Name] is sick! Study today or they'll pass away." |
| 0 | Dying | grey, lying down, countdown | "[Name] needs a rescue session in the next [hh:mm]." |
| dead | Gone | gravestone | "[Name] has passed away." |

Respect `prefers-reduced-motion`: no animation, but keep the colour and pose changes.

### 8.5 Death and rescue
- When health reaches 0 (at the latest, after the 3rd inactive day): status `dying`, `rescue_deadline` = now + 24 hours. Today shows a red banner with a countdown and a **Start rescue session** button.
- **Rescue session:** 20 graded reviews (any due or cram items; if the user has fewer than 20 active mistakes, a warm-up quiz of 10 questions also counts). Completing it sets health to 40 (60 for Axolotl), status `alive`.
- If the deadline passes: status `dead`, `died_at` set. The pet moves to the **Memorial** page (`/pet/memorial`): a gravestone per pet with name, emoji, adopted and died dates, and days lived. Memorial entries can't be deleted (they're part of the game) but can be hidden.
- After a death, the user is sent to the animal picker to adopt a new pet. They can choose any unlocked animal, including the same one.
- Death must be **clear but not cruel**: no gore, no blaming copy. Use plain wording like "passed away".

### 8.6 Vacation mode (fairness)
- In Settings → Pet, the user can pause decay for planned breaks: up to **14 days per term**, maximum 7 days in a row. A term is 120 days from `term_start`; then `vacation_days_used` resets.
- Vacation must be turned on **before** the days it covers (no backdating).
- While on vacation the pet shows a "Sleeping 💤" state and no decay applies.

### 8.7 Reminders (only if the user enabled them)
- Health drops below 40: one email "[Name] is getting hungry."
- Pet enters Dying: one email with the deadline.
- At most one reminder email per day. Every email has an unsubscribe link that turns off `reminders_enabled`.

### 8.8 Streak counter
- **Definition:** the number of consecutive local calendar days, ending today or yesterday, on which the student completed at least one review session (5+ graded cards, 3 for Fox), a warm-up quiz, or a rescue session. Logging mistakes alone does not count.
- The streak goes up by **1 at most once per day**, at the moment the first qualifying activity of that day finishes. Doing more that day doesn't add more.
- If yesterday had no qualifying activity and today has none yet, the streak shows 0. Vacation days (8.6) neither break nor add to the streak.
- Store `current_streak`, `best_streak` and `last_streak_date` on `profiles`. Recompute from `activity_days` in the daily job so it is always correct, even if the app wasn't opened.
- **Where it shows:** a streak counter (big number + "day streak") on Today next to the pet, in the sidebar pet widget, on the Pet page, and on the session summary ("Streak: 4 days").
- Copy under the counter:
  - Studied today: "Studied today. Come back tomorrow to keep it going."
  - Streak > 0, not studied today: "Do a review session today or you'll lose it."
  - Streak 0: "Finish a review session to start a streak."
- Also show "Best: N" and progress toward the Penguin unlock ("Penguin unlocks at 14 (6/14)").
- Milestones at 3, 7, 14, 30, 60 and 100 days show a one-time celebration toast. At 14, unlock Penguin.
- Panda's bonus (+5) applies on each day the streak is 3 or more.

### 8.9 Pet on the dashboard, and changing pets
- When logged in, the top panel replaces the tagline with: "Hi [name]", level and subjects, the streak counter, the last-7-days row, and on the right the pet (animated by state) with a **health box** beside it (health number /100, bar, state label, "Change pet" link). Below: three insight tiles (cards reviewed, % Good or Easy, most common mistake) and "How to improve" (up to 3 tips chosen from pet health, today's activity, the top error type and accuracy).
- **Change pet:** opens the animal picker in "Change your pet" mode. The student can pick another unlocked animal and/or rename it. Saving keeps health, streak, history and stats exactly the same; Cancel restores the previous choice.

### 8.10 Pet page (`/pet`)
Large pet, health bar, state, a 14-day health history line chart, the gains/decay rules table, the streak counter (8.8), unlock progress for locked animals ("Penguin: 6/14 days"), a link to the Memorial, and vacation controls.

## 9. Empty and inactive states (must all exist)
- **Zero mistakes:** Today shows "Your ledger is empty, and that's normal." with three buttons: Log one mistake, Take a 10-question warm-up quiz, Explore with example entries.
- **Example entries:** a button inserts 8 example mistakes (`origin = example`) across Calculus, Chemistry, US History, Physics and Spanish. They show an "Example" tag, are excluded from Insights and pet health, and a banner offers **Remove examples**, which deletes only `origin = example` rows.
- **7 days without logging** (but has mistakes): soft card "No new mistakes this week. Had a quiz or homework back? Log the misses while you remember why."
- **14 days without logging and an exam within 14 days:** card suggesting a warm-up quiz for that exam's subject.
- **More than 10 overdue:** the "Just 5" option is shown first.
- **No exams:** Exams page shows "Add your next test to see a countdown and a readiness score."
- **Every list and chart** has its own empty state. Never render an empty chart.

## 10. Design
- Graph-paper background (24px grid lines at very low opacity), white cards, navy ink text, a **red-pen** accent for wrong answers and errors, a **green** for correct answers, and a yellow **highlighter** underline for things due.
- Fonts (Google Fonts): Bricolage Grotesque for headings, Atkinson Hyperlegible for body text, JetBrains Mono for numbers and labels. Use tabular numbers in stats.
- Error type colours: concept blue, method olive, careless red, misread purple, memory teal, time amber. Use the same colour everywhere for each type.
- Full **dark mode** following the system setting, with a manual toggle in Settings. Every colour is a CSS variable with light and dark values; nothing is hard-coded to one theme.
- Accessibility: WCAG AA contrast, visible keyboard focus, every control usable with the keyboard, labels on every input, `aria-live` for toasts and errors, alt text on question photos ("Question photo for [subject]").
- Copy: plain, friendly, short. Buttons say exactly what happens ("Save", "Start review", "Adopt Pip"). Error messages say what went wrong and how to fix it.

## 11. Security and privacy
- RLS on every table; write tests that confirm user A cannot read, update or delete user B's rows, including storage objects.
- Never log question text, answers or emails in server logs.
- Sanitize everything rendered from user input or AI output (render as text, never `dangerouslySetInnerHTML`).
- Settings has **Delete my account**: in-page confirmation where the user types DELETE, then removes all rows, storage files and the auth user.

## 11b. Singapore MOE syllabus (questions must match what each level has learnt)
- Seed a `syllabus_topics` table: `level` (P1–JC2), `subject`, `topic`, `sort_order`, from the current MOE syllabuses (Primary Math 2021, Primary Science 2023, Lower Secondary Math and Science, O-Level/G3 Physics, Chemistry, Biology, History, Geography, Literature, English and Chinese, and H2 for JC). Copy the topic lists exactly from the prototype's `SYL_SRC` object as the starting point, and add a `DECISIONS.md` note that schools may order some topics differently.
- **Chinese and Higher Chinese have no composition (作文) topics at any level**, and the AI must never set a composition question for them. Keep 实用文 (emails and letters).
- **Higher Chinese** is a separate subject, offered from P5 (P5–P6, S1–S4, JC1–JC2), with harder topics than Chinese such as 文言文 and 综合填空. Its questions must be harder than Chinese at the same level. It is never pre-selected; the student adds it.
- A subject with no topics at a level (e.g. Science at P1–P2, Physics before S3, Higher Chinese before P5) is "not taught at this level". The level/subject picker shows "Not in the P1 MOE syllabus: Science" and questions for it stay basic.
- **Fresh questions (7.7)** send, for each subject, the topics taught at the student's level plus the level before (same stage only: P1, S1 and JC1 start fresh), and the prompt must say: only test what a [level] student has already been taught, never use topics, methods or vocabulary from a later level, use PSLE / O-Level / A-Level question styles as fits the level, and the `topic` field must be one of the listed topics. Reject and drop any returned question whose topic isn't in the list.
- **Subject quiz** on Revise has a **Topic** dropdown ("All [level] topics", then "Taught in [level]" and "Revision from the year before" groups).
- **Notes (My notes)** and **Check my work** must use only methods taught by that level (e.g. model drawing, not algebra, for primary before P6), and Check my work must accept any method taught at that level.
- Built-in example questions carry the levels they suit (`levels text[]`) and are only shown at those levels. Example mistakes that don't fit the student's current level are left out of review.

## 11c. Saving progress and real streaks
- Everything (profile, pet, health, study days, best streak, stats, mistakes, notes, recently seen questions) is saved to the database per user and loaded on login. Nothing is ever reset by logging in again, and a repeat sign-up keeps existing progress.
- **Streak** is computed only from real local calendar dates on which the student finished a review session, quiz or rescue session (`activity_days`): consecutive days ending today, or ending yesterday if they haven't studied yet today. Never show example or fake streak history. The 7-day row uses the same dates.
- **Health decay** uses the date of the last activity: on load (and in the daily job), subtract 34 for each full day between the last activity date and today, then set the last-decay date to yesterday so it never applies twice.
- Show "Your progress is saved to your account" at the bottom of the Dashboard, and a red banner if a save fails, with what to do.
- **Top bar:** Log out sits at the top right, beside the pet chip. Tapping the pet chip, the pet on the Dashboard, or the **Change animal or name** button opens the pet picker (8.9).

## 12. Acceptance tests (Playwright; all must pass)
1. Sign up → confirm email (use Supabase test helpers) → pick Owl named "Hoot" → land on Today with health 100.
2. Log in with a wrong password 5 times → button locks for 60 seconds.
3. Quick-log a mistake → it appears in Library with "Due tomorrow"; pet health +5.
4. Set the clock forward 1 day → mistake is due → review it with Good → next due in 3 days after the second Good.
5. Grade Again → card reappears at the end of the same session.
6. Complete a 5-card session → pet +10; complete a second → total gain that day never exceeds +40.
7. Set the clock forward 3 inactive days (Fox, from 100) → health 0, status Dying, banner with 24h countdown. After only 2 inactive days, health is 32 and the pet is still alive.
8. Do nothing for 24 more hours → pet is in the Memorial; user is sent to adopt a new pet.
8b. Finish a session on 3 consecutive days → streak 3; finish two sessions on one day → streak only goes up by 1; skip a day → streak 0, best streak unchanged.
9. Same as 7, but complete 20 reviews before the deadline → health 40, Alive.
10. Turn on 3 vacation days, advance 3 days → health unchanged.
11. Run the decay job twice in a row → health identical after the second run.
12. Insights locked with 4 mistakes, unlocked with 5; examples never count.
13. Take a 10-question quiz, miss 3 → 3 mistakes logged with origin quiz.
14. User B cannot fetch user A's mistake by id through the API.
15. Import a JSON file with 2 invalid rows → "Imported N, skipped 2" with reasons.
16. Whole app works at 360px wide with no horizontal scroll, in light and dark mode.
17. Finish a session yesterday, log out, log back in today → streak shows 1 (not 0) with yesterday filled in the 7-day row; finish a session today → streak 2.
18. Set level to P1 → no generated or built-in question uses a topic outside P1 Math/English/Chinese; set S3 → Physics quiz Topic dropdown lists only S3 Physics topics (plus no "year before" group, since S3 Physics starts fresh).
19. Change pet from the top-bar chip → picker opens on the Dashboard; save → health and streak unchanged.

## 13. Deliverables
1. The full source code in one repository with a clear folder structure.
2. SQL migrations (tables, enums, indexes, RLS policies, the animal seed).
3. Edge Functions: `ai`, `daily-decay`, `send-reminders`.
4. `README.md` with setup steps: Supabase project, environment variables, how to set the Anthropic API key as a secret, how to run locally, how to run tests, how to deploy.
5. `.env.example` with every variable name and no real values.
6. `DECISIONS.md` listing any choice made where this spec was unclear.
7. Unit tests for the scheduling algorithm and pet health logic, and the Playwright tests in section 12.

Build it in this order, and make sure each stage works before starting the next: (1) database + auth + login/sign-up + pet picker, (2) logging + library, (3) review + scheduling, (4) pet health, decay, rescue and memorial, (5) exams + today, (6) insights, (7) AI functions + quiz, (8) empty states, reminders, settings, (9) tests and polish.
