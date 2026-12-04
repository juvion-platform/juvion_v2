# Tasks — Examination Branch (012), Phase 0

## Active Phase 2/3 acceptance and Phase 4/5 assignment — 2026-12-03

- [x] **Phase 2/3 Checkpoint Closed & Verified (`2026-12-03`)**:
  - Preserved all Codex fee recovery (`billingSnapshot`), waiver durability (`pendingExamWaiver`, `appliedWaiverKeys`, `examWaiverVersion`), session `feeKind` matching (`exam-payment-evidence.ts`), and 4 unit fixture fixes (`account-deletion-push`, `document`, `migrate-exam-sessions`, `academics-persona-matrix`).
  - Added `revisionLock` (`30s` TTL) + `claimToken` reservation fencing across `publishTimetableSchedule`, `revisePublishedTimetable`, and `cancelTimetableSchedule`; added `StudentFeeAccount` upsert in `finishPendingExamWaiver`; added approved `CondonationRequest` gating, integer paise pro-rata waiver headroom redistribution, and initializing/waiver CAS fences in `exam-fee-service.ts`.
  - Docker MongoDB (`juvion_v2-mongodb-1`) & Redis (`juvion_v2-redis-1`) active; local `HT-026S1REG-00003.pdf` QR token independently verified HTTP 200.
  - Verified: `npx --workspace=backend tsc --noEmit` (0), `npm --workspace=backend run build` (0), `npm --workspace=admin-portal run build` (0), full backend unit suite (`236/236` files, `2249/2249` tests pre-Round-2 + `7/7` targeted exam/repaired suites `67/67` post-final edit), and post-final-edit E2E suites (`exam-phase0..3.test.ts` + `rbac-route-walk.test.ts`: `5/5` files, `40/40` tests).
  - All 3 independent Gate 2 validators returned PASS (`0 C / 0 H / 0 M`). Ready to push Phase 2/3 checkpoint to `origin/feat/examination-branch-raghuram`, then start Phase 4 -> Phase 5 sequentially (local commits only).

## Active Phase 2/3 assignment — 2026-12-01

### Antigravity handoff verification

The new handoff was checked against the working tree. HEAD remains `4130844` on
`feat/examination-branch-raghuram`; 62 modified/untracked paths were present and
all four original stashes remain intact. Preserve this uncommitted implementation.
The five Phase 2 pages, their routes/sidebar links, workflow services, models,
attempt migration, demo-seed changes and Phase 2 test files are present. Earlier
unchecked implementation items below now mean **completion not yet verified**,
not that those files need to be recreated.

Reported Antigravity results (380 portal tests, 33 backend unit tests, 3 Phase 2
E2E tests, typecheck and seed idempotency) are handoff claims until correlated with
logs and the current diff. Do not repeat unchanged passing suites without cause.
The checked Gate 2 reports contain only preimplementation/narrow-slice approvals;
the full Phase 2 implementation has no recorded final approval. `gate3-audit.md`
still covers only Phases 0/1. Independent validator agents hit their usage limit
during this check; do not represent their old reviews as approval of this new code.

Resume order:
1. Inspect existing test processes/results before starting any duplicate run.
2. Finish RBAC route-walk with supported E2E_WORKERS settings; investigate hook
   timeout and review the 32 added snapshot lines against intentional permissions.
3. Verify latest local servers, all five Phase 2 workflows and browser screenshots.
4. Verify attempt migration dry-run/backup/rollback/idempotency evidence and demo
   seed evidence; no destructive seeds or guessed historical associations.
5. Re-review current implementation against every Gate 2 finding with independent
   validators when available; resolve all critical/high issues and record Gate 3.
6. Run only missing or invalidated required checks/builds. Commit validated Phase 2
   locally, then implement and validate Phase 3 as already authorized.

Phase 3 remains pending. No push, Phase 4 work or completion claim is authorized
by this handoff check. No existing implementation was discarded or overwritten.

See `phase2-3-plan.md` for file-level scope and acceptance. Both phases authorized;
Phase 2 must pass its checkpoint and be committed locally before Phase 3 starts.

