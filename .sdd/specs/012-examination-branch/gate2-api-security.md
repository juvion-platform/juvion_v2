VERDICT: FAIL

# GATE 2 — API security validation, 012 Examination Branch (Phase 0)

Scope: spec Stories 1–6, plan §1, and the Phase 0 implementation as committed on
`feat/examination-branch-raghuram` (`a8922ec`, `268665f`; reviewed against base `0f04b09`).
Totals: 0 CRITICAL, 5 HIGH, 4 MEDIUM, 4 LOW.

## What holds (verified, no finding)

- **Dynamic action on `/semester-results/transition`** (`routes.ts:105-113`, `:433`). The picker
  uses `approve` only when `targetStatus` is strictly `'approved'` or `'published'`. Any other value
  falls to `update`, and `validate(transitionResultStatusSchema)` then rejects it with a 400 through
  `z.enum` (`validation.ts:566`). Arrays, objects and case variants cannot get a cheaper action
  past the enum. `'constructor'`/`'__proto__'` lookups on `RESULT_TRANSITION_MAP` never get past
  the schema either. No bypass.
- **Fail closed** (`authorize.ts:88-92`). It runs after the deny check. Every academics route except
  the four documented `/class-exceptions` writes declares a sub-domain. No route uses target action
  `*`, so the change in `*`-row matching has no effect here.
- **Multi-persona merge.** A deny on any persona wins (`engine.ts` `decide`). `mergeAllows` drops
  `subDomain` only when some persona is itself unrestricted for that action, so a merge never grants
  more than one persona already holds. ST-EXAM + ST-ACOPS(-AC) is refused `approve`.
- **Approval chain.** Principal `approve` is limited to `results`. HOD's `approve` deny beats HOD
  `academics:*` because an exact action outranks `*` (`sortPolicies`). ST-EXAM now has no `approve`
  row. Admin/super_admin override: `overrideReason()` (`result-visibility.ts:63-69`) checks a
  trimmed 10–500-character reason and audits it as an `override` change in both the transition
  path and `publishResults`.
- **Lock and mass-assignment.** Zod `.partial()` schemas strip `status`, `publishedAt` and
  `collegeId`. Grade-card and external-mark writes re-check the lock against both the existing row
  and the merged row. Bulk paths skip locked students.
- **Cross-college access.** Every new by-id lookup, `lockedStudentIds`, the programme student
  lookup in `publishResults`/`computeSemesterResults`, and `assertStudentVisible` all filter by
  `collegeId`.
- **Migration safety.** Dry run by default. The local-host guard also rejects `+srv`. The backup is
  written before the first write and updated after each insert. The post-apply re-plan must be
  empty. The cache is invalidated for every college and for the defaults.

## HIGH

### H1 — `GET /internal-marks` returns every internal mark in the college to any academics reader, students and parents included

- `routes.ts:252` mounts `ctrl.listInternalMarks` on `/internal-marks`. The path has no
  `:assessmentId`, so `req.params.assessmentId` is `undefined` (`controller.ts:351-352`).
- `service.ts:891-892` runs `InternalMark.find({ collegeId, assessmentId }).populate(STUDENT_POPULATE)`
  with no `authScope`. Mongoose drops the undefined key. Verified locally: the cast filter is
  `{"collegeId": …}` only.
- `find()` is not covered by the scope plugin, which hooks by-id `findOne` only. The query also
  bypasses `paginate()`'s scoped-filter guard.
- Result: a student or parent token gets every student's internal marks with names. HOD department
  scope is also bypassed.
- The plan maps this route to `marks` but treats it as already scoped (AC2.7).
- **Fix:** read `assessmentId` from `req.query` and require it (400 if missing). Pass
  `req.authScope` and apply `scopeViaStudents(filter, authScope, collegeId, Student)`. For self
  scope, also restrict to the caller's own `studentId`.

### H2 — Self-scoped callers still see unpublished results through four channels (AD-9, AC4.1)

Story 4 closes grade cards, semester results, backlog and revaluation lists, hall tickets and the
summary's result list. These four channels stay open:

1. `GET /external-marks` (`service.ts:1007-1011`) applies only `selfField: 'studentId'`. A student
   can read their regular external marks and pass/fail as soon as they are entered, which is the
   unpublished result.
2. `GET /backlogs/:id` (`service.ts:4028`) has no `authScope` and no publication check. Backlogs are
   created during grade computation (`service.ts` `computeGradesForSemester`), before approval. The
   plugin narrows the row to the student, so a student who learns or guesses their own backlog ids
   sees an unpublished fail.
