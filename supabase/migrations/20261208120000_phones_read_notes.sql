-- Every phone sees every phone's notes: on the notes map, and along the route while driving (STS NAV 1.15).
--
-- Decided on 8 Dec 2026: anyone with the app may see the notes. The app and its publishable key are public, so
-- from now on anyone who finds the app can read the notes and play the voice clips. What the key reads is only
-- list_notes() below: never a phone's key or its hash, never a deleted note, never the day reports, and the
-- tables themselves stay closed. Writing is unchanged: only through the three functions, and a phone can still
-- change or delete only the notes it sent. Nobody can list, replace or delete a file with the key.
--
-- Run it once in the SQL editor after 20261207190000_driver_notes.sql (it runs as one transaction).

-- The notes as the phones see them: newest first, from the last 90 days unless asked for another start
create function public.list_notes(since timestamptz default null)
returns table (id uuid, created_at timestamptz, phone text, route text, route_km numeric, street text,
               lat double precision, lon double precision, kind text, body text, clip_path text,
               clip_seconds real, status text)
language sql stable security definer set search_path = '' as $$
  select n.id, n.created_at, n.phone, n.route, n.route_km, n.street, n.lat, n.lon, n.kind, n.body,
         n.clip_path, n.clip_seconds, n.status
    from public.notes n
   where n.deleted_at is null
     and n.created_at >= coalesce(since, now() - interval '90 days')
   order by n.created_at desc
   limit 2000;
$$;

revoke execute on function public.list_notes(timestamptz) from public;
grant execute on function public.list_notes(timestamptz) to anon, authenticated;

-- The voice clips play straight from their address (the notes give it): the bucket becomes public. Listing it
-- still needs a policy that doesn't exist, and uploads keep their rules.
update storage.buckets set public = true where id = 'clips';
