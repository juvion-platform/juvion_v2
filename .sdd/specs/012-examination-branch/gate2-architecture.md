VERDICT: FAIL

# GATE 2 — Architecture validation, 012 Examination Branch

Validator: architecture. Reviewed `spec.md`, `plan.md` and `tasks.md` (rev 1), then the Phase 0
implementation in commits `a8922ec` and `268665f` against base `0f04b09`.

Totals: **0 CRITICAL, 1 HIGH, 6 MEDIUM, 8 LOW.**

## Method

- Routes: I tabulated every `router.*` registration in `backend/src/modules/academics/routes.ts`
  with its action and sub-domain (283 registrations; base had 289, so the 6 duplicates are gone).
  Every route except the two class-exception writes declares a sub-domain.
- Policies: I ran `decide()` (`shared/rbac/engine.ts`) over the new `DEFAULT_POLICIES`, using
  persona chains taken from `personas.ts` `parentCode`. Personas covered: F-FAC, F-HOD, L-PRIN,
  ST-ACOPS-CC/CR/AC, ST-EXAM, ST-REG and student. Each was checked against
  (create|update|delete|approve) × (structure|results|obe|marks|timetable|attendance|evaluation).
- Frontend: I checked every `/academics/*` call in `admin-portal/src/services/academics.ts`, plus
  `exam-config.ts`, `PromotionResultsPanel.tsx`, `DashboardLayout.tsx` and `authStore.hasPermission`.
- Consumers: `juvi-app/home/readers.ts` (ExamSchedule), `finance/service.ts` (merit),
  the route-walk snapshot and `__e2e__/modules/exam-phase0.test.ts`.

## What holds (no action needed)

- **Faculty keep their real workflows.** These all resolve to sub-domains faculty hold:
  - `AttendanceMarkingPanel` (attendance-sessions, attendance-records/bulk)
  - `InternalMarksPanel` (internal-marks/bulk, internal-assessments)
  - `LessonPlansPage`, `CourseFeedbackPage`
  - `offerings/:id/update-progress` (lesson-plans), compute-cie and compute-batch-cie (internal-assessments)
  - condonation submit (attendance)
  - Class-exception writes keep their per-slot check.
  - Reads are unaffected for every persona, because no academics `read` policy carries a sub-domain.
- **Response shapes stay backward compatible.** Every change is additive:
  - `/results/compute` keeps `{ computed, total }` and adds `incomplete` and `skippedLocked`.
  - `/grades/compute` and `/semester-results/compute` add `incomplete` and `skippedLocked`.
  - `bulk-enter` and `/external-marks/bulk` add `skippedLocked`.
  - `/results/publish` keeps `{ published }`.
- **The admin reason cannot break the UI.** No portal page calls `/semester-results/transition` or
  `/results/publish`. `SemesterResultsPage` never sends `status`.
- **The transition middleware fails safe** (`routes.ts:105-114`). An unknown `targetStatus` falls to
  `update` and is then rejected by the Zod enum. The middleware is tagged for the registry test.
- **The vocabulary is consistent.** `sub-domains.ts` matches `sub-domains.json`, and the
  `UNENFORCED` list in `subdomain-coverage.test.ts` was pruned. The principal approve rows exist in
  both forms (L-PRIN and role-only). The HOD and ST-ACOPS deny rows win over their `*` rows because
  an exact action sorts first.
- **Conventions are followed:**
  - `AppError(status, msg)` order is correct.
  - `collegeId` is the first parameter everywhere.
  - Audit records are added for grade card, semester result and external mark create/update/delete.
  - `restrictToPublished` appends to `$and`, so it does not overwrite `applyAuthScope`'s `$or`.
- **Juvi is untouched.** The `ExamSchedule` contract has not changed.
- **P11 is in place.** `finance/service.ts:3158` now filters merit on `status: 'published'`.

---

## HIGH

### H1 — Persona inheritance leaves ST-ACOPS-CR with unscoped academics writes and ST-ACOPS-CC with unscoped delete

**Evidence**

- `personas.ts:247-263`: ST-ACOPS-CC, ST-ACOPS-CR and ST-ACOPS-AC have `parentCode: 'ST-ACOPS'`.
  `engine.ts` `filterPolicies` / `sortPolicies` therefore evaluate the chain `[self, ST-ACOPS]`.
- `defaults.ts`, ST-ACOPS row: `academics:*` with no scope.
- CC has `create` and `update` rows limited to `course-offerings,lesson-plans,internal-assessments`,
  but no `delete` row.
