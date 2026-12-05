# Agent Ledger

Agent Ledger is a self-hostable platform for measuring the ROI of AI agents. It compares agent runs with people doing the same work directly in software. Each team keeps its own datasets, its own versioned ROI model with draft/approve governance, and a full audit trail.

The seed data is a fictional org, **Example Corp**. Every seeded dataset is labelled as sample data.

## 5-minute quickstart

### Option A: Docker Compose

```bash
docker compose up --build
```

Open http://localhost:3000. The `app` container:

1. applies the migrations;
2. seeds Example Corp if the database is empty;
3. serves the API and the built web app on port 3000.

Postgres 16 runs in the `db` service and keeps its data in the `pgdata` volume.

The compose file runs a production build in **demo mode**: it sets `ALLOW_DEV_AUTH_IN_PRODUCTION=true` so the persona picker works, and every page shows a "Demo sign-in enabled" banner. Before you share the instance with anyone, set `AUTH_MODE=header`, a long random `SESSION_SECRET` and `ALLOW_DEV_AUTH_IN_PRODUCTION=false` (in your shell or in an `.env` file).

### Option B: Local development

Prerequisites: Node 22+, pnpm 10 (`corepack enable`) and PostgreSQL 16 with a `ledger` role.

```bash
cp .env.example .env            # defaults point at postgres://ledger:ledger@localhost:5432/ledger
pnpm install
pnpm db:migrate
pnpm db:seed                    # idempotent; `pnpm db:seed --reset` wipes and reseeds
pnpm dev                        # API on :3000, web on :5173 (Vite proxies /api to :3000)
```

Open http://localhost:5173. The health check is `GET http://localhost:3000/api/v1/healthz`.

For a production-style run without Docker, use `pnpm build && pnpm start`. This serves everything on :3000.

### Signing in

In `AUTH_MODE=dev`, `/login` is a persona picker that is clearly labelled as development mode.

| Persona | Role |
|---|---|
| Avery Chen | Org admin: every workspace, users, org defaults, audit log |
| Jordan Patel | Admin of HR Service Delivery, editor in Customer Support |
| Sam Rivera | Editor in Finance Operations |
| Morgan Lee | Viewer everywhere (exec) |
| Riley Brooks | Admin of Engineering Productivity |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    W[web: React 18 + Vite<br/>React Router, TanStack Query, Radix]
  end
  E[(packages/engine<br/>pure TS ROI engine)]
  subgraph Server["server: Fastify + Zod"]
    A[auth: dev / header] --> R[REST /api/v1<br/>RBAC per workspace]
    R --> AU[transactional audit log]
  end
  DB[(PostgreSQL 16<br/>Drizzle migrations)]
  S[seed: reference.json +<br/>deterministic generator]

  W -- "/api/v1 (cookie session)" --> A
  W -. "live what-if preview" .-> E
  R -- "authoritative analysis" --> E
  R --> DB
  AU --> DB
  S --> DB
```

| Path | What lives there |
|---|---|
| `packages/engine/` | Pure ROI functions with no dependencies, unit-tested with Vitest. The server uses them for authoritative numbers; the web app uses them for the live preview while you edit a draft model. See [packages/engine/README.md](packages/engine/README.md). |
| `server/` | Fastify API: Drizzle schema and committed migrations (`server/drizzle/`), Zod validation, RBAC, an audit event written in the same transaction as every mutation, CSV upload/export. Integration tests run against `ledger_test`. In production it also serves `web/dist` with an SPA fallback. |
| `web/` | The 10 pages: overview, analysis, datasets, dataset detail, ROI model, members, activity, benchmarks, plus the admin pages for users, org defaults and the audit log. |
| `seed/` | `reference.json` (public benchmark data) and the deterministic sample-data generator. |
| `e2e/` | Playwright suite (A4–A11) and the screenshot script. |
| `docs/` | `SPEC.md` (product and API contract) and `DESIGN.md` (design system). |

### Configuration

All configuration is through environment variables; see [.env.example](.env.example).

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://ledger:ledger@localhost:5432/ledger` | Postgres connection |
| `PORT` | `3000` | API (and production web) port |
| `AUTH_MODE` | `dev` | `dev` persona picker, or `header` for SSO |
| `AUTH_HEADER` | `x-forwarded-email` | Header carrying the signed-in email in header mode |
| `SESSION_SECRET` | dev-only value | Signs session cookies. In production the server refuses to start with a default or short (< 16 chars) secret. |
| `SESSION_MAX_AGE_HOURS` | `168` | Server-side session lifetime; logout revokes the session immediately |
| `ALLOWED_EMAIL_DOMAINS` | empty (any) | Header mode: comma-separated domains allowed to sign in |
| `TRUST_PROXY` | `false` | Honour `X-Forwarded-Host`/`-Proto`/`-For` (set `true` only behind your proxy) |
| `ALLOW_DEV_AUTH_IN_PRODUCTION` | `false` | Explicit opt-in to dev sign-in or a default secret under `NODE_ENV=production` (demo only; shows a banner) |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |
| `SEED_ANCHOR_DATE` | today (UTC) | Last day of generated sample activity |

## Connecting SSO (header mode)

Agent Ledger does not implement OAuth itself. Put it behind an authenticating reverse proxy, such as oauth2-proxy, Google IAP or Cloudflare Access, that sets the user's email in a header.

