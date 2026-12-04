# Feature 012 (Examination Branch) Phase 3 — Gate 2 API Security & RBAC Validation

**Round 1 Verdict:** FAIL (`0 Critical, 3 High, 3 Medium, 6 Low`) — Validator `5d2263f7`
**Round 2 Final Verdict:** **PASS** (`0 Critical, 0 High, 0 Medium, 1 residual Low operational note`) — Validator `5d2263f7`

## Remediated Findings & Verification
1. **[H1 Resolved] Legacy W02 seating & invigilation routes closed:**
   - `POST /api/academics/exam-schedules/:id/seating-plan` and `POST /api/academics/exam-schedules/:id/invigilation` (`backend/src/modules/academics/routes.ts`, `backend/src/modules/academics/controller.ts`) now immediately return `409` directing callers to `/api/academics/exams/seating/generate` and `/api/academics/exams/invigilation/generate`.
   - `backend/src/modules/academics/service.ts` enforces `isSelfScoped` + `applyAuthScope` on legacy `updateSeatingPlan`/`deleteSeatingPlan` and `updateInvigilationRoster`/`deleteInvigilationRoster`.
2. **[H2 Resolved] Registrar (`ST-REG`) and non-Exam-Branch personas blocked:**
   - `routes.ts` enforces `examBranchConfidentialOnly`, `examBranchOrSelf`, and `examBranchOrFaculty`.
   - Non-Exam-Branch staff (`ST-REG`, `ST-TPO`, `ST-IQAC`, `ST-ACOPS*`) receive `403` on `/exams/seating`, `/exams/hall-tickets`, `/exams/hall-tickets/:id/pdf`, `/exams/attendance/roster`, `/exams/incidents`, `/exams/invigilation`, and legacy `/seating-plans` & `/invigilation-rosters`.
3. **[H3 Resolved] Hall/room-level invigilator enforcement:**
   - `getAssignedFacultyRoomScope` in `exam-operations-service.ts` scopes faculty access to their assigned room(s) from published `InvigilationRoster`s.
   - `getScheduleAttendanceRoster`, `saveExamAttendanceDraft`, `finalizeExamAttendance`, `reportExamIncident`, and `recordBookletUsage` block cross-hall saves/finalizations/incidents/booklet mutations (`403`).
4. **[M1 Resolved] `Content-Disposition` filename sanitization:**
   - `safeDownloadFilename` in `exam-workflow-controller.ts` sanitizes filenames on all Phase 2/3 PDF & CSV download headers.
5. **[M2 Resolved] Administrative write endpoints restricted:**
   - All Exam Branch Phase 3 administrative write routes enforce `examBranchConfidentialOnly`.
6. **[M3 Resolved] ObjectId validation & Zod bounds:**
   - `Types.ObjectId.isValid` guards added on `exportSeatingPlanPdf`, `exportSeatingPlanCsv`, and `correctExamAttendance`.
   - Array `.max(...)` bounds enforced across `exam-workflow-validation.ts`.
7. **Additional verified security controls:**
   - `HallTicket.verificationTokenHash` uses `select: false`; `verifyPublicHallTicket` masks short roll numbers and exposes zero PII/grades/medical/financial/incident fields; `/api/public/hall-tickets/verify/:token` rate-limited in production (`30/min/IP`).