- CR has only `read` (persona hint: "Section-scoped attendance + student-dev reads").
- `decide()` over the shipped defaults gives:
  - **CC:** `delete` on results, attendance, exams, evaluation and structure = **ALLOW**. Its
    create/update are correctly scoped.
  - **CR:** create, update and delete on structure, results, evaluation, marks, timetable and obe =
    **ALLOW**.
  - Both CC and CR: `approve` = deny. The ST-ACOPS deny row is inherited, so publication itself is
    safe.

**Why it matters**

Story 2 says "a narrow role cannot act outside its responsibility". The plan's persona table
(§1.2) never considers inheritance. Under it:

- A Classroom Coordinator can compute and recompute grades and results, delete grade cards and
  external marks of unlocked semesters, submit results for board review, and edit curricula and
  timetables.
- A Course Coordinator's new sub-domain scoping applies to create and update only; delete stays
  unscoped.

This is not a regression; the base already behaved this way. But Phase 0 claims to enforce scoped
academics permissions and does not, for two of the personas the brief names. The snapshot
migration will also carry the gap into JIT.

**Fix (pick one, and record the decision in spec §3)**

1. Add explicit rows to `DEFAULT_POLICIES`:
   - CR: deny `create`, `update` and `delete` on academics. Or, matching its hint, allow
     `create`/`update` on `attendance` only.
   - CC: allow `delete` scoped to `course-offerings,lesson-plans,internal-assessments`, or deny
     `delete`.

   Then add these keys to the planner in `scripts/academics-policy-migration.ts` (insert where
   missing), and add CC and CR cases to `exam-phase0.test.ts` S2.
2. Or, if the ST-ACOPS family is meant to inherit full writes, say so explicitly in AD-7 / AC2.5,
   so the gap is a decision rather than an accident.

Either way, add a pure policy-matrix test: `decide()` over `DEFAULT_POLICIES` for every academics
persona, asserting the allow/deny grid. The route walk is GET-only and covers just F-FAC, F-HOD,
ST-ACC and ST-WARDEN (`rbac-route-walk.test.ts.snap:5,840,1675,2510`), so it cannot catch write
over-grants.

---

## MEDIUM

### M1 — HOD department scope is not applied to bulk result writes

`computeGradesForSemester` (`service.ts:~3480`), `computeSemesterResults` (`~3710`),
`transitionResultStatus` (`~3844`) and `bulkEnterExternalMarks` (`~3228`) take only `semesterId`.
Their controllers never pass `req.authScope`. A department-scoped HOD (`academics:*`,
`departmentOnly`) can therefore recompute every department's grades and submit the whole
semester's results to `board_review`.

AC2.7 limits the guarantee to list endpoints, and approval is now principal-only, so the damage is
bounded. Still, Phase 0 makes HOD the main non-ST-EXAM result operator.

**Fix:** pass `authScope` and narrow `studentIds` through `applyAuthScope` on `Student`
(`departmentField: 'branchId'`). Or list "department scope on bulk exam writes" in the §1.6
interim table with owner Phase 4.

### M2 — Promotion still runs on unapproved results

`promoteStudents` (academic-delivery-service; see the contract comment at
`admin-portal/src/services/academics.ts:357`) acts on `computed` or `published` semester results
and binds Year N+1 fee pins. This lets promotion and fee binding bypass the
compute → board_review → approve → publish hierarchy (P1, AD-9) that Phase 0 introduces.

**Fix:** restrict to `published` now, or add the rule to the §1.6 interim table with owner
Phase 6. The second is the minimum.

### M3 — The Phase 1 sidebar rule (AC7.1) would show "Examination Branch" to almost everyone

These roles all hold an unscoped `academics:read` (`defaults.ts`): faculty, student, parent,
ST-REG, ST-TPO, ST-IQAC and ST-ACOPS-CR. For any of them,
`authStore.hasPermission('academics','read','exams')` returns true (`authStore.ts:215-218`).
Gating the module on "academics read (exams or results)" therefore cannot separate exam officials
from teaching staff. Child-page gating by read sub-domain has the same problem.

**Fix:** in the Phase 1 plan, gate the module and its pages on write grants. For example:
`hasPermission('academics','create','exams'|'evaluation'|'results')` or
`hasPermission('academics','approve','results')`. Alternatively, introduce scoped read rows.

### M4 — Phase 2–5 data-model conflicts are missing from plan §4

- **`ExamSchedule` drafts.** `status` is an enum of `scheduled|conducted|cancelled` with default
  `scheduled` (`models/academic-ops/ExamSchedule.ts:19`). AC11.1 ("draft until approved") needs a
  `draft` value, a new default and a migration. Until then, every existing create path
  (`ExamSchedulesPage`, `/supplementary-exams/schedule`) publishes to Juvi immediately.
