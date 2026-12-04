# Juvion v2 — Indian College ERP Platform

## Project Overview

Multi-tenant college ERP built as a MERN monorepo (MongoDB, Express, React 19, Node.js, TypeScript strict). Every data model and query is scoped by `collegeId` for multi-tenancy.

## Quick Start

```bash
# Prerequisites: Node >= 20, MongoDB 7 running on 27017, Redis 7 on 6379
# Or: docker compose up mongodb redis

npm install                          # installs all 3 workspaces (backend, admin-portal, e2e)
npm run dev:backend                  # backend on :3003
npm run dev:portal                   # admin portal on :5173
npm run seed -w backend              # full dev seed (idempotent; uses shared/seed/policies for RBAC)
npm run seed:e2e-users -w backend    # CI-minimal seed: 3 users + DEFAULT_POLICIES (what e2e uses)
npm run typecheck                    # check all workspaces
npm run test -w e2e                  # Playwright suite (needs backend + portal running)
```

## Architecture

```
juvion_v2/
  backend/           Express API (port 3003)
  admin-portal/      React 19 + Vite (port 5173, dev-proxies /api -> :3003)
  e2e/               Playwright system-level suite. Runs against live backend+portal;
                     fixtures + auth helper at e2e/tests/fixtures/, utils at e2e/tests/utils/
  tsconfig.base.json Shared TS config (strict, noUnusedLocals, noUncheckedIndexedAccess)
  docker-compose.yml MongoDB 7, Redis 7, backend, admin-portal
  .sdd/              SDD workflow artifacts (specs/, discovery/) — see "SDD Workflow" below
```

### Backend Modules (M01-M12 + Juvi)

Each module under `backend/src/modules/<name>/` has: `service.ts`, `routes.ts`, `controller.ts`, `validation.ts`, `index.ts`

> **Note**: Models live separately in `backend/src/models/<entity-group>/`, not inside module directories.

| Route prefix    | Module        | Code |
|-----------------|---------------|------|
| /api/admissions | Admissions    | M01  |
| /api/people     | People        | M02  |
| /api/academics  | Academics     | M03  |
| /api/finance    | Finance       | M04  |
| /api/hr         | HR            | M05  |
| /api/welfare    | Welfare       | M06  |
| /api/placement  | Placement     | M07  |
| /api/campus     | Campus Ops    | M08  |
| /api/student-dev| Student Dev   | M09  |
| /api/compliance | Compliance    | M10  |
| /api/governance | Governance    | M11  |
| /api/platform   | Platform      | M12  |
| /api/juvi       | Juvi AI       | -    |
| /api/auth       | Auth          | -    |
| /api/colleges   | Colleges      | -    |

> **Note**: EG09 (Facilities), EG10 (Library), and EG14 (Communication) models are served through M08 Campus Ops under `/api/campus`.

### Frontend Pages

Each module has a hub page (`src/pages/<Module>.tsx`) and sub-pages (`src/pages/<module>/*.tsx`). Services live in `src/services/<module>.ts`.

## Critical Conventions

### Multi-tenancy
- **Every** Mongoose model must have `collegeId: { type: Schema.Types.ObjectId, required: true, index: true }`
- **Every** query must filter by `collegeId` — never query without it
- `authenticate` middleware extracts `collegeId` from JWT or `x-college-id` header
- Dev bypass: when `NODE_ENV=development` and no token, uses `collegeId = '000000000000000000000001'`

### AppError
```typescript
// Constructor: statusCode FIRST, then message
throw new AppError(404, 'Resource not found');  // CORRECT
throw new AppError('Not found', 404);           // WRONG — will not work
```

### Service Layer Pattern
```typescript
export async function getWidget(collegeId: string, id: string) {
  const doc = await Widget.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Widget not found');
  return doc;
}

export async function createWidget(collegeId: string, data: CreateWidgetInput, performedBy: string) {
  const doc = await Widget.create({ ...data, collegeId });
  await createAuditLog({
    collegeId, entityType: 'Widget', entityId: String(doc._id),
    entityName: doc.name, action: 'create', changes: [], performedBy,
  });
  return doc;
}
```

- All CRUD functions take `collegeId` as first param
- CUD functions take `performedBy` as last param and call `createAuditLog()`
- Use `String(doc._id)` to convert ObjectId to string (not `doc._id as string`)
- Prefix unused params with underscore: `_performedBy` if audit not needed

