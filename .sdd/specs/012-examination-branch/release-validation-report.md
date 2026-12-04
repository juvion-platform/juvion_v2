# Examination Branch Management (Phases 0–5) — Release Validation Report

**Feature Spec:** `.sdd/specs/012-examination-branch/spec.md` (`012-examination-branch`)
**Branch:** `feat/examination-branch-raghuram`
**Scope:** Phases 0–5 (Stories 1–15) — Frozen & Validated for PR Review (`2026-12-04`)
**Deferred Scope:** Phases 6–8 (Stories 16–18: Revaluation/Retotalling, Certificates/Signatures/QR Issuance, Governance Exam Reports, and Student/Parent Mobile UI) — Intentionally paused for follow-up branch after PR merge.

---

## 1. Phase-by-Phase Delivery Summary

| Phase | Scope Summary | Status |
|---|---|---|
| **Phase 0** | Fail-closed `academics` sub-domain RBAC (`exams`, `grading`, `attendance`, `operations`), removal of 6 duplicate exam routes, policy migration tooling, published-only promotion/transcript isolation, immutable result locks | Complete & Verified |
| **Phase 1** | Examination Branch workspace shell, `/exams/*` routes, `ExamOverviewPage`, `ExamSessionsPage`, `ExamPoliciesPage` (9-section versioned editor + immutability + pinning), 7 validated `/exams/configuration/*` forms, `migrate-exam-sessions.ts`, `seed-exam-demo.ts` | Complete & Verified |
| **Phase 2** | Exam Notifications + Juvi bridge, bulk (`cohort`/`backlog`/`improvement`) & individual (`student + optional course`) registrations with attempt history, policy-driven Eligibility + Condonation + Exception isolation, idempotent Exam Fee invoices + Finance payment integration + waivers, Clash-safe Timetable Drafts + Revisions + PDF/CSV exports | Complete & Verified |
| **Phase 3** | Room/centre allocations, deterministic Seating grid + seat swaps + PDF/CSV exports, Invigilation roster + clash detection + scoped `/academics/exam-duties`, attempt-aware Hall Tickets + tamper-evident QR verification + bulk PDF, Exam-Day Attendance, Confidential Incidents, Booklet tracking & Accommodations | Complete & Verified |
| **Phase 4** | Encrypted Question Paper Vault (AES-256-GCM via `EXAM_VAULT_SECRET` + S3/local vault, magic-byte validation, scrutiny/moderation/approval/release + emergency replacement + access audit log), Anonymous Dummy Scripts (`dummyCode` masking), Evaluator Bundles, bounded CSV/XLSX Marks Import, Maker-Checker Verification, Grace/Moderation, Marks Locking & Controlled Corrections | Complete & Verified |
| **Phase 5** | Policy-driven pure grading engine (`exam-grading-engine.ts`), multi-attempt `SemesterResult` index (`uniq_semester_result_session`), `GradeCard`, `Backlog` clearing/creation, `ResultVersion` hierarchy (`computed -> dept_verified -> board_review -> approved -> published`), published `v1` preservation while `v(n+1)` correction is pending, Analytics | Complete & Verified |
| **Phases 6–8** | Post-exam Revaluation/Retotalling, Versioned Certificate/Transcript PDFs & Verification QR, Governance Exam Reports, Student/Parent Portal & Mobile Views | **Paused / Deferred** |

---

## 2. Final Defect Remediation Ledger (`2026-12-04`)

