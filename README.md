# USU ACE: Caller Portal

The portal for the USU Alumni Call Center for Engagement: a home page, the step-by-step calling guide,
the weekly schedule, campaign information, a planned giving guide, and supervisor tools.

It is a plain static site (HTML, CSS, JavaScript, no build step), hosted on GitHub Pages.
Sign-in, roles and all shared content are stored in Supabase.

## Access levels

Everything on the site requires signing in.

| Level | What they can do |
| --- | --- |
| Caller | View everything: home, calling guide, schedule, campaigns, planned giving, training; request time off |
| Lead | Same as a caller, plus the Shift report page (mark who was on time, late, called off (with a required reason) or a no-show (with a required "did you try to contact them?" answer)) and the Notes page (send a note to the ACE manager) |
| Supervisor | Also edit scripts, the schedule, campaign info and planned giving and the training page, post home page announcements, and add, reset or remove people |

- Founding supervisors, always supervisors: alana.haupert@usu.edu and jonathan.young@usu.edu.
  Anyone in the older `supervisors` table also stays a supervisor.
- **Starting password:** set once in Supervisor tools → People. Everyone added or reset signs in with it the first
  time and must choose their own password straight away. Only supervisors can see it. If none is set, each person
  gets a random temporary password instead.
- **Adding someone:** Supervisor tools → People → Add person, then send them the site link and the starting password.
- **Forgotten password:** a supervisor clicks Reset password next to their name; they sign in with the starting password again.
- Access is enforced by Row Level Security in Supabase, not just by hiding things on the page.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Page layout: sign-in, home, calling guide, schedule, campaigns, planned giving and supervisor tools |
| `css/style.css` | Styling |
| `js/config.js` | Supabase project URL and **publishable** key, refresh interval |
| `js/script-default.js` | Built-in default call script (fallback wording and branching) |
| `js/app.js` | Calling guide, supervisor script tools, page routing |
| `js/portal.js` | Sign-in and roles, home page, schedule, campaign info, planned giving, announcements, training page, People |
| `js/planned-giving-default.js` | Starting planned giving wording, used until supervisors publish their own |
| `supabase/migrations/` | SQL that sets up the tables and access rules |
| `supabase/functions/staff-admin/` | Server function that adds people, resets passwords and removes accounts |
| `images/usu-logo-white.png` | USU wordmark in the header |
| `vendor/` | Supabase client and Mammoth (.docx reader), bundled so no CDN is needed |

## One-time setup in Supabase

1. **Run the SQL.** Supabase dashboard → SQL Editor → paste all of
   `supabase/migrations/20261223120000_ace_staff_and_content.sql` → Run. It creates the `ace_staff` and
   `ace_content` tables, makes the call scripts readable only by signed-in staff, and loads the spring schedule.
2. **Deploy the People function.** In a terminal: `supabase login`, then
   `supabase functions deploy staff-admin --project-ref vdabtckwmvdhxxafrgpe`.
3. **Turn off public sign-ups.** Dashboard → Authentication → Sign In / Providers → turn off
   "Allow new users to sign up". People should only get accounts through Supervisor tools → People.
4. **Add everyone** in Supervisor tools → People (including Jonathan Young if he doesn't have an account yet).

## Updating the site

Edit files, then commit and push to `main`. GitHub Pages republishes automatically within a minute or two.

```powershell
git add -A
git commit -m "Describe the change"
git push
```

Day-to-day changes (scripts, schedule, campaign info, planned giving, announcements, training links, people) do **not** need a code change.
Supervisors make them in **Supervisor tools** on the live site, and they're saved to Supabase.

## Supabase (shared backend)

Tables in the Supabase project set in `js/config.js`:

- `campaign_library`: the call scripts, a single row with `id = 1`. Signed-in staff read it; supervisors write it.
- `ace_content`: one row each for `schedule`, `campaigns`, `planned_giving`, `links` and `announcement` (JSON; `links` holds the Training page and is created the first time it is published; announcements are a list of posts, each with an optional end date and pin). Staff read; supervisors write. The schedule holds a regular weekly schedule plus optional plans for specific weeks (`weeks`, keyed by each week’s Monday).
- `ace_staff`: one row per person, with their email, name and role (`caller`, `lead`, `supervisor`).
- `ace_settings`: supervisor-only settings (the starting password).
- `ace_shift_reports`: shift reports from leads (attendance and notes). Leads see and update their own; supervisors read them all in Supervisor tools → Shift reports and mark them read. Supervisor tools → Weekly hours totals each person’s hours for a week from these reports (late minutes are taken off; call-offs and no-shows get 0) and downloads them as a CSV. Supervisor tools → Attendance shows no-shows, call-offs and late arrivals per person for any dates (a no-show or call-off on approved time off counts as excused).
- `ace_lead_notes`: notes leads send from the Notes page. Leads see their own; supervisors read them all in Supervisor tools → Notes from leads.
- `ace_time_off`: time off requests from anyone on staff (Time off page). People see their own and can cancel a pending one; supervisors approve or deny them in Supervisor tools → Time off requests.
- Storage bucket `ace-files` (private): the training binder PDF (`training-binder.pdf`) shown on the Training page. Signed-in staff can open it through a short-lived link; supervisors replace it in Supervisor tools → Training. Keep internal documents here, not in this public repo.
- `supervisors`: the original supervisor list, still honoured.

The key in `js/config.js` is public by design. Never put a service-role or secret key in this repo.
The `staff-admin` function gets the service-role key from Supabase automatically.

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