### Controller Pattern
```typescript
export async function listWidgets(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { page = '1', limit = '20' } = req.query;
    const result = await widgetService.listWidgets(req.collegeId!, +page, +limit);
    res.json(result);
  } catch (e) { next(e); }
}
```

### Route Pattern
```typescript
router.get('/', authenticate, listWidgets);
router.post('/', authenticate, validate(createWidgetSchema), createWidget);
```

### Pagination
`paginate(Model, filter, page, limit)` returns `{ items, total, page, pages }`

### Validation
Zod schemas in `validation.ts`, applied via `validate(schema)` middleware.

### TypeScript Strictness
- `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noUncheckedIndexedAccess: true`
- Prefix unused params with `_` (e.g., `_performedBy`, `_req`)
- Run `npm run typecheck` to verify zero errors

### RBAC — `authorize()` + `applyAuthScope()`

Two-layer model: middleware decides yes/no, services apply row-level scope.

```typescript
// Route layer — authorize sets req.authScope from the matched policy
router.get('/students', authenticate, authorize('people', 'read'), listStudents);

// Service layer — apply the scope to your query filter
import { applyAuthScope } from '../../shared/rbac/apply-scope';
export async function listStudents(collegeId: string, authScope?: AuthScope) {
  const filter: Record<string, unknown> = { collegeId };
  if (authScope) applyAuthScope(filter, authScope, { departmentField: 'branchId' });
  return paginate(Student, filter, 1, 20);
}
```

- `req.authScope` carries `{ departmentOnly, departmentId, selfOnly, userId, personId, subDomain }`.
- `applyAuthScope(filter, scope, opts)` mutates the filter — pass `{ departmentField: 'branchId' }` or `{ selfField: 'personId' }` to override defaults.
- Personas: `backend/src/shared/rbac/personas.ts` is the source of truth (`F-HOD`, `F-FAC`, `L-PRIN`, `ST-ADM-AC`, etc.). `resolveUserScope` dispatches on **`role`**, NOT `personaType`.
- Policies: `backend/src/shared/rbac/defaults.ts` exports `DEFAULT_POLICIES`. They're upserted via `shared/seed/policies.ts` — **don't** call `Policy.insertMany` directly; that path drifts.
- `notices:urgent` needs a row whose action is literally `urgent` for every role but admin/super_admin; a `notices:*` wildcard never grants it. After deploying, run `src/scripts/fix-notices-urgent-policies.ts` (splits snapshotted HOD `notices:*` rows, adds the admin/principal urgent rows).
- Env flags: `RBAC_ENFORCE='false'` makes `authorize()` a pass-through (dev mode); `RBAC_NL_ENFORCE='true'` lifts the hard `requireRole(['admin','super_admin'])` gate on the NL endpoint and switches to policy-based access.

### Shared AI stack — `backend/src/shared/ai/`

One LLM stack for every module; nothing under `modules/` owns a client.

- `llm/client.ts` `createLLMClient(provider?, ctx?)` — pass an `LLMCallContext` and the call is spend-gated and written to `AgentAction`. All five consumers (finance-agent, people-agent, nl-reports, config-suggest, lead-scoring) do; a new one must too.
- `llm/pricing.ts` is keyed by **model** (longest-prefix, so dated snapshots resolve). Changing `LLM_MODEL` to a model without a row fails at construction with a 503 — add the row, never let cost fall to ₹0.
- `chat.ts` `runAgentChat()` is the streaming command-bar orchestration (spend gate → conversation → mask bundle + prompt → stream → audit). A module supplies `buildContext`, `buildMessages`, `agent` and `actionType`; see `people-agent/service.ts` `handleQuery`.
- `sse.ts` `streamSse()` is the only SSE writer; `admin-portal/src/services/agent.ts` `streamAgentQuery()` is the only parser.
- Frontend widgets live in `admin-portal/src/components/agent/` (`CommandBar`, `states`, `useAgent`, `DraftsPanel`, …). Mount `CommandBar` with a new `endpoint` rather than writing a second chat input; build any human-in-the-loop review on `DraftsPanel` + `useDraftReview` (finance reminders and People outreach both do).
- The People AI surface is the Welfare **Student Risk** board (`/welfare/student-risk`), not a page under People: M06 owns the engine and the `welfare` permission. People links to it; the student detail Profile tab shows `StudentRiskBlock`. Narrations are cached per (alert, score) per day.

