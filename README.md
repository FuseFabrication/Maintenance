# Fuse Asset Maintenance

Maintenance logging for the machines at Fuse Fabrication. It's a static website (GitHub → Netlify) backed by a Supabase database. There's no build step.

## What it does

**Shop floor map**
- **Clickable layout.** "Shop floor map" (on the dashboard and in the menu) opens a to-scale drawing of the building, with a dot on every machine.
- **Dot colors.** Dark red means down, yellow means limited, orange means the daily check is due, green means it's been checked today, and grey means no daily check is due.
- **Moving around.** Pinch or scroll to zoom, drag to move, or use + / − / Fit. Find jumps to a tag, and the department picker fades out the other departments' machines.
- **Picking a machine.** Tap a dot to bring up that machine, then tap **Log maintenance**. If nobody has picked their name yet, the tablet asks for it first.
- **Placing machines.** Supervisors use **Place machines** to put a machine on the map or move it: pick the machine, then tap the spot. The drawing is `shop-layout.svg`, where 1 unit = 1 foot, west is at the bottom and north is on the left.

**Shop floor (shared tablets): Tablet check-in**
- **Who's doing the maintenance?** Each person taps their name before logging anything. After 10 minutes without a tap, the tablet returns to this screen.
- **Pick a machine.** Type the tag (for example `PB-001`), tap the machine's tile, or scan its QR label with the tablet camera.
- **Run a checklist.** Each item gets a big Yes / No answer, and a No needs a note. If anything fails, the tablet asks whether the machine can still run.
- **Skip a check.** The person has to give a reason and a note, and say whether it will be made up.
- **Report a problem.** This sets the machine to Running, Limited or Down and records whether it's locked out.
- **Log other work.** Repairs and similar jobs go here, with an option to mark the machine back to Running.
- **Shared machines.** Cranes, forklifts and compressors show up in every department that uses them. They only need one check per period.

**Office**
- **Dashboard.** Machines down, daily checks left today, exceptions to review, completion for each frequency, a table by department, and recent activity.
- **Machines and Departments.** Machines are grouped by owner department, with shared machines listed too.
- **Machine page.** Shows checklists with their revision, the full history, change status, log maintenance, corrections, the shop-floor link and QR code, and a printable label.
- **Exceptions.** Lists every skipped, missed or failed check. Supervisors review each one by acknowledging it, noting it was made up, or recording a corrective action. Exports to CSV.
- **Admin (supervisors).** Checklist editor with revisions, machines, people, holidays, and logins (admins only).

## ISO 9001 notes

- **Records can't be edited or deleted.** Inspections, skips, problems, status changes, maintenance logs and reviews can only be added. Mistakes get a *correction* that sits next to the original (7.5.3).
- **No back-dating.** The database sets the time and the period a check counts for, so the tablet clock doesn't matter.
- **Every record has a name.** Checks, skips, problems and logs all record who did them, and which login (tablet) was used.
- **Controlled checklists (7.5.2).** Each checklist has a document ID, revision, effective date and approver. Any edit creates a new revision, and old revisions are kept. Every inspection stores the exact wording it was answered against. A checklist with no approver shows as **Not approved**.
- **Exceptions and corrective action (10.2).** Missed periods are found automatically. "Machine down" and "not in use" skips close on their own. Everything else waits for a supervisor's review with a note.
- **Monitoring (9.1).** The dashboard and exceptions pages, plus their CSV exports, are the evidence for management review.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | The app |
| `help.js` | Help page / user manual text (one how-to per section, by role). Edit here to update the manual |
| `config.js` | Supabase URL and publishable key, time zone, tablet timeout |
| `supabase/schema.sql` | Database tables, rules and views |
| `supabase/seed.sql` | Starting data: 9 departments, 50 machines, the Mazak daily checklist |
| `supabase/shop_map.sql` | Map position columns, plus where each machine sits on the map |
| `shop-layout.svg` | The shop floor drawing, traced from ExistingBuilding.idw |

## Setup

### 1. GitHub
Upload these files to the repo, replacing the old ones. Delete `dates.js`, which isn't used any more. Netlify redeploys on its own. Leave the publish directory as the repo root, with no build command.

### 2. Database (one time)
In Supabase, open **SQL Editor → New query**. Paste all of `supabase/schema.sql` and click **Run**. Then do the same with `supabase/seed.sql`.

For the shop floor map, also run `supabase/shop_map.sql`. It only fills in positions that are empty, so it never moves a machine you've placed by hand.

`schema.sql` removes the first version's `equipment`, `tasks` and `log` tables, which were empty, and keeps `holidays`. Both files are safe to run again.

### 3. Logins
Turn sign-ups off in **Authentication → Providers → Email → Allow new users to sign up**, so only people you create can get in.

Logins are made on the site, on **Admin → People** (admins only):
- **New person:** fill in employee #, name and department, pick a login role (`tablet`, `supervisor` or `admin`, or *No login*) and a starting password, then **Add**. They sign in with their employee number and that password.
- **Existing person:** use **Create login** or **Reset password** in the Login column.
- **Supervisors:** set which departments they see on **Admin → Logins**.
- **Leavers:** **Deactivate** them on People. They can't sign in, and their history stays.

This works through the `manage-login` function in `supabase/functions/manage-login/` (deployed to Supabase). It runs on Supabase's servers, so the secret key never reaches the browser, and it only answers admin logins. Logins are stored as `<employee number>@fuse.example.com` in Supabase Authentication.

Click any column heading on the People and Logins tables to sort by it; click again to reverse.

### 4. Fill it in
1. **People.** On **Admin → People**, add everyone who does maintenance, with their department and login.
2. **Checklists.** On **Admin → Checklists → New checklist**, add one per machine per frequency. Put your name in **Approved by** to release it.
3. **Holidays.** On **Admin → Holidays**, add the days the shop is closed so daily checks aren't marked missed.
4. **QR labels (optional).** On each machine page, click **Print label**.
5. **Tablets.** On each tablet, pick the department under **This tablet is in** on the name screen.

## Exception report email
An email goes to supervisors and admins at **11:30 am** on workdays (not on shop holidays). It lists today's daily checks that aren't done yet, plus new missed, skipped and failed checks to review. Each person only sees their own departments. No email is sent when there's nothing to show.

- **Sending:** Resend, from `maintenance@notifications.fusefab.com`. The Resend key is stored in Supabase as the Edge Function secret `RESEND_API_KEY`, never in this repo. A `MAIL_FROM` secret overrides the sender.
- **Code:** `supabase/functions/notify/` (deployed to Supabase as `notify`) and `supabase/email_report.sql` (run once in the SQL Editor). A scheduled job runs every 15 minutes on weekdays, and the function sends once a day at or after 11:30 Eastern.
- **Settings:** **Admin → Email** (admins only). Turn the report on or off, use test mode (everything goes to one test address), send a test email, preview anyone's report, add each person's email address, and see recent emails.

## How due dates work
- **Daily:** due every weekday (Monday–Friday) except holidays.
- **Weekly:** Monday through Sunday.
- **Monthly:** the calendar month.
- **Semi-annual:** January–June and July–December.
- **Annual:** the calendar year.

A period counts as **missed** if it ended with no check and no skip recorded. Checklists only count from the day they're created. While a machine is Down, its missed checks aren't flagged.

To change the time zone, update it in `config.js` and in the `shop_today` and `shop_date` functions in `schema.sql`. Work days are set in `is_workday`.