3. `GET /students/:id/academic-summary` (`academic-delivery-service.ts:1472-1476`) filters results
   to `published` for self scope, but the `backlogs` count still counts every uncleared backlog,
   including ones from unpublished semesters.
4. `GET /revaluation-requests/:id` (`service.ts:3907`) has no publication check, so it is
   inconsistent with the list it sits beside.

**Fix:**
- Call `restrictToPublished` in `listExternalMarks`, and also limit self-scoped callers to
  `examType: 'regular'` rows of published pairs.
- In `getBacklog` and `getRevaluationRequest`, take `authScope` and return 404 for self scope
  unless the (student, semester) pair is published.
- Count summary backlogs only over the published `semesterId`s when self-scoped.
- Add one e2e case per channel to `exam-phase0.test.ts`.

### H3 — Student/parent tokens read (and write) other students' attendance and eligibility by `studentId`

These routes take an arbitrary `studentId` and pass it to `find()` or to `findOne()`/`findOneAndUpdate()`
filters with no `_id`, so the scope plugin never narrows them:

- `GET /eligibility/check` (`routes.ts:399`), service `service.ts:2836`: `Enrollment.find` plus
  `AttendanceSummary.findOne` without `_id`.
- `POST /exam-registrations/check-eligibility` (`routes.ts:512`), service
  `academic-delivery-service.ts:~942`.
- `GET /attendance/check-threshold` (`routes.ts:497`).
- `POST /attendance/compute-summary` (`routes.ts:496`). This is a **write** (`findOneAndUpdate`
  upsert, `academic-delivery-service.ts:344`) gated by `read`, so any student or parent can trigger
  writes for any student.

AC4.2 closes the same pattern for `/attendance-report` and `/academic-summary`, but these siblings
in the same sub-domains were left open.

**Fix:**
- Call `assertStudentVisible(collegeId, studentId, req.authScope)` in all four controllers or
  services.
- Re-gate `/attendance/compute-summary` with `authorize('academics', 'create', { subDomain: 'attendance' })`.
- Add the four routes to the e2e self-scope matrix.

### H4 — Students and parents can read the evaluator directory and other exam configuration

- `GET /exam-config/evaluators[/:id]` (`routes.ts:539-540`) is gated only by `academics:read`.
- The student and parent read rows (`defaults.ts:106,120-121`) carry `selfOnly` with no sub-domain
  limit.
- `exam-config-service.ts:85-93` marks the filter `scopeNotApplicable`, so `selfOnly` narrows
  nothing.
- Every student therefore gets evaluator name, email, phone, `subjectsApproved` and
  `honorariumPerScript` (`models/academic-ops/Evaluator.ts:21-30`). That is an exam-integrity and
  PII exposure. Question-paper schemas, rooms and signatures are equally readable.
- The plan files these under `exams` but never says that self-scoped callers must not reach them.

**Fix:** refuse self-scoped callers on `/exam-config/*` with a small `rejectSelfScoped` middleware
after `authorize`, or a guard in each service. Alternatively, give the student and parent academics
read rows an explicit sub-domain list that omits exam configuration. That needs a separate
sub-domain, for example `exam-config`, and a policy migration. Add an e2e 403 case.

### H5 — ST-ACOPS-CC and ST-ACOPS-CR inherit ST-ACOPS `academics:*` and can write results, evaluation and structure

- `ST-ACOPS-CC` and `ST-ACOPS-CR` have `parentCode: 'ST-ACOPS'` (`personas.ts:247,256`).
  `ancestryFrom` puts ST-ACOPS in their chain.
- **CR** has only a `read` row (`defaults.ts:174`). For `create`/`update`/`delete`, the only match
  is the inherited `ST-ACOPS academics:*` row (`defaults.ts:184`), which has no sub-domain.
- **CC** inherits `delete` on everything the same way.
- With Phase 0, a Classroom Coordinator can therefore enter external marks, run
  `/grades/compute`, `/semester-results/compute` and `/results/compute`, submit results to
  `board_review`, edit grade cards and edit structure.
- They inherit the new `approve` deny, so they cannot publish. That is the only thing the change
  stops.
- This contradicts Story 2's premise ("a narrow role cannot act outside its responsibility") and
  AC2.4/AC2.5's intent. The new route sub-domains make the fix cheap.

**Fix:**
- Add explicit rows: CR `create`/`update`/`delete` deny on academics. CC `delete` deny, or a CC
  `delete` allow scoped to `course-offerings,lesson-plans,internal-assessments`.
