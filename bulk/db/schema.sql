-- Bulk deliveries — Supabase schema (free tier). Run once in Supabase → SQL editor.
-- All writes go through SECURITY DEFINER functions that check role, brand access and stage,
-- mirroring bulk/domain.js. Tables have read-only row-level security; nothing can be written directly.

create table if not exists bulk_people (
  id text primary key,
  email text unique not null,
  name text not null,
  role text not null check (role in ('admin','team','client')),
  title text default ''
);
create table if not exists bulk_brands (
  id text primary key, name text not null, code text unique not null,
  cadence text not null default 'month' check (cadence in ('month','quarter','year')),
  start date not null default date_trunc('month', now())::date,
  color text default '--t1', auto_final boolean default false,
  langs text[] default '{}', types jsonb default '[]', pattern jsonb default '[]',
  team text[] default '{}', clients text[] default '{}'
);
create table if not exists bulk_items (
  id text primary key, b text not null references bulk_brands(id) on delete cascade,
  date date not null, pd date not null, type text not null, sku text default '', lang text default '',
  who text default '', ow text default '', st text not null default 'planned',
  v int default 0, sv int default 0, rv int default 0, srv int default 0,
  fs timestamptz, fss timestamptz, sa timestamptz, ap timestamptz, fd timestamptz, ls timestamptz,
  link text, sl text, hs text
);
create index if not exists bulk_items_b_date on bulk_items (b, date);
create table if not exists bulk_events (
  id bigserial primary key, item text not null references bulk_items(id) on delete cascade,
  b text not null, at timestamptz not null default now(), by text not null, k text not null, d jsonb not null default '{}'
);
create index if not exists bulk_events_item on bulk_events (item, id);
create index if not exists bulk_events_b on bulk_events (b, id desc);
create table if not exists bulk_seq (b text primary key, n int not null default 0);

-- ---------- identity helpers ----------
create or replace function bulk_uid() returns text language sql stable security definer set search_path = public as
$$ select id from bulk_people where lower(email) = lower(auth.jwt() ->> 'email') $$;
create or replace function bulk_role() returns text language sql stable security definer set search_path = public as
$$ select role from bulk_people where lower(email) = lower(auth.jwt() ->> 'email') $$;
create or replace function bulk_can_brand(p_b text) returns boolean language sql stable security definer set search_path = public as $$
  select case bulk_role()
    when 'admin' then true
    when 'team' then exists (select 1 from bulk_brands where id = p_b and bulk_uid() = any(team))
    when 'client' then exists (select 1 from bulk_brands where id = p_b and bulk_uid() = any(clients))
    else false end $$;
create or replace function bulk_me() returns json language sql stable security definer set search_path = public as
$$ select json_build_object('id', id, 'name', name, 'role', role, 'title', title) from bulk_people where id = bulk_uid() $$;

-- ---------- row-level security: read only, scoped by brand ----------
alter table bulk_people enable row level security;
alter table bulk_brands enable row level security;
alter table bulk_items  enable row level security;
alter table bulk_events enable row level security;
alter table bulk_seq    enable row level security;
drop policy if exists r on bulk_people; create policy r on bulk_people for select using (bulk_uid() is not null);
drop policy if exists r on bulk_brands; create policy r on bulk_brands for select using (bulk_can_brand(id));
drop policy if exists r on bulk_items;  create policy r on bulk_items  for select using (bulk_can_brand(b));
drop policy if exists r on bulk_events; create policy r on bulk_events for select using (
  bulk_can_brand(b) and not (bulk_role() = 'client' and coalesce(d ->> 'internal', 'false') = 'true'));

