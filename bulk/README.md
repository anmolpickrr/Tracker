# Bulk deliveries

Lives at `/Tracker/bulk/`. It's a separate app inside the Tracker repo and shares no code, data or deployments with the main dashboard. It plans and tracks monthly, quarterly or yearly bulk orders for each brand. Clients sign in and review only their own brands.

## Files
| File | What it holds |
|---|---|
| `domain.js` | Stages, groups, who can do what, the event reducer, plan generation and parsing of plans pasted from Sheets. This is the single source of truth. |
| `store.js` | The data layer: **demo** (IndexedDB on the device) or **live** (Supabase), both behind the same interface. |
| `app.js`, `bulk.css` | The single-view UI: calendar, board, table, the side panel for a day or a delivery, brand setup and the activity feed. |
| `db/schema.sql` | Supabase tables, read-only row-level security and the functions all writes go through. It mirrors `domain.js`. |
| `config.js` | The Supabase URL and **anon** key only. Keep the `PASTE_` placeholders to stay in demo mode. |

## How the numbers stay correct
Every action adds an event to a log that is never edited. A delivery's stage, its revision counts and its first-shared, approved and final dates are all **derived** from that log, by `BD.reduce` in the page and `bulk_step`/`bulk_fold` in the database. Nobody types them in. Undo deletes the event and rebuilds the delivery from what's left. The calendar, KPIs, exports and history all read from the same records.

## Going live (free Supabase plan, about 10 minutes)
1. Create a project at supabase.com (free plan).
2. Open **SQL editor**, paste in all of `db/schema.sql` and run it.
3. Add yourself as admin. Edit the last line of the schema and run:
   `insert into bulk_people (id, email, name, role) values ('u-head', '<your email>', 'Creative Head', 'admin');`
   Add teammates (`role 'team'`) and client reviewers (`role 'client'`) the same way. Then tick them per brand under **Brand setup** to choose who works on or reviews each brand.
4. Under **Authentication → URL configuration**, set the Site URL to `https://anmolpickrr.github.io/Tracker/bulk/`.
5. Paste the project URL and the **anon public** key into `bulk/config.js`. Never use the service_role key.

People sign in with a one-time email link and need no password. Anyone not in `bulk_people` sees "doesn't have access".

## Release
Bump `?v=` in `bulk/index.html`. Before you commit, run the secrets check from the main README.
