# Tasks — Examination Branch (012), Phase 0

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
