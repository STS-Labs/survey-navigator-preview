# Database for driver notes (Supabase)

The phones send driver notes here as soon as they are saved, and a day report when the day is finished.
Since app version 1.15 they also read every phone's notes back, for the map and for other cars' notes
along the route. Since 1.17 they send their coverage while driving and read every phone's back, for the
map's coverage layer, and since 1.23 for how much of each day is driven and where its last drive stopped (on
the start screen; nothing to set up in the database). Since 1.19 any phone can delete any note on the map. Drivers don't sign in. The team
reads and searches everything in the Supabase dashboard. The rules are in `migrations/`, in this order:
`20261207190000_driver_notes.sql`, `20261208120000_phones_read_notes.sql`, `20261208150000_coverage.sql`,
`20261210120000_remove_notes.sql`, `20261213120000_good_for_lot.sql`.

The project is **sts-nav** (`https://hbbqspqjodryxgyahggu.supabase.co`), on Supabase's Free plan. It was set up
on 8 Dec 2026 and checked end to end from this repo's sending code. Notes, edits, deletes and day reports
with their files arrive. The app's key can't list, replace or delete anything, and one phone can't change
another phone's note.

## What is kept

| Where | What |
|---|---|
| `notes` | One row per note: when and where (position, route, km, street), the type, typed text, the voice clip, which phone sent it, and a new/done status for the office. A deleted note stays here, with when (`deleted_at`) and, since 1.19, by which phone (`deleted_phone`) |
| `notes_list` | The same notes for reading: newest first, deleted ones left out, the type in Georgian, a Google Maps link |
| `day_reports` | One row per finished day and phone: driven km, coverage, missed stretches, and the GPX files below |
| bucket `clips` | Voice clips, `clips/<note id>.m4a` (from an iPhone; `.webm` from Chrome on Android). Public since 1.15: a clip plays from its address |
| bucket `tracks` | Each day's driven track and missed stretches, as GPX |
| `coverage` | Since 1.17: one row per phone and drive of a route: the driven and missed stretches as lines of the planned route (never the GPS track), driven km, the phone's name and the route. Since 1.23 the last entry of `missed` says where the car last was, in metres along the route: `{"stop": 17123}` (older versions of the app pass over it). Updated about every 2 minutes while driving, and at once when the drive stops |

## Who can do what

- **Phones** send with the app's publishable key, without signing in. They can send notes and day
  reports, and upload clips and GPX files, but can't replace or delete a file. Each phone makes up a
  secret key on first use, so only that phone can change the notes it sent.
- **Phones delete** notes by marking them deleted, never for good. Since 1.19 any phone can do that to any
  note (`remove_note()`), and it goes from every phone's map. The phone that did it can undo it for an hour
  (`restore_note()`; the app offers it for 15 seconds).
- **Phones read** every phone's notes through `list_notes()` (since 1.24 all of them, the newest 2,000 at most;
  before, and when it is called without a date, those of the last 90 days): when and where, the type, the
  text, the phone's name, the route, the status and the clip's file name. They play the clips
  from the public bucket. Since 1.17 they also read every phone's coverage through `list_coverage()`:
  the phone's name, the route, when the drive started, its km, its lines and where it stopped. Deleted notes, the phones'
  keys, the day reports and the tables themselves stay closed.
- **The team** works in the Supabase dashboard:
  - Searching: in the Table Editor, open `notes_list` and filter by text, street, type, route, phone,
    date or status.
  - Marking done: in the `notes` table, set `status` to `done`.
  - Bringing a deleted note back: in the `notes` table, filter `deleted_at` **is not null**, and empty the
    note's `deleted_at`. `deleted_phone` says which phone deleted it. To bring back everything one phone
    deleted, copy its `deleted_by` value and run this in the SQL Editor:
    `update public.notes set deleted_at = null, deleted_by = null, deleted_phone = null where deleted_by = '…';`
  - Listening: the clips are in Storage → `clips`.
- **Anyone else** with the app (or its key) can read the notes and play the clips the same way. Decided on
  8 Dec 2026: anyone with the app may see the notes.

The app's key is public, because the app is on GitHub Pages. So someone who digs it out of the app could
read the notes, send junk notes and (since 1.19) mark notes deleted, but could not change anyone's note or
remove one for good. If that ever matters, the fix is a team code typed once on each phone.

## Setting it up (once)

1. **Create the project** at supabase.com. Region: Central EU (Frankfurt), the closest to Tbilisi. Neither the
   app nor the dashboard needs the database password, and it can be reset in the project's Database settings.
2. **Run the SQL.** Open the SQL Editor, paste all of `migrations/20261207190000_driver_notes.sql`, then Run;
   then the same with `migrations/20261208120000_phones_read_notes.sql`, then
   `migrations/20261208150000_coverage.sql` (1.17), then `migrations/20261210120000_remove_notes.sql` (1.19), then
   `migrations/20261213120000_good_for_lot.sql` (1.26: the note type "a good place for a parking lot").
   The editor runs each as one transaction: if anything fails, nothing is left behind. Until the coverage file
   has run, each phone keeps its coverage, shows it on its own map, and sends it once the file has run. Until
   the 1.19 one has run, a phone can delete only its own notes, and says so on the others. Until the 1.26 one has run, a
   note of the new type waits on the phone (it is tried again, up to once an hour) and goes out once it has.
3. **Invite the team** to the organization (its Team page → Invite), as **Developer**. That is enough to
   search notes and mark them done. On the Free plan only owners and admins use up their own free projects.
4. **Copy the app's keys.** In the project's API settings, copy the project URL and the *publishable* key
   (`sb_publishable_…`; older projects call it the anon key). Both go in the app. The *secret* key
   (`sb_secret_…`, or `service_role`) must never go in the app or in this repo.

To change the tables later, add a new file to `migrations/`. Don't edit one that has already run.

On the free plan, Supabase pauses a project after about a week with no use. The phones keep their notes
waiting until someone restores the project in the dashboard.
