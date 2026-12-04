# GATE 2 resolution — 012 Examination Branch (Phase 0)

Round 1 (2026-12-01) reviewed `spec.md`, `plan.md` and the initial Phase 0 commits (`a8922ec`, `268665f`).
All three reports were **FAIL**: **0 CRITICAL, 8 HIGH (7 distinct) in total**.

All Round 1 HIGHs and MEDIUMs were fixed, followed by independent Round 2 / Round 3 re-verification across all three validator perspectives (API Security, Architecture, Data Layer).

## Final Validator Verdicts (Round 2 / Round 3 — 2026-12-01)

| Validator | Round 1 | Round 2 | Round 3 | Open Totals |
|---|---|---|---|---|
| API Security (`gate2-api-security.md`) | FAIL (0C, 5H, 4M, 4L) | FAIL (0C, 2H, 2M, 3L) | **PASS** | **0 CRITICAL, 0 HIGH, 0 MEDIUM, 3 LOW** |
| Architecture (`gate2-architecture.md`) | FAIL (0C, 1H, 6M, 8L) | **PASS** | — | **0 CRITICAL, 0 HIGH, 0 MEDIUM, 10 LOW** |
| Data Layer (`gate2-data-layer.md`) | FAIL (0C, 2H, 7M, 6L) | **PASS** | — | **0 CRITICAL, 0 HIGH, 0 MEDIUM, 8 LOW** |

**Gate 2 Status: PASS (0 CRITICAL, 0 HIGH, 0 MEDIUM across all 3 validators).**

---

## Round 1 HIGH — All Fixed

| Report | Finding | Fix | Test |
|---|---|---|---|
| api-security H1 | `GET /internal-marks` returned every mark in the college (route has no `:assessmentId`) | `controller.ts:355-363` requires `?assessmentId` (400); `service.ts:894-899` validates ObjectId + `scopeViaStudents` (student + HOD dept isolation) | `exam-phase0.test.ts` "internal marks require assessmentId…" |
| api-security H2 | Unpublished data via `GET /external-marks`, `/backlogs/:id`, `/revaluation-requests/:id`, summary backlog count | `restrictToPublished` on all four + `examType: 'regular'` on `listExternalMarks` for self-scope (`service.ts:1013-1022`) | `exam-phase0.test.ts` "external marks only show regular…", "revaluation requests…" |
| api-security H3 | Other students' eligibility/attendance by `studentId`; `compute-summary` wrote behind `read` | `assertStudentVisible` on `/eligibility/check`, `/exam-registrations/check-eligibility`, `/attendance/check-threshold`, `/attendance/compute-summary`; `compute-summary` gated by `create` | `exam-phase0.test.ts` "eligibility and attendance checks refuse another student…" |
| api-security H4 | Students read evaluator directory and exam configuration | `staffOnly` guard on all 14 `/exam-config` GET routes (`routes.ts:116-117, 537-574`) | `exam-phase0.test.ts` (403 student, 200 admin) |
| api-security H5 = architecture H1 | `ST-ACOPS-CC/CR` inherit `ST-ACOPS` `academics:*` | Deny rows in `defaults.ts:39-42` + migration (`academics-policy-migration.ts:55-58`): CR create/update/delete, CC delete | `academics-persona-matrix.test.ts` (23/23 cases through `decide()`) |
| data-layer H1 (= architecture M2) | Promotion + fee pins ran on `computed` results | `promoteStudents` (`academic-delivery-service.ts:768-772`) and `determinePromotions` (`service.ts:4350-4355`) read `published` only; returns `skippedUnpublished` | `exam-phase0.test.ts` "promotion acts on published results only" |
| data-layer H2 | Old-engine F cards and backlogs survived recompute | For unlocked students: incomplete course removes stale `GradeCard`; incomplete/pass removes untouched regular `Backlog` (`created`, `attempts <= 1`); audited | `exam-phase0.test.ts` "…removes the stale card and untouched backlog…" |

## Round 2 New Findings — All Fixed (Verified Round 3)

| Report | Finding | Fix | Test |
|---|---|---|---|
| api-security R2 H1 | `GET /attendance-records` read `req.params.sessionId` (always `undefined`) and lacked `authScope` | `controller.ts:319-325` requires `?sessionId` (400); `service.ts:717-722` validates ObjectId + `scopeViaStudents` | `exam-phase0.test.ts` "attendance records, submissions, quiz attempts and offering rosters…" |
| api-security R2 H2 | `GET /submissions` and `GET /quiz-attempts` leaked all students' coursework/quiz answers & marks | `controller.ts:721-727, 767-773` require `?assignmentId`/`?quizId` (400); `service.ts:2659-2664, 2761-2766` validate ObjectId + `scopeViaStudents` | `exam-phase0.test.ts` "attendance records, submissions, quiz attempts and offering rosters…" |
| api-security R2 M1 | `GET /offerings/:id/roster` exposed student rosters to students and cross-dept HODs | `routes.ts:197` adds `staffOnly`; `service.ts:683-713` applies `applyAuthScope` (`branchId` / `personId`) | `exam-phase0.test.ts` (403 student, 200 HOD) |