-- ---------- rules (mirror of BD.ACTIONS and BD.reduce) ----------
create or replace function bulk_allowed(p_role text, p_k text, p_st text) returns boolean language sql immutable as $$
  select case p_k
    when 'start'   then p_role in ('admin','team') and p_st = 'planned'
    when 'share'   then p_role in ('admin','team') and p_st in ('planned','script_wip','script_changes','wip','changes')
    when 'approve' then p_st in ('script_shared','shared')
    when 'changes' then p_st in ('script_shared','shared')
    when 'deliver' then p_role in ('admin','team') and p_st = 'approved'
    when 'hold'    then p_role in ('admin','team') and p_st in ('planned','script_wip','script_shared','script_changes','wip','shared','changes')
    when 'resume'  then p_role in ('admin','team') and p_st = 'hold'
    when 'drop'    then p_role = 'admin' and p_st in ('planned','script_wip','script_changes','wip','changes','hold')
    when 'move'    then p_role in ('admin','team')
    when 'assign'  then p_role in ('admin','team')
    when 'comment' then true
    else false end $$;

create or replace function bulk_step(x bulk_items, k text, d jsonb, t timestamptz, auto_final boolean, scr boolean)
returns bulk_items language plpgsql immutable as $$
begin
  if k = 'start' then
    if x.st = 'planned' then x.st := case when scr and x.sa is null then 'script_wip' else 'wip' end; end if;
  elsif k = 'share' then
    if x.st in ('script_wip','script_changes') or (x.st = 'planned' and scr and x.sa is null) then
      x.st := 'script_shared'; x.sv := x.sv + 1; x.sl := coalesce(nullif(d ->> 'link',''), x.sl); x.fss := coalesce(x.fss, t);
    else
      x.st := 'shared'; x.v := x.v + 1; x.link := coalesce(nullif(d ->> 'link',''), x.link); x.fs := coalesce(x.fs, t);
    end if;
    x.ls := t;
  elsif k = 'approve' then
    if x.st = 'script_shared' then x.st := 'wip'; x.sa := t;
    elsif x.st = 'shared' then x.ap := t; if auto_final then x.st := 'delivered'; x.fd := t; else x.st := 'approved'; end if; end if;
  elsif k = 'changes' then
    if x.st = 'script_shared' then x.st := 'script_changes'; x.srv := x.srv + 1;
    elsif x.st = 'shared' then x.st := 'changes'; x.rv := x.rv + 1; end if;
  elsif k = 'deliver' then
    if x.st = 'approved' then x.st := 'delivered'; x.fd := t; x.link := coalesce(nullif(d ->> 'link',''), x.link); end if;
  elsif k = 'hold' then if x.st <> 'hold' then x.hs := x.st; x.st := 'hold'; end if;
  elsif k = 'resume' then if x.st = 'hold' then x.st := coalesce(x.hs, 'planned'); x.hs := null; end if;
  elsif k = 'drop' then x.st := 'dropped';
  elsif k = 'move' then x.date := coalesce((d ->> 'date')::date, x.date);
  elsif k = 'assign' then x.who := coalesce(d ->> 'who', '');
  end if;
  return x;
end $$;

create or replace function bulk_is_script(p_b text, p_type text) returns boolean language sql stable as
$$ select coalesce((select (t ->> 'script')::boolean from bulk_brands, jsonb_array_elements(types) t where id = p_b and t ->> 'id' = p_type), false) $$;

-- Rebuild an item from its event log (used after undo, so history and numbers always agree).
create or replace function bulk_fold(p_item text) returns bulk_items language plpgsql security definer set search_path = public as $$
declare x bulk_items; e record; af boolean; scr boolean;
begin
  select * into x from bulk_items where id = p_item for update;
  select auto_final into af from bulk_brands where id = x.b;
  scr := bulk_is_script(x.b, x.type);
  x.st := 'planned'; x.date := x.pd; x.who := x.ow; x.v := 0; x.sv := 0; x.rv := 0; x.srv := 0;
  x.fs := null; x.fss := null; x.sa := null; x.ap := null; x.fd := null; x.ls := null; x.hs := null;
  for e in select * from bulk_events where item = p_item order by id loop x := bulk_step(x, e.k, e.d, e.at, af, scr); end loop;
  update bulk_items set (st, date, who, v, sv, rv, srv, fs, fss, sa, ap, fd, ls, link, sl, hs) = (x.st, x.date, x.who, x.v, x.sv, x.rv, x.srv, x.fs, x.fss, x.sa, x.ap, x.fd, x.ls, x.link, x.sl, x.hs) where id = p_item;
  return x;
