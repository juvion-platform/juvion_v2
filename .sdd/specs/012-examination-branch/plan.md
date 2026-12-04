# Implementation Plan — Examination Branch (012)

Phase 2/3 execution plan: [phase2-3-plan.md](phase2-3-plan.md).

Phase 5 plan, revision 1 (2026-12-01). Implements `spec.md`. Phase 0 is specified file by file;
later phases are specified at module level and get their own file-level plan revision when they
start.

## 1. Phase 0 — foundation and safety

### 1.1 Duplicate routes (Story 1)

| File | Change |
|---|---|
| `backend/src/modules/academics/routes.ts` | Delete the second registrations of `POST /condonation-requests`, `POST /internal-assessments/compute-cie`, `POST /external-marks/validate`, `PUT /backlogs/:id/clear`, `POST /revaluation-requests`, `POST /hall-tickets/generate`. Drop the now-unused validation imports. |
| `backend/src/modules/academics/controller.ts` | Delete the wrappers only those routes used: `submitCondonationCtrl`, `computeCIECtrl`, `validateExternalMarksCtrl`, `clearBacklogCtrl`, `submitRevaluationCtrl`, `generateHallTicketsCtrl`. |
| `backend/src/modules/academics/academic-delivery-service.ts` | Delete the service functions that become unreferenced (`submitCondonationRequest`, `validateExternalMarks`, `clearBacklog`, `submitRevaluationRequest`, `generateHallTickets`), after a repository-wide reference check. `computeSemesterResults` delegates to `service.ts` (§1.5); `publishResults` publishes only `approved` rows of the requested programme. `computeCIE` stays (used by `computeBatchCIE`). |
| `backend/src/modules/academics/__tests__/routes-registry.test.ts` (new) | Walks `router.stack`. (a) No duplicate method + path except the pinned non-exam list. (b) Every route carries an `authorize` middleware for `academics` with a sub-domain, except the two `/class-exceptions` write routes, which run their own per-slot check. |

### 1.2 Sub-domain enforcement (Story 2)

**Vocabulary** (`shared/rbac/sub-domains.ts` + `admin-portal/src/config/sub-domains.json`, kept equal
by `sub-domains.test.ts`). Academics gains: `structure`, `timetable`, `calendar`, `obe`,
`coursework`, `evaluation`.

**Route → sub-domain map**

