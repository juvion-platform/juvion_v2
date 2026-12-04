VERDICT: FAIL

# GATE 2 — Data-layer validation, Examination Branch (012), Phase 0

Reviewer: data-layer validator · 2026-12-01 · scope: `plan.md` §1 (esp. §1.3–§1.5), §4, and the
uncommitted Phase 0 implementation in the working tree (`git diff` + `result-visibility.ts`,
`scripts/academics-policy-migration.ts`, `scripts/fix-academics-subdomain-policies.ts`).

Totals: **0 CRITICAL · 2 HIGH · 7 MEDIUM · 6 LOW**

What holds up: the migration's natural-key matching agrees with `seedPolicies()`/`snapshotPoliciesForCollege()`
(system inserts carry `createdBy: 'seed'`, college inserts `createdBy: 'snapshot'`, so a later seed
upserts the same rows rather than duplicating them, and the deleted `ST-EXAM|academics|*` row is gone
from `DEFAULT_POLICIES`, so neither seed nor snapshot re-creates it). `validateDefaults()` refuses to run
against an old `defaults.ts`, which closes the "old seed after migration" ordering hole. Cache
invalidation covers every `College` id plus snapshotted ids (cascade colleges included). Inserts are
written to the backup file one by one, and the wildcard is deleted only after its replacements are
inserted, so a crash mid-apply can be rolled back.

---

## HIGH

### H1 — `promoteStudents` still promotes students and pins next-year fees from unapproved `computed` results
- `academic-delivery-service.ts:747-751` reads `status: { $in: ['computed', 'published'] }`, then writes
  `PromotionDecision` and calls `feePinService.pinYear()` (Finance `Student.feePins[]` plus a commitment sheet).
- Phase 0 moves publication behind approval: `publishResults` now publishes only `approved` rows
  (`academic-delivery-service.ts:~690`). The delivery sequence compute → publish → promote used to run promotion on
  published rows. It now publishes nothing for `computed` rows and promotes them anyway, with no error.
  Those rows can still be recomputed (§1.6 lock boundary), so the fee pins and promotion decisions go stale
  as soon as someone recomputes. AD-9 and P11 (official results only) are applied to Finance merit but not here.
  Phase 5/6 promotion rules would have to undo archived and pushed pins.
- **Fix:** in `promoteStudents`, read `status: 'published'` only and return `skippedUnpublished: string[]`.
  Add to §1.5 and to `exam-phase0.test.ts`: a computed-only cohort gives `promoted: 0` and no `feePins` change.

### H2 — Grade cards and backlogs from the old engine survive recomputation, so the new grading rules do not reach existing data
- `service.ts` `computeGradesForSemester`: an `incomplete` course does `continue` with no write
  (`internal_missing` ~3560, `external_missing` ~3573). A grade card the old engine wrote for that course
  (missing mark = 0 → `F`) stays in place. `computeSemesterResults` then counts it: `cardCount ≥ enrolledCount`
  (~3741), so the student is not `incomplete`, and `backlogs = cards where result !== 'pass'` produces
  `result: 'fail'`. AC6.3 is defeated for every semester that was computed before.
- The backlog upsert is now `$setOnInsert` only (~3623). When a recomputation **passes** (the 89.5 % band fix,
  0 vs absent) or turns out `incomplete`, the backlog created earlier from the same regular attempt is never
  removed. Stale `currentStatus: 'created'` backlogs feed `scheduleSupplementaryExams`
  (`service.ts:4071`, which creates supplementary registrations), year promotion
  (`service.ts:4242`, which detains or blocks graduation) and `getStudentAcademicSummary`
  (`academic-delivery-service.ts:1472`).
- The migration was applied on the local DB that holds seeded grade data, so this is live. Wrong results can
  then be approved and published, and once locked they need the Phase 5 correction workflow to repair.
- **Fix (in `computeGradesForSemester`, for unlocked students only):**
  - (a) On `incomplete`, `GradeCard.deleteOne({collegeId, studentId, semesterId, courseId})`.
  - (b) On `incomplete` or `pass`, `Backlog.deleteOne({collegeId, studentId, courseId, semesterId, originalExamType: 'regular', currentStatus: 'created', attempts: { $lte: 1 }})`.
    Never touch a backlog that has progressed (registered/appeared/cleared).
  - (c) Audit both and return a `staleRemoved` count.
  - (d) Test: seed an old-style `F` card and backlog with the external mark missing, recompute, and expect no
    card, no backlog and the student in `incomplete`.