- Extend the migration planner's `INSERT_KEYS` and its tests to cover them.
- Add e2e 403 cases for CR on `/grades/compute` and `/external-marks`.

## MEDIUM

### M1 — HOD and full-academics staff run college-wide result operations from department scope

- `/grades/compute`, `/semester-results/compute` and `/results/compute` (`routes.ts:427,430,506`),
  `/semester-results/transition` with target `board_review`, `/external-marks/bulk-enter`,
  `/hall-tickets/generate` and `/exam-fees/generate` never receive `req.authScope`.
- An HOD (`academics:*`, `departmentOnly`) can therefore recompute or submit every department's
  unlocked results for a semester.
- `approve` is now denied, so the damage stops before publication. The plan's §1.6 does not list
  this interim gap.
- **Fix:** for department scope, either pass `authScope` and narrow `studentIds` to the caller's
  branches, or refuse with 403 until Phase 4. Record the decision in §1.6.

### M2 — Non-snapshot colleges' college-level rows outrank the new system rows, and the migration never looks at them

- `sortPolicies` ranks any college-specific row above every system row, before action specificity.
- In a college without a snapshot, a college-level `hod academics *` allow therefore beats the new
  system `hod academics approve` deny. A college-level `ST-EXAM academics *` also keeps `approve`.
- `planAll()` (`fix-academics-subdomain-policies.ts:53-58`) targets only system rows and colleges
  with a snapshot.
- Separately, `planAcademicsPolicyMigration` skips an existing key silently
  (`academics-policy-migration.ts:126`, `if (byKey.has(key)) continue`). So a customised **allow**
  row on `hod|academics|approve`, or an inactive one, is neither replaced nor reported, contrary to
  AC3.3. `byKey` also collapses duplicate keys.
- **Fix:**
  - Dry run: also list college-level academics rows of non-snapshot colleges whose
    role/persona/action can grant `approve` (action `approve` or `*`), as conflicts.
  - Report an existing approve key whose effect, `isActive` or scope differs from the default as a
    conflict.

### M3 — Revaluation silently rewrites a locked regular external mark

- `processRevaluationRequest` with outcome `marks_increased` (`service.ts:3969-3979`) runs
  `ExternalMark.findOneAndUpdate(…, { $set: { marksObtained, result: 'pass' } })`.
- It has no lock check and writes no ExternalMark audit (AC5.2/AC5.4). It also forces `pass`.
- The published grade card and result then disagree with the mark.
- It is reachable by ST-EXAM (`update` on `results`).
- **Fix:** until Phase 6, refuse with 409 when the (student, semester) result is locked, or record
  the revalued marks only on the request. Audit the mark change, and drop the forced `'pass'`.

### M4 — Unmigrated snapshot colleges keep ST-EXAM approval

- Until the script runs, a snapshot college still has `ST-EXAM academics:*` (`exams,results`).
  That row grants `approve` on `results`, so the Exam Controller can still publish there.
- The same happens permanently for any college where that row is a reported conflict (§1.3 step 2
  leaves it in place).
- **Fix:**
  - Add a CLAUDE.md post-deploy line, as the notices-urgent one does.
  - Make the planner always insert a `staff|ST-EXAM|academics|approve` **deny** row, a defence that
    holds whatever the wildcard looks like, and add the same row to `DEFAULT_POLICIES`.

## LOW

- **L1 — Rollback is not byte-exact (AC3.4).** The backup is plain `JSON.stringify`
  (`fix-academics-subdomain-policies.ts:93`). The restore (`:118-121`) converts only `_id` and
  `collegeId` back, so `createdAt`/`updatedAt` come back as strings. Use `EJSON.stringify`/`parse`
  from `bson`.
- **L2 — `restrictToPublished` for parents** (`result-visibility.ts:36`). With no
  `scope.studentId`, it loads every published (student, semester) pair in the college. The result
  is empty anyway, because the self clause is `NOTHING`. Return early when `studentId` is missing.
- **L3 — Parents are locked out of the student endpoints.** `assertStudentVisible` uses
  `selfField: 'personId'`, so a parent's own person never matches the child. Parents get 404 on
  `/academic-summary` and `/attendance-report`. It fails closed, but AD-9 says parents see
  published results. Track it for the linked-children resolver.
- **L4 — `transitionResultStatusSchema.reason` has no lower bound** (`validation.ts:568`). The
  service enforces 10 characters for admins only. For a non-admin, a reason is accepted and
  ignored. Consider rejecting `reason` from non-admins, or auditing it, so a supplied reason is not
  silently dropped.
