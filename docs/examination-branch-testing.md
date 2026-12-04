# Examination Branch — Team Manual Testing Guide (Phases 1–5)

> **Security Note:** This repository guide intentionally excludes plaintext passwords, private QR verification tokens, and local environment secrets. Obtain or seed credentials locally using the standard seed commands below.

---

## 1. Local Environment & Seeding

1. Ensure MongoDB (`27017`) and Redis (`6379`) are running (for example via `docker compose up -d mongodb redis`).
2. Start backend (`http://localhost:3003`) and admin portal (`http://localhost:5173`):
   ```bash
   npm run dev:backend
   npm run dev:portal
   ```
3. Run idempotent migrations and demo seeds (for local/dev MongoDB only):
   ```bash
   npm run seed -w backend
   npx --workspace=backend ts-node src/scripts/migrate-exam-sessions.ts --apply
   npm run seed:exam-demo -w backend
   ```
4. Configure `EXAM_VAULT_SECRET` in `backend/.env` when testing confidential Phase 4 Question Paper encryption outside development defaults.

---

## 2. Demo Role Matrix & Verification Accounts

All local role accounts are provisioned idempotently by `backend/src/scripts/seed.ts` and `backend/src/scripts/seed-exam-demo.ts` under the seeded institution (`JIT`). Inspect those seed scripts locally (or query the local `users` collection in MongoDB) to retrieve the configured login emails/passwords for each role:

| Persona / Role | Intended Examination Branch Workflows | Expected Access Restrictions |
|---|---|---|
| **Super Admin / College Admin** | Full system administration, Exam Branch emergency/admin overrides (with mandatory reason), maker-checker peer | Full access (overrides logged to audit trail) |
| **Principal / Authorized Approver** | Policy publish (`v1 -> v2`), Exam Notification approve/publish, Registration & Condonation approval, Fee Waivers, Timetable publish, Question Paper approve/release, Result `approve` & `publish`, Post-lock mark correction publish | Maker-checker rules still prevent self-verifying marks entered by the same user |
| **Examination Branch Staff (`ST-EXAM`)** | Draft sessions & policies, config masters, notification drafts, bulk/individual registration preview & commit, eligibility runs, fee invoice generation/reconciliation, timetable drafts/revisions, centres/seating, invigilation, hall tickets, day ops, QP setup, script masking, marks entry/CSV/XLSX/verify/lock, Result compute/`dept_verify`/`board_review` | Blocked from publishing policies, approving/publishing notifications, fee waivers, publishing results, and post-lock final approval |
| **Finance Staff** | Invoice search/filtering (including `generated` / `partially_paid` exam fee invoices), partial & full payment recording, receipt reconciliation | Redirected away from `/exams/*`; blocked from modifying exam-locked invoice totals directly |
| **Faculty / HOD / Evaluator / Setter** | Scoped `/academics/exam-duties` invigilation roster, authorized Question Paper drafting/scrutiny/moderation, blind evaluator scripts (`dummyCode` only, never student identity) | Redirected away from `/exams/*` (`/exams/overview`, `/exams/evaluation`, `/exams/results`, etc.) |
| **Registrar (`ST-REG`)** | Academic structure, student roster, non-exam operations | Redirected away from `/exams/*` |

---

## 3. Section-Wise Verification Checklist

### Phase 1 — Foundation, Policies & Masters (`/exams/*`)
1. **Sessions (`/exams/sessions`):** Verify demo regular (`EX-DEMO-2026S1-REG`, active/open), supplementary (`EX-DEMO-2025S2-SUP`, closed), and improvement (`EX-DEMO-2026S1-IMP`, draft) sessions; test lifecycle transitions and reload persistence.
2. **Policies (`/exams/policies`):**
   - Inspect draft and published policies across all 8 editor tabs + `9. Version & Audit History`.
   - Confirm `Create Version n+1` is disabled when a draft version already exists (`UI-002`).
   - Confirm grade bands sort descending (`O -> F`) with `Sort Descending` control (`UI-003`), published versions render inputs disabled/immutable, and active sessions stay pinned to their session policy version.
   - Verify failed validation produces a single meaningful error toast (`UI-001`).
3. **Configuration Masters (`/exams/configuration/*`):** Verify Rooms, Evaluators, Grade Templates (including invalid overlap rejection), and Centre Templates (`Examination Room`, `Invigilator Count`, `Capacity Override` headers — `UI-004`), plus reference-delete guards on referenced entities.

