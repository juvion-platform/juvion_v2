# Feature Spec — Examination Branch (012)

Phase 3 spec, revision 1 (2026-12-01). Branch `feat/examination-branch-raghuram`, based on
origin/main `0f04b09`.

**Discovery:** the verified discovery report from 2026-12-01 (summarised in §2 below; code
references were re-checked against `0f04b09` on the same day; nothing changed in between).
**Plan:** `plan.md` · **Tasks:** `tasks.md` · **Gate reports:** `gate2-*.md`, `gate2-resolution.md`

## 1. Problem & motivation

Juvion already stores most examination records (21 models under `models/academic-ops/`) and has
backend workflows for eligibility, hall tickets, marks, grades, results, revaluation and backlogs.
They are not a usable examination system:

- The portal offers only plain CRUD for exam schedules, registrations, grade cards and semester
  results. Officials type SGPA/CGPA into a form. None of the workflow endpoints is reachable from
  the UI.
- There is no examination session or attempt. Supplementary and improvement attempts overwrite
  regular results, and hall tickets are unique per (student, semester).
- Two grading engines write the same records with different grade letters; one sets CGPA = SGPA.
  The other has gaps between grade bands (89.5 % becomes F), treats 0 marks as absent, and treats
  missing marks as 0, so missing data produces failures and backlogs.
- Recomputing results resets published results to `computed`. Students can read unpublished
  results.
- Academics routes declare no RBAC sub-domain, so scoped policies are not enforced: faculty can
  publish results, and the Exam Controller (ST-EXAM) can edit curricula and timetables.

## 2. Verified baseline (2026-12-01)

| Area | Finding | Evidence |
|---|---|---|
| Duplicate routes | 6 exam routes registered twice; the first (service.ts) handles every request | `routes.ts` 347/486, 353/490, 411/493, 425/501, 405/505, 437/500 |
| Parallel engines | `/semester-results/compute` vs `/results/compute`; `/semester-results/transition` vs `/results/publish` (skips approval, ignores `programmeId`) | `service.ts:3421,3625,3740`, `academic-delivery-service.ts:749,902` |
| Sub-domains | `authorize()` checks a policy's sub-domain only if the route declares one; no academics route declares one | `middleware/authorize.ts:47-63`, `subdomain-coverage.test.ts` UNENFORCED list |
| Snapshot policies | A college with a policy snapshot evaluates only its own rows; JIT has 137 | `shared/rbac/engine.ts` `loadPolicies` |
| Student exposure | Lists of grade cards, results, hall tickets and backlogs carry no status filter; `/students/:id/academic-summary` and `/attendance-report` take any student id (the scope plugin hooks by-id `findOne`, not `find`) | `service.ts:1029-1068,3209`, `academic-delivery-service.ts:1858-1912` |
| Grading defects | Band gaps, 0 = absent, missing = 0, mixed `examType`, published results overwritten | `service.ts:3283,3387-3418,3480-3500,3700` |

## 3. Approved decisions (from review, 2026-12-01)

### Architecture

- **AD-1** The backend stays inside Academics (`/api/academics`, `authorize('academics', …)`). The
  frontend gets a dedicated sidebar module **"Examination Branch"** at `/exams/*`.
- **AD-2** New `ExamSession` entity; every exam record becomes session-aware.
- **AD-3** Attempt-aware records (`examSessionId`, `attemptNo`, `markStatus`). Previous attempts are
  never overwritten. Uniqueness is redefined per session.
- **AD-4** Immutable, versioned `ExamPolicy`. A grade template referenced by a published policy
  version cannot change in a way that alters historical calculations; editing creates a new
  version.
- **AD-5** One authoritative, pure grading engine. Other paths delegate to it.
- **AD-6** Result versioning with controlled correction and republication.
- **AD-7** Every academics route declares a sub-domain, and Academics fails closed for scoped
  policies. Publication requires `academics:approve` on `results`. Snapshot rows are migrated.
- **AD-8** `/exams/*` frontend; old `/academics/exam-*` links keep working.
- **AD-9** Students and parents see only published results and issued hall tickets. Finance's merit
  scholarship reads only published results.
