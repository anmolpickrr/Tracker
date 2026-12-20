# Bulk deliveries

A separate view of Tracker for brands with monthly, quarterly or yearly bulk orders.
It reads and writes the **same requests** as Tracker, so counts and updates stay in sync. Nothing is copied.

- **Live (synced):** open your Tracker web app link with `?page=bulk` added.
  https://anmolpickrr.github.io/Tracker/bulk/ forwards you there.
- **Demo:** https://anmolpickrr.github.io/Tracker/bulk/?demo uses fictional data saved only in your browser. Use *View as* to switch between lead, team member and client.

## How it works
- **Bulk projects** live in a "Bulk projects" tab in the dashboard's own sheet (not the request sheets). Each has a project ID such as `SRAID-Novamobile01`, plus a brand, a period and a plan. SRA IDs are unchanged.
- **Requests** are Tracker's own rows. A request belongs to a project when the brand matches and its ETA (or request date) falls within the period.
- **Create requests** adds rows that are planned but missing to the newest External sheet tab. It uses existing columns only, so they appear in Tracker straight away.
- **Status changes, links and ETAs** go through Tracker's `updateTask`, with the same permissions and audit.
- **Revision history** is read from the Audit tab, so edits made directly in the sheet are not counted.

## Server additions (`apps-script/Code.gs`)
Additions only:
- the `?page=bulk` route;
- `bulk*` actions, listed in `NEEDS`.

Tracker's own actions are untouched. The second deployment needs the file pasted again by hand.