### Phase 2 — Notifications, Registrations, Eligibility, Fees & Timetable
1. **Notifications (`/exams/notifications`):** Save draft as `ST-EXAM`, approve & publish to Juvi as Principal; verify linked notice on `/communication/notices` without duplicate publish controls.
2. **Registrations (`/exams/registrations`):**
   - Test `Individual Student / Course` mode (`#individual-student-picker` search by roll number + optional `Course Offering` — `TEST 02`) and cross-department rejection.
   - Test bulk `Cohort Enrollments` Preview -> Commit -> retry idempotency (`0 ready`), `Attempt History`, and lifecycle blocks on closed/draft sessions.
   - Verify ineligible registrations cannot be approved without prior eligibility/exception clearance.
3. **Eligibility & Condonation (`/exams/eligibility`):** Run session eligibility; verify sub-floor attendance (`< 65%`) condonation rejection, Principal condonation approval without mutating factual attendance (`/academics/attendance`), and attendance exception keeping overall status `ineligible` until fees clear.
4. **Exam Fees & Finance Integration (`/exams/fees`, `/finance/fee-management/*`):**
   - Preview fees server-side & run idempotent `Generate Invoices`.
   - As Principal, test valid fee waiver & over-waiver rejection; confirm `ST-EXAM` lacks waiver controls.
   - As Finance Staff on `/finance/fee-management/invoices`, filter `generated` invoices (identified by `Exam` badge), verify `Mark paid`/`Edit` are hidden on exam-locked rows, click **`Record Payment`** to deep-link into `/finance/fee-management/payments`, test partial payment, duplicate `transactionRef` guard, overpayment guard, full settlement, and **`Reconcile Payments`** back on `/exams/fees`.
5. **Timetable (`/exams/timetable`):** Create draft slot, verify session date-window and room-clash rejections, approve & publish as Principal, revise scheduled slot (`v1 -> v2`), and export CSV + PDF (inspect multi-page wrapped rows with zero text overlap).

### Phase 3 — Logistics, Hall Tickets & Exam-Day Ops
- **Centres & Seating (`/exams/centres-seating`):** Allocate rooms, generate grid, swap seats, finalize, export PDF/CSV.
- **Invigilation (`/exams/invigilation`, `/academics/exam-duties`):** Generate roster, test faculty time-overlap clash guard, publish, and verify scoped faculty visibility on `/academics/exam-duties`.
- **Hall Tickets (`/exams/hall-tickets`):** Generate drafts, issue, revoke, reissue, export single & bulk PDFs, and verify QR payloads in the QR verifier modal (confirming tampered QR strings fail verification).
- **Day Ops (`/exams/day-ops`):** Save & finalize room attendance, log confidential malpractice incident, issue/track booklet serial bundles, and record student accommodations.

### Phase 4 — Confidential Question Papers & Blind Evaluation
- **Question Papers (`/exams/question-papers`):** Assign setter (`QuestionPaperSchemaForm` section headers), upload PDF/DOCX/TXT (`<= 15 MiB`, magic-byte validated -> AES-256-GCM encrypted), submit -> scrutinize -> moderate -> approve -> release -> stream decrypted binary -> inspect access audit logs; test reserve set emergency replacement and unauthorized binary/role blocks.
- **Evaluation (`/exams/evaluation`):** Generate blind `dummyCode` scripts, allocate evaluator bundles, verify evaluator view exposes `dummyCode` & booklet serials with zero student PII, enter marks & upload CSV/XLSX (`Preview -> Commit` valid/invalid/duplicate handling), enforce maker != checker verification, apply grace/moderation within bounds, lock marks, and execute Principal-authorized post-lock correction.

### Phase 5 — Results, Hierarchy & Publication (`/exams/results`)
- **Computation & Hierarchy:** Preview readiness -> Compute `SemesterResult` + `GradeCard` + `Backlog` updates -> transition `computed -> dept_verified -> board_review -> approved -> published` -> print Grade Card -> verify backlogs & analytics (`0` mock values).
- **Versioned Correction (`v1 -> v(n+1)`):** Start a correction against an existing published result and confirm student-facing published `v1` records remain visible and unchanged while `v2` is still pending approval/republication, until `v2` is explicitly republished.

---

## 4. Reviewer Quick Smoke Walkthrough & Visual Reference

For PR reviewers running a quick 5-minute verification against a freshly seeded dev/CI database (`npm run seed:e2e-users -w backend`, or synthetic `seed:exam-demo -w backend`):

1. Start servers (`npm run dev:backend` & `npm run dev:portal`) or run targeted Playwright specs (`npx --workspace=e2e playwright test examination-branch.spec.ts exam-phase2.spec.ts exam-phase3.spec.ts exam-phase4.spec.ts exam-phase5.spec.ts`).
2. Confirm RBAC role boundaries (`registrar`/`faculty` redirected from `/exams/*`; `faculty` retains `/academics/exam-duties` showing masked `dummyCode` scripts without student PII).
3. Reference screenshots for verified Phases 1–5 states are stored in [docs/screenshots/examination-branch/](screenshots/examination-branch/).