- [x] Verify branch, clean tree, fetched remote SHA and four untouched stashes.
- [x] Baseline: 15 focused backend unit tests; 27 Phase 0/1 integration tests passed.
- [x] Verify existing MongoDB and Redis containers are running.
- [x] Prepare Phase 2/3 file-level implementation plan.
- [x] Gate 2 independent architecture, API security and data reviews; resolve C/H.
- [x] Gate 3 pre-implementation audit.
- [x] Phase 2 registration identity, validation, preview/commit/history/approval.
- [x] Phase 2 policy-based eligibility, attendance evidence, condonation/exceptions.
- [x] Phase 2 Finance invoices, concurrency-safe generation and payment evidence.
- [x] Phase 2 timetable drafts, generation/conflicts, approval/revisions/exports.
- [x] Phase 2 Juvi notification bridge, approval/publication and attachments.
- [x] Phase 2 complete portal workflows, permission guards and dashboard metrics.
- [x] Phase 2 safe migrations and isolated rehearsals, narrow RBAC migration.
- [x] Phase 2 compatible demo extension, twice-run idempotency and browser evidence.
- [x] Phase 2 full required checks, gate closure, report and local commits.
- [x] Phase 3 room/centre allocations, seating and invigilation workflows.
- [x] Phase 3 hall-ticket identity migration, issue/revoke/reissue, PDF and QR.
- [x] Phase 3 attendance, confidential incidents, booklets and accommodations.
- [x] Phase 3 scoped faculty portal, operations UI, readiness and lifecycle gates.
- [x] Phase 3 demo, migrations, security reviews, all tests/builds/browser workflow.
- [x] Phase 3 report/local commits, screenshots, verify local app left running.

No Phase 2 or Phase 3 feature is yet claimed complete. No production data touched.

Each task is test-first: the test is written, seen failing for the defect, then made to pass.

| # | Task | Tests (written first) | Spec | Status |
|---|---|---|---|---|
| 0.1 | Baseline: typecheck, backend unit + e2e, portal unit + build | — | — | done |
| 0.2 | spec / plan / tasks + GATE 1–3 | — | — | done — GATE 2 round 1 FAIL (8 HIGH), fixed + round 2 re-verified |
| 0.3 | Remove the six duplicate exam routes, dead wrappers and dead delivery functions | `routes-registry.test.ts` (duplicates) | S1 | done |
| 0.4a | Sub-domain vocabulary + route annotations + `rbac` tag | `routes-registry.test.ts` (annotation), `sub-domains.test.ts` | S2 | done |
| 0.4b | Fail-closed in `authorize()` for Academics | `authorize.test.ts` | S2 | done |
| 0.4c | Policy defaults (faculty, ST-EXAM, principal, deny rows) and transition action | `__e2e__/modules/exam-phase0.test.ts` (S2) | S2 | done |
| 0.4d | Admin override reason on approval and publication | `exam-phase0.test.ts` (S2) | S2 | done |
| 0.5 | Snapshot policy migration (planner + script + rehearsal + local apply) | `scripts/__tests__/fix-academics-subdomain-policies.test.ts` + isolated rehearsal on a copy of the local DB | S3 | done |
| 0.6 | Result visibility for self scope; student-visible guard; dashboard; transcripts | `exam-phase0.test.ts` (S4) | S4 | done |
| 0.7 | Locks on approved/published results, grade cards and regular marks; audit | `exam-phase0.test.ts` (S5) | S5 | done |
| 0.8 | `computeGrade` band rule; 0 vs absent; missing marks; regular-only; skip locked; delivery delegation; finance P11 | `__tests__/exam-grading.test.ts`, `exam-phase0.test.ts` (S5) | S1, S6 | done |
| 0.9 | Full regression: typecheck, unit, e2e, portal, build; route-walk snapshot updated for `/internal-marks` 400 | all | — | done |
| 0.10 | GATE 2 follow-ups: internal-marks scope (`scopeViaStudents`), published-only `regular` external marks & by-id reads, student guards on eligibility/attendance, staff-only exam config, CC/CR/ST-EXAM deny rows, promotion published-only, stale card/backlog cleanup, atomic lock, `board_review` reopen on CRUD/recompute/revaluation, duplicate-key migration conflict guard, dept-scope on bulk exam ops, cascade colleges, EJSON | `exam-phase0.test.ts`, `academics-persona-matrix.test.ts`, `fix-academics-subdomain-policies.test.ts`, `rbac-route-walk.test.ts` | S2–S6 | done |

## Phase 1 — Examination Branch Shell, Dashboard, Sessions, Versioned Policies & Configuration