```bash
AUTH_MODE=header
AUTH_HEADER=x-forwarded-email   # or whatever your proxy sends, e.g. x-auth-request-email
COOKIE_SECURE=true
SESSION_SECRET=<long random string>
```

On a request that carries the header, the server either finds the user by email or creates one. A new user is a viewer of nothing until a workspace admin adds them on the **Members** page, or an org admin promotes them on **Admin → Users**. The persona picker and `/auth/dev-login` are disabled in this mode.

**Make sure only the proxy can reach the app.** Anyone who can send requests to it directly could set the header themselves. Only the first value of the header is used, it must be a valid email address, and with `ALLOWED_EMAIL_DOMAINS` set it must be in one of those domains.

### Security model

- Sessions live in the database; the cookie only carries a signed session id. Logout revokes it and sessions expire after `SESSION_MAX_AGE_HOURS`.
- Unsafe API requests must come from the app's own origin (`Origin` header or `Sec-Fetch-Site: same-origin`), which blocks cross-site request forgery. Behind a proxy that rewrites the host, set `TRUST_PROXY=true`.
- Model approvals follow a four-eyes rule: nobody who created or edited a draft can approve it, except org admins. Approvals need a note and are serialized with row locks, so two admins cannot approve conflicting versions at once.
- CSV exports neutralize spreadsheet formulas (`=`, `+`, `-`, `@` at the start of a cell get a `'` prefix) and imports undo that, so exports round-trip.

Authorization is always enforced server-side. The UI only hides controls that the server would reject.

## Adding a dataset

1. Open a workspace, go to **Datasets → New dataset**, and choose a kind:
   - `agent_runs`: what the agent did;
   - `direct_tasks`: people doing the same work directly.
2. On the **Upload** tab, drop a CSV. Headers don't need to match the standard names, because the mapping step proposes a column for every field and you can change any of them. Unmapped columns are kept as extra data.
3. Select **Review rows**. Rows that fail validation (bad dates, unknown outcomes, negative numbers, missing required fields) are listed with the reason. Then import the valid rows, either appending to the data or replacing it.
4. Edit cells inline in the **Records** grid, add or delete rows (deletes can be undone from the toast), or use **Export CSV**. An exported file re-imports cleanly.

Standard fields:

- `agent_runs`: `occurred_at`, `task_category`, `model` and `tokens_in`/`tokens_out` are required. `tokens_cached`, `duration_minutes`, `human_baseline_minutes` and `review_minutes` are optional. `outcome` is required and must be `success`, `partial` or `failed`.
- `direct_tasks`: `occurred_at`, `task_category` and `duration_minutes` are required. Everything else is optional.

## How ROI is computed

A workspace's **approved** ROI model version supplies labour rates, token prices, category baselines, review and rework minutes, partial credit, platform cost and an adoption multiplier. Anything the version doesn't set is inherited from the org defaults.

Then, for each agent run:

- **value** is the outcome credit × human baseline minutes × the loaded hourly rate;
- **cost** is token cost + human review time + rework time on failures;
- **net** is value − cost, and **ROI** is value ÷ cost.

Platform cost is allocated per month of the selected period. Runs without a baseline, and models without a price, are flagged rather than silently guessed.

Drafts can be previewed live and diffed against the approved version. A workspace admin approves a draft; an author cannot approve their own draft unless they are an org admin. Scenarios layer what-if overrides on top of a version.

The full formulas are in [packages/engine/README.md](packages/engine/README.md), and the spec is in [docs/SPEC.md §5](docs/SPEC.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | API (tsx watch, :3000) and web (Vite, :5173) |
| `pnpm build` / `pnpm start` | Builds web and the bundled server / serves both on :3000 |
| `pnpm typecheck` / `pnpm lint` | TypeScript in every package / ESLint |
| `pnpm test` | Engine unit tests, then server integration tests (needs `ledger_test`; `TEST_DATABASE_URL` overrides it) |
| `pnpm test:coverage` | Engine tests with V8 coverage |
| `pnpm db:migrate` / `pnpm db:seed [--reset]` | Applies migrations / seeds sample data |
| `pnpm e2e` | Playwright A4–A11 suite (see below) |
| `pnpm screenshots` | Every page at 1440×900, 1024×768 and 390×844, saved to `e2e/screenshots/` |

`pnpm e2e` and `pnpm screenshots` run their own environment: they build the web app, create and reset a separate `ledger_e2e` database, and start a server on :3100.

- Set `E2E_DATABASE_URL` to use a different database.
- Set `E2E_BASE_URL=http://localhost:5173` to point the tests at an already running dev server. Note that the tests mutate data.
- Set `CHROMIUM_PATH` to use a specific Chromium build.

Run the suite headless with `--trace off`, which is the default in the scripts. Spec files run serially in name order, because the activity checks (`a10`) verify the mutations made by `a07`–`a09`.

## Known limitations (v1)

- CSV upload previews are staged in server memory. Run a single server instance, or use sticky sessions.
- A model version reads the **current** org defaults for anything it doesn't override. Publishing new org defaults therefore changes the numbers of versions that inherit them. Every publish is versioned and audited.
- Viewers and editors see a workspace activity feed of model-version and dataset events only; the full log is for workspace admins, and the organization audit log for org admins.
- Approval requests appear in the app (Overview banner, sidebar count); there are no email notifications.
