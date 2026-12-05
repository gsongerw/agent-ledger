# Agent Ledger — product & engineering spec (v1)

Agent Ledger is a self-hostable internal platform that lets an organization measure the **return on AI agents** against the alternative of **people doing the same work directly in software**. Teams record agent activity, keep an explicit, versioned ROI model, and leadership sees governed roll-ups across teams.

It is an application people work in every week, not a report. Every number must be traceable to records and to the version of the ROI model that produced it.

---

## 1. Users and jobs to be done

| Persona | Role in app | Jobs |
|---|---|---|
| AI program lead / AMF analyst | Org admin | Set org-wide defaults (labour rates, token prices), approve ROI models, compare teams, export for finance |
| Team lead (e.g. HR Service Delivery) | Workspace admin | Own their workspace, invite members, maintain their ROI model and datasets |
| Analyst / engineer on a team | Editor | Upload and fix datasets, tune assumptions, build scenarios |
| Exec / finance partner | Viewer | Read the roll-up, drill into a team, trust the numbers (see model version + audit trail) |

## 2. Scope of v1

In scope (priority order):
1. **ROI model configuration** — versioned, per-workspace, inheriting org defaults; scenarios; draft → approved workflow.
2. **Teams & governance** — org → workspaces, roles, membership management, audit log of every mutation, org roll-up across workspaces using each workspace's *approved* model.
3. **Datasets** — upload CSV/JSON of agent runs and direct-human task records, map columns to the standard schema, validate, view/edit/delete rows in a grid, add rows manually.
4. **Analysis** — workspace overview and org roll-up computed live by the ROI engine.