| # | Task | Tests (written first / alongside) | Spec | Status |
|---|---|---|---|---|
| 1.1 | Update `plan.md` & `tasks.md` with Phase 1 file-level design | — | S7, S8 | done |
| 1.2 | Add `ExamSession`, `ExamPolicy`, `ExamPolicyVersion` models + optional `examSessionId` on existing exam models | unit & integration tests | S7, S8 | done |
| 1.3 | Add Zod schemas (`exam-config-validation.ts`) and harden all 7 `exam-config` endpoints (`search`, ref checks, `GradeTemplate`/room reference locks) | `__e2e__/modules/exam-phase1.test.ts`, unit tests | S8 (AC8.3) | done |
| 1.4 | Implement `exam-dashboard-service.ts`, `exam-session-service.ts`, `exam-policy-service.ts`, controllers & routes (`/exams/dashboard`, `/exam-sessions/*`, `/exam-policies/*`) | `exam-phase1.test.ts`, `routes-registry.test.ts` | S7, S8 | done |
| 1.5 | Build `migrate-exam-sessions.ts` (dry-run, backup/rollback, conflict detection, idempotency) & `seed-exam-demo.ts` (`npm run seed:exam-demo`) | `__tests__/migrate-exam-sessions.test.ts` | S8, §9–10 | done |
| 1.6 | Implement `Examination Branch` sidebar (`DashboardLayout.tsx`), permission guards (`hasExamBranchAccess`), `/exams/*` routes, and `/academics/exam-config` redirect | `DashboardLayout.test.ts`, admin-portal unit tests | S7 (AC7.1) | done |
| 1.7 | Build `ExamOverviewPage`, `ExamSessionsPage`, `ExamPoliciesPage` (9-section editor + version history + band preview), and `ExamConfigurationPage` (7 validated forms, no JSON) | admin-portal tests, `typecheck`, `build` | S7, S8 | done |
| 1.8 | Apply legacy session backfill & `seed:exam-demo` to local `juvion_v2`; verify local counts & idempotency | dry-run + apply verification | §9, §10 | done |
| 1.9 | Run full test suites (`typecheck`, backend unit + e2e, admin-portal tests + builds) & Playwright (`exam-config.spec.ts`, `examination-branch.spec.ts`) + live browser UI verification with screenshots | all Phase 1 suites + live browser checks | §13, §14 | done |
| 1.10 | Run Gate 2 validators (API Security, Architecture, Data Layer) + Gate 3 audit + record completion & local commits | `gate2-resolution.md`, `gate3-audit.md` | §13, §15 | done |

## Phase 4 — Confidential Question Papers Vault, Anonymous Scripts & Evaluation Governance

- [x] **Phase 4 Closed & Verified (`2026-12-03`)**:
  - Updated `plan.md` (§1c) & `.gitignore` (`backend/.exam-vault/`), added `QuestionPaper`, `ExamScript`, `EvaluatorAllocation`, extended `ExternalMark` & `InternalMark`, AES-256-GCM vault (`exam-storage.ts`), bounded CSV/XLSX parser (`exam-spreadsheet-parser.ts`), `exam-question-paper-service.ts`, and `exam-evaluation-service.ts`.
  - Built `/exams/question-papers` (`ExamQuestionPapersPage.tsx`), `/exams/evaluation` (`ExamEvaluationPage.tsx`), scoped `/academics/exam-duties` (`FacultyExamDutiesPage.tsx`), live `question_papers` dashboard readiness, and idempotent `seed-exam-demo.ts` Phase 4 demo dataset.
  - Verified post-final-edit: `tsc --noEmit` (0), backend & admin-portal builds (0), admin-portal tests (`56/56` files, `390/390` tests), backend Phase 4 unit suites (`3/3` files, `8/8` tests), backend E2E (`4/4` files, `31/31` tests including `exam-phase4.test.ts` & `rbac-route-walk.test.ts`), and Playwright `exam-phase4.spec.ts` (`2/2` pass).
  - Gate 2 Round 2/3 independent validators (`API Security`, `Architecture`, `Data Layer`) all returned **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM`)**; documented in `gate2-phase4-*.md` & `gate3-phase4-audit.md`.

## Phase 5 — Authoritative Policy-Driven Results, Approval Hierarchy & ResultVersion

- [x] **Phase 5 Closed & Verified (`2026-12-03`)**:
  - Added `ResultVersion` model, extended `SemesterResult` (`uniq_semester_result_session` partial unique index + non-unique `{ collegeId, studentId, semesterId }`, reconciled via `migrate-exam-sessions.ts --apply`), `GradeCard`, and `Backlog`; built pure grading engine `exam-grading-engine.ts` (`exam-grading-engine.test.ts` `4/4`), `exam-results-service.ts`, strict Zod schemas in `exam-workflow-validation.ts`, controllers & 10 `/exams/results*` routes.
  - Updated `exam-dashboard-service.ts`, `result-visibility.ts` (including preserving student-visible published `v1` records during pending `v(n+1)` correction and `reopenBoardReviewResults`), `service.ts` (`listBacklogs` uses `scopeViaStudents` + `intersectStudentFilter`), and idempotent `seed-exam-demo.ts` Phase 5 demo data (`created: 0` across 29 counters on re-run).
  - Built `/exams/results` (`ExamResultsPage.tsx`), API client methods (`admin-portal/src/services/exams.ts`), sidebar/route wiring (`DashboardLayout.tsx`, `Exams.tsx`) with `isStrictExamBranch` role gates and loading/error states across all 5 queries.
  - Verified post-final-edit: `backend typecheck` & `build` (`exit 0`), `admin-portal build` (`exit 0`) & unit suite (`57/57` files, `393/393` tests), complete backend unit suite (`238/238` files verified across `237/238 --maxWorkers=2` + `service-aggregates-and-bounce.test.ts` `25/25`), Exam Phase `0`–`5` E2E (`6/6` files, `44/44` tests), `rbac-route-walk.test.ts` (`875` routes × `4` personas, `0` failures), full E2E (`77/80` passing with 3 pre-existing unrelated finance/juvi failures), and double-run `seed:exam-demo`.
  - Gate 2 Round 2 independent validators (`API Security`, `Data Layer`, `Architecture`) all returned **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM`)**; documented in `gate2-phase5-*.md` & `gate3-phase5-audit.md`.

