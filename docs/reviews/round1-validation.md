# Round 1: validation (validator agent)

Validated commit 5a56b44, built from a clean clone with its own databases.

**Verdict:** 9 pass, 4 partial (A8, A9, A12, A13), 0 fail. A3 was checked statically only: no Docker daemon was available, but the deploy layout and the CMD steps were run for real.

| # | Result | Notes |
|---|---|---|
| A1 | PASS | 48 engine tests and 65 server tests pass. Coverage: 100% lines, 97.8% branches. |
| A2 | PASS | Seed, build, start and dev all work. |
| A3 | PASS (static) | `pnpm deploy` layout and CMD steps ran against an empty database. |
| A4 | PASS | 26 viewer edit calls return 403. Requests with no session return 401. 12 admin-only calls made as an editor return 403. |
| A5 | PASS | The rollup equals the sum of the workspaces to the cent, across 5 periods. |
| A6 | PASS | An independent Python recomputation from raw SQL matches every workspace, model and scenario. |
| A7 | PASS | The messy CSV, mapping, errors, commit, edit, add, delete and export round-trip all work. |
| A8 | PARTIAL | See defects 1 and 2. |
| A9 | PARTIAL | See defect 4. |
| A10 | PASS | 17 mutation paths each write one audit event. A database trigger keeps the audit table append-only. |
| A11 | PASS | |
| A12 | PARTIAL | See defect 5. |
| A13 | PARTIAL | See defect 6. |
| A14 | PASS | 23/23 e2e tests pass. |

## Defects

**1. MAJOR: the four-eyes rule can be bypassed.**
- A workspace admin can PATCH someone else's draft and then approve it.
- Cause: approval only checks `createdBy` (`server/src/routes/model.ts:226`).
- Fix: record every editor of the draft (or at least the last editor) and stop anyone who changed the content from approving it.

**2. MAJOR: race between PATCH and approve.**
- The draft-status check sits outside the transaction (`model.ts:194`), and the UPDATE has no `AND status='draft'` (`model.ts:198`).
- Running PATCH and approve concurrently corrupted an already approved version in 2 of 15 runs.
- Fix:
  - use a `WHERE status='draft'` guard or `SELECT … FOR UPDATE`, check the number of rows affected, and return 409 when it is zero;
  - approve has the same check-outside-transaction pattern, so a concurrent double approve can leave two approved versions. Fix it the same way (lock the model row);
  - add a concurrency test.

**3. MAJOR (security): CSV export is open to formula injection** (`datasets.ts:433`).
- Fix: prefix any cell starting with `= + - @`, a tab or a carriage return with `'`.
- On import, strip that leading `'` when the rest of the cell starts with one of those characters, so the export still round-trips.
- Apply the same fix to every CSV export, including the overview and audit exports.

**4. MAJOR: the last workspace admin can demote themselves through PATCH.**
- The guard exists only on DELETE (`workspaces.ts:346`), not on PATCH (`workspaces.ts:301`).
- Add an API test.

**5. MAJOR (A12): the Activity page fires a 403 request and a console error for non-admins.**
- The sidebar shows Activity to everyone (`AppShell.tsx:216`). `/admin/audit` does the same for non-org-admins.
- Fix: decide from the session's memberships before fetching. Also see the governance decision below.

**6. MINOR (A13): text is clipped at 390px.**
- The upload stepper shows "3 R".
- On the org defaults page, the inputs are only a few characters wide and the delete buttons sit off-screen.

**7. MINOR: 500 errors on bad query params.**
- These all return 500: `/audit?from=2026-13-45`, an oversized `cursor`, and a NUL byte in a records filter.
- `analysis?from=2026-02-30` is accepted.
- Fix: validate real calendar dates and bounds, and return 400 (`audit.ts:55,57`; `services/analysis.ts` periodQuery).

**8. MINOR: validation runs before authorization.**
- A viewer gets 400 instead of 403 on invalid bodies (POST model versions, scenarios, datasets and members; PATCH workspace).
- Fix: authorize first.

**9. MINOR: the comma decimal "1,5" becomes 15** (`services/records.ts:201`).
- Fix: reject ambiguous commas, and treat a comma as a thousands separator only when it is in the form `\d{1,3}(,\d{3})+`.

**10. MINOR: export drops the `extra` columns, and the export filename strips non-ASCII characters.**
- Fix: include the extra keys as columns, and use RFC 5987 `filename*` for the filename.

**11. MINOR: viewers see record checkboxes and a "Use as category baseline" button they cannot use.**

**12. MINOR: on the Overview, the freshness and warnings columns are off-screen at 1440px.**

**13. MINOR: workspace names written only in non-Latin scripts are rejected**, because `slugify` drops non-ASCII. For example, "Ωmega" becomes "mega".
- Fix: fall back to a transliterated slug or a short id.

**14. MINOR: the seed creates records and audit events timestamped after the seed run.**
- Fix: clamp them to "now".

**15. MINOR: the analysis header shows all-time counts next to KPIs for the selected period.**

**16. MINOR: grammar.** "1 runs use model…" should pluralize correctly.

## Security
- **Logout:** it does not revoke the session, so a replayed cookie still works.
  - Fix: store a server-side session id, or add a per-user session version that logout bumps, and enforce an expiry from `issued`.
- **Header auth mode:** the email is not validated and a multi-value header is accepted. Any request auto-provisions a user (`session.ts:48`).
  - Fix: take the first value, validate it as an email, and optionally require the email domain to be in `ALLOWED_EMAIL_DOMAINS`.
- **CSRF:** a missing Origin is allowed, and `X-Forwarded-Host` overrides Host (`app.ts:50-51`).
  - Fix: on unsafe methods, require Origin or `Sec-Fetch-Site: same-origin|none`, and honor `X-Forwarded-Host` only when `TRUST_PROXY=true`.
- **Compose:** the default `SESSION_SECRET` combined with `AUTH_MODE=dev` passes the production guard.
  - Fix: refuse to start in production with a known default secret, or with dev auth, unless `ALLOW_DEV_AUTH_IN_PRODUCTION=true` is set explicitly. Have compose set that flag, and add a loud log line and a UI banner ("Demo sign-in enabled").
- **Already sound:** XSS (all payloads rendered as text), SQL injection, upload size limits, and replay of upload commits.