### Report Engine — `scopeEligibility` is required

Every `ReportDefinition` in `backend/src/modules/governance/report-registry.ts` declares:

```typescript
scopeEligibility: { departmentOnly: 'supported' | 'admin-only', selfOnly: 'supported' | 'admin-only' }
```

`runReport()` checks this BEFORE invoking the runner — admin-only mismatch with the caller's `authScope` throws `ScopeNotSupportedError`. Forgetting the declaration breaks the type. NL surface (`POST /api/governance/reports/nl-query`) draws from `ALLOWED_REPORTS` in `nl-reports/prompt.ts`; add a code there too when un-stubbing a Phase B runner.

### Fee-Pin Pipeline

Students bind to a `FeeStructureInstance` via 4 wildcardable axes (single contract in `shared/seed/policies` / scope-resolver patterns are similar):

- **Required exact**: `collegeId`, `programmeId`, `academicYearId`, `status: 'active'`.
- **Wildcardable** (null on FSI = match any value on student; specific value = match only that): `branchId`, `category`, `quota`, `yearOfStudy`. Scored exact (2) > wildcard (1) > mismatch (reject) by `scoreAxis()` in `fee-pin-service.ts`.
- **`Course` is NOT a fee axis.** Course (subject-level, e.g., CS201) doesn't participate in fee selection. See `.sdd/discovery/005-fee-mapping-architecture/discovery.md`.

`Student.feePins[]` is an embedded subdoc per `(yearOfStudy)` slot — never mutate it directly; use `fee-pin-service.pinYear() / rePin() / archivePin()`. The `feePins` subdoc lives on `Student.ts`, not as a top-level model.

### Programme transfer (gotcha)

`PATCH /api/people/students/:id` **rejects** any `programmeId` change with a 403:

> `programmeId changes are not allowed via the generic student update; use the programme-transfer endpoint to ensure fee pins are rebound atomically.`

Use `POST /api/finance/students/:id/transfer-programme` instead — payload is `{ newProgrammeId, newBranchId?, newRegulationId?, effectiveYearOfStudy, academicYearId, reason }`. The FE wraps this in `admin-portal/src/components/people/ProgrammeTransferDialog.tsx`.

**Student bulk import honours the same rule.** A re-imported row whose `programmeCode`, `branchCode`, `quota` or `category` differs from the matched student's current value resolves to **Blocked** at preview and is refused with a 409 at commit — those are all fee axes, and applying them directly would strand the pin. Import never calls the transfer service; the operator is sent to the transfer screen. See `backend/src/modules/people/student-import-service.ts`.

### Student bulk import

Two doors onto one engine. `/platform/bulk-imports` serves all five entity types and needs `platform:create` (admin/principal only). `/api/people/students/import/{template,preview,commit}` is a `people`-gated façade over the same `bulk-import-service`, so a Registrar (`ST-REG`) — who owns student records but holds no `platform:create` (only the staff-wide `*:read` fallback) — can actually use it. The FE entry point is the import drawer on `/people/students`.

- Template headers are `fieldKey`, with a trailing `*` on mandatory columns. `normalizeImportHeader` (`bulk-import-service.ts`) strips it on upload. **Two-way contract** — change one side and template files stop importing.
- Schemas live in `backend/src/modules/platform/import-schemas/`. Adding an entity type is one registry entry.
- `ImportSchemaField.validate` is synchronous. Anything needing a DB lookup goes in the optional async `validateRow` hook, which is what lets preview label rows Create / Update / Blocked before anything is written.
- A schema declaring `naturalKeys` gets intra-file duplicate detection; the other four declare none and are unaffected.
- Commit uses compensating rollback, not transactions — the test harness is not a replica set.

### Juvi mobile app — `backend/src/modules/juvi-app/`

The student/faculty Flutter app (`mobile/`) talks to `/api/juvi-app/v1`, **not** to the ERP routes. Spec: `docs/superpowers/specs/2026-09-23-juvi-foundation-design.md`.

