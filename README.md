# Agent Ledger

Agent Ledger is a small demo app that answers one question: **are AI agents worth it?** It compares agent runs with people doing the same work directly in software, and answers five questions per team:

1. **ROI**: what do agents return after token, review and rework costs?
2. **Usage**: how much are agents used, and is it growing?
3. **Reliability**: how often do agent runs succeed?
4. **Usefulness vs direct**: per task category, is the agent better than doing the task directly?
5. **Benchmarks**: what do public datasets say about agents versus direct work?

The data is a fictional org, **Example Corp**, with four workspaces (Customer Support, Engineering Productivity, Finance Operations, HR Service Delivery). Every seeded dataset is labelled as sample data, and the Activity log is a labelled sample log.

There is no sign-in: you are automatically signed in as **Avery Chen (Admin)**. Run it locally; do not expose it to a network you don't trust. The server and the dev server listen on localhost only, and the server answers only to known host names.

For a guided walkthrough, follow the [two-minute demo script](docs/DEMO.md).

## Quickstart

### Option A: Docker Compose

```bash
docker compose up --build
```

Open http://localhost:3000. The `app` container applies the migrations, seeds Example Corp if the database is empty, and serves the API and the built web app on port 3000 (published on localhost only). Postgres 16 runs in the `db` service and keeps its data in the `pgdata` volume.

### Option B: Local development

Prerequisites: Node 22+, pnpm 10 (`corepack enable`) and PostgreSQL 16 with a `ledger` role.

```bash
cp .env.example .env            # defaults point at postgres://ledger:ledger@localhost:5432/ledger
pnpm install
pnpm db:migrate
pnpm db:seed                    # idempotent; `pnpm db:seed --reset` wipes and reseeds
pnpm dev                        # API on :3000, web on :5173 (Vite proxies /api to :3000)
```

Open http://localhost:5173. The health check is `GET http://localhost:3000/api/v1/healthz`. For a production-style run without Docker, use `pnpm build && pnpm start`, which serves everything on :3000.

## What's in the app

| Page | What it shows |
|---|---|
| Overview | A one-sentence answer, six KPIs (net value, ROI, hours saved, agent runs, success rate, runs in Useful categories), a team table with category verdicts and a "saving per successful task" chart coloured by verdict. |
| Workspace | The four questions for one team, each with a generated one-sentence answer, the verdict table and the savings chart. |
| ROI assumptions | One editable set of assumptions per workspace (baselines, review/rework minutes, partial credit, platform cost, labour rates, token prices), inheriting org defaults, with a live preview. Save applies immediately. |
| Datasets / Add dataset | Every dataset, and a guided flow: name, workspace and kind → upload a CSV (or start from the template) → map columns → review errors and warnings → import. |
| Dataset | Records grid with inline editing, add, delete with undo, issue filters and CSV export. |
| Benchmarks | Anthropic Economic Index, METR task length and Exgentic agent traces, each with its source link. |
| Activity | The sample log, plus the changes you make in this session (kept in memory). |

### Usefulness verdicts

For each task category the agent's cost per successful task is compared with doing the task directly:

- **Useful**: the agent is cheaper per success and its success rate is at most 5 points below direct.
- **Marginal**: cheaper, but more than 5 points less successful, or it saves less than 20% of the cost.
- **Not useful**: the agent costs the same or more per success.
- **Not enough data**: fewer than 30 tasks on either side, or most agent runs have no human baseline.

Cost per success is the total cost divided by the successful tasks, on both sides: for agents, token, review and rework cost. It is the same figure everywhere in the app. **Runs in Useful categories** is the share of agent runs that fall in Useful categories.

## How ROI is computed

A workspace's ROI assumptions supply labour rates, token prices, category baselines, review and rework minutes, the value of a partial result and platform cost. Anything it doesn't set is inherited from the org defaults. For each agent run:

- **value** is the outcome credit × human baseline minutes × the loaded hourly rate;
- **cost** is token cost + human review time + rework time on failures;
- **net** is value − cost, and **ROI** is value ÷ cost.

