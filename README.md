# USU ACE — Interactive Calling Script

An interactive, step-by-step calling guide for the USU Alumni Call Center for Engagement,
with supervisor tools for editing first asks, response wording and branching flows.

It is a plain static site (HTML, CSS, JavaScript, no build step), hosted on GitHub Pages.
Shared scripts and supervisor sign-in are stored in Supabase.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Page layout: calling guide, schedule, planned giving guide and supervisor tools. The planned giving wording is written directly here |
| `css/style.css` | Styling |
| `js/config.js` | Supabase project URL and **publishable** key, refresh interval |
| `js/script-default.js` | Built-in default call script (fallback wording and branching) |
| `js/app.js` | Calling guide and supervisor script tools |
| `js/schedule.js` | Schedule page (shifts and campaign calendar) and the supervisor Schedule tab |
| `supabase/migrations/` | SQL for Supabase tables (run in the Supabase SQL editor or with `supabase db push`) |
| `vendor/` | Supabase client and Mammoth (.docx reader), bundled so no CDN is needed |

## Updating the site

Edit files, then commit and push to `main`. GitHub Pages republishes automatically within a minute or two.

```powershell
git add -A
git commit -m "Describe the change"
git push
```

Day-to-day script changes do **not** need a code change. Supervisors make them in
**Supervisor tools** on the live site, and they're saved to Supabase.

## Supabase (shared backend)

The app expects three tables in the Supabase project set in `js/config.js`:

- `campaign_library`: a single row with `id = 1`, a `campaigns` JSON column and an `updated_at` timestamp.
  Everyone can read it. Only supervisors can write to it.
- `supervisors`: one row per approved supervisor, with a `user_id` that matches their Supabase Auth user.
- `ace_schedule`: a single row with `id = 1`, a `data` JSON column (shifts and campaign dates) and an `updated_at` timestamp.
  Everyone can read it. Only supervisors can write to it. Create it by running
  `supabase/migrations/20261223000000_ace_schedule.sql`. Until it exists, the Schedule page says the schedule isn't set up yet.

Row Level Security on these tables is what actually protects the scripts. The key in
`js/config.js` is public by design. Never put a service-role or secret key in this repo.

To add a supervisor: create their user in Supabase → Authentication → Users, then add their
user id to the `supervisors` table.

## Fixes compared with the Netlify version

- **Drafts no longer disappear.** The 30-second auto-refresh used to overwrite whatever a supervisor was
  typing, including unpublished custom steps. It now pauses while there are unpublished edits, and a
  "Discard draft & reload" button lets you get back to the published version.
- **Supervisors can't overwrite each other.** Publishing checks whether someone else published since you
  loaded the page, and stops with a message instead of silently replacing their work.
- **No more wiping the library if loading failed.** Publishing is blocked until the shared scripts have loaded.
  Before, it could replace every campaign with the built-in defaults.
- **Response wording edits now stick after a flow is published.** Before, once any flow was published for
  an ask, edits and "Restore original" in the Response wording tab were silently ignored.
- **Campaign-wide flow edits only change the step you edited.** Before, they copied one ask's entire flow,
  and its first-ask wording, onto every other ask in the campaign.
- **Callers aren't switched mid-call.** New published scripts load at the start of the next call, with
  an optional "Load now" button.
- **Uploaded asks copy the campaign's flow too**, not just its response wording.
- **All built-in steps are editable** in Response wording (voicemail, busy, rapport questions and so on).
- **Works under a GitHub Pages sub-path**, has no Netlify scripts, and loads the Word reader locally
  (no internet needed for .docx).
- Pressing Enter in the password box signs in, and unsaved edits trigger a warning before you leave the page.