| Defect ID | Description | Root Cause & Fix Summary | Verification Evidence |
|---|---|---|---|
| `DEFECT-PDF-01` / `TEST 13` | Overlapping Course/Venue text and stray tail pages in Examination Timetable PDF export | Updated `backend/src/shared/pdf/PdfRenderer.ts` (`columnWidths`, `columnAligns`, `fontSize`, dynamic wrapped row/header height, pre-row page breaks with repeated headers, margin-safe `footer()`) and `exam-timetable-service.ts` | `PdfRenderer.test.ts` (`16/16` passed); visually inspected 1-page demo PDF, 26-row 3-page stress PDF, single/bulk Hall Ticket PDFs, and Seating PDF |
| `UI-001` | Duplicate error toast alerts on failed mutations | Added `meta: { silent: true, silentError: true }` across exam/duty `useMutation` definitions so `MutationCache.onError` does not emit a second generic toast | Chrome retest (`retest-ui001-single-error-toast.png` -> 1 toast) |
| `UI-002` | `Create Version n+1` remained clickable when a Draft already existed | Disabled `Create Version n+1` in `ExamPoliciesPage.tsx` when `existingDraftVersion` exists, with tooltip & clickable draft link | Chrome retest (`disabled: true` on `EXPOL-DEMO-R18-DRAFT`) |
| `UI-003` | Grade template bands initialized/submitted unsorted | Sorted bands descending by `minValue` on initialization & submit in `ExamConfigForms.tsx` + `ExamPoliciesPage.tsx` with explicit `Sort Descending` button | `ui-defects-resolved.test.tsx` (`3/3`), Chrome retest |
| `UI-004` | Missing field labels in `CentreTemplateForm` room rows | Added `Examination Room`, `Invigilator Count`, `Capacity Override`, `Actions` headers | `ui-defects-resolved.test.tsx` (`3/3`), Chrome retest |
| `UI-005` & `UI-006` | Missing QP section table headers & outdated Phase 4 banner wording | Added `QuestionPaperSchemaForm` table headers, updated evaluation banner wording, and added direct `/exams/question-papers` link | `ui-defects-resolved.test.tsx` (`3/3`), Chrome retest |
| `TEST 02` | Individual student/course registration mode absent from Registrations modal | Added `Individual Student / Course` mode (`#individual-student-picker` + optional `Course Offering` selector) in `ExamRegistrationsPage.tsx`, label-preserving `EntityPicker.tsx`, and `rollNumber` search in `people/service.ts` | Chrome retest (all-courses preview, single-course preview, cross-dept guard) |
| `DEFECT-TEST07` / `TEST 07` | Exam Fee `generated` invoices missing in Finance Payments & Invoices views | Added `generated`/`partially_paid`/`sent` statuses, `Total / Net` display, `Record Payment` deep-link, and `Exam` badge hiding unsafe `Mark paid` in `InvoicesPage.tsx`; searchable `EntityPicker`, URL prefill, and invalidation in `PaymentsPage.tsx`; duplicate `transactionRef` + positive amount + invoice search guards in `finance/service.ts` & `controller.ts` | `PaymentsPage.test.tsx` (`2/2`), `create-payment-apply-007.test.ts` (`8/8`), Chrome end-to-end partial/full settlement & exam fee reconciliation |

---

## 3. Release Validation Evidence (Post-Final Code Edits)

| Check | Result | Scope & Notes |
|---|---|---|
| **TypeScript (`npm run typecheck`)** | **PASS (exit 0)** | All 3 workspaces (`backend`, `admin-portal`, `e2e`) |
| **Builds** | **PASS (exit 0)** | `backend` (`tsc`) & `admin-portal` (`vite build`, 2100 modules) |
| **Admin Portal Unit Suite** | **PASS (`58/58` files, `396/396` tests)** | `vitest run --maxWorkers=2 --testTimeout=15000` (includes `ui-defects-resolved.test.tsx` & `PaymentsPage.test.tsx`) |
| **Targeted Backend Unit Suites** | **PASS (`10/10` files, `72/72` tests)** | `PdfRenderer.test.ts` (16), Finance payment/balance/commitment suites (27), `migrate-exam-sessions.test.ts` (3), `exam-grading-engine.test.ts` (4), `exam-eligibility-decision.test.ts` (8), `exam-phase4-storage-parser.test.ts` (2), `exam-grading.test.ts` (12) |
| **Full Backend Unit Suite Baseline** | `238/238` files at Phase 5 closure (`2026-12-03`) | All files modified after `2026-12-03` re-verified directly in the 10-file post-edit run above |
| **Exam E2E Suites (`exam-phase0..5`)** | **PASS (`6/6` files, `44/44` tests)** | `exam-phase0, 2, 3, 4, 5` (`41/41` when run together) + `exam-phase1` (`3/3` standalone with default single pool) |
| **RBAC Route Walk E2E** | **PASS (`1/1` file, `875` routes × `4` personas, `0` failures)** | `src/__e2e__/modules/rbac-route-walk.test.ts` |
| **Pre-existing Non-Exam E2E Baseline** | `3` failed / `43` passed (`47` tests checked) | Untouched pre-existing baseline failures in `fee-alerts.e2e.test.ts` (2), `fee-configuration-http.test.ts` (1), `juvi-notifications-sender-throughput.e2e.test.ts` (1) |
| **Migration & Demo Seed Idempotency** | **PASS** | `migrate-exam-sessions.ts --dry-run` (`sessionsToCreate: 0, recordsToLink: 0, conflicts: 0`); twice-run `seed-exam-demo.ts` (`created: 0` across all 29 counters) |
| **Live Browser Testing (Edge + Chrome)** | **Phase 2 `13/13 PASS`, Phase 1 Policies & `UI-001`–`UI-006 PASS`** | Interactive Phase 3–5 browser flows remain marked `NOT TESTED` in manual test guide (covered by `exam-phase3..5.test.ts` & Playwright specs) |

---

## 4. Production Deployment Note

- Set a dedicated cryptographically random **`EXAM_VAULT_SECRET`** (`≥ 32` characters) in backend environment variables before deploying Phase 4 question paper uploads so AES-256-GCM vault keys are independent of `JWT_SECRET`.
- Configure `AWS_S3_BUCKET` (and credentials/endpoint) for durable encrypted QP storage; otherwise local `.exam-vault/` must reside on persistent storage excluded from source control (`.gitignore` excludes `backend/.exam-vault/`).
- Run `npx ts-node src/scripts/migrate-exam-sessions.ts --dry-run` followed by `--apply` against existing institution databases before enabling Phase 3/5 multi-attempt exam operations.