Platform cost is allocated per month of the selected period. Runs without a baseline, and models without a price, are flagged rather than silently guessed. The formulas are in [packages/engine/README.md](packages/engine/README.md), and the spec is in [docs/SPEC.md](docs/SPEC.md).

## Adding a dataset

Select **Add dataset** (top of the sidebar). Headers don't need to match the standard names: the mapping step proposes a column for every field. Unmapped columns are kept as extra data. Rows that fail validation are listed with the reason; warnings (unpriced models, categories without a baseline) link to the ROI assumptions.

- `agent_runs`: `occurred_at`, `task_category`, `model`, `tokens_in`, `tokens_out` and `outcome` (`success`, `partial` or `failed`) are required; `task_ref`, `actor`, `tokens_cached`, `duration_minutes`, `human_baseline_minutes` and `review_minutes` are optional.
- `direct_tasks`: `occurred_at`, `task_category` and `duration_minutes` are required.

CSV exports neutralize spreadsheet formulas and imports undo that, so exports round-trip.

## Architecture

| Path | What lives there |
|---|---|
| `packages/engine/` | Pure ROI and verdict functions with no dependencies, unit-tested with Vitest. The server uses them for the numbers; the web app uses them for the live preview. |
| `server/` | Fastify API with Drizzle migrations (`server/drizzle/`), Zod validation and CSV upload/export. Integration tests run against `ledger_test`. In production it also serves `web/dist`. |
| `web/` | React 18 + Vite, React Router, TanStack Query, Radix and Recharts. Desktop layout (1280 px and up). |
| `seed/` | `reference.json` (public benchmark data) and the deterministic sample-data generator. |
| `e2e/` | Playwright smoke suite and the screenshot script. |
| `docs/` | `SPEC.md` (product spec) and `DESIGN.md` (design system). |

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://ledger:ledger@localhost:5432/ledger` | Postgres connection |
| `PORT` | `3000` | API (and production web) port |
| `HOST` | `127.0.0.1` | Listen address (the Docker image sets `0.0.0.0`) |
| `ALLOWED_HOSTS` | empty | Extra host names the server answers to, comma-separated (`localhost`, `127.0.0.1` and `[::1]` are always allowed). Requests for any other host get 421, which blocks DNS rebinding. |
| `SEED_ANCHOR_DATE` | today (UTC) | Last day of generated sample activity |

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | API (tsx watch, :3000) and web (Vite, :5173) |
| `pnpm build` / `pnpm start` | Builds web and the server / serves both on :3000 |
| `pnpm typecheck` / `pnpm lint` | TypeScript in every package / ESLint |
| `pnpm test` | Engine unit tests, then server integration tests (needs `ledger_test`; `TEST_DATABASE_URL` overrides it) |
| `pnpm test:coverage` | Engine tests with V8 coverage |
| `pnpm db:migrate` / `pnpm db:seed [--reset]` | Applies migrations / seeds sample data |
| `pnpm --filter @agent-ledger/seed verdicts` | Prints the usefulness verdict per workspace and category |
| `pnpm --filter @agent-ledger/seed demo-csv` | Regenerates `demo-screens/demo-import.csv` with recent dates (see [docs/DEMO.md](docs/DEMO.md)) |
| `pnpm e2e` | Playwright smoke suite (pages, numbers, Add dataset, assumptions, benchmarks) |
| `pnpm screenshots` | Every page at 1440×900 and 1280×800, saved to `e2e/screenshots/` |

`pnpm e2e` and `pnpm screenshots` build the web app, reset a separate `ledger_e2e` database and start a server on :3100. Set `E2E_BASE_URL` to point them at an already running app instead (the smoke suite changes data), and `CHROMIUM_PATH` to use a specific Chromium build.

## Known limitations

- CSV upload previews and session activity are kept in server memory; run a single server instance.
- Org defaults can be changed through the API (`PUT /api/v1/org-defaults`) but have no editor in the UI.
