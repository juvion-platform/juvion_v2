# Gate 2 Data Layer Report — Phase 4 (Question Papers & Evaluation Governance)

- **Date:** 2026-12-03
- **Validator Agent:** `772d249b-0683-43cb-bceb-2d3640a7b1c3` (Round 1 prior `ef854a3c`)
- **Rounds:** Round 1 (`FAIL`: 3H/4M/2L) → Remediated → Round 2 (`PASS`: **0 CRITICAL / 0 HIGH / 0 MEDIUM**, 4 LOW)

## Verified Schema, Index & Concurrency Controls

1. **Tenant-Scoped Unique & Partial Indexes**
   - `QuestionPaper.ts`: `uniq_qp_session_course_set_ver` unique on `{ collegeId, examSessionId, courseId, setCode, version }` and partial unique `uniq_qp_active_released_course` on `{ collegeId, examSessionId, courseId }` where `{ status: 'released' }`.
   - `ExamScript.ts`: unique `uniq_script_dummy_code` (`{ collegeId, examSessionId, dummyCode }`) and `uniq_script_session_student_course`.
   - `EvaluatorAllocation.ts`: unique `uniq_eval_alloc_bundle` (`{ collegeId, examSessionId, courseId, bundleCode }`).
   - `ExternalMark.ts`: preserves legacy `{ collegeId, studentId, courseId, semesterId, examType }` while adding partial unique `uniq_ext_mark_session_stu_course` with `partialFilterExpression: { examSessionId: { $type: 'objectId' } }`.
2. **Standalone MongoDB CAS & Rollback Safety**
   - `uploadQuestionPaperBinary` checks prior `sha256` + `status` CAS and deletes orphaned ciphertext on CAS miss.
   - `releaseQuestionPaper` atomically archives any active released set first, promotes target set with CAS, and rolls back prior released set on `11000` or null result.
   - Marks mutations (`enterMarksBatch`, `verifyMarksBatch`, `moderateMarksBatch`, `lockCourseSessionMarks`, `unlockOrCorrectLockedMark`) use atomic CAS filters (`locked`, `verificationStatus`, `enteredBy`, `updatedAt`), proper `$unset`, and post-write `examScriptId` re-querying.
3. **Seed Idempotency & Backward Compatibility**
   - All new Phase 4 fields on `ExternalMark` and `InternalMark` carry safe defaults; `seed-exam-demo.ts` Phase 4 demo seeding verified strictly idempotent (`created: 0` across all 27 counters on repeat run).

**Final Verdict:** **PASS (`0 CRITICAL / 0 HIGH / 0 MEDIUM`)**