| Sub-domain | Routes |
|---|---|
| `structure` | stats, regulations, programmes, departments, branches, batches, sections (+form, lab-batches), academic-years, semesters, courses, curriculum (+instantiate), enrollments (+count), elective-allocations (+optimize, finalize), students/transition-states, students/append-history |
| `course-offerings` | offerings CRUD, delivery-overview, roster, assign-faculty, delivery-progress |
| `timetable` | timetables, timetable-slots, substitute, conflicts, class-exceptions reads (the two class-exception writes run their own per-slot check) |
| `calendar` | academic-calendar (+publish) |
| `attendance` | attendance-sessions, attendance-records (+bulk), attendance-summary (+refresh), attendance-alerts (+generate), attendance/compute-summary, attendance/check-threshold, students/:id/attendance-report, dashboards/attendance-analytics, risk-alerts/generate, POST condonation-requests |
| `internal-assessments` | internal-assessments CRUD, compute-cie, compute-batch-cie |
| `marks` | internal-marks (+bulk) |
| `lesson-plans` | lesson-plans, offerings/:id/update-progress |
| `feedback` | course-feedback |
| `coursework` | assignments, submissions (+grade), quizzes, quiz-attempts |
| `obe` | course-outcomes, program-outcomes, obe/*, compliance/evidence-feed |
| `exams` | exam-registrations (+check-eligibility), exam-schedules (+seating-plan, invigilation), eligibility/*, exam-fees/generate, seating-plans, invigilation-rosters, hall-tickets, condonation list/get/review/resolve, supplementary-exams/schedule, exam-calendar, exam-config/* (reads also refuse self-scoped callers) |
| `evaluation` | external-marks CRUD, bulk-enter, bulk, validate |
| `results` | grade-cards, semester-results (+compute, transition), grades/compute, results/compute, results/publish, results/promote, revaluation-requests, backlogs, promotions, transcripts/generate, notifications/dispatch, jntu/*, students/:id/academic-summary, dashboards/academic-performance |

**Action on approval routes.** `POST /semester-results/transition` uses action `update` for target
`board_review` and `approve` for `approved`/`published`, chosen from the body by a small middleware
in `routes.ts` before `authorize`. `POST /results/publish` uses `approve`.

**Middleware** (`middleware/authorize.ts`):
- `FAIL_CLOSED_MODULES = new Set(['academics'])`. In those modules a policy carrying `scope.subDomain`
  is refused on a route that declares none.
- Each returned middleware is tagged `rbac = { module, action, subDomain }` (non-enumerable) so the
  registry test can introspect routes.

**Policies** (`shared/rbac/defaults.ts`):

| Row | Before | After |
|---|---|---|
| faculty · academics · create/update | `attendance,marks,lesson-plans,feedback` | `attendance,marks,internal-assessments,lesson-plans,feedback,coursework` |
| staff ST-EXAM · academics · `*` (exams,results) | one row | removed, replaced by `create`, `update`, `delete` on `exams,evaluation,results` (no `approve`) |
| principal (L-PRIN and role-only) · academics · approve | — | allow, `results` |
| hod · academics · approve | — | **deny** (HOD keeps `*` in department) |
| staff ST-ACOPS-AC / ST-ACOPS / ST-EXAM · academics · approve | — | **deny** |
| staff ST-ACOPS-CC · academics · delete | — | **deny** (keeps scoped create/update) |
| staff ST-ACOPS-CR · academics · create/update/delete | — | **deny** (read-only academics) |

Admin and super admin keep `*:*`. `transitionResultStatus` and `publishResults` require a `reason`
(10–500 characters) when the actor's role is `admin` or `super_admin`, and record
`override: true` with the reason in the audit `changes`.

### 1.3 Snapshot migration (Story 3)

`backend/src/scripts/fix-academics-subdomain-policies.ts`, with the pure planner in
`backend/src/scripts/academics-policy-migration.ts` (unit-testable without a database).

- **Targets.** The system rows (`collegeId: null`) and every college that has `createdBy: 'snapshot'`
  rows. Colleges without a snapshot read the system rows and need nothing more.
- **Per target, the planner emits operations.**
  1. Group rows by natural key; any duplicate key in `academics` or `*` is reported as a duplicate conflict, and `applyMigration` refuses to apply any changes if duplicate keys exist (zero partial/destructive writes).
  2. `faculty|·|academics|create|update`: if `scope.subDomain` equals the old value, update it to
     the new value. If it already equals the new value, no-op. Otherwise, report a conflict and
     skip.
  3. `staff|ST-EXAM|academics|*`: if it equals the old row, insert the three named rows
     (inheriting `priority`, `isActive`, effect) and delete the wildcard. If it differs, conflict.
     If it is absent and the named rows exist, no-op.
  4. Insert the principal approve rows and the deny rows (`hod`, `ST-ACOPS-AC`, `ST-ACOPS`, `ST-EXAM`, `ST-ACOPS-CC delete`, `ST-ACOPS-CR create/update/delete`) where their key is missing (report effect/inactive mismatch as conflict).
- **Safety.** Refuse a URI whose host is not `localhost`, `127.0.0.1` or `::1` without
  `--allow-remote`. Dry run unless `--apply`. With `--apply`, write
  `<backup-dir>/academics-policies-<timestamp>.json` (default: OS temp dir) holding every
  document before the change and the ids inserted. Then apply, invalidate the cache (every
  college's `invalidatePolicies` + `invalidateAllDefaults`), re-plan, and fail if the second plan
  is not empty.
- **Rollback.** `--rollback <file>` deletes the inserted ids and restores the saved documents by
  `_id`.
- **Tests.** Planner unit tests, plus an HTTP-free integration test on MongoMemoryServer (old-style
  rows + a snapshot + one customised row → apply → apply again (empty) → rollback (identical)).
- **Isolated rehearsal.** Copy `rbacpolicies` from the local DB into a scratch database
  (`juvion_v2_phase0_migtest`) with `$out`, rehearse dry run → apply → apply → rollback there, then
  dry run and apply on `juvion_v2`.

### 1.4 Unpublished results (Story 4)

New `backend/src/modules/academics/result-visibility.ts`:
- `RESULT_LOCKED_STATUSES = ['approved', 'published']`.
- `isSelfScoped(scope)` is true when `scope.selfOnly`.
- `publishedSemesterPairs(collegeId, studentFilter)` gives the `(studentId, semesterId)` pairs with a
  published result.
- `restrictToPublished(filter, collegeId, scope)` adds `$or` of published pairs to a grade-card,
  backlog or revaluation filter.
- `assertStudentVisible(collegeId, studentId, scope)` checks `Student` with `applyAuthScope`
  (`departmentField: 'branchId'`, `selfField: 'personId'`, assigned students) and throws 404.

Call sites in `service.ts`: `listInternalMarks` (requires `?assessmentId`, `scopeViaStudents`), `listExternalMarks` (`examType: 'regular'` only + `restrictToPublished` for self scope), `listGradeCards`, `listSemesterResults` (`status: 'published'`),
`listHallTickets` (`status: 'issued'`), `getHallTicket` (404 when not issued for self scope),
`listBacklogs`, `getBacklog`, `listRevaluationRequests`, `getRevaluationRequest`, `getAcademicPerformanceDashboard` (published only,
department narrowing, 403 for self scope), `generateTranscript` (published only), `checkHallTicketEligibility`, `checkBulkEligibility`. Call sites in
`academic-delivery-service.ts`: `getStudentAcademicSummary` (including published-only backlog count), `getStudentAttendanceReport`, `computeAttendanceSummary`, `checkAttendanceThreshold`, `checkHallTicketEligibility`
receive `authScope` / `assertStudentVisible`. Controllers pass `req.authScope` where they did not, and `/exam-config/*` reads enforce `staffOnly`.

### 1.5 Official results (Story 5) and grading fixes (Story 6)

`service.ts`:
- `createSemesterResult`: reject `status` ∉ {draft, computed} (400). `updateSemesterResult`: reject
  `status`/`publishedAt` keys (400) and locked rows (409). `deleteSemesterResult`: 409 when locked.
  Audit on all three.
- Grade cards and regular external marks: `assertNotLocked(collegeId, studentId, semesterId)`
  before create, update and delete (409). Audit on all of them.
- `bulkEnterExternalMarks`: accepts `absent?: boolean` per row. `marksObtained === 0` → `fail`.
  Rows of students with a locked regular result are skipped and reported as `skippedLocked`.
- `computeGrade`: choose the band with the highest `minMarks ≤ percent` (bands sorted), ignoring
  `maxMarks`. This is the same threshold rule the Phase 5 engine uses, so it introduces no rule the
  engine will contradict.
- `computeGradesForSemester(collegeId, semesterId, performedBy, opts?: { studentIds?: string[] })`:
  - regular marks only;
  - missing external mark or a CIE error → `incomplete` (no write);
  - absent → `AB`/0 points/`absent` + backlog;
  - students with a locked result → `skippedLocked`;
  - new return fields `incomplete`, `skippedLocked`.
- `computeSemesterResults(collegeId, semesterId, performedBy, opts?)`: skip locked students (no
  upsert, so no duplicate-key error); new return field `skippedLocked`.
- `transitionResultStatus`: admin/super_admin override reason (§1.2).
- `academic-delivery-service.ts` `computeSemesterResults(collegeId, { semesterId, programmeId })`:
  resolves the programme's active students, calls the two functions above with `studentIds`, and
  returns `{ computed, total, incomplete, skippedLocked }`. Its private `computeGrade` is removed
  once unreferenced.
- `modules/finance/service.ts` `applyMeritScholarshipBatch`: add `status: 'published'` (P11).

### 1.6 Interim rules (documented, replaced in Phase 5)

| Rule | Interim behaviour | Owner phase |
|---|---|---|
| Absent | grade `AB`, 0 points, result `absent`, backlog | 5 (policy-driven) |
| Lock boundary | `approved` and `published` results are locked (409); `board_review` reopens to `computed` on grade/regular-mark/revaluation changes (audited) | 5 (correction workflow) |
| Default grade scale | existing `DEFAULT_GRADING_SCALE` and passing criteria remain the fallback when a regulation has none | 1/5 (ExamPolicy) |
| Supplementary / improvement | marks with `examType` ≠ regular are not used by computation and are hidden from self-scoped callers until session-aware publication | 6 |
| Faculty on any offering | faculty may mark any offering (no assignment check) | 4 (row scope) |
| Staff read of unpublished | all academics readers see draft results | 4/5 (evaluator and department scope) |
| Department scope on bulk ops | HOD / narrowed staff are restricted to their department's / assigned students across bulk mark entry, validation, grade/result compute, transitions, eligibility, hall tickets, supplementary scheduling and promotions | 5 (department verification stage adds full workflow UI) |
| Revaluation on a locked mark | `marks_increased` refuses 409 when locked (`approved`/`published`), computes pass/fail from `maxMarks`, audits `ExternalMark`, and reopens `board_review` when unlocked | 6 (revaluation through the correction path) |
| Promotion | acts on `published` results only (fixed in Phase 0) | — |

## 1b. Phase 1 — Examination Branch Shell, Dashboard, Sessions, Versioned Policies & Configuration

Implements Stories 7 & 8 (`AC7.1`–`AC8.3`), adding live operational navigation, session governance, immutable versioned examination policies, validated forms for all 7 configuration entities, backward-compatible legacy session backfill, and safe exam demo seeding.

### 1b.1 Backend models & schemas
- **New models (`backend/src/models/academic-ops/`):**
  - `ExamSession.ts`: college-scoped exam session lifecycle (`draft` → `registration_open` → `registration_closed` → `active` → `completed` → `archived`), unique `(collegeId, code)`, exam type (`regular`, `supplementary`, `improvement`, `mid`, `internal`, `practical`), `academicYearId`, `semesterIds[]`, `programmeIds[]`, `departmentIds[]`, `regulationId`, `examPolicyId`, `examPolicyVersion`, registration & exam date windows, `isLegacyBackfill`, `createdBy`/`updatedBy`, timestamps.
  - `ExamPolicy.ts`: `ExamPolicy` header (`collegeId`, `code`, `name`, `regulationId`, `programmeId`, `departmentId`, `examType`, `latestVersion`, `activeVersionId`, `status`, `isDemoPolicy`) + `ExamPolicyVersion` (`policyId`, `version`, `status: 'draft' | 'published' | 'superseded'`, frozen `gradeTemplateSnapshot`, weightages summing to 100%, min passing criteria, eligibility thresholds, attempt/credit rules, grace/moderation/promotion/detention settings, fee config, approval hierarchy, `isIncompleteGrading`). Once published or referenced by a session/result, a version is strictly immutable (edits must clone version `n + 1`).
- **Backward-compatible model extensions:** add optional `examSessionId?: Schema.Types.ObjectId` (indexed, non-required) to `ExamSchedule`, `ExamRegistration`, `HallTicket`, `ExternalMark`, `GradeCard`, `SemesterResult`, `Backlog`, `RevaluationRequest`, and `CondonationRequest` without dropping or altering existing Phase 2–6 unique indexes.
- **Validation (`backend/src/modules/academics/exam-config-validation.ts`):** strict Zod schemas for `ExamSession` (create, update draft, transition), `ExamPolicy` / `ExamPolicyVersion`, dashboard query filters, and all 7 `exam-config` entities (`ExamRoom`, `Evaluator`, `GradeTemplate`, `ExamCentreTemplate`, `QuestionPaperSchema`, `SignatureType`, `MoocSubject`).

### 1b.2 Backend routes, services & security (`backend/src/modules/academics/`)
- **`GET /api/academics/exams/dashboard`** (`authorize('academics', 'read', { subDomain: 'exams' })`, `staffOnly`): `exam-dashboard-service.ts` aggregates live MongoDB counts (respecting `collegeId` and HOD `departmentOnly` scope) across sessions, schedules, registrations, eligibility, fee clearance, hall tickets, external marks, semester results, backlogs, revaluations, readiness stages (explicitly marking Phase 3/4 seating & question-paper stages unavailable), and actionable setup alerts.
- **`/api/academics/exam-sessions*`** (`exam-session-controller.ts`, `exam-session-service.ts`): list/get/create/update-draft/transition/delete/history with cross-college reference validation, duplicate code prevention (`409`), controlled transition table, delete dependency protection (`409`), HOD department scope, and `AuditLog`.
- **`/api/academics/exam-policies*`** (`exam-policy-controller.ts`, `exam-policy-service.ts`): list/get/create/update-draft-version/create-next-version/publish-version/archive/delete/history with weightage sum = 100, grading band validation, immutable published/referenced lock (`409`), `GradeTemplate` snapshot freezing, and `AuditLog`.
- **Hardened `/api/academics/exam-config/*`** (`exam-config-service.ts`, `exam-config-controller.ts`, `routes.ts`): attach Zod `validate(...)` on all `POST`/`PUT` routes, fix `?search=` filtering across entities, verify cross-college references, block `GradeTemplate` in-place `PUT`/`DELETE` (`409`) when referenced by published/superseded policies or sessions, and block unsafe `DELETE` (`409`) of referenced `ExamRoom` records.

### 1b.3 Frontend workspace (`admin-portal/src/`)
- **Navigation (`DashboardLayout.tsx`, `lib/examPermissions.ts`, `App.tsx`, `components/RequireExamBranchAccess.tsx`):** top-level `"Examination Branch"` expandable group under `/exams/*` (`Overview`, `Examination Sessions`, `Examination Policies`, `Configuration`), visible only to users who pass `hasExamBranchAccess(hasPermission)` (write or approve on `exams`, `evaluation`, `results`, or module-wide `academics` write). Redirect `/academics/exam-config` and `/academics/exam-config/:entity` to `/exams/configuration` and remove duplicate card in `AcademicsHome`; retain existing Academics operational pages (schedules, registrations, grade cards, semester results, internal assessments, promotion) intact.
- **Pages (`admin-portal/src/pages/exams/*`):** `Exams.tsx`, `ExamOverviewPage.tsx`, `ExamSessionsPage.tsx`, `ExamPoliciesPage.tsx`, `ExamConfigurationPage.tsx` + structured validated form components (`ExamConfigForms.tsx`) and `services/exams.ts` using native Juvion components (`DataTable`, `StatCard`, `EntityPicker`, `SearchInput`, `Pagination`, `Modal`, `Drawer`, `Badge`, `Toaster`, `Breadcrumbs`). Zero raw JSON editors, zero hardcoded statistics.

### 1b.4 Migration & demo seed (`backend/src/scripts/`)
- **`migrate-exam-sessions.ts`:** dry-run by default, localhost URI guard, EJSON backup/rollback, conflict detection (never deletes unmappable records or touches users/passwords), creates legacy `ExamSession` records per `(collegeId, semesterId, examType)` and populates `examSessionId` idempotently.
- **`seed-exam-demo.ts` (`npm run seed:exam-demo`):** supports `--dry-run`, localhost safety check, idempotently populates demo GradeTemplates, ExamPolicies (v1 published + v2 draft + incomplete R18 draft), 6 ExamSessions (all lifecycle states/types), Evaluators linked to real JIT faculty, ExamCentreTemplates, QuestionPaperSchemas, SignatureTypes (metadata-only note), and MoocSubjects linked to real JIT courses.

## 2. Failed-credit formula (P4, demo policy)

For a student, the attempts of each course are reduced to one *counted* attempt: the best grade
point (ties go to the later attempt). Then:

- `SGPA(term) = Σ(gp_i × c_i) / Σ c_i` over the term's courses in that session. A failed course
  counts its credits with `gp = 0`.
- `CGPA = Σ(gp_k × c_k) / Σ c_k` over every course's counted attempt. An uncleared failure stays in
  the denominator with `gp = 0`. Once cleared, the clearing attempt replaces it (the numerator
  gains `gp × c`, and the denominator is unchanged).
- Audit/zero-credit courses are excluded from both.
- `creditsEarned` counts only passed courses.

Configurable alternatives (Phase 5): `latest` attempt; failed credits excluded from the
denominator.

## 3. Later phases (module level)

| Phase | New / changed backend | New frontend | Depends on |
|---|---|---|---|
| 1 | `ExamSession`, `ExamPolicy` (+versions), Zod for exam-config, `exams/dashboard` | `DashboardLayout` "Examination Branch", `pages/exams/*` (Overview, Sessions, Configuration), redirects from `/academics/exam-*` | Phase 0 |
| 2 | Registration v2 (unique per session), eligibility v2 (`pending_verification`), exceptions, fee generation v2 (idempotent `Invoice`), timetable + clashes, notices bridge | Planning, Registration & Eligibility, Fees | 1 |
| 3 | Seating v2, invigilation v2, hall tickets v2, PDF + QR (`qrcode`), attendance, malpractice, incidents | Hall Tickets, Operations | 2 |
| 4 | Question-paper workflow + MinIO storage, marks `markStatus`, maker–checker, lock/unlock, evaluator bundles, assigned-row resolvers | Question Papers, Evaluation & Marks | 1, 3 |
| 5 | `grading-engine.ts`, results lifecycle with configurable hierarchy, `ResultVersion`, corrections | Results Management | 1, 4 |
| 6 | Revaluation/recount/photocopy, supplementary & improvement sessions, promotion rules | Post-Examination | 5 |
| 7 | Documents (grade card, memo, transcript, certificates), issuance register, governance reports | Certificates & Documents, Reports | 5 |
| 8 | — | — | all |

## 3.1 Grade-scale precedence (Phase 1/5)

One source per computation, in this order: the session's `ExamPolicy` version (which references a
`GradeTemplate` snapshot) → the regulation's `gradingScale` (legacy, read-only fallback) → the code
default (development only, logged). `GradeTemplate` alone never drives a computation; it is
reached only through a policy version.

## 4. Migrations planned for later phases

Every one follows the §1.3 safety pattern. Indexes are created before old ones are dropped. A
conflict halts the migration and is reported, never deleted.

| Phase | Migration |
|---|---|
| 1 | Backfill "Legacy" `ExamSession` per (college, semester, examType) and set `examSessionId` on existing rows |
| 2–3 | Replace `HallTicket` unique (student, semester) with (student, session); add unique (student, courseOffering, session) on `ExamRegistration` |
| 4–5 | Unique (student, course, session) on `ExternalMark` and `GradeCard`, each preceded by a duplicate report that halts the migration |
| 1–2 | `ExamSchedule.status` gains `draft`; the Juvi reader keeps `status: 'scheduled'` and additionally filters to the student's own registration once registrations are session-aware (supplementary exams must not reach every enrolled student) |
| 5–6 | `SemesterResult` unique (student, semester) becomes (student, semester, session/version); `Backlog` (student, course) and `RevaluationRequest` (student, course, semester) gain the session/attempt key |

## 1c. Phase 4 Design Delta — Confidential Question Papers, Evaluation & Marks
- **New Models (`backend/src/models/academic-ops/`):** `QuestionPaper` (versioned sets per session+course, workflow `draft -> submitted -> scrutiny_requested|scrutiny_approved -> moderated -> approved -> released|archived`, confidential vault key, accessLogs, maker-checker fields), `ExamScript` (cryptographically masked `dummyCode`/`barcode` linked to session, registration, booklet serial & attendance absence flag), `EvaluatorAllocation` (bundle assignments, conflict & workload cap enforcement, honorarium estimate).
- **Backward-Compatible Model Extensions:** `ExternalMark` (+ `InternalMark` optional lock/status fields) add `markStatus` (`present | absent | withheld | malpractice | not_entered`), `rawMarks`, `moderatedMarks`, `graceMarks`, `moderationReason`, `examScriptId`, `dummyCode`, `evaluatorId`, `verificationStatus`, `locked`, `lockedBy/At`, `unlockedBy/At/Reason`, `correctionHistory[]`, `entrySource`, and sparse partial unique index `{ collegeId, examSessionId, studentId, courseId }`.
- **Storage & Import Utilities (`backend/src/shared/storage/`):** `exam-storage.ts` (AES-256-GCM encrypted local vault outside static web roots or SSE-S3 MinIO, magic-byte validation, backend-only authenticated streaming) and `exam-spreadsheet-parser.ts` (bounded pure-Node `.csv` + `.xlsx` OOXML parser without unsafe deps).
- **Services & UI:** `exam-question-paper-service.ts`, `exam-evaluation-service.ts`, live `exam-dashboard-service.ts` stages, grouped `/exams/question-papers` & `/exams/evaluation` workspace pages + scoped faculty duties extension in `FacultyExamDutiesPage.tsx`.
