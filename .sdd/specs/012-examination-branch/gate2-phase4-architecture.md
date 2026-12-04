# Gate 2 Architecture Report — Phase 4 (Question Papers & Evaluation Governance)

- **Date:** 2026-12-03
- **Validator Agent:** `bd119f37-226e-407e-a5bf-3fb458947d0b` (Round 1 prior `70cf7f97`)
- **Rounds:** Round 1 (`FAIL`: 3H/3L) → Remediated → Round 2 (`PASS`: 0C/0H/2M/8L) → Final Remediation → Round 3 (`PASS`: **0 CRITICAL / 0 HIGH / 0 MEDIUM**, minor LOW)

## Verified Architecture Properties

1. **Question Paper Encrypted Vault & Workflow State Machine**
   - AES-256-GCM encryption (`exam-storage.ts`) with memoized vault key, path traversal checks, and PDF/DOCX/TXT magic-byte validation.
   - Sequential workflow (`draft` → `submitted` → `scrutiny_requested`/`scrutiny_approved` → `moderated` → `approved` → `released` / `archived`) with emergency replacement archival + rollback on failure.
2. **Anonymous Scripts & Conflict-Checked Bundle Allocation**
   - `generateAnonymousScriptsForSession` maps absent attendance to `'absent'`, explicit `'malpractice'`/`'withheld'`, and missing attendance records conservatively to `'unknown'` (never `'present'`), with 5-attempt `dummyCode`/`barcode` collision retry.
   - `allocateEvaluatorBundle` enforces course instructor and QP setter conflicts (`setterEvaluatorId`, `setterFacultyId`, `setterUserId`), post-claim active workload cap verification with compensating script/allocation rollback, and tenant-scoped final reads.
3. **Marks Governance State Machine & UI Alignment**
   - `enterMarksBatch` uses two-pass upfront validation before persisting CAS updates with `$unset`, `ExamScript` sync, `EvaluatorAllocation` progress sync, and `reopenBoardReviewResults`.
   - `moderateMarksBatch` validates all candidate rows before mutating; `unlockOrCorrectLockedMark` clears `verifiedBy/At` & `validatedBy/At` so dashboard `validatedMarksCount` stays exact.
   - Portal UI (`ExamQuestionPapersPage.tsx`, `ExamEvaluationPage.tsx`, `FacultyExamDutiesPage.tsx`) mirrors backend RBAC permissions and displays both workflow transitions and confidential access logs.

**Final Verdict:** **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM`)**