Out of scope for v1 (design for, don't build): streaming OpenTelemetry ingest, warehouse connectors, OIDC/SAML (stub the auth seam), email notifications, multi-org tenancy UI.

## 3. Architecture

Monorepo using **pnpm workspaces**:

```
agent-ledger/
  packages/engine/   # pure TypeScript ROI engine, zero deps, 100% unit tested (Vitest)
  server/            # Node 22 + TypeScript + Fastify + Drizzle ORM + PostgreSQL + Zod
  web/               # React 18 + TypeScript + Vite + React Router + TanStack Query
  e2e/               # Playwright tests
  seed/              # reference.json (public benchmarks) + deterministic sample data generator
  docs/              # SPEC.md, DESIGN.md, API.md (generated or hand-written)
  docker-compose.yml # postgres + server (serves built web)
  Dockerfile
```

- Engine is shared by server (authoritative computation) and web (live "what-if" preview while editing assumptions, before saving).
- Server serves the built SPA in production; in dev, Vite proxies `/api` to the server.
- DB: PostgreSQL 16. Local dev connection: `postgres://ledger:ledger@localhost:5432/ledger`, tests use `ledger_test`. Migrations via drizzle-kit, committed to repo.
- Config via env vars (`DATABASE_URL`, `PORT`, `AUTH_MODE`, `SESSION_SECRET`). Provide `.env.example`.
- Scripts at root: `pnpm dev` (server + web), `pnpm build`, `pnpm test` (engine + server), `pnpm e2e`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm typecheck`, `pnpm lint`.

### Auth seam
`AUTH_MODE=dev` (default locally): login page lists seeded users to "sign in as" (clearly labelled development mode). `AUTH_MODE=header`: trust `X-Forwarded-Email` from an SSO reverse proxy (oauth2-proxy, IAP), auto-provision user as viewer of nothing until an admin adds them. Sessions are signed HTTP-only cookies. All authorization happens server-side; the UI only hides what the server would reject.

## 4. Domain model

```
Organization(id, name, created_at)                       -- one per deployment
User(id, email unique, name, org_role: 'admin'|'member', created_at)
Workspace(id, org_id, name, slug unique, description, business_unit, archived_at)
Membership(workspace_id, user_id, role: 'viewer'|'editor'|'admin')   -- org admins act as admin everywhere

OrgDefaults(id, version, labour_rates jsonb, token_prices jsonb, updated_by, updated_at)
  labour_rates: [{key:'default'|<task_category>, label, loaded_hourly_usd}]
  token_prices: [{model, input, output, cached_input}]   -- USD per 1M tokens

RoiModel(id, workspace_id, name)                          -- one "primary" per workspace in v1
RoiModelVersion(id, model_id, version int, status: 'draft'|'approved'|'superseded',
                params jsonb, notes, created_by, created_at, approved_by, approved_at)
Scenario(id, model_id, name, overrides jsonb, created_by, created_at)   -- partial params

Dataset(id, workspace_id, name, kind: 'agent_runs'|'direct_tasks', description,
        source_note, column_mapping jsonb, created_by, created_at, updated_at, archived_at)
Record(id, dataset_id, occurred_at, task_category, task_ref, actor, model,
       tokens_in, tokens_out, tokens_cached, duration_minutes, outcome: 'success'|'partial'|'failed',
       human_baseline_minutes, review_minutes, extra jsonb)

AuditEvent(id, at, actor_user_id, workspace_id nullable, entity_type, entity_id,
           action, summary text, diff jsonb)     -- append only, never updated/deleted
```

### Standard record schema (what uploads map onto)
| field | agent_runs | direct_tasks | meaning |
|---|---|---|---|
| occurred_at | req | req | timestamp of the task |
| task_category | req | req | e.g. "Ticket triage", "Invoice matching" |
| task_ref | opt | opt | external id |
| actor | opt (agent name) | opt (person/team) | |
| model | req | — | model id, matched to token price table |
| tokens_in / tokens_out / tokens_cached | req / req / opt | — | |
| duration_minutes | opt | req | wall time (agent) / hands-on time (human) |
| outcome | req | opt (default success) | success, partial, failed |
| human_baseline_minutes | opt | — | how long the same task takes a person; falls back to the model's category baseline |
| review_minutes | opt | — | human oversight spent on this run; falls back to model param |

## 5. ROI engine (packages/engine)

Pure functions, fully typed, documented with the formulas below, and unit tested with hand-checked fixtures.

### Params (RoiParams)
```
currency: 'USD'
labour_rates: { default: number, [task_category]: number }   // loaded $/hour
token_prices: { [model]: {input, output, cached_input} }      // $/1M tokens
category_baselines: { [task_category]: minutes }              // human-only minutes per task when record lacks it
default_review_minutes: number           // human oversight per agent run (default 2)
partial_credit: number                   // 0..1 value credited for 'partial' outcomes (default 0.5)
failure_rework_minutes: number           // extra human minutes when an agent run fails (default 5)
platform_cost_monthly: number            // fixed licences/infra allocated to this workspace (default 0)
adoption_multiplier: number              // scenario lever: scales volume for projections (default 1)
```

### Per agent run
```
baseline_min   = record.human_baseline_minutes ?? category_baselines[cat] ?? null  (null => run excluded from value, flagged)
rate           = labour_rates[cat] ?? labour_rates.default
credit         = success:1 | partial:partial_credit | failed:0
value_usd      = credit * baseline_min/60 * rate
token_cost     = (tokens_in - cached)*p.input + cached*p.cached_input + tokens_out*p.output, all /1e6
               (unknown model => token_cost from org default "unknown" price if present else flagged)
review_cost    = (record.review_minutes ?? default_review_minutes)/60 * rate
rework_cost    = failed ? failure_rework_minutes/60 * rate : 0
cost_usd       = token_cost + review_cost + rework_cost
net_usd        = value_usd - cost_usd
hours_saved    = credit*baseline_min/60 - (review + rework minutes)/60
```

### Per direct task (human doing it directly in software)
```
labour_cost    = duration_minutes/60 * rate
```
Used for the **agent vs direct comparison**: for each task_category present in both, compare median cost per successful task (agent cost_usd / success) vs (direct labour_cost), and median minutes of human time per task (agent review+rework vs direct duration).

### Aggregates (per workspace, per category, per model, per month)
`runs, success_rate, value_usd, cost_usd (split token/review/rework), net_usd, roi_ratio = value/cost, hours_saved, cost_per_successful_task, payback` and `platform_cost_monthly` allocated per month in the period (subtracted from net, added to cost). Every aggregate returns `excluded_count` and `warnings[]` (unknown models, missing baselines) so the UI can surface data quality.

`computeScenario(base, overrides)` merges params; `compareScenarios` returns deltas.

## 6. API (REST, JSON, `/api/v1`)

All mutations: Zod-validated, authorization-checked, write an AuditEvent in the same transaction. Errors: `{error:{code,message,details?}}` with correct HTTP status. List endpoints paginate (`?cursor&limit`).

```
POST   /auth/dev-login {userId}      GET /auth/me      POST /auth/logout     GET /auth/dev-users
GET    /org                          PATCH /org (admin)
GET    /org/defaults                 PUT /org/defaults (admin)                         -> new version
GET    /org/rollup?from&to           (members see workspaces they belong to; admins see all)
GET    /users (admin)                POST /users (admin)   PATCH /users/:id (admin)

GET    /workspaces                   POST /workspaces (org admin)
GET    /workspaces/:id               PATCH /workspaces/:id (ws admin)   POST /workspaces/:id/archive
GET    /workspaces/:id/members       POST /workspaces/:id/members  PATCH/DELETE /workspaces/:id/members/:userId (ws admin)

GET    /workspaces/:id/model                         -> model + versions + scenarios
POST   /workspaces/:id/model/versions {params,notes} (editor) -> draft
PATCH  /model-versions/:vid (editor, draft only)
POST   /model-versions/:vid/approve (ws admin or org admin; not the author unless org admin)  -> supersedes previous approved
GET    /model-versions/:vid/diff?against=:vid2
POST   /workspaces/:id/model/scenarios   PATCH/DELETE /scenarios/:sid

GET    /workspaces/:id/datasets      POST /workspaces/:id/datasets (editor)
GET    /datasets/:id                 PATCH /datasets/:id   DELETE /datasets/:id (archive)
POST   /datasets/:id/upload/preview  (multipart CSV/JSON) -> detected columns, suggested mapping, first 20 rows, validation errors
POST   /datasets/:id/upload/commit   {mapping, mode:'append'|'replace'} -> inserted count, rejected rows with reasons
GET    /datasets/:id/records?cursor&limit&sort&filter
POST   /datasets/:id/records         PATCH /records/:rid   DELETE /records/:rid   POST /datasets/:id/records/bulk-delete
GET    /datasets/:id/export.csv

GET    /workspaces/:id/analysis?from&to&modelVersion=approved|draft|:vid&scenario=:sid
GET    /audit?workspaceId&actor&entityType&from&to&cursor   (ws admins: their workspaces; org admins: all)
GET    /reference                    -> seed/reference.json (public benchmarks)
GET    /healthz
```

Authorization matrix: viewer = read; editor = + datasets, records, draft model versions, scenarios; ws admin = + members, approve, workspace settings; org admin = everything + org defaults + users + create workspaces.

## 7. Web app — information architecture

Persistent left sidebar (collapsible to icons, < 1024px becomes a drawer):
- Org switcher-style header with product name "Agent Ledger"
- **Overview** (org roll-up)
- **Workspaces** list, then nested for the current workspace: *Analysis · Datasets · ROI model · Members · Activity*
- **Benchmarks** (public reference data, read-only)
- **Admin** (org admins): *Org defaults · Users · Audit log*
- Footer: current user, role badge, sign out; "Development mode" badge when AUTH_MODE=dev

Top bar per page: breadcrumb, page title, primary action on the right, period picker (Last 30/90 days, QTD, YTD, custom) where relevant, and a model selector showing which model version produced the numbers ("Approved v3 · Base" / "Draft v4" / scenario).

### Pages
1. **Org overview (roll-up)** — KPI strip (net value, ROI ratio, hours saved, agent runs, success rate) each with change vs previous period; table of workspaces (sortable; columns: workspace, BU, runs, success, value, cost, net, ROI, hours saved, model version + status, data freshness, warnings) — rows clickable; small multiples or a bar chart of net value by workspace; agent vs direct cost-per-task comparison across categories. Workspaces with no approved model show "No approved model" rather than numbers.
2. **Workspace analysis** — same KPI strip; monthly net value trend (value vs cost stacked/lines); breakdown tables by task category and by model; agent vs direct comparison per category (cost per successful task, human minutes per task, with clear winner indicator); data-quality panel listing warnings with links to fix (e.g. "214 runs use model `gpt-4.1-mini` which has no price → Add price"). Switching model version/scenario recomputes instantly.
3. **Datasets list** — table: name, kind, records, date range, last updated, owner; "New dataset" primary action.
4. **Dataset detail** — header with metadata (editable inline), tabs: *Records* (virtualised editable grid: inline cell editing with validation, add row, multi-select delete, sort, filter by category/outcome/model, search), *Upload* (stepper: choose file → map columns with auto-suggested mapping and per-column type check → preview with row-level errors → commit append/replace), *Settings* (rename, description, archive). Export CSV.
5. **ROI model** — left: version history list (status chips, author, date, approval). Main: parameter editor in grouped sections (Labour rates, Token prices, Category baselines, Oversight & quality, Fixed costs) using editable tables and number inputs with units; values inherited from org defaults are shown as such with "override" affordance. Right rail: **live impact preview** — recomputes net value/ROI with the engine as you type, showing delta vs approved version. Actions: Save draft, Submit/Approve (if permitted), Diff vs approved (side-by-side changed params). Scenarios tab: create named scenarios as overrides (e.g. "Conservative: rates −15%, partial credit 0.3"), compare up to 3 side-by-side.
6. **Members** — table with role select (admins), add member by email, remove; explains role permissions.
7. **Activity / Audit log** — filterable timeline (actor, entity type, date range); each event expandable to show the JSON diff rendered as before/after.
8. **Org defaults** (admin) — labour rate table + token price table, versioned, with audit.
9. **Users** (admin) — list, add, set org role.
10. **Benchmarks** — public reference data from seed/reference.json, presented as context for setting assumptions (speed-up and automation by channel, by occupation; agent session cost by workload; agent success by human task length), each with source citation. Include "Use as category baseline" helper that pre-fills a model draft baseline for a category.

Empty states everywhere explain the next action (e.g., new workspace: "Create a dataset → map your agent logs → approve an ROI model"). Loading = skeletons sized to content. Errors inline with retry. Every destructive action confirms with a dialog naming the object. Toasts confirm saves with an "Undo" where feasible (record delete).

## 8. Seed data
`pnpm db:seed` (idempotent; `--reset` wipes) creates:
- Org "Example Corp" (generic; no real-company branding), org defaults from reference.json token prices and labour rates (default $85/h loaded; categories may override).
- Users: Avery Chen (org admin), Jordan Patel (ws admin HR), Sam Rivera (editor Finance), Morgan Lee (viewer, exec), Riley Brooks (ws admin Engineering).
- Workspaces: **HR Service Delivery**, **Finance Operations**, **Engineering Productivity**, **Customer Support** (last one deliberately has only a draft model to exercise the "No approved model" state).
- Per workspace: one `agent_runs` dataset (~1,500–4,000 records over the last 9 months, deterministic PRNG with fixed seed) and one `direct_tasks` dataset (~400–1,000 records) with categories relevant to the team (e.g. HR: "Policy question", "Onboarding paperwork", "Benefits change"; Finance: "Invoice matching", "Expense audit", "Vendor onboarding"; Eng: "Code review", "Bug fix", "Test authoring"; Support: "Ticket triage", "Refund request", "Order status"). Distributions anchored to reference.json (token counts and cost per session from workloads; success by task length; speed-ups by occupation). Include realistic messiness: a model with no price, some runs without baseline, a growth trend in volume.
- ROI model versions per workspace: v1 approved (older), v2 approved (current), v3 draft with changes; 2 scenarios each.
- Audit events for all of the above so the activity log is populated.
- Dataset descriptions say "Sample data generated for demonstration" so nobody mistakes it for real.

## 9. Non-functional
- Typecheck clean (`tsc --noEmit` strict) in all packages; ESLint clean.
- Analysis endpoint for a workspace with 5k records responds < 300 ms locally (aggregate in SQL or efficiently in memory; cache by (workspace, model version, scenario, period) invalidated on writes).
- Accessibility: keyboard navigable (grid, dialogs, menus), visible focus, labelled inputs, charts have text alternatives/tables, WCAG AA contrast.
- Responsive down to 390px wide (sidebar becomes drawer; tables scroll horizontally with sticky first column).
- Security: parameterised queries only, CSRF protection for cookie auth (SameSite=Lax + double-submit token or Origin check), upload size limit 20 MB, CSV parsing streamed, no `dangerouslySetInnerHTML`.
- Docs: README with 5-minute quickstart (docker compose up / local dev), architecture diagram (text/mermaid), how to connect SSO via header mode, how to add a dataset, how ROI is computed (link to engine docs).

## 10. Acceptance criteria (validator checks these)
A1. `pnpm install && pnpm typecheck && pnpm lint && pnpm test` pass from a clean clone; engine coverage ≥ 90% lines.
A2. `pnpm db:migrate && pnpm db:seed` then `pnpm dev` serves the app; `GET /api/v1/healthz` = 200.
A3. `docker compose up --build` brings up a working app (validator may skip if docker daemon unavailable; must at least `docker compose config` cleanly).
A4. Dev login as each seeded persona works; viewer cannot see edit controls AND server returns 403 on edit calls (verified via API).
A5. Org overview shows all 4 workspaces with numbers that equal the sum of each workspace's analysis for the same period (verify via API); Customer Support shows "No approved model".
A6. Workspace analysis: switching model selector between Approved and Draft changes numbers; scenario selection changes numbers; values match engine computed independently in a test.
A7. Datasets: create new dataset, upload a CSV with non-standard headers, map columns, see row-level validation errors for bad rows, commit; records appear in grid; edit a cell (persisted after reload); add a row; delete a row; export CSV round-trips.
A8. ROI model: edit a labour rate in a draft → live preview delta updates before saving; save draft; diff vs approved shows the change; approve as ws admin (author can't self-approve unless org admin); previous approved becomes superseded; analysis now reflects it.
A9. Members: ws admin adds a user as editor, changes role, removes; non-admin cannot.
A10. Every mutation in A7–A9 appears in Activity with actor, summary and diff.
A11. Benchmarks page renders all four reference sections with source links.
A12. No console errors on any page; no failed network requests other than intentional 403 tests.
A13. Layout holds at 1440×900, 1024×768 and 390×844 with no horizontal page overflow and no overlapping text (screenshots of every page at each size saved to `e2e/screenshots/`).
A14. Playwright e2e suite covering A4–A11 passes headless.
