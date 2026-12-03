# Phase 2 Gate 2 API Security Review — 012 Examination Branch

**Final Gate 2 Verdict:** PASS (0 Critical, 0 High, 0 Medium, 0 Low)
**Reviewer Subagent:** `5c92f45d-7ad5-4ab4-888f-21b0a86cb238`
**Branch:** `feat/examination-branch-raghuram`
**Date:** 2026-12-02

## Final Remediation Summary (Verified in Source & E2E)

1. **Legacy Finance Exam Invoice Endpoints Disabled & Staff-Gated (High #1 Fixed)**
   - `backend/src/modules/finance/routes.ts:315-316, 325, 596`: Applied `financeStaffOnly` (`req.authScope?.selfOnly ? 403 : next()`) to `POST /invoices/batch/exam` and `POST /invoices/exam`.
   - `backend/src/modules/finance/service.ts:1454-1466` (`generateExamFeeInvoiceBatch`) and `backend/src/modules/finance/fee-lifecycle-service.ts:633-642` (`generateExamFeeInvoice`) both return HTTP `409` directing callers to `POST /api/finance/exam-fees/generate`.
2. **Legacy Un-Sessioned Condonation Submission Disabled (Medium #2 Fixed)**
   - `backend/src/modules/academics/service.ts:2252-2269` (`submitCondonationRequest`) returns HTTP `409` directing callers to `POST /api/academics/exams/condonations`.
3. **AuthScope Enforced on Legacy Exam Registration, Schedule, & Condonation Review/Resolve Routes (Medium #3, Low #4 Fixed)**
   - `backend/src/modules/academics/controller.ts:389, 392, 403, 406, 682, 1193` passes `req.authScope`.
   - `backend/src/modules/academics/service.ts:981, 1007, 1030, 1049, 2306-2323` and `academic-delivery-service.ts:470-486` enforce `assertStudentVisible` and exported `assertTimetableCourseScope`.
4. **Timetable Semester Validation & HOD Notification Session Scope (Low #5 Fixed)**
   - `backend/src/modules/academics/exam-timetable-service.ts:173-181`: `createTimetableDraft` validates `assertCollegeRef(Semester, ...)` and `session.semesterIds`.
   - `backend/src/modules/academics/exam-notification-service.ts:113-120`: `createExamNotificationDraft` rejects cross-department sessions (`403`), auto-scopes empty `departmentIds` for `departmentOnly` HOD callers to `[scope.departmentId]`, and enforces `assertNotificationWriteScope`.

## Verified Core Security Controls
- Staff-only guards and fail-closed `selfOnly && !studentId` checks across registrations, eligibility, fees, notifications, and timetables.
- Separation of duties: Principal holds `academics:approve` (`exams,results`) and urgent Juvi publish authority; `ST-EXAM` & `hod` cannot approve registrations/timetables/notifications or grant exemptions/waivers.
- Server-calculated fee breakdown with `'initializing'` atomic staging ledger, payment evidence verification (`studentId` match, `transactionRef` dedup, no false partial-waiver clearance), CSV formula injection escaping, and idempotent Juvi Notice outbox delivery.

## 2026-12-03 Checkpoint Corrective Re-Review (`9df4218c-9326-4d48-bdce-447e4d316786`) — PASS (0 C, 0 H, 0 M, 0 L)
- Verified `finishPendingExamWaiver` `StudentFeeAccount` upsert (prevents `'initializing'` deadlock on zero-net-debit invoices), `generateOrRecoverExamFeeInvoice` early `pendingExamWaiver` & `examWaiverVersion` CAS fences, `revisionLock` + `claimToken` lease serialization across timetable publish/revise/cancel, integer paise fee/waiver headroom math, `feeKind === breakdown.feeKind` matching, and approved `CondonationRequest` verification.
