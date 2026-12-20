/* Bulk deliveries — live connection. Leave as PASTE_ to run in demo mode.
   The anon key is public by design; access is enforced by row-level security in db/schema.sql.
   Never put the service_role key here. */
window.BULK_CONFIG = { url: 'PASTE_SUPABASE_URL', anonKey: 'PASTE_SUPABASE_ANON_KEY' };
