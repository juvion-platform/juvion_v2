# Phase 2 and Phase 3 implementation plan — 2026-12-01

Authorization: both phases, sequentially; local commits only on
`feat/examination-branch-raghuram`. No Flutter edits, destructive seeds, production
connections, pushes or Phase 4 work. The supplied implementation brief is the
acceptance checklist in addition to spec.md Stories 9–12.

## Phase 2 file-level work

1. `modules/academics/exam-workflow-validation.ts`, `exam-workflow-service.ts`,
   `exam-workflow-controller.ts`, `routes.ts`: session-scoped registration preview,
   commit, cancellation/rejection/approval and history; validate student, branch,
   programme, regulation, enrollment, offering and course references within the
   institution. Regular, supplementary and improvement use distinct sessions.
   Preview is read-only; commit revalidates every row and reports row failures.
2. `models/academic-ops/ExamRegistration.ts`: session-aware identity, courseId,
   attempt number, explicit eligibility status/reasons/history. Legacy rows remain
   readable. New rows cannot supply approval or eligibility. Generic legacy update
   routes cannot change identity, approval, fee clearance or computed eligibility.
   Partial unique session indexes are installed only after duplicate preflight.
3. `exam-eligibility-service.ts`, existing attendance services and
   `CondonationRequest.ts`: policy-pinned course attendance, enrollment, attempts,
   fee evidence and session-specific condonation; missing evidence stays pending.
   Approval/exception requires explicit approve permission and audited reason;
   policy thresholds are never hardcoded. No direct mutation of published results.
4. `exam-fee-service.ts`, `models/finance/Invoice.ts`: server-calculated policy
   charges, preview and concurrent idempotent generation by student/session/kind.
   Reuse Finance payment allocation/ledger semantics; no manual paid flag and no
   parallel ledger. Validate exemptions and waivers against policy and approvals.
5. `exam-timetable-service.ts`, `ExamSchedule.ts`: draft, approval, scheduled
   publication, cancellation and revision history; explicit schedule group permits
   legitimate parallel papers. Validate session dates, enrollment subjects, room,
   invigilator and student overlaps; generation reports unmet constraints. Export
   printable PDF and spreadsheet. Juvi reads only published registered subjects.
6. `exam-notification-service.ts`, `ExamNotification.ts`: revisioned drafts and
   approval/publication through existing Juvi notice/outbox infrastructure. Audience
   derived from session and caller scope, attachments use existing authorized
   storage only. No claims of email/SMS delivery.
7. `admin-portal/src/services/exams.ts`, `pages/exams/Exam*Page.tsx`, `pages/Exams.tsx`,
   `DashboardLayout.tsx`: grouped notification, registration, eligibility/condonation,
   fees and timetable pages using existing selectors, table, modal/drawer, toast,
   pagination, loading/error states. No manual IDs, JSON editors or dummy actions.
8. `exam-dashboard-service.ts`: session/student distinct denominators, separate
   registration rows, actual clearance and publication counts; future readiness
   stays unavailable. Every academic filter applies to numerator and denominator.
9. `scripts/migrate-exam-attempts.ts`, migration planner/tests: dry-run default,
   local-host guard, EJSON backup, duplicate/conflict report, create-before-drop
   indexes, idempotency, verification and rollback without deleting history.
10. `shared/rbac/defaults.ts`, policy migration: narrow exam actions only, explicit
    approval and finance permissions, preserve snapshot customizations; cross-tenant,
    HOD, self and assigned-faculty checks at API and service boundaries.
11. `scripts/seed-exam-demo.ts`: extend only marked demo data from actual compatible
    JIT enrollment cohorts (30–60 if supported). Real invoices/payments, no fabricated
    attendance or password changes; run twice and prove no duplicate creation.

## Phase 2 acceptance and checkpoint

- Individual/bulk retries cannot duplicate registrations/invoices or change earlier
  attempts; deadlines, maximum attempts and scoped references enforced server-side.
- Missing attendance/payment stays pending; exceptions and condonation cannot leak
  across sessions; approval rechecks evidence and published policy pins stay immutable.
- Draft schedules remain private; invalid/conflicting schedules cannot publish;
  revision records retain earlier official data and invoke the Juvi notice path.
- Real portal flows cover notification through publication, registration, eligibility,
  condonation, fee generation/payment verification and timetable conflict resolution.
- Gate 2 architecture/security/data review: resolve all critical/high findings.
  Gate 3 maps requirements to implementation/tests. Run required regressions and
  builds, verify local demo in browser, record screenshots and commit locally before
  any Phase 3 implementation.

## Phase 3 file-level work (only after Phase 2 checkpoint)

1. Existing `ExamRoom`/`ExamCentreTemplate` plus session allocation records: rooms,
   capacity/layout/accessibility and overlap checks; no duplicated master data.
2. `exam-seating-service.ts`, `SeatingPlan.ts`: eligible approved subject registrations,
   deterministic allocation, unique seats/student intervals, manual swaps, capacity
   shortages, finalization and versioned revisions; PDF/spreadsheet charts.
3. `exam-invigilation-service.ts`, `InvigilationRoster.ts`: availability, faculty/HR
   relationships, overlap, workload limits, assignment/replacement history and
   publication notices. Narrow assigned-duty entry point outside the admin branch.
4. `exam-hall-ticket-service.ts`, `HallTicket.ts`, existing PdfRenderer: concurrency-safe
   numbering, unique student/session, eligible approved subjects, evidence recheck,
   immutable issued snapshot, revoke/reissue, PDFs and signed opaque verification QR.
   Public verification returns minimum document validity, never confidential data.