- **AD-10** Juvi mobile contracts unchanged (`ExamSchedule` with `status: 'scheduled'` keeps
  meaning "visible to students").

### Policy (demo values; never presented as official regulations)

| # | Decision |
|---|---|
| P1 | Approval hierarchy is configurable. Demo: ST-EXAM computes and submits; the Principal approves and publishes. Computation, verification, approval and publication are separate permissions (fully split in Phase 5). An admin override must carry an explicit reason and is audited as an override; it never skips integrity checks. |
| P2 | Faculty keep creating internal assessments and entering marks. Restricting them to *assigned* offerings is row scope delivered in Phase 4. |
| P3 | Missing attendance, fee or other required data gives `pending_verification`, never automatic approval or rejection. |
| P4 | Attempt selection and failed-credit treatment are configurable. Demo: best attempt; failed credits stay in the denominator with 0 points until cleared, then the cleared attempt replaces them (precise formula in `plan.md` §5). |
| P5 | Demo policy: 30/70 internal/external, 35 % external minimum, 40 % overall minimum, O–F bands, grace marks off. All configurable and versioned. |
| P6 | Demo: 75 % attendance threshold, 65 % condonation floor. Configurable. |
| P7 | Demo exam fee amounts; all fee rules configurable. |
| P8 | Confidential files use local MinIO (Docker), never production storage. |
| P9 | `qrcode` allowed when needed; `exceljs` only if existing libraries cannot do it. |
| P10 | Local Redis via the existing docker-compose service. |
| P11 | Merit scholarship reads only published results. |
| P12 | Exam announcements go through the existing Juvi notices; Flutter is not modified. |

## 4. User stories & acceptance criteria

Phase 0 stories are implemented by this change. Stories 6–18 are scoped to later phases and are
listed so every phase gates against the same document.

### Story 1 — Duplicate exam routes have one owner (Phase 0)

As a maintainer, I can tell which handler serves each exam endpoint.

- **AC1.1** The six verified duplicates are removed. The surviving handler is the one that already
  served every request, so responses are unchanged.
- **AC1.2** A test walks the academics router and fails if a method + path pair is registered
  twice, except an explicit, commented allow-list of non-exam duplicates (out of scope here).
- **AC1.3** `/results/compute` delegates to the authoritative computation in `service.ts` (no second
  grade scale, no `cgpa = sgpa`). Its `{ computed, total }` response shape is unchanged.

### Story 2 — Scoped academics permissions are enforced (Phase 0)

As an institution, I can trust that a narrow role cannot act outside its responsibility.

- **AC2.1** Every route on the academics router declares a sub-domain. A test fails on any route
  without one.
- **AC2.2** In Academics, a policy limited to sub-domains is refused (403) on a route that declares
  none (fail closed).
- **AC2.3** Faculty receive 403 on result transitions to `approved`/`published`, on
  `/results/publish`, and on exam-schedule, hall-ticket and curriculum writes. They keep attendance,
  internal assessments, internal marks, lesson plans, feedback and coursework (assignments,
  quizzes, submissions) writes.
- **AC2.4** ST-EXAM receives 403 on curriculum, timetable, structure and OBE writes and on result
  approval and publication. It keeps exam, evaluation and result compute/submit operations and all
  academics reads.
- **AC2.5** The Principal can approve and publish results. HOD, Academic Coordinator (ST-ACOPS-AC)
  and Academic Operations Lead (ST-ACOPS) cannot, but keep their other academics access.
- **AC2.6** Admin and super admin can approve and publish only with a `reason` (10–500 characters),
  recorded in the audit log as an override.
- **AC2.7** HOD department scope and student self-scope are unchanged on existing list endpoints.
  A user of college A gets 404 or 403 on college B record ids.

### Story 3 — Snapshot policies receive the change safely (Phase 0)

As an operator, I can roll the RBAC change into a database whose colleges have policy snapshots.

- **AC3.1** `scripts/fix-academics-subdomain-policies.ts` is a dry run by default and lists every
  row it would insert, update or delete, per college and for system rows.
- **AC3.2** `--apply` makes the changes, writes a JSON backup of every touched row first, and
  invalidates the policy cache for every college and for the system defaults.
