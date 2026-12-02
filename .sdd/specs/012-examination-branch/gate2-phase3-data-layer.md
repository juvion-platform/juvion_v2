# Feature 012 (Examination Branch) Phase 3 — Gate 2 Data Layer, Concurrency & Migration Validation

**Round 1 Verdict:** FAIL (`0 Critical, 4 High, 3 Medium, 3 Low`) — Validator `a791452f`
**Round 2 Verdict:** `0 Critical, 0 High, 2 Medium`
**Round 3 Final Verdict:** **PASS** (`0 Critical, 0 High, 0 Medium, 4 non-blocking Low notes`) — Validator `a791452f`

## Remediated Findings & Verification
1. **[H1 Resolved] `ExamBooklet` concurrency & serial overlap:**
   - `issueBookletBundle` handles `E11000`/`11001` as `409` and executes a post-insert cross-room serial overlap check with compensating delete on concurrent conflict.
   - `recordBookletUsage` and `reconcileBookletBundle` use `{ _id, collegeId, reconciled: false, __v }` CAS updates.
2. **[H2 Resolved] `ExamAttendance` CAS & concurrent finalize handling:**
   - `saveExamAttendanceDraft` enforces `version: existing.version` CAS on updates and `11000`/`11001` -> `409` on concurrent first inserts.
   - `correctExamAttendance` validates schedule ObjectId (`400`) and enforces `version: curVersion` CAS.
3. **[H3 Resolved] `InvigilationRoster` uniqueness & concurrency:**
   - `InvigilationRoster.ts` enforces `uniq_college_schedule_invigilation` unique partial index on `{ collegeId: 1, examScheduleId: 1 }`.
   - `generateSessionInvigilation` catches `11000`/`11001` -> `409`; `assignOrReplaceDuty` enforces `revisionNumber` CAS.
4. **[H4 + Round 2 M1 Resolved] `HallTicket` reissue `$unset` & backfilled `reissueCount` CAS:**
   - `reissueSessionHallTicket` uses `$unset: { revocationReason: '', revokedAt: '', revokedBy: '' }` and `$or: [{ reissueCount: 0 }, { reissueCount: { $exists: false } }]` when `prevReissue === 0`.
   - `generateSessionHallTickets` guards draft updates with `status: 'draft'` CAS, pre-allocates `_id` when issuing immediately, and recovers idempotently on `11000`/`11001`.
5. **[M1 Resolved] `SeatingPlan` & `ExamCentreAllocation` concurrency:**
   - `allocateSessionCentres` pre-validates all rooms & capacities before writing and handles `11000`/`11001`.
   - `swapSeatingAssignments` uses `revisionNumber` + `status: 'draft'` CAS with rollback across distinct plans.
6. **[M2 Resolved] `migrate-hall-tickets.ts` memory & rollback fidelity:**
   - `planHallTicketMigration` and `rollbackHallTicketMigration` use MongoDB `$group` aggregation pipelines, drop only unique legacy indexes, preserve `sparse`, and restore `replacedPartialIndexes` on rollback.
7. **[M3 + Round 2 M2 Resolved] `ExamAccommodation` approval lock & bounded lists:**
   - `upsertExamAccommodation` branches on `existingAcc` (`status: { $ne: 'approved' }` CAS + `11000`/`11001` -> `409`); list queries add `.limit(500)`.
   - *Non-blocking Low notes (accepted)*: `previewHallTicketCandidates` sequential fee checks, 8-char counter suffix key, non-existent legacy select hints on `.populate()`, and cross-schedule simultaneous faculty overlap window.