end $$;

create or replace function bulk_act(p_ids text[], p_k text, p_d jsonb default '{}')
returns json language plpgsql security definer set search_path = public as $$
declare uid text := bulk_uid(); r text := bulk_role(); x bulk_items; af boolean; done json[] := '{}'; skipped text[] := '{}'; evs bigint[] := '{}'; eid bigint; id_ text;
begin
  if uid is null then raise exception 'No access'; end if;
  if array_length(p_ids, 1) > 1000 then raise exception 'Too many items at once (max 1000)'; end if;
  if p_k = 'changes' and coalesce(trim(p_d ->> 'text'), '') = '' then raise exception 'A note is required when requesting changes'; end if;
  if r = 'client' then p_d := p_d - 'internal'; end if;
  if p_k = 'assign' and not exists (select 1 from bulk_people where id = p_d ->> 'who' and role <> 'client') then raise exception 'Unknown owner'; end if;
  foreach id_ in array p_ids loop
    select * into x from bulk_items where id = id_ for update;
    if not found or not bulk_can_brand(x.b) or not bulk_allowed(r, p_k, x.st) then skipped := skipped || id_; continue; end if;
    select auto_final into af from bulk_brands where id = x.b;
    insert into bulk_events (item, b, by, k, d) values (x.id, x.b, uid, p_k, p_d) returning id into eid;
    x := bulk_step(x, p_k, p_d, now(), af, bulk_is_script(x.b, x.type));
    update bulk_items set (st, date, who, v, sv, rv, srv, fs, fss, sa, ap, fd, ls, link, sl, hs) = (x.st, x.date, x.who, x.v, x.sv, x.rv, x.srv, x.fs, x.fss, x.sa, x.ap, x.fd, x.ls, x.link, x.sl, x.hs) where id = x.id;
    done := done || row_to_json(x); evs := evs || eid;
  end loop;
  return json_build_object('items', to_json(done), 'skipped', to_json(skipped), 'events', to_json(evs));
end $$;

create or replace function bulk_undo(p_events bigint[]) returns void language plpgsql security definer set search_path = public as $$
declare it text;
begin
  for it in delete from bulk_events where id = any(p_events) and by = bulk_uid() and k <> 'create' and at > now() - interval '15 minutes' returning item loop
    perform bulk_fold(it);
  end loop;
end $$;

create or replace function bulk_stats(p_brand text, p_from date, p_to date) returns json language sql stable security definer set search_path = public as $$
  select case when bulk_can_brand(p_brand) then json_build_object(
    'planned', count(*) filter (where st <> 'dropped'),
    'done', count(*) filter (where st in ('approved','delivered')))
  else json_build_object('planned', 0, 'done', 0) end
  from bulk_items where b = p_brand and date between p_from and p_to $$;