- **AC3.3** A row whose current value matches neither the old nor the new default is reported as a
  customisation and left untouched.
- **AC3.4** A second `--apply` reports zero changes. `--rollback <backup>` restores the exact
  previous rows.
- **AC3.5** The script refuses a non-local MongoDB URI unless `--allow-remote` is passed.

### Story 4 — Unpublished results stay private (Phase 0)

As a student, I see my results only when they are official.

- **AC4.1** For self-scoped callers (students, parents), `GET /grade-cards`, `/semester-results` and
  `/backlogs` return only rows whose (student, semester) result is `published`. `GET /hall-tickets`
  and `/hall-tickets/:id` return only `issued` tickets. The same holds for `/revaluation-requests`.
- **AC4.2** `GET /students/:id/academic-summary` and `/attendance-report` return 404 for a student
  the caller may not see. A self-scoped caller receives only published results.
- **AC4.3** `GET /dashboards/academic-performance` is refused to self-scoped callers, counts only
  published results, and narrows to the department for department-scoped callers.
- **AC4.4** `POST /transcripts/generate` uses only published semesters and returns 409 for a
  semester transcript whose result is not published.
- **AC4.5** Staff with academics read keep seeing unpublished records (needed for verification).

### Story 5 — Official results cannot be silently changed (Phase 0)

As the Controller of Examinations, I know a published result changes only through an approved
correction.

- **AC5.1** `PUT`/`DELETE /semester-results/:id` returns 409 when the result is `approved` or
  `published`. `PUT` cannot set `status` or `publishedAt` (400), and `POST` cannot create a row
  already `board_review`, `approved` or `published` (400).
- **AC5.2** Creating, updating or deleting a grade card, or a regular-attempt external mark, for a
  student whose semester result is `approved` or `published` returns 409.
- **AC5.3** `/grades/compute`, `/semester-results/compute` and `/results/compute` leave `approved`
  and `published` results and their grade cards untouched, and report them as `skippedLocked`.
- **AC5.4** Every create, update and delete of grade cards, semester results and external marks
  writes an audit record.

### Story 6 — Grading safety fixes that need no new schema (Phase 0)

- **AC6.1** A percentage between two integer bands (for example 89.5) receives the band whose lower
  bound it meets (A+, not F).
- **AC6.2** Bulk external-mark entry records 0 marks as a failing 0, not absent. Absence is recorded
  only when the entry says `absent: true`.
- **AC6.3** Grade computation skips a student/course with no regular external mark or no computable
  internal marks, reports it as `incomplete`, and creates no grade card or backlog for it.
- **AC6.4** Grade computation reads only `examType: 'regular'` external marks.
- **AC6.5** An external mark recorded as absent produces a grade card with result `absent` (grade
  `AB`, 0 points) and keeps the backlog (interim rule; Phase 5 makes it policy-driven).

### Story 7 — Examination Branch shell and dashboard (Phase 1)

- **AC7.1** The sidebar shows "Examination Branch" only to users who can write or approve on
  `exams`, `evaluation` or `results` (or hold module-wide academics write); plain academics readers
  (faculty, students, parents, Registrar, TPO, IQAC) do not see it. Child pages are gated by
  sub-domain permissions. (GATE 2 architecture M3.)
- **AC7.2** The dashboard figures come from live queries (sessions, registrations, eligibility,
  fees, hall tickets, marks, approvals, revaluations) filtered by year, programme, department,
  semester and session. No hard-coded figures.

### Story 8 — Examination sessions and versioned policies (Phase 1)

- **AC8.1** An admin or the Controller can create a session (regular, supplementary, improvement,
  mid, practical) with registration and late-fee windows and a lifecycle status.
- **AC8.2** An exam policy version is immutable once a result references it. Editing creates
  version n+1. A grade template referenced by a published policy cannot be edited in place.
- **AC8.3** The Exam Configuration screen edits all seven entities through validated forms; raw
  JSON is gone. Every change is audited.

### Story 9 — Registration, eligibility and condonation (Phase 2)

- **AC9.1** A registration is unique per (student, course, session). Bulk, programme-wise and
  backlog-subject registration are supported, as are approval and cancellation.
