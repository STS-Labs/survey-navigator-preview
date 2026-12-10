-- Notes can be deleted on the map, whichever phone made them (STS NAV 1.19): a note put by accident, or one that
-- isn't needed any more.
--
-- Until now a phone could delete only the notes it had sent. From now on anyone with the app can delete any note,
-- and it goes from every phone's map. Nothing is lost: a deleted note stays in the notes table, marked deleted,
-- with the phone that deleted it. The phone can undo it for an hour; after that the office can, at any time:
--
--   one note, in the Table Editor: open notes, filter "deleted_at is not null", empty its deleted_at
--   everything one phone deleted:  update public.notes set deleted_at = null, deleted_by = null, deleted_phone = null
--                                   where deleted_by = '<the value in deleted_by>';
--
-- The app's key is public, so someone who digs it out of the app could mark notes deleted as well. That is why each
-- deletion says which phone it came from, and why nothing is ever removed from the table here.
--
-- Run it once in the SQL editor after 20261208120000_phones_read_notes.sql (it runs as one transaction). Until it
-- has run, a phone can still delete its own notes, and the map says that another phone's can't be deleted yet.

alter table public.notes
  add column deleted_by    text,                                                  -- which phone deleted it (the SHA-256 of its key)
  add column deleted_phone text check (char_length(deleted_phone) <= 60);         -- that phone's name, if one was set in the app

comment on column public.notes.deleted_at is 'Set when the note was deleted, on the phone that made it or on another phone''s map. Empty it to bring the note back.';
comment on column public.notes.deleted_by is 'Which phone deleted it (the SHA-256 of its key). Since STS NAV 1.19.';

-- Delete a note, whoever made it. True: deleted now. False: there is no such note, or it was deleted already.
create function public.remove_note(note_id uuid, device_key text, phone_name text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  h text := private.device_hash(device_key);
begin
  update public.notes
     set deleted_at = now(), deleted_by = h, deleted_phone = left(nullif(btrim(phone_name), ''), 60)
   where id = note_id and deleted_at is null;
  return found;
end $$;

-- Undo: only for the phone that deleted it, and only within the hour.
create function public.restore_note(note_id uuid, device_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  h text := private.device_hash(device_key);
begin
  update public.notes
     set deleted_at = null, deleted_by = null, deleted_phone = null
   where id = note_id and deleted_by = h and deleted_at > now() - interval '1 hour';
  return found;
end $$;

-- A phone's own notes go as before (later, and also when there was no connection at the time); now they say who
-- deleted them too.
create or replace function public.delete_note(note_id uuid, device_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  h text := private.device_hash(device_key);
begin
  update public.notes
     set deleted_at = now(), deleted_by = h, deleted_phone = phone
   where id = note_id and device_hash = h and deleted_at is null;
end $$;

revoke execute on function public.remove_note(uuid, text, text), public.restore_note(uuid, text) from public;
grant execute on function public.remove_note(uuid, text, text), public.restore_note(uuid, text) to anon, authenticated;