---

## MEDIUM

### M1 — Lock checks are read-then-write (TOCTOU): a concurrent approval can be silently reverted to `computed`
- `computeSemesterResults` reads `lockedStudentIds` once (~3733), then upserts with filter
  `{collegeId, studentId, semesterId}` and `status: 'computed'` (~3800), with no status guard. If
  `transitionResultStatus` moves the row board_review → approved in between, the approved result is
  overwritten and demoted. The same pattern appears in `computeGradesForSemester`, both `bulkEnterExternalMarks`
  and the CRUD `assertResultNotLocked` paths.
- **Fix:** guard the result write atomically with
  `findOneAndUpdate({collegeId, studentId, semesterId, status: {$nin: RESULT_LOCKED_STATUSES}}, …, {upsert: true})`.
  Catch `E11000`, which the unique index `(collegeId, studentId, semesterId)` (`SemesterResult.ts:28`) raises
  when the guarded filter misses a locked row, and record it as `skippedLocked` rather than letting it become a
  500. For grade cards and marks, re-check the lock immediately before each write. Phase 4/5 replaces this with
  real locking.

### M2 — Grade changes under a `board_review` result leave a stale SGPA that can then be approved
- Interim rule (§1.6) says board_review "reverts to computed" only when results are recomputed. Grade-card,
  regular-mark CRUD and `computeGradesForSemester` change cards while the `SemesterResult` stays `board_review`
  with the old SGPA and backlogs. `transitionResultStatus('approved')` then locks figures that disagree with the
  cards.
- **Fix:** whenever cards or regular marks change for a student whose result is `board_review`, set that result
  back to `computed` (`updateOne({…, status: 'board_review'}, {$set: {status: 'computed'}})`). Alternatively,
  have the approve transition refuse rows whose cards' `updatedAt` > the result's `updatedAt`.

### M3 — Migration planner: duplicate keys are collapsed and some customisations are not reported
- `academics-policy-migration.ts:80`: `new Map(rows.map(...))` keeps only the last row per key. `RbacPolicy`
  has no unique index on the natural key (`Policy.ts:48-49`), and `createRbacPolicy` / `applyDefaults` can
  create duplicates. A second `ST-EXAM|academics|*` copy is invisible on the first pass, so the post-check
  fails after writes are committed.
- Lines 124-127: an existing `hod|-|academics|approve` (or ACOPS/principal) row with a **different effect**
  (for example, an admin-added allow) is silently skipped, not reported. That violates the reporting half of
  AC3.3, and the HOD would keep approval.
- Lines 113-117: a named ST-EXAM row beside the wildcard is reported "left as is", but the wildcard is still
  deleted.
- **Fix:**
  - Group rows by key, and emit `conflict` for any key with more than one row.
  - In step 3, emit `conflict` when the key exists with an effect or scope different from the default.
  - Reword the step-2 message, or emit no delete when any named row conflicts.
  - Add planner tests for all three cases.

### M4 — Rollback does not restore "exact previous rows" (AC3.4)
- `fix-academics-subdomain-policies.ts:93,115-120`: the backup is plain `JSON.stringify` and the restore is a
  raw `collection.replaceOne`. `createdAt`/`updatedAt` come back as **strings**, and any nested ObjectId as a
  string.
- **Fix:** serialise with `EJSON.stringify(…, {relaxed: false})` and `EJSON.parse` from `bson`, which
  preserves `Date` and `ObjectId`. Extend the integration test to deep-compare BSON types after rollback.

### M5 — Self-scoped callers without a `studentId` trigger an unbounded college-wide query
- `result-visibility.ts:36`: when `scope.studentId` is undefined (every parent, since `scope-resolver` resolves
  `studentId` only for role `student`), `publishedPairs` runs with no student filter. It loads every published
  (student, semester) pair in the college and builds a `$or` of that size on every grade-card, backlog and
  revaluation list request. The result is empty anyway, because `applyAuthScope` already yields `NOTHING`.
- **Fix:** `if (!scope?.studentId) { filter.$and = [..., { _id: { $in: [] } }]; return; }`.