create or replace function bulk_save_brand(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if bulk_role() <> 'admin' then raise exception 'Only admins can change a brand setup'; end if;
  insert into bulk_brands (id, name, code, cadence, start, color, auto_final, langs, types, pattern, team, clients)
  values (p ->> 'id', p ->> 'name', upper(p ->> 'code'), p ->> 'cadence', (p ->> 'start')::date, p ->> 'color', (p ->> 'auto_final')::boolean,
          array(select jsonb_array_elements_text(p -> 'langs')), p -> 'types', p -> 'pattern',
          array(select jsonb_array_elements_text(p -> 'team')), array(select jsonb_array_elements_text(p -> 'clients')))
  on conflict (id) do update set name = excluded.name, cadence = excluded.cadence, start = excluded.start, color = excluded.color,
    auto_final = excluded.auto_final, langs = excluded.langs, types = excluded.types, pattern = excluded.pattern, team = excluded.team, clients = excluded.clients;
end $$;

create or replace function bulk_new_item(p_brand text, p_date date, p_type text, p_sku text, p_lang text, p_by text)
returns bulk_items language plpgsql security definer set search_path = public as $$
declare n int; c text; o text; x bulk_items;
begin
  insert into bulk_seq (b, n) values (p_brand, 1) on conflict (b) do update set n = bulk_seq.n + 1 returning bulk_seq.n into n;
  select code, coalesce((select t ->> 'owner' from jsonb_array_elements(types) t where t ->> 'id' = p_type), '') into c, o from bulk_brands where id = p_brand;
  insert into bulk_items (id, b, date, pd, type, sku, lang, who, ow) values (c || '-' || lpad(n::text, 4, '0'), p_brand, p_date, p_date, p_type, coalesce(p_sku, ''), coalesce(p_lang, ''), o, o) returning * into x;
  insert into bulk_events (item, b, by, k) values (x.id, p_brand, p_by, 'create');
  return x;
end $$;

create or replace function bulk_plan_add(p_brand text, p_date date, p_type text, p_sku text) returns json language plpgsql security definer set search_path = public as $$
begin
  if bulk_role() not in ('admin','team') or not bulk_can_brand(p_brand) then raise exception 'No access to this brand'; end if;
  return row_to_json(bulk_new_item(p_brand, p_date, p_type, p_sku, '', bulk_uid()));
end $$;

-- Reconcile planned slots with what exists: add missing, remove extra items that were never touched.
create or replace function bulk_plan_sync(p_brand text, p_from date, p_to date, p_slots jsonb) returns json language plpgsql security definer set search_path = public as $$
declare s record; added int := 0; removed int := 0; uid text := bulk_uid();
begin
  if bulk_role() <> 'admin' then raise exception 'Only admins can apply a plan'; end if;
  create temp table want on commit drop as
    select (e ->> 'date')::date d, e ->> 'type' t, coalesce(e ->> 'lang', '') l, coalesce(e ->> 'sku', '') sku,
           row_number() over (partition by e ->> 'date', e ->> 'type', coalesce(e ->> 'lang', '') order by ord) n
    from jsonb_array_elements(p_slots) with ordinality as a(e, ord);
  create temp table have on commit drop as
    select i.id, i.date d, i.type t, i.lang l, i.st,
           (select count(*) from bulk_events v where v.item = i.id) evs,
           row_number() over (partition by i.date, i.type, i.lang order by (i.st = 'planned'), i.id) n
    from bulk_items i where i.b = p_brand and i.date between p_from and p_to and i.st <> 'dropped';
  with del as (
    delete from bulk_items where id in (
      select h.id from have h where h.st = 'planned' and h.evs = 1
        and h.n > (select count(*) from want w where w.d = h.d and w.t = h.t and w.l = h.l))
    returning 1) select count(*) into removed from del;
  for s in select w.* from want w where w.n > (select count(*) from have h where h.d = w.d and h.t = w.t and h.l = w.l) loop
    perform bulk_new_item(p_brand, s.d, s.t, s.sku, s.l, uid); added := added + 1;
  end loop;
  return json_build_object('added', added, 'removed', removed);
end $$;

-- Only signed-in users may call the functions.
revoke all on function bulk_act, bulk_undo, bulk_save_brand, bulk_plan_sync, bulk_plan_add, bulk_new_item, bulk_fold from public, anon;
grant execute on function bulk_act, bulk_undo, bulk_save_brand, bulk_plan_sync, bulk_plan_add, bulk_stats, bulk_me to authenticated;
revoke execute on function bulk_new_item, bulk_fold from authenticated;

-- Live updates for the dashboard.
do $$ begin alter publication supabase_realtime add table bulk_items; exception when others then null; end $$;

-- First admin (edit the email, then run). Add teammates and clients the same way.
-- insert into bulk_people (id, email, name, role) values ('u-head', 'PASTE_YOUR_EMAIL', 'Creative Head', 'admin');