- **AC9.2** Eligibility uses the policy's attendance threshold, approved condonations and both fee
  ledgers. Missing data gives `pending_verification`. Overrides need approval and are audited.

### Story 10 — Examination fees (Phase 2)

- **AC10.1** Fee invoices are Finance `Invoice` rows, one per (student, session, fee kind).
  Repeating the generation creates no duplicate.
- **AC10.2** Amounts, late fees and waivers come from the session's policy version.

### Story 11 — Timetable (Phase 2)

- **AC11.1** A timetable is generated per session with clash detection (student, room, invigilator)
  and stays `draft` until approved. Juvi shows only published (`scheduled`) entries.
- **AC11.2** Revising a published timetable creates a revision and notifies students via Juvi
  notices.

### Story 12 — Operations and hall tickets (Phase 3)

- **AC12.1** Seating uses only the scheduled course's registrations and the room's capacity.
  Regeneration replaces the draft plan instead of duplicating it.
- **AC12.2** Invigilation detects faculty clashes and links the roster to the schedule.
- **AC12.3** Hall tickets are unique per (student, session), list only eligible courses with date,
  time and venue, and carry a collision-free number. Revoke and reissue keep history. The PDF has a
  verification QR.

### Story 13 — Question papers (Phase 4)

- **AC13.1** Setter → submission → scrutiny → moderation → approval, with versioned sets.
- **AC13.2** Files are stored privately (MinIO locally), streamed only through the backend to
  authorised users, and every access is audited.

### Story 14 — Evaluation and marks (Phase 4)

- **AC14.1** Marks carry a status (present, absent, withheld, malpractice, not entered). Entry is
  maker–checker with lock and authorised unlock.
- **AC14.2** Evaluators and faculty reach only records assigned to them.

### Story 15 — Results (Phase 5)

- **AC15.1** One pure engine computes grades, credits, SGPA and CGPA from the session's policy
  version. Results store that version and the attempt.
- **AC15.2** Preview → verification → board review → approval → publication follows the configured
  hierarchy. Corrections create a new result version and a republication.

### Story 16 — Post-examination (Phase 6 — **DEFERRED / PAUSED POST-PHASE-5 PR**)

- **AC16.1** Revaluation and recounting recompute grade, SGPA/CGPA and backlog; an increase never
  forces a pass.
- **AC16.2** Supplementary and improvement attempts are separate sessions; history is preserved.

### Story 17 — Certificates and documents (Phase 7 — **DEFERRED / PAUSED POST-PHASE-5 PR**)

- **AC17.1** Grade cards, memos, transcripts and certificates are generated only from published
  records, use versioned signatures, and carry a verification QR.
- **AC17.2** Every issuance is recorded; duplicates are marked as such.

### Story 18 — Reports (Phase 7 — **DEFERRED / PAUSED POST-PHASE-5 PR**)

- **AC18.1** Exam reports are registered in the governance report engine with `scopeEligibility`.
- **AC18.2** Reports export to Excel and PDF through the existing engine.

> **Release Freeze & Continuation Note (`2026-12-04`):**
> Phases 0–5 (Stories 1–15) are frozen, validated, and submitted for PR review into `main` on `feat/examination-branch-raghuram`. Phases 6–8 (Stories 16–18 plus mobile portal views) are intentionally paused and NOT marked complete. Resume Phases 6–8 on a fresh branch created from updated `main` after PR merge, beginning with `/sdd` Gate 2/3 validation of `revaluationrequests`, certificate/signature verification QR flows, and governance report registrations.

## 5. Out of scope

- Real JNTU or other university integration (the stubs stay and are labelled "Not connected").
- Flutter changes.
- Online payment gateway changes; refunds only where Finance already supports them.
- The non-exam duplicate routes (curriculum instantiate, sections form, elective allocations,
  timetable conflicts), which are pinned in the duplicate-route test.

## 6. Non-functional requirements

- Every query is filtered by `collegeId`; references are validated against the caller's college.
- Migrations are dry run by default, check for conflicts, never delete conflicting history,
  record a backup, are idempotent and verify themselves.
- No mock frontend data; every screen reads persisted records.
- Backend tests run on MongoMemoryServer only.