### M6 — Self-scoped academic summary still counts unpublished backlogs (AC4.2)
- `academic-delivery-service.ts:1472-1476`: `Backlog.countDocuments({collegeId, studentId, currentStatus: {$ne: 'cleared'}})`
  ignores the published filter applied to `semesterResults` just above. A student sees a failure in a semester
  that has not been published yet.
- **Fix:** for self scope, restrict to `semesterId ∈ published semesters` (reuse `restrictToPublished` on the
  count filter).

### M7 — §4 future migrations omit indexes that block attempt-awareness, and do not plan a duplicate pre-check
- Not listed in §4:
  - `Backlog` unique `(collegeId, studentId, courseId)` (`Backlog.ts:29`), which is per course rather than per
    session or attempt;
  - `RevaluationRequest` unique `(student, course, semester)` (`RevaluationRequest.ts:35`);
  - `SemesterResult` unique `(student, semester)` (`SemesterResult.ts:28`), against supplementary or
    improvement results under AD-3/AD-6.
- The new unique `(student, course, session)` on `ExternalMark` and `GradeCard` (§4, phases 4–5) will fail on
  existing duplicates. `ExternalMark`'s index is non-unique (`ExternalMark.ts:27`), `GradeCard` has no
  course-level index at all (`GradeCard.ts:22`), and `createGradeCard` / `createExternalMark` do not dedupe.
- **Fix:** add these rows to §4. Each migration's dry run must list duplicate groups as conflicts before
  `createIndex`. Optionally add a Phase 0 read-only duplicate report now, so the count is known early.

---

## LOW

- **L1** — `invalidateAllDefaults()` (`shared/rbac/cache.ts:39-47`) deletes `rbac:defaults:*`, but
  `loadPolicies` caches system-only lookups under `rbac:global:<role>` (`engine.ts:75`). Global keys are never
  cleared (5-minute TTL bounds it). `invalidatePolicies` also swallows Redis errors, so the script prints
  "caches invalidated" even when Redis is unreachable.
  **Fix:** make `invalidateAllDefaults` delete `rbac:global:*`, `PING` Redis before applying, and report the
  failure if Redis cannot be reached.
- **L2** — Snapshot re-sync clobbers rows the migration deliberately left alone.
  `snapshotPoliciesForCollege` (`shared/seed/policies.ts:118-135`), run by "Take snapshot", `seed.ts` and
  demo-seed, overwrites every `createdBy: 'snapshot'` row with system values. It also deletes snapshot rows whose
  key left the system set, which includes a customised `ST-EXAM|academics|*` the migration reported as a
  conflict. Customised rows keep `createdBy: 'snapshot'` (`updateRbacPolicy` sets only `updatedBy`).
  This is existing behaviour. **Fix:** note it in the script output and runbook, so conflicts are resolved by
  hand before anyone re-snapshots.
- **L3** — No index serves `{collegeId, semesterId, status}`, which `lockedStudentIds`, `publishResults`,
  `transitionResultStatus` and the dashboard all query. The unique index `(collegeId, studentId, semesterId)`
  only helps with its `collegeId` prefix. **Fix:** add `schema.index({ collegeId: 1, semesterId: 1, status: 1 })`
  to `SemesterResult`.
- **L4** — `updateSemesterResult` / `updateGradeCard` accept `studentId`/`semesterId` in `data`. Moving a result
  onto an existing pair produces an `E11000` 500. **Fix:** reject those keys with 400, the same way
  `status`/`publishedAt` are rejected.
- **L5** — `applyMeritScholarshipBatch` (`finance/service.ts:3155`) now reads published results only (P11
  satisfied). It is still not scoped to `academicYearId`, does not dedupe by student (one allocation per
  published semester) and is not idempotent across runs. These issues predate 012. **Fix:** record them in
  §1.6 as an open item rather than presenting P11 as making merit selection correct.
- **L6** — Delivery `computeSemesterResults` reports `incomplete` from the grade pass but computes `total`
  from the result pass's `incomplete`. Students with no cards at all are absent from both, so `total` can be
  lower than the programme's enrolled count. **Fix:** derive `total` from the enrolled programme students.

---

## Required to pass

H1 and H2 resolved, with tests. M1–M6 should be fixed in Phase 0 (each is small). M7 is a plan edit for §4.
