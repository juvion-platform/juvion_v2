# Gate 2 API Security Review — Phase 5 (Authoritative Results, Approval Hierarchy & Versioning)

- **Reviewer Subagent:** `11969436-d9c1-42ec-9320-43ad4c455ca8`
- **Round 1 Verdict:** `PASS` (with `0 CRITICAL / 0 HIGH / 1 MEDIUM / 4 LOW` remediation requests)
- **Round 2 Final Verdict:** **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM / 0 LOW`)**

## Verified Remediations
1. **Strict Split Zod Schemas (`backend/src/modules/academics/exam-workflow-validation.ts`):**
   - Split `previewSessionResultsSchema` (keeps `allowSubmittedMarks` and `courseId` for dry-run inspection only) from `computeSessionResultsSchema` and `correctPublishedResultSchema` (`.strict()`, omitting `allowSubmittedMarks` and rejecting unexpected keys with HTTP 400).
   - Raised `markAdjustments[].externalMarks` schema upper bound to `2000` (`0..ext.maxMarks` authoritatively enforced against loaded `ExternalMark` doc).
2. **Controllers & Route Guards (`exam-workflow-controller.ts`, `routes.ts`):**
   - `listSessionResultsCtrl` & `getSessionResultAnalyticsCtrl` read `(req as any).validatedQuery ?? req.query`.
   - All 10 `/exams/results*` routes enforce `authorize('academics', ..., { subDomain: 'results' })` plus `examBranchConfidentialOnly` / `examBranchOrSelf` / `strictExamBranchOnly`.
3. **Service & Portal Alignment (`exam-results-service.ts`, `service.ts`, `ExamResultsPage.tsx`, `exams.ts`):**
   - `computeSessionResults` and `correctPublishedResult` hardcode `allowSubmittedMarks: false`.
   - `correctPublishedResult` enforces `assertStudentVisible`, `overrideReason(actor.role, input.reason)` logged to AuditLog, and 2-pass `markAdjustments` validation + rollback.
   - `listSessionResults` uses `intersectStudentIds`; `listBacklogs` uses `scopeViaStudents` + `intersectStudentFilter` + `restrictToPublished`.
   - `ExamResultsPage.tsx` enforces `isStrictExamBranch` (`super_admin`, `admin`, `principal`, `ST-EXAM`) and omits `allowSubmittedMarks` from compute and correction payloads.