5. `ExamAttendance.ts`, `ExamIncident.ts`, `ExamBooklet.ts`, `ExamAccommodation.ts`
   and `exam-operations-service.ts`: assignment-scoped roster, finalize/correction,
   confidential incident review, serial-safe inventory/issue/return/reconcile,
   approved operational accommodations without exposing medical evidence.
6. `exam-session-service.ts`: readiness/completion gates against persisted operations;
   no complete lifecycle transition while mandatory attendance/booklets unresolved.
7. Portal `pages/exams/` operations pages: room capacity, seating grid, duties, hall
   ticket preview/download/revoke/reissue, attendance roster, incidents, booklets and
   arrangements with persisted APIs; grouped navigation and scoped faculty access.
8. Migration, seed, RBAC, dashboard and tests extended for Phase 3; preserve legacy
   issued documents and report ambiguous history instead of guessing associations.

## Validation evidence and handoff

## Gate 2 resolution design — round 1

The three independent reviews found active legacy bypasses. No Phase 2 completion
gate passes yet. Resolve them through these explicit implementation contracts:

- Legacy convergence: `service.ts` registration create/update/delete, both
  `checkHallTicketEligibility` implementations, bulk eligibility, fee generation,
  supplementary scheduling and hall-ticket generation must use the session-aware
  services or return a clear 409 requiring an explicit session. Never guess a session
  from semester. Historical GETs remain. Generic registration mutation cannot set
  approval/eligibility/clearance; generic schedule mutation cannot publish. Legacy
  condonation review/resolve converge and derive reviewer from JWT, not body/name.
- Student query restrictions in `listAttendanceSummaries`, `listAttendanceAlerts`
  and `listCondonationRequests` combine with authorization through `$and`, not
  assignment over the scope key. Condonation never changes factual attendance.
- Every operational entry loads the exact session policy version with status
  published or superseded; absent/draft versions fail closed. Reopening draft with
  dependent records is forbidden. No automatic version upgrade of an existing pin.
- Permission matrix: exam read/create/update/delete remain `academics` / `exams`;
  registration, condonation, exception, timetable and announcement approval use
  `academics:approve` / `exams`. Principal's existing approve row becomes
  `exams,results`; explicit staff/HOD denies remain. Admin overrides record reason.
  Finance payment capture remains existing `finance` routes; finance staff get a
  separate Finance-authorized exam invoice view/generation, not Academics write.
  Student access is self-scoped published reads; parent access remains fail-closed
  without a verified child resolver. No faculty administrative branch grant.
- Fee evidence: extract shared integer-paise aggregation from Juvi reader semantics:
  Payment status success + disjoint PaymentTransaction excluding reversed/refunded,
  compared with netPayable ?? totalAmount. A paid invoice flag is not evidence.
  Validate invoice/student/session ownership. Missing invoice is unknown unless a
  recorded policy-authorized zero-charge determination exists.
- Billing recovery: invoice identity student/session/kind; deterministic line ids;
  initialization state remains non-payable. StudentFeeAccount gets an applied-invoice
  marker and balance increment in the SAME atomic update, preventing retry increments.
  Initialization retries repair missing lines/account/audit then activate the invoice;
  cancelled/paid historical invoices are never repurposed. Payment entry points reject
  initializing invoices. Crash injection tests cover every stage.
- Registration uniqueness is student/course/session, never just offering. Resolve
  legacy course through institution-owned offering; ambiguous/conflicting rows halt.
  Serialize per-student course attempt reservations using an authoritative CAS state
  with maxAttempts; cancelled attempts follow explicit policy and retain history.
- Timetable concurrency: an authoritative college/day reservation document with a
  revision CAS stores student/room/faculty intervals across all sessions. Validate
  and reserve atomically; finalize schedules idempotently from reservation. Abandoned
  reservations continue blocking until recovery proves no published dependent state.
  No expiry-based takeover; edits/cancellation update authoritative reservations first.
- Index migration sets autoIndex:false before connecting/importing models, validates
  all legacy mappings, backs up with EJSON, builds new indexes before dropping old.
  Rollback preflights current rows and refuses if post-migration attempts would violate
  old uniqueness; never delete new/historical attempts to force rollback.
- Policy feeConfig gains versioned practical/condonation amounts and charging basis.
  Old published versions remain unchanged; absent new settings mean unconfigured,
  never silently free. Author a new published demo version for new fee kinds.
- Juvi integration updates `modules/juvi-app/home/readers.ts` for session-registration
  joins while retaining explicit legacy behavior. ERP self reads apply published-only
  visibility. No Flutter changes or contract shape changes.
- Notices preserve existing PublisherScope, audience and attachment authorization;
  Urgent remains separately gated. Store a revision delivery key and use outbox
  idempotency/recovery, not a privileged fake publisher or unguarded duplicate notice.

First implementation slice is narrowly the pure eligibility decision (no API exposed)
and the three scope-filter composition fixes, with regression tests. This slice adds
no schema, financial writes, approval grants, session transitions or publishing paths.
Full workflow activation remains gated on all contracts above and final re-review.

Baseline HEAD and fetched origin: `41308441c97d761cbc4a930cf93804100b629604`.
Clean tree at start; all four pre-existing stashes preserved. MongoDB and Redis
containers running. Focused baseline: 15 unit tests passed and 27 Phase 0/1 integration
tests passed. Initial sandbox integration attempt failed EACCES; elevated isolated
rerun passed, so this is an environment restriction rather than a baseline defect.

Required final checks: root typecheck; backend unit/integration/full E2E/build;
portal tests/build; relevant Playwright; local migration rehearsal/apply/idempotency;
two demo-seed runs; full 26-step website workflow and 20 requested screenshots.
Separate phase reports must record actual findings, test counts, commit SHAs,
limitations and exact pending tasks. No gate or completion claimed without evidence.