- **Juvi visibility of other sessions.** The reader at `juvi-app/home/readers.ts:339-344` filters
  only by semester, course and `scheduled`. Once supplementary or improvement sessions exist,
  every student enrolled in a course would see its supplementary exam. AD-10 needs a reader-side
  session or registration filter; that is not a contract change, but it must be planned.
- **Result keying.** `SemesterResult` is unique per (college, student, semester)
  (`SemesterResult.ts:28`), and Backlog is upserted per (student, course). AD-3 and AD-6
  (attempt-aware, versioned results) conflict with both, but §4 lists only HallTicket,
  ExamRegistration, ExternalMark and GradeCard.

**Fix:** state whether `ResultVersion` is a separate collection, and add the SemesterResult,
Backlog and ExamSchedule migrations to §4.

### M5 — There are three grade-scale sources and no precedence rule

- Computation reads `Regulation.gradingScale`, falling back to `DEFAULT_GRADING_SCALE`
  (`service.ts:3542-3544`).
- The exam-config `GradeTemplate` CRUD (`exam-config-service.ts:119-150`) is not read by any
  computation.
- AD-4 makes `GradeTemplate` immutable under a published `ExamPolicy`. That is moot while
  computation ignores templates.

**Fix:** the Phase 1 plan must state the order (ExamPolicy → GradeTemplate → Regulation →
default) and how legacy regulations map to policy version 1.

### M6 — Plan and implementation disagree on several routes

The implementation is reasonable, but the plan is the gated document. Points where they differ:

- The class-exception GETs are annotated `timetable` (`routes.ts:352-353`). The plan says all four
  class-exception routes are exempt, while `routes-registry.test.ts:46` exempts only the two
  writes.
- `PUT /condonation-requests/:id/resolve` (`routes.ts:499`) is not in the map; the implementation
  uses `exams`.
- `stats` and `enrollment-count` are mapped to `structure`.

**Fix:** update plan §1.1 and §1.2 so GATE 3 can cross-reference them.

---

## LOW

- **L1 — AC5.1 promises a 400 that never reaches the service.** Zod `z.object` strips unknown keys
  (`validation.ts:284-294`, `middleware/validate.ts`). `status` and `publishedAt` are removed
  before the 400 checks in `service.ts` run, so over HTTP those checks are dead code. The e2e test
  expects silent ignore. **Fix:** amend AC5.1, or make those two schemas `.strict()`.
- **L2 — Faculty lose OBE writes** (course-outcomes, CO/PO attainment), because `create:obe` is
  denied. No portal screen uses these, so nothing breaks, but AC2.3 should name it as intentional.
- **L3 — Write buttons will now return 403.** `pages/academics/*` has no `hasPermission` checks,
  so faculty and ST-EXAM still see "Add/Edit" on Courses, Timetables, Curriculum and so on, and get
  403 toasts. Either gate them in Phase 1 or note it as a known UX gap.
- **L4 — Parents get 404 on a child's summary.** `assertStudentVisible` uses `selfField: 'personId'`
  (`result-visibility.ts:45`), and `scope-resolver.ts` gives parents no `studentId`. Parents now
  get 404 on the child's summary and attendance report; before, any id returned 200. This matches
  the existing empty parent lists, but AC4.2's "parents" wording overstates what works.
- **L5 — Transcripts now fail with 400 for personless accounts.** `generateTranscript` throws 400
  without `actorPersonId` (`service.ts:~5451`). The e2e "principal" is role admin with no
  `personId` (`seed-e2e-users.ts:222-227`). Before, this was a cast failure, so it is an
  improvement, but document it. The same applies to seating and invigilation `generatedBy`.
- **L6 — Deploy order matters.** Until `fix-academics-subdomain-policies.ts --apply` runs, a
  snapshotted ST-EXAM keeps `* exams,results` and gets 403 on `evaluation` routes (external marks).
  Add a CLAUDE.md post-deploy note, as was done for `fix-notices-urgent-policies.ts`.
- **L7 — Mixed units in `/results/compute`.** `incomplete` is course-level (`grades.incomplete`),
  while `total` counts student-level `results.incomplete`. Document it or return both.
- **L8 — New rule outside the plan.** `computeSemesterResults` now withholds results from students
  with fewer grade cards than enrolments (`service.ts:~3735-3745`). This is consistent with P3 and
  AC6.3 but not in plan §1.5. Add it there and to §1.6.
