-- Coverage for the map (STS NAV 1.17): which stretches of each route every phone has driven, and which it passed
-- by. A phone sends its coverage while it drives (about every 2 minutes, and when the drive stops) and reads every
-- phone's back for the map's coverage layer.
--
-- Only lines of the planned route itself are kept, never the GPS track: the way to the start, a lunch stop or the
-- way home are never in it. Like the notes (decided on 8 Dec 2026), anyone with the app can read them: the phone's
-- name, the route, when the drive started and the driven and missed stretches. Nothing else is opened: the table
-- stays closed, and a phone can only change its own drives.
--
-- Run it once in the SQL editor after 20261208120000_phones_read_notes.sql (it runs as one transaction). Until it
-- has run, the app keeps each phone's coverage on that phone, shows it on that phone's map, and sends it when
-- this is in place.

create table public.coverage (
  id          uuid primary key,                              -- made on the phone: one per phone and drive of a route
  device_hash text not null,                                 -- which phone sent it (the SHA-256 of its key)
  phone       text check (char_length(phone) <= 60),         -- the phone's name, if one was set in the app
  route       text not null check (char_length(route) <= 120),   -- the day's route, e.g. 'ბათუმი 1'
  route_hash  text check (char_length(route_hash) <= 40),    -- the route file's fingerprint in the app
  route_km    numeric(7, 2),
  driven_km   numeric(7, 2),                                 -- along the route, this drive only
  started_at  timestamptz,
  received_at timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  driven      jsonb not null check (jsonb_typeof(driven) = 'array'),   -- lines: [lon, lat, dlon, dlat, ...] in 1e-5 degrees
  missed      jsonb not null default '[]' check (jsonb_typeof(missed) = 'array')
);

comment on table public.coverage is 'The stretches of each route each phone has driven (and passed by), for the map in STS NAV. One row per phone and drive.';
comment on column public.coverage.driven is 'Lines of the route, each [lon, lat, dlon, dlat, ...]: the first corner, then the steps to the next, in 1e-5 degrees.';

create index coverage_updated_idx on public.coverage (updated_at);
create index coverage_route_idx   on public.coverage (route, updated_at desc);

-- Send a drive's coverage, or send it again as the drive goes on: the same id updates the same row, and only for
-- the phone that sent it.
create function public.save_coverage(cov jsonb, device_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.coverage := jsonb_populate_record(null::public.coverage, cov);
  h text := private.device_hash(device_key);
begin
  if octet_length(cov::text) > 300000 then
    raise exception 'This coverage is too large.' using errcode = '22023';
  end if;
  insert into public.coverage as d (id, device_hash, phone, route, route_hash, route_km, driven_km, started_at,
                                    driven, missed)
  values (c.id, h, c.phone, c.route, c.route_hash, c.route_km, c.driven_km, c.started_at,
          coalesce(c.driven, '[]'), coalesce(c.missed, '[]'))
  on conflict (id) do update
    set (phone, route, route_hash, route_km, driven_km, started_at, driven, missed, updated_at)
      = (excluded.phone, excluded.route, excluded.route_hash, excluded.route_km, excluded.driven_km,
         excluded.started_at, excluded.driven, excluded.missed, now())
    where d.device_hash = excluded.device_hash;
  if not found then
    raise exception 'This coverage was sent from another phone.' using errcode = '42501';
  end if;
end $$;

-- Every phone's coverage, oldest change first: all of it, or only what changed after a time (the phones ask for
-- what changed since their last read). Never the phone's key or its hash.
create function public.list_coverage(changed_since timestamptz default null)
returns table (id uuid, phone text, route text, route_hash text, route_km numeric, driven_km numeric,
               started_at timestamptz, updated_at timestamptz, driven jsonb, missed jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.phone, c.route, c.route_hash, c.route_km, c.driven_km, c.started_at, c.updated_at, c.driven, c.missed
    from public.coverage c
   where changed_since is null or c.updated_at > changed_since
   order by c.updated_at
   limit 1000;
$$;

-- The table has row level security and no policies: the app's key reaches it only through the two functions.
alter table public.coverage enable row level security;
revoke all on public.coverage from anon, authenticated;
revoke execute on function public.save_coverage(jsonb, text), public.list_coverage(timestamptz) from public;
grant execute on function public.save_coverage(jsonb, text), public.list_coverage(timestamptz) to anon, authenticated;