**Admin console** (`backend/src/modules/juvi-app/admin/`, mounted at `/api/juvi-app/admin` ahead of the mobile 404 catch-all) is the ERP side of Juvi: it uses the ERP chain `authenticate` → `authorize('platform', read | create | update)` and the ERP `{ error: string }` shape with its own `errorHandler` and 404 catch-all as its last two middlewares — never the mobile envelope. Reads use `read`; run creation, the credentials CSV and reveal-credential (anything that exposes a temporary password) use `create`; settings, deactivate, reset-password and manual reconcile use `update`. Because `DEFAULT_POLICIES` gives every `staff` persona a `*:read` fallback, any staff member can read settings, runs, account lists and channels; only `platform:create` opens the secrets. Controllers validate with `schema.parse`, which the shared `errorHandler` now renders as `{ error: 'Validation failed', details }`. The portal area is `/platform/juvi` (`pages/platform/JuviAdminPage.tsx`, tabs under `components/platform/juvi/`, client `services/juvi-app.ts`); every mutation there wraps its service call (React Query 5.96 passes a second argument) and opts out of the global toast cache with `meta: { silent, silentError }` when it toasts itself.

- Own auth: `authenticateMobile` (15-min JWT with `typ: 'mobile'` + per-device `MobileSession` checked in Redis). Mobile routes never use `authorize()`; permission is per channel membership.
- Own error envelope `{ error: { code, message } }` via `MobileApiError`; controllers call `schema.parse(req.body)` themselves instead of `validate()`.
- Membership is **reconciled**, not event-driven: `spaces/reconcile-service.ts` runs a college pass every 5 minutes and an account pass on the Spaces load whenever the account's last reconcile is older than 60 seconds (a fresh account is reconciled on its first Spaces load; sign-in itself does not reconcile). Strategies are pure functions in `spaces/strategies.ts`.
- Temporary passwords never leave the server in plaintext: `accounts/credential-store.ts` encrypts them under `JUVI_CREDENTIAL_KEY` for 7 days; the admin console reveals them.
- The API contract `mobile/api/openapi.json` is generated (`npm run openapi:mobile -w backend`); CI fails on drift. Change a Zod schema → regenerate → commit.
- Durable outbox: `backend/src/shared/outbox/` — `emit(type, payload, dedupeKey)` (idempotent), `registerConsumer(type, handler)`, `registerSweeper(fn, { afterEvents })` (`afterEvents` sweepers run after the events on every pass, including `kick()` and `drainOutbox()`), `kick()`; the dispatcher is registered in `server.ts` (5 s tick, inline without Redis; tests call `drainOutbox()`). Register consumers, never write your own queue.
- Notices: `modules/juvi-app/notices/` — the ERP publishes at `/api/juvi-app/admin/notices` (`authorize('notices', …)` plus the audience scope in `scope.ts`); the `notice.published` consumer writes one `NoticeRecipient` per audience member (the snapshot and that person's state); mobile reads, acknowledgement and reach are under `/v1/notices`, and onboarding step 4 is `first_notice`. Spec: `docs/superpowers/specs/2026-09-26-juvi-notices-design.md`. In the app: `mobile/lib/core/repos/notices_repository.dart` is the one notices client (cached attention and details; the attachment URL is its only raw-Dio call); every acknowledgement goes through `acknowledgeNotice()` in `mobile/lib/features/notices/notice_actions.dart` (online it waits for the server; offline it queues `notice.ack`, which `SyncWorker` replays, a 409 counting as sent) behind `AckControl` (1.2 s hold or tap-then-confirm, confirm-only under a screen reader). The Due count comes only from `attentionProvider` (badge, attention stack, sheet).
- Notifications: `modules/juvi-app/notifications/` — `fanOutNotice`, `markReminded` and the added-later back-fill emit `notification.requested` (`requestNoticeNotification()`); its consumer (`expand-consumer.ts`) writes one `NotificationDelivery` per person per notification, applying the pure `policy.ts` (tier toggles → mute → quiet hours in the college timezone; Urgent bypasses all three) and the 15-minute Routine digest window. The sender (`sender.ts`) is an `afterEvents` outbox sweeper: up to 500 rows a pass, Urgent claimed first, 16 account groups in flight, 60 s lease checked again on every settle, re-check (acknowledged / dismissed / archived cancels), one data message per account group, sent to each of the account's tokens, through `PushTransport` (`transport/fcm.ts` is the only `firebase-admin` import; unset `FIREBASE_SERVICE_ACCOUNT_JSON` = `FakePushTransport`, which tests install with `setPushTransport()`), dead tokens cleared, 30 s × 2^n backoff to `failed` after 5. Payloads never carry the body; a `confidential` notice sends no title. Receipts are HMAC tokens (`receipts.ts`, `JUVI_RECEIPT_KEY`) posted without a session to `/v1/notifications/receipts`; `/v1/events` takes allow-listed analytics only. Reach (mobile and admin) carries a `delivery` block of per-status counts, and the CSV a Delivery column. Urgent needs admin/super_admin or `notices:urgent` (`notices/urgent-gate.ts`) plus a 10–300 character `urgentReason`. Spec: `docs/superpowers/specs/2026-10-02-juvi-notifications-design.md`. In the app: Firebase is behind `PushMessaging` / `LocalNotifications` / `NotificationPermission` / `CrashSink`, so tests never start it — the providers have inert defaults (`NotificationPermission` answers *allowed* when the plugin can't; `CrashSink` has no provider, `main()` passes the Firebase one directly) — and only `main.dart`, `core/push/background_handler.dart`, `core/push/firebase_push.dart` and `core/crash/firebase_crash_sink.dart` import it; the tray wording in `mobile/lib/core/push/notice_push.dart` must match the portal's `trayNotification()`; every tap goes through `DeepLinkResolver` (`mobile/lib/app/deep_link_resolver.dart`), which accepts only `/attention` and `/notices/<24hex>`; analytics go through `BatchingAnalytics` to `/v1/events`. `mobile/android/app/google-services.json` is git-ignored (copy `google-services.placeholder.json` locally; CI uses the `GOOGLE_SERVICES_JSON` secret or the placeholder), and release signing reads the git-ignored `mobile/android/key.properties` (CI signs a release bundle only on a push to `main` with both the `ANDROID_KEYSTORE_*` and `GOOGLE_SERVICES_JSON` secrets). `PushRegistration` PUTs the token on sign-in, once per process, on rotation and on denied → allowed; leaving SignedIn clears the tray, and sign-out waits at most 5 s on FCM before it revokes and wipes.
- Dev seed enables Juvi on JIT and provisions one student and one faculty member with temporary password `river-lamp-482`.
- Flutter app lives in `mobile/` (not an npm workspace). `flutter test` and `flutter analyze` from `mobile/`; CI is `.github/workflows/mobile.yml`. Run `flutter test --exclude-tags golden` day-to-day (goldens are platform-sensitive; see `mobile/README.md`). Regenerate the Dart client with `mobile/tool/gen_api.sh` after any contract change. Gotcha: the generated client casts nullable-object fields (`type: ["object", "null"]`, e.g. `Me.student`, `Config.minAppVersion`/`supportContact`, `InstitutionLookup.minAppVersion`) to non-nullable `Map`s, so `/me`, `/me/photo`, `/institutions/{code}` and `/config` bypass it and call a raw `Dio` directly (see `mobile/README.md`'s toolchain notes) — never mock those fields as non-null to work around it.
- Institution theming: the phone paints the **same** ramp the portal does, not Material's own seed. `mobile/lib/app/brand_ramp.dart` is a line-for-line port of `admin-portal/src/lib/brand-ramp.ts`, and the two are held together by `admin-portal/src/lib/brand-ramp.golden.json` — one shared fixture asserted by `admin-portal/src/lib/__tests__/brand-ramp.golden.test.ts` **and** `mobile/test/app/brand_ramp_test.dart` (no golden tag, so it does run in CI). Change either implementation and regenerate with `UPDATE_GOLDEN=1 npm test -w admin-portal`, or the Dart suite reddens. `buildTheme({brightness, accentHex})` seeds `ColorScheme.fromSeed` from the ramp's 600 step and repoints only `primary`, `onPrimary`, `primaryContainer`, `onPrimaryContainer` and `tertiary`; every other role stays `fromSeed`-derived and neutral, so no Material role can be left unpopulated. No accent, or a malformed one, resolves to `kLegacyRamp` — an unthemed college renders the palette the portal shipped with. Every golden that reaches `buildTheme` encodes this palette, **including through the notices host** (`mobile/test/features/notices/host.dart:21`, the no-accent path), so a palette change means `flutter test --tags golden --update-goldens` and a committed PNG diff. Do not read a golden diff as platform noise: these images reproduce byte-exact on macOS, so re-run them against the base theme before blaming the host. Spec: `docs/superpowers/specs/2026-10-12-mobile-institution-theming-design.md`.

- Today & Teaching: `modules/juvi-app/home/` serves `/v1/today`, `/v1/teaching` and `/v1/me/academics` (`readers.ts`; day/instant resolution in `resolve-day.ts`). **Money crosses this boundary as integer paise** (`money.ts` `toPaise()` — the ERP stays rupees). Dues sum **both** ERP payment ledgers, `Payment` ∪ `PaymentTransaction`, each with the predicate its own write path uses; the two are disjoint (`createPayment` writes only a `Payment`, the counter/online/bank paths only a `PaymentTransaction`), and reading just one makes the phone re-report what a counter payment already cleared.
- `/v1/attention` is served by `notices/mobile-routes.ts` (`ctrl.attention`): with no query it is the notice stack — the app's Due count — and `?kinds=all` merges in the ERP items from `home/attention.ts` (`attentionAll`).
- Class changes are `models/academic-ops/ClassException.ts` + `modules/academics/class-exception-*`: create, preview and revoke all run the per-actor slot check (`assertClassChangePermissionForSlot`), and a same-slot/same-date duplicate races to a 409 off the partial unique index where `revokedAt: null`. Spec: `docs/superpowers/specs/2026-10-08-juvi-today-teaching-design.md`.
- The attendance threshold is per-college (`College.juvi`, `IJuviConfig`) and read through `modules/academics/attendance-formula.ts` — but the ERP's own `checkAttendanceThreshold` / `generateAttendanceAlerts` still hardcode 75, so only the shared formula honours the setting.
- Gotcha: `/v1/me/academics` intentionally returns an `anyOf` (a student arm and a faculty arm), which openapi-generator flattens into one all-required Dart class, so the generated `MeAcademics` throws on **both** valid arms. Parse it with a raw `Dio` call — the same bypass `mobile/README.md` documents for the other nullable-object endpoints — until the schema or the generator is revisited.
- **Institution theming is shared by both surfaces.** `College.juvi.accentColor` is the single
  source of brand colour: the Flutter app feeds it to `ColorScheme.fromSeed`, the portal feeds it
  to CSS custom properties. The portal's brand ramps in `admin-portal/tailwind.config.js` resolve
  to `rgb(var(--c-primary-*) / <alpha-value>)`, so the 2879 existing `primary-*`/`navy` class
  occurrences never change — only the variables do. **The properties hold space-separated sRGB
  triplets, not hex**: a plain `var()` cannot carry an alpha channel and would silently break
  `bg-primary-500/20`. Defaults live in `admin-portal/src/index.css` `:root` and must stay —
  an undefined property makes Tailwind drop the declaration and render the element transparent.
  The accent arrives on the **login response** — for a regular user as `college.accentColor`, for a
  superadmin as the `colleges[]` projection the college selector feeds to `selectCollege` — and
  `GET /auth/me` re-supplies it afterwards. Never from a juvi-app endpoint:
  `/juvi-app/admin/settings` needs `platform:read`, which staff are explicitly denied.
  Spec: `docs/superpowers/specs/2026-10-09-portal-institution-theming-design.md`.

## Frontend Conventions

### State Management
- **Server state**: React Query v5 (`@tanstack/react-query`)
- **Auth state**: Zustand store (`src/stores/authStore.ts`) — persists token + collegeId to localStorage
- **HTTP**: Axios with interceptors that attach `Authorization` and `x-college-id` headers; 401 responses clear token and redirect to `/login`

### Form Pages
- Dropdowns for any field referencing another entity (never raw ObjectId text inputs)
- Required dropdown fields get a `+ Manage` link (opens the entity's CRUD page in new tab)
- Shared CSS constants: `inp` for inputs, `lbl` for labels, `manageLink` for manage links
- Modal-based create/edit forms with `react-query` mutations

### Styling
Tailwind CSS with a custom color palette (`primary-*`, `navy`). Icons from `lucide-react`.

## Environment Variables

```
NODE_ENV=development
PORT=3003
MONGODB_URI=mongodb://localhost:27017/juvion_v2  # backend/src/config/db.ts reads this name
MONGO_URI=mongodb://localhost:27017/juvion_v2    # docker-compose / some scripts read this name
REDIS_URL=redis://localhost:6379
JWT_SECRET=dev-secret
DEV_COLLEGE_ID=000000000000000000000001
PAYMENT_WEBHOOK_SECRET=any-non-empty-string-in-production  # app.ts:55 startup guard
RBAC_ENFORCE=true   # 'false' = authorize() is a pass-through (dev mode default behavior)
RBAC_NL_ENFORCE=true  # 'true' = NL endpoint uses authorize() instead of hard requireRole admin gate
FINANCE_ENFORCE_FEE_GUARDIAN=false  # 'true' requires a fee-responsible guardian before any finance record (payment/invoice/account). OFF for demo; ON for real colleges. Existence/college check always runs regardless.
VITE_API_URL=http://localhost:3003/api  # baked into the production admin-portal build (vite preview doesn't proxy)
AWS_S3_BUCKET=                  # backend/src/shared/s3/s3-client.ts; unset disables bulk-import source-file archiving (import still succeeds) but photo/faculty-document uploads still 503
AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_S3_ENDPOINT=                # set for LocalStack/MinIO; forces path-style addressing
JUVI_RECEIPT_KEY=               # HMAC key for push receipts, ≥ 32 chars; required in production, dev derives one from JWT_SECRET
FIREBASE_SERVICE_ACCOUNT_JSON=  # service-account JSON string; unset = fake (logging) push transport with a startup warning
JUVI_PUSH_REQUIRED=             # 'true' makes FIREBASE_SERVICE_ACCOUNT_JSON required in production
EXAM_VAULT_SECRET=              # secret key (>= 32 chars in production) used to derive AES-256-GCM keys for Phase 4 question paper vault storage
```

> **Gotcha**: `MONGODB_URI` is what the backend actually reads. Earlier CI runs failed because only `MONGO_URI` was set. Set both for safety.

## SDD Workflow

Substantial features go through Spec-Driven Development. Artifacts live under `.sdd/`:

```
.sdd/
  discovery/<NNN-feature>/discovery.md   # Phase 0: map existing code before scoping
  specs/<NNN-feature>/
    spec.md           # Phase 3: user stories + ACs (GATE 1 = no [NEEDS CLARIFICATION])
    gate2-*.md        # Phase 4: parallel validator reports (api-security / data-layer / architecture)
    gate2-resolution.md  # Diff against spec.md
    plan.md           # Phase 5: file-by-file implementation plan
    tasks.md          # Phase 6: TDD-ordered slices (each commit-shaped)
    gate3-audit.md    # Phase 7: pre-impl audit; PASS required to enter Phase 8
```

Gate guardrails:
- **GATE 1**: spec exists, ≥2 ACs per story, zero `[NEEDS CLARIFICATION]` markers.
- **GATE 2**: 0 CRITICAL + 0 HIGH across the three validator reports. Run via `/sdd-team validate` or spawn 3 parallel general-purpose agents.
- **GATE 3**: pre-implementation audit cross-references spec ↔ plan ↔ tasks ↔ live code (file:line refs).

`/sdd-team` (with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) automates GATE 2 + Phase 8. Complexity 1-3 defers to `/sdd` solo; 4-7 standard 3-teammate team; 8-10 enhanced.

## E2E Testing

The `e2e/` workspace runs Playwright against a live backend + portal. CI workflow (`.github/workflows/e2e.yml`) seeds three test users (`e2e_super@juvion.test`, `e2e_principal@juvion.test`, `e2e_registrar@juvion.test` — the last a `staff` / `ST-REG` persona, so `people`-gated surfaces are exercised by a persona that holds `platform:read` only via the staff-wide `*:read` fallback and no `platform:create` or `platform:update`) plus all `DEFAULT_POLICIES` via `npm run seed:e2e-users -w backend` before launching the browser. Test fixtures share an `auth-fixture.ts` `loginAs(role)` helper. Render-only tests prefer accessible queries (`getByLabel`, `getByRole`, `getByTestId`) over class names — class churn shouldn't break the suite.

Discipline notes (per the Phase A spec at `.captain/specs/playwright-e2e/spec.md`):
- **Zero retries**. Flake-free is a hard acceptance criterion; retries hide drift.
- **No `page.waitForTimeout`** — only Playwright auto-waiting + `expect.toHaveURL`.
- Mock the network with `page.route` when you need a deterministic response (e.g., `nl-query` mocks in `governance-nl.spec.ts`).

## Key Dependencies

| Backend           | Frontend              |
|-------------------|-----------------------|
| Express 4         | React 19              |
| Mongoose 8        | React Router 7        |
| Zod 3             | React Query 5         |
| BullMQ 5          | Zustand 5             |
| jsonwebtoken 9    | Axios 1.7             |
| ioredis 5         | Tailwind CSS 3        |
| ts-node-dev       | Vite 6                |