## Round 1 MEDIUMs — Resolved or Documented/Deferred

| Report | Finding | Disposition |
|---|---|---|
| api M1 = arch M1 | HOD/narrowed staff ran college-wide bulk exam/result ops + per-student fee/transcript generation | **Fixed in Phase 0**: `scopedStudentIds` / `assertStudentsInScope` / `assertStudentVisible` enforced on `grades/compute`, `semester-results/compute`, `results/compute`, `transition`, `external-marks/bulk*`, `validate`, `eligibility/bulk-check`, `hall-tickets/generate`, `supplementary-exams/schedule`, `promotions/determine`, `results/promote`, `transition-states`, `append-history`, `exam-fees/generate`, `transcripts/generate`. Phase 5 still adds department-verification stage UI (`plan.md` §1.6, AC15.2). |
| api M2 | Non-snapshot colleges' college-level rows outrank new system rows | **Fixed**: `cascadeCollegesWithAcademicsRows` (`createdBy: 'migration-012'`, never `snapshot`); tested in `fix-academics-subdomain-policies.test.ts`. |
| api M3 | Revaluation rewrites locked regular mark without audit and forces `'pass'` | **Fixed**: `processRevaluationRequest` (`service.ts:4062-4091`) refuses 409 when regular result is locked (`approved`/`published`), computes `pass`/`fail` from `0.4 * maxMarks`, writes `ExternalMark` audit, and reopens `board_review`. Full correction-versioned revaluation remains **Phase 6** (Story 16, AC16.1). |
| api M4 | Unmigrated/conflicted snapshots keep ST-EXAM approval | **Fixed**: explicit `staff|ST-EXAM|academics|approve` deny row in `defaults.ts:36` + migration (`academics-policy-migration.ts:54`). |
| data M1 | Read-then-write lock race in result upsert | **Fixed**: `status: { $nin: RESULT_LOCKED_STATUSES }` in `SemesterResult.findOneAndUpdate` filter (`service.ts:3878-3897`); `E11000` caught into `skippedLocked`. (Residual CRUD filter hardening noted as LOW.) |
| data M2 | Grade/mark changes under `board_review` leave stale SGPA | **Fixed**: `reopenBoardReviewResults` (`result-visibility.ts:78-115`) atomically reopens `board_review` -> `computed` (audited) across `GradeCard`/`ExternalMark` CRUD, bulk mark entry, `computeGradesForSemester` (including stale card removals), and revaluation (`exam-phase0.test.ts:323-345`). |
| data M3 | Migration collapses duplicate keys / misses approve customisations / deletes wildcard beside named rows | **Fixed**: `planAcademicsPolicyMigration` (`academics-policy-migration.ts:90-108`) groups by natural key, flags duplicates (`duplicate: true`), and `applyMigration` (`fix-academics-subdomain-policies.ts:93-100`) refuses before any writes if duplicates exist (`fix-academics-subdomain-policies.test.ts:123-147`). Approve mismatches and wildcard+named rows reported as conflicts. |
| data M4 (= api L1) | Rollback restored dates as strings | **Fixed**: Mongoose bundled `EJSON` (`relaxed: false`) backup/restore (`fix-academics-subdomain-policies.ts:24, 110, 119, 132, 136`). |
| data M5 (= api L2) | Parents triggered college-wide published-pairs query | **Fixed**: early empty clause in `result-visibility.ts:38` when `scope?.studentId` is missing. |
| data M6 | Summary counted unpublished backlogs | **Fixed**: `academic-delivery-service.ts:1503-1509` filters to published `semesterId`s. |
| data M7, arch M4 | `plan.md` §4 missed index and model conflicts | **Fixed**: `plan.md` §4 updated (`ExamSchedule`, `ResultVersion`, `SemesterResult`, `Backlog`, `RevaluationRequest` + duplicate pre-checks). |
| arch M3 | Sidebar AC7.1 showed module to plain academics readers | **Fixed**: `spec.md` AC7.1 updated (requires write/approve on `exams`, `evaluation`, `results`, or module-wide academics write). |
| arch M5 | Three grade-scale sources, no precedence | **Fixed**: `plan.md` §3.1 defines precedence (`ExamPolicy` -> `Regulation` -> dev default). |
| arch M6 | Plan/code route-map drift | **Fixed**: `plan.md` §1.1–§1.2 aligned with `routes.ts`. |

## Deferred Items (Documented with Safety Guarantees)

1. **Parent linked-children summary/list visibility** (`api L3`, `arch L4`):
   - **Reason for deferral:** `scope-resolver.ts` does not yet resolve linked child `studentId`s for `parent` personas.
   - **Current safety guarantee:** Fails closed — `restrictToPublished` yields empty lists and `assertStudentVisible` returns 404 (`exam-phase0.test.ts:262-265`).
   - **Owning phase / AC:** Linked-children scope resolver (future RBAC/portal enhancement before parent portal rollout).