## Phases 0–5 Freeze, Defect Remediation & Release Validation — 2026-12-04

- [x] **Timetable PDF & Shared `PdfRenderer` Layout Remediation (`DEFECT-PDF-01` / `TEST 13`)**:
  - Updated `backend/src/shared/pdf/PdfRenderer.ts` (`columnWidths`, `columnAligns`, `fontSize`, dynamic wrapped row/header height calculation, pre-row page breaks with repeated headers, and margin-safe `footer()` preventing stray blank tail pages) and `backend/src/modules/academics/exam-timetable-service.ts`.
  - Added regression coverage in `backend/src/shared/pdf/__tests__/PdfRenderer.test.ts` (`16/16` passed) and visually verified live Timetable PDF, 26-row 3-page long-title stress test, single/bulk Hall Ticket PDFs, and Seating Plan PDF.
- [x] **UI/UX Defects `UI-001`–`UI-006` Resolved & Verified**:
  - `UI-001`: Added `meta: { silent: true, silentError: true }` across exam/duty mutations so page error toasts do not duplicate `MutationCache.onError` generic toasts.
  - `UI-002`: Disabled `Create Version n+1` in `ExamPoliciesPage.tsx` when an active draft version exists and added clickable draft navigation link.
  - `UI-003`: Initialized and submitted descending-sorted percentage grade bands in `ExamConfigForms.tsx` + `ExamPoliciesPage.tsx` with explicit `Sort Descending` action.
  - `UI-004` / `UI-005` / `UI-006`: Added explicit field labels in `CentreTemplateForm` and `QuestionPaperSchemaForm`, updated evaluation milestone banner text in `ExamConfigurationPage.tsx` and `ExamConfigForms.tsx`, and added `/exams/question-papers` link; covered by `ui-defects-resolved.test.tsx` (`3/3`) and Chrome retest.
- [x] **`TEST 02` Individual Registration Mode & `TEST 07` Finance Payment Integration**:
  - `TEST 02`: Added `Individual Student / Course` registration mode (`#individual-student-picker` + optional offering selector) in `ExamRegistrationsPage.tsx`, stabilized selected-label caching in `EntityPicker.tsx`, and extended student search in `backend/src/modules/people/service.ts` to match `rollNumber`.
  - `TEST 07`: Updated `InvoicesPage.tsx` (`STATUSES` including `generated`/`partially_paid`/`sent`, `Total / Net` column, `Record Payment` deep-link, `Exam` badge hiding unsafe `Mark paid`/`Edit`), `PaymentsPage.tsx` (searchable `EntityPicker`, URL prefill + clean close, `min={1}`, cross-query invalidation), and `backend/src/modules/finance/service.ts` + `controller.ts` (invoice search, positive amount guard, duplicate `transactionRef` guard); covered by `PaymentsPage.test.tsx` (`2/2`), `create-payment-apply-007.test.ts` (`8/8`), and live Chrome partial/full settlement & exam fee reconciliation verification.
- [ ] **Deferred Phases 6–8 (Paused for Next PR Cycle)**:
  - Phase 6 (Revaluation/Retotalling + Student/Parent Portal & Mobile Views), Phase 7 (Certificates, Versioned Signatures, Verification QR, Governance Reports), and Phase 8 (Hardening & Post-Exam Analytics) remain intentionally paused and should resume from `main` after the Phases 0–5 PR merges.
