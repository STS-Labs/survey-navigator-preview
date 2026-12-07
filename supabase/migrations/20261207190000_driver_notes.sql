-- Driver notes and day reports for STS NAV.
--
-- Drivers don't sign in. The app uses its publishable key, which is public, and with it can only call the three
-- functions below and upload voice clips and GPX files. It cannot read anything back, and cannot replace or
-- delete a file. Each phone makes up a secret key on first use: only the phone holding that key can change or
-- delete the notes it sent. The team reads and searches in the Supabase dashboard (start with the notes_list
-- view), where these rules don't apply.
--
-- Run it once in the SQL editor (it runs as one transaction: if anything fails, nothing is left behind), or with
-- `supabase db push`.

create extension if not exists pg_trgm with schema extensions;   -- fast "contains" search, Georgian included

create schema if not exists private;                              -- helpers the app's key cannot reach

-- A phone's key is never stored, only its SHA-256.
create function private.device_hash(device_key text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if device_key is null or char_length(device_key) not between 32 and 128 then
    raise exception 'The phone key must be 32 to 128 characters.' using errcode = '22023';
  end if;
  return encode(sha256(convert_to(device_key, 'UTF8')), 'hex');
end $$;


-- ------------------------------------------------------------------------------------------------ notes

create table public.notes (
  id            uuid primary key,                          -- made on the phone, so a note sent twice stays one row
  created_at    timestamptz not null,                      -- when the driver tapped
  received_at   timestamptz not null default now(),        -- when it reached the database
  updated_at    timestamptz not null default now(),
  device_hash   text not null,                             -- which phone sent it (the SHA-256 of its key)
  phone         text check (char_length(phone) <= 60),     -- the phone's name, if one was set in the app
  route         text not null check (char_length(route) <= 120),   -- the day's route, e.g. 'დღე 8'
  route_km      numeric(7, 2),                             -- where along that route
  street        text check (char_length(street) <= 200),
  lat           double precision not null check (lat between -90 and 90),
  lon           double precision not null check (lon between -180 and 180),
  accuracy_m    real,
  heading_deg   real,
  speed_kmh     real,
  kind          text check (kind in ('street_closed', 'roadworks', 'lot_not_visible', 'new_lot', 'no_lot', 'other')),
  body          text check (char_length(body) <= 2000),    -- typed text
  clip_path     text check (char_length(clip_path) <= 80), -- the voice clip in the 'clips' bucket
  clip_seconds  real check (clip_seconds between 0 and 600),
  deleted_at    timestamptz,                               -- deleted on the phone after it was sent
  status        text not null default 'new' check (status in ('new', 'done')),
  status_at     timestamptz                                -- when it was marked done
);

comment on table public.notes is 'Notes drivers made in STS NAV, one row each, pinned where the car was. Set status to done once handled.';
comment on column public.notes.kind is 'The type the driver picked, if any.';
comment on column public.notes.deleted_at is 'Set when the driver deleted the note on the phone after it had been sent.';

create index notes_created_idx on public.notes (created_at desc);
create index notes_route_idx   on public.notes (route, created_at desc);
create index notes_phone_idx   on public.notes (device_hash, created_at desc);
create index notes_open_idx    on public.notes (created_at desc) where status = 'new' and deleted_at is null;
create index notes_place_idx   on public.notes (lat, lon);
create index notes_body_trgm   on public.notes using gin (body extensions.gin_trgm_ops);
create index notes_street_trgm on public.notes using gin (street extensions.gin_trgm_ops);

create function private.notes_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status then
    new.status_at := now();
  end if;
  return new;
end $$;

create trigger notes_touch before update on public.notes
  for each row execute function private.notes_touch();

-- Send a note, or send it again after an edit (type, text, voice): the same id updates the same row, and only
-- for the phone that sent it. Where and when it was made never change.
create function public.save_note(note jsonb, device_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.notes := jsonb_populate_record(null::public.notes, note);
  h text := private.device_hash(device_key);
begin
  insert into public.notes as n (id, created_at, device_hash, phone, route, route_km, street, lat, lon,
                                 accuracy_m, heading_deg, speed_kmh, kind, body, clip_path, clip_seconds)
  values (r.id, r.created_at, h, r.phone, r.route, r.route_km, r.street, r.lat, r.lon,
          r.accuracy_m, r.heading_deg, r.speed_kmh, r.kind, r.body, r.clip_path, r.clip_seconds)
  on conflict (id) do update
    set phone        = excluded.phone,
        kind         = excluded.kind,
        body         = excluded.body,
        clip_path    = coalesce(excluded.clip_path, n.clip_path),
        clip_seconds = coalesce(excluded.clip_seconds, n.clip_seconds)
    where n.device_hash = excluded.device_hash;
  if not found then
    raise exception 'This note was sent from another phone.' using errcode = '42501';
  end if;
end $$;

-- A note deleted on the phone after it was sent is kept, marked deleted. Deleting twice, or a note of another
-- phone, does nothing.
create function public.delete_note(note_id uuid, device_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.notes
     set deleted_at = now()
   where id = note_id and device_hash = private.device_hash(device_key) and deleted_at is null;
end $$;


-- ------------------------------------------------------------------------------------------------ day reports

create table public.day_reports (
  id            uuid primary key,                          -- made on the phone
  received_at   timestamptz not null default now(),
  device_hash   text not null,
  phone         text check (char_length(phone) <= 60),
  route         text not null check (char_length(route) <= 120),
  started_at    timestamptz,
  finished_at   timestamptz not null,
  finished_how  text check (finished_how in ('arrived', 'by_hand')),   -- reached the end of the route, or from the menu
  route_km      numeric(7, 2),
  driven_km     numeric(7, 2),
  covered_pct   numeric(5, 2) check (covered_pct between 0 and 100),
  missed_count  integer,
  missed_m      integer,
  notes_count   integer,
  track_path    text check (char_length(track_path) <= 80),    -- the driven track, GPX in the 'tracks' bucket
  missed_path   text check (char_length(missed_path) <= 80)    -- the missed stretches, GPX in the 'tracks' bucket
);

comment on table public.day_reports is 'One row per finished day and phone: coverage, missed stretches and the driven track.';

create index day_reports_finished_idx on public.day_reports (finished_at desc);
create index day_reports_route_idx    on public.day_reports (route, finished_at desc);

create function public.save_day_report(report jsonb, device_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.day_reports := jsonb_populate_record(null::public.day_reports, report);
  h text := private.device_hash(device_key);
begin
  insert into public.day_reports as d (id, device_hash, phone, route, started_at, finished_at, finished_how,
                                       route_km, driven_km, covered_pct, missed_count, missed_m, notes_count,
                                       track_path, missed_path)
  values (r.id, h, r.phone, r.route, r.started_at, r.finished_at, r.finished_how,
          r.route_km, r.driven_km, r.covered_pct, r.missed_count, r.missed_m, r.notes_count,
          r.track_path, r.missed_path)
  on conflict (id) do update
    set (phone, route, started_at, finished_at, finished_how, route_km, driven_km, covered_pct, missed_count,
         missed_m, notes_count, track_path, missed_path)
      = (excluded.phone, excluded.route, excluded.started_at, excluded.finished_at, excluded.finished_how,
         excluded.route_km, excluded.driven_km, excluded.covered_pct, excluded.missed_count, excluded.missed_m,
         excluded.notes_count, excluded.track_path, excluded.missed_path)
    where d.device_hash = excluded.device_hash;
  if not found then
    raise exception 'This report was sent from another phone.' using errcode = '42501';
  end if;
end $$;


-- ------------------------------------------------------------------------------------------------ for the office

-- The notes as the office reads them in the dashboard: newest first, deleted ones left out, the type in Georgian
-- and a map link for each. Mark a note done in the notes table (status = done).
create view public.notes_list with (security_invoker = true) as
select n.created_at,
       n.route,
       n.route_km,
       n.street,
       case n.kind
         when 'street_closed'   then 'ქუჩა დაკეტილია'
         when 'roadworks'       then 'გზის რემონტი'
         when 'lot_not_visible' then 'ავტოსადგომი არ ჩანს'
         when 'new_lot'         then 'ახალი ავტოსადგომი'
         when 'no_lot'          then 'ავტოსადგომი არ არის'
         when 'other'           then 'სხვა'
       end as type,
       n.body as text,
       n.clip_path as voice,
       n.clip_seconds as voice_seconds,
       n.phone,
       n.status,
       'https://www.google.com/maps?q=' || round(n.lat::numeric, 6) || ',' || round(n.lon::numeric, 6) as map,
       n.id
  from public.notes n
 where n.deleted_at is null
 order by n.created_at desc;


-- ------------------------------------------------------------------------------------------------ who can do what

-- The tables have row level security and no policies: the app's key reaches them only through the functions.
alter table public.notes enable row level security;
alter table public.day_reports enable row level security;
revoke all on public.notes, public.day_reports, public.notes_list from anon, authenticated;

revoke execute on function public.save_note(jsonb, text), public.delete_note(uuid, text),
  public.save_day_report(jsonb, text) from public;
grant execute on function public.save_note(jsonb, text), public.delete_note(uuid, text),
  public.save_day_report(jsonb, text) to anon, authenticated;
revoke execute on function private.device_hash(text), private.notes_touch() from public;


-- ------------------------------------------------------------------------------------------------ files

-- Two private buckets. A clip is named after its note (clips/<note id>.m4a), a GPX after its day report
-- (tracks/<report id>-driven.gpx, tracks/<report id>-missed.gpx).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('clips',  'clips',  false, 5242880,  array['audio/mp4', 'audio/aac', 'audio/x-m4a', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav']),
  ('tracks', 'tracks', false, 20971520, array['application/gpx+xml', 'application/xml', 'text/xml'])
on conflict (id) do nothing;

-- Phones may add files named that way, and nothing else: no reading, replacing or deleting.
create policy "Phones upload voice clips" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'clips'
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(m4a|mp4|aac|webm|ogg|mp3|wav)$');
create policy "Phones upload day tracks" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'tracks'
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(driven|missed)\.gpx$');
