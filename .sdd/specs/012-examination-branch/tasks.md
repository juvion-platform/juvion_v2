# Tasks — Examination Branch (012), Phase 0

Each task is test-first: the test is written, seen failing for the defect, then made to pass.

| # | Task | Tests (written first) | Spec | Status |
|---|---|---|---|---|
| 0.1 | Baseline: typecheck, backend unit + e2e, portal unit + build | — | — | done |
| 0.2 | spec / plan / tasks + GATE 1–3 | — | — | done (GATE 2 re-review running) |
| 0.3 | Remove the six duplicate exam routes, dead wrappers and dead delivery functions | `routes-registry.test.ts` (duplicates) | S1 | done |
| 0.4a | Sub-domain vocabulary + route annotations + `rbac` tag | `routes-registry.test.ts` (annotation), `sub-domains.test.ts` | S2 | done |
| 0.4b | Fail-closed in `authorize()` for Academics | `authorize.test.ts` | S2 | done |
| 0.4c | Policy defaults (faculty, ST-EXAM, principal, deny rows) and transition action | `__e2e__/modules/exam-phase0.test.ts` (S2) | S2 | done |
| 0.4d | Admin override reason on approval and publication | `exam-phase0.test.ts` (S2) | S2 | done |
| 0.5 | Snapshot policy migration (planner + script + rehearsal + local apply) | `scripts/__tests__/fix-academics-subdomain-policies.test.ts` + isolated rehearsal on a copy of the local DB | S3 | done |
| 0.6 | Result visibility for self scope; student-visible guard; dashboard; transcripts | `exam-phase0.test.ts` (S4) | S4 | done |
| 0.7 | Locks on approved/published results, grade cards and regular marks; audit | `exam-phase0.test.ts` (S5) | S5 | done |
| 0.8 | `computeGrade` band rule; 0 vs absent; missing marks; regular-only; skip locked; delivery delegation; finance P11 | `__tests__/exam-grading.test.ts`, `exam-phase0.test.ts` (S5) | S1, S6 | done |
| 0.9 | Full regression: typecheck, unit, e2e, portal, build; route-walk snapshot reviewed | all | — | done |
