# Gate 2 API Security Report — Phase 4 (Question Papers & Evaluation Governance)

- **Date:** 2026-12-03
- **Validator Agent:** `94f08192-a9ef-4f98-8e67-69add2fdbb30` (Round 1 prior `86e6b490`)
- **Rounds:** Round 1 (`FAIL`: 3H/1M/3L) → Remediated → Round 2 (`PASS`: 0C/0H/4M/2L) → Final Remediation → Round 3 (`PASS`: **0 CRITICAL / 0 HIGH / 0 MEDIUM**, 2 LOW)

## Verified Security Controls

1. **Fail-Closed RBAC & Privilege Separation**
   - `approve` and `release` endpoints (`/api/academics/exams/question-papers/:id/{approve,release}`) require `authorize('academics', 'approve', { subDomain: 'exams' })` + `strictExamBranchOnly`; `ST-EXAM` and `hod` carry explicit `deny` on `academics:approve`, restricting final approval/release and locked-mark unlock/correction (`/exams/evaluation/marks/:id/unlock-or-correct`) strictly to `principal`, `admin`, and `super_admin`.
   - Question paper confidential metadata (`storageKey`, `encryptionIv`, `encryptionTag`) is `select: false`; faculty `/my` endpoints scope strictly to assigned setter/reviewer/moderator records.
   - Evaluator `/my-scripts` projections and CSV/XLSX commit/enter responses strip `studentId`, `rollNumber`, `studentName`, and `examRegistrationId`; legacy `GET /api/academics/external-marks` strips `dummyCode` and `examScriptId` for non-confidential callers (`!isConf || authScope.selfOnly`).
2. **Maker-Checker & Moderation Integrity**
   - `verifyMarksBatch` enforces `enteredBy !== actor.userId` upfront and in atomic CAS filters, rejecting `not_entered` marks.
   - `moderateMarksBatch` pre-validates all target marks in Pass 1 (`assertResultNotLocked`, verification state `verified`/`moderated`, separated `graceMarksEnabled` + `maxGraceMarks` vs `moderationEnabled` + `maxModerationPercent`) before writing in Pass 2.
   - `unlockOrCorrectLockedMark` clears verification timestamps (`verifiedBy/At`, `validatedBy/At`), resets `verificationStatus`, and preserves immutable `correctionHistory` entries.
3. **Query Injection & Parser Safety**
   - All Phase 4 parameterized GET routes attach strict `.strict()` Zod query schemas (`exam-workflow-validation.ts`).
   - CSV/XLSX parser checks `MAX_SPREADSHEET_BYTES` (10 MiB), `MAX_UNCOMPRESSED_XML_BYTES` (20 MiB using actual inflated bytes), safe `zlib.inflateRawSync` error handling (`400`), `MAX_ROWS` (5000), and column-index cap (`<= 256`).
4. **Legacy Parity**
   - Legacy `updateExternalMark`, `deleteExternalMark`, and both `bulkEnterExternalMarks` implementations enforce `assertStudentVisible`, `locked: { $ne: true }` CAS guards, and reset verification/moderation fields on edits.

**Final Verdict:** **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM`)**
