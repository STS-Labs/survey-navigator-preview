-- A new type of driver note (STS NAV 1.26): a good place for a parking lot, green in the app. It takes the place of
-- roadworks in the app's list of types. Roadworks notes stay as they are, and phones that haven't updated yet can still
-- send that type.
--
-- Run it once in the SQL editor (it runs as one transaction), before 1.26 goes out. Until it has run, the database
-- refuses a note of the new type: the phone keeps it and tries again (after 1 minute, then less often, up to once an
-- hour), and it goes out by itself once this has run. Running it a second time changes nothing.

-- The check on the type, whatever Postgres named it (notes_kind_check): the one that lists the types
do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.notes'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%roadworks%'
  loop
    execute format('alter table public.notes drop constraint %I', c);
  end loop;
end $$;

alter table public.notes add constraint notes_kind_check
  check (kind in ('street_closed', 'roadworks', 'lot_not_visible', 'new_lot', 'no_lot', 'other', 'good_for_lot'));

comment on column public.notes.kind is 'The type the driver picked, if any. good_for_lot (a good place for a parking lot) since STS NAV 1.26, offered in place of roadworks.';

-- The notes as the office reads them in the dashboard, as before, with the new type in Georgian
create or replace view public.notes_list with (security_invoker = true) as
select n.created_at,
       n.route,
       n.route_km,
       n.street,
       case n.kind
         when 'street_closed'   then 'ქუჩა დაკეტილია'
         when 'good_for_lot'    then 'კარგი ადგილი ავტოსადგომისთვის'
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

-- (create or replace keeps the view's grants: the app's key still can't read it)
revoke all on public.notes_list from anon, authenticated;
