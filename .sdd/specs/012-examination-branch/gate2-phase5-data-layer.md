# Gate 2 Data Layer Review — Phase 5 (Authoritative Results, Approval Hierarchy & Versioning)

- **Reviewer Subagent:** `4f670d25-0e50-45b6-920c-54320de61792`
- **Round 1 Verdict:** `FAIL` (`0 CRITICAL / 4 HIGH / 2 MEDIUM / 4 LOW`)
- **Round 2 Final Verdict:** **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM`)**

## Verified Remediations
1. **Partial Unique Index & Legacy Reconciliation (`backend/src/models/academic-ops/SemesterResult.ts`, `backend/src/scripts/migrate-exam-sessions.ts`):**
   - Replaced single `{ collegeId, studentId, semesterId }` unique index with `uniq_semester_result_session` (`{ collegeId, examSessionId, studentId, semesterId }` where `examSessionId: { $type: 'objectId' }`) plus non-unique lookup index `{ collegeId, studentId, semesterId }` (avoiding MongoDB code 67 `CannotCreateIndex` on `$exists: false` partial filters), supporting regular + supplementary/improvement coexistence for the same student and semester.
   - `migrate-exam-sessions.ts --apply` drops the legacy unique `collegeId_1_studentId_1_semesterId_1` index and calls `SemesterResult.syncIndexes()`, verified cleanly on live `juvion_v2`.
2. **Atomic CAS Ordering & Publication Materialization (`exam-results-service.ts`):**
   - `evaluateSessionCandidates` scopes `SemesterResult` lock lookup by `examSessionId: sessionOid`, filters `priorGradeCards` strictly to published sessions/semesters for CGPA calculation, and derives `attemptNumber` from prior published attempts and backlog attempts.
   - `computeSessionResults` acquires `SemesterResult` CAS and `ResultVersion` CAS (catching `11000` on both into `skippedLocked[]`) and links `latestResultVersionId` before upserting `GradeCard` / `Backlog` and cleaning stale pre-approval regular backlogs on pass.
   - `publishSessionResults` guards on `latestResultVersionId` CAS and materializes `publishedRv.courses` onto `GradeCard` + updates/clears/reopens `Backlog` on publication.
   - `correctPublishedResult` runs Pass-1 adjustment validation & snapshots `priorExternalState[]` with rollback on error/blocker/`11000`, handles legacy rows lacking `currentVersion` (`$exists: false`), deletes orphaned `ResultVersion` on CAS miss, supersedes prior `ResultVersion`s only after `SemesterResult` CAS succeeds, and defers `GradeCard`/`Backlog` updates until republication.
3. **Reopen, Grading & Seed (`result-visibility.ts`, `exam-grading-engine.ts`, `seed-exam-demo.ts`):**
   - `reopenBoardReviewResults` unsets dept/board verification fields and resets matching `ResultVersion`s to `computed`.
   - `exam-grading-engine.ts` treats any matched band with `gradePoint <= 0` as `fail`.
   - `seed-exam-demo.ts` skips any pre-existing `SemesterResult` (legacy or session-linked) cleanly (`created: 0` across all 29 counters on re-run).