2. **Department verification workflow & `ResultVersion` corrections** (`plan.md` §1.6):
   - **Reason for deferral:** Requires `ExamSession`, `ResultVersion`, and configurable approval hierarchy models scoped to Phase 1 / Phase 5.
   - **Current safety guarantee:** HODs are restricted to department students on bulk exam ops and denied `academics:approve`; `approved`/`published` results and regular marks return 409 on edits/recompute/revaluation; `board_review` reopens to `computed` on mark/grade edits.
   - **Owning phase / AC:** Phase 5 (Story 15, AC15.1–AC15.2) and Phase 6 (Story 16, AC16.1–AC16.2).
3. **Faculty per-offering marking assignment scope & `ExamPolicy` grading engine**:
   - **Reason for deferral:** Requires `ExamPolicy` versioned models (Phase 1), `markStatus`/evaluator bundles (Phase 4), and unified `grading-engine.ts` (Phase 5).
   - **Current safety guarantee:** Faculty are blocked (403) from `exams`, `evaluation`, `results`, `structure`, `timetable`, `obe`, and `approve`; missing marks return `incomplete` rather than `0`/`F`; `computeGrade` uses monotonic lower-bound band matching.
   - **Owning phase / AC:** Phase 1 (Story 8), Phase 4 (Story 14, AC14.2), Phase 5 (Story 15, AC15.1).

## Pre-existing Defects Fixed During Phase 0
- `who(req)` (display name) was passed into `ObjectId` actor fields (`enteredBy`, `validatedBy`, `issuedBy`, `generatedBy`), causing 500s on bulk mark entry, validation, transcripts, seating, and invigilation generation. Fixed to pass `actorUser(req)` (`ExternalMark`) and `actorPerson(req)` (`Transcript`, `SeatingPlan`, `InvigilationRoster`).
- `GET /attendance-records`, `GET /submissions`, `GET /quiz-attempts`, `GET /internal-marks` lacked query-param enforcement and `scopeViaStudents`, exposing college-wide student records. Fixed with required query IDs (400) + `scopeViaStudents`.

---

# GATE 2 resolution — 012 Examination Branch (Phase 1)

Three independent `research` validator subagents reviewed Phase 1 implementation (`plan.md` §1b, Stories 7–8 `AC7.1`–`AC8.3`, and Prompt §§2–12) on 2026-12-01.

## Phase 1 Validator Verdicts

| Validator | Round 1 | Round 2 | Open Totals |
|---|---|---|---|
| API Security (`c2372d34`) | **PASS** (0C, 0H, 0M, 4L) | — | **0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW** |
| Architecture (`e0956b7a`) | **PASS** (0C, 0H, 0M, 1L) | — | **0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW** |
| Data Layer (`ba18f422`) | FAIL (0C, 1H, 2M, 3L) | **PASS** (0C, 0H, 0M, 0L) | **0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW** |

**Phase 1 Gate 2 Status: PASS (0 CRITICAL, 0 HIGH, 0 MEDIUM across all 3 validators).**

### Phase 1 Findings Fixed
- **Data R1 H1 (`migrate-exam-sessions.ts`):** Pre-allocated deterministic `ObjectId`s for new legacy sessions and wrote the EJSON backup file *before* any `ExamSession.create` or `updateMany` call.
- **Data R1 M1 (`migrate-exam-sessions.ts`):** Added deterministic suffixing (`-${semesterId.slice(-4).toUpperCase()}`) when `legacyCode` collides across `Semester` documents sharing the same semester number.
- **Data R1 M2 (`exam-policy-service.ts`):** Atomically transitions target draft `ExamPolicyVersion` -> `published` *first*, then supersedes prior `published` versions on the policy.
- **Data R1 L1 (`exam-session-service.ts`):** Added `CondonationRequest` reference check and `delRes.deletedCount !== 1` (`409`) guard on `deleteExamSession`.
- **Data R1 L2 (`exam-policy-service.ts`):** Validated `cloneFromVersionId` (`400`/`404`), checked merged weightage/threshold invariants on `createNextPolicyVersion`, and mapped concurrent `E11000` -> `409`.
- **Data R1 L3 (`seed-exam-demo.ts`):** Incremented `skipped.examPolicyVersions` on idempotent re-run skips.
- **Arch R1 L1 (`ExamConfigurationPage.tsx`):** Guarded `DataTable` `onRowClick` with `canUpdate` so read-only viewers do not open the edit modal.
- **API Sec R1 L4 (`Exams.tsx`):** Scoped `/exams/overview` route guard explicitly with `subDomain="exams"`.

### Remaining Non-Blocking LOW Observations (Documented)
- **API Sec L1 (`exam-dashboard-service.ts:311-330`, `exam-session-service.ts:153-161`):** For college-wide sessions (`departmentIds: []`), per-session aggregate integer counters include college-wide registrations (no PII exposed).
- **API Sec L2 (`exam-config-service.ts`):** Legacy CRUD services rely on Mongoose `CastError` handler (`500`) instead of explicit `Types.ObjectId.isValid(id)` -> `400`. (New Phase 1 session & policy endpoints explicitly return `400`.)
