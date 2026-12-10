// Fuse Asset Maintenance – Help / user manual content.
// One how-to per section of the site. Each section has a level:
//   floor = everyone (tablet logins see only these)
//   sup   = supervisors and admins
//   admin = admins only
// To update the manual, edit the text here; the Help page and its printed / PDF copy both come from this file.
window.HELP_GROUPS = [
  { level: 'floor', title: 'On the shop floor', note: 'For everyone who does checks on the tablets.' },
  { level: 'sup', title: 'Supervisors', note: 'Office screens for supervisors and admins.' },
  { level: 'admin', title: 'Admins', note: 'Set-up screens only admins can open.' },
];

window.HELP = [
  // ------------------------------------------------------------------ shop floor
  {
    id: 'signin', level: 'floor', title: 'Signing in and out',
    intro: 'Everyone signs in as themselves, so your name is recorded on every check, skip and report you make.',
    steps: [
      'Type your <b>employee number</b> and your <b>password</b>, then tap <b>Sign in</b>.',
      'Check the top of the screen says <b>Signed in as</b> your name.',
      'When you are done, tap <b>Sign out</b> (top right) so the next person can sign in as themselves.',
    ],
    tips: [
      'Tablet logins sign out on their own after 5 minutes with no taps. A <b>Still there?</b> box counts down the last 60 seconds; tap anywhere on it to stay signed in.',
      'Anything you haven\'t submitted is lost when the tablet signs you out, so finish a check before walking away.',
      'Forgot your password? Ask an admin to reset it. You can\'t change it yourself.',
    ],
  },
  {
    id: 'find', level: 'floor', title: 'Finding a machine',
    intro: 'The main screen (<b>What are you checking?</b>) gives you four ways to get to a machine.',
    steps: [
      '<b>Scan QR code</b>: point the tablet camera at the QR label on the machine.',
      '<b>Pick by department</b>: tap your department, then tap the machine\'s tile.',
      '<b>Pick on the shop map</b>: tap the machine\'s dot (see <a href="#/help?s=map">Using the shop floor map</a>).',
      'Or type the machine tag (for example <b>PB-001</b>) in the <b>Machine tag</b> box and tap <b>Go</b>.',
    ],
    tips: [
      'A tile with an <b>orange border</b> has its daily check due. The bottom line of each tile says whether today\'s daily is done, skipped or due, and lists any other checks that are due.',
      'The <b>paperclip</b> next to a name means the machine\'s manual is uploaded.',
      'Cranes, forklifts and other <b>Shared</b> machines show in every department that uses them, but only need one check. If someone else already did it, it shows done for everyone.',
      'The pills at the bottom (<b>Different department?</b>) switch departments without going back.',
    ],
  },
  {
    id: 'map', level: 'floor', title: 'Using the shop floor map',
    intro: 'A to-scale drawing of the building with a dot on every machine. Tap <b>Shop map</b> at the top of any tablet screen.',
    steps: [
      'Pinch or scroll to zoom, drag to move around, or use <b>+</b>, <b>−</b> and <b>Fit</b> on the right.',
      'Pick which checks to show in <b>Checks</b> (Daily, Weekly, Monthly… or <b>Anything due</b>) and narrow it with <b>Department</b>.',
      'To jump to a machine, type its tag in <b>Find</b> and tap <b>Go</b>.',
      'Tap a dot to bring up that machine, then tap through to log maintenance.',
    ],
    tips: [
      'Dot colors: <b>dark red</b> = Down, <b>yellow</b> = Limited, <b>orange</b> = overdue (a period was missed), <b>blue</b> = due, <b>green</b> = done this period, <b>grey</b> = nothing due.',
      'Vehicles and trailers show as small top-down shapes instead of dots.',
    ],
  },
  {
    id: 'machine', level: 'floor', title: 'The machine screen',
    intro: 'Everything for one machine: its checklists, manuals, and buttons to report a problem or log work.',
    steps: [
      'Under <b>Checklists</b>, each interval shows its status: <b>Due by</b> a date, <b>Done</b>, <b>Skipped</b> or <b>Not due today</b>.',
      'Tap <b>Start check</b> to do a check (see <a href="#/help?s=check">Doing a check</a>).',
      'If a check is due but you can\'t do it, tap <b>Can\'t do it? Skip</b> (see <a href="#/help?s=skip">Skipping a check</a>).',
      'Under <b>Manuals</b>, tap <b>Open manual</b> to open the PDF in a new tab.',
      '<b>Recent</b> at the bottom shows the last few checks and problems.',
    ],
    tips: [
      'A check already done can be done again with <b>Do it again</b>; both are kept.',
      'A <b>Draft – not approved</b> tag means the checklist hasn\'t been released yet. You can still do it.',
      'If the machine is marked <b>Down</b>, nothing is due and down days never count as missed. Checks can still be logged if needed.',
    ],
  },
  {
    id: 'check', level: 'floor', title: 'Doing a check',
    intro: 'Answer every item, then submit. The record is saved with your name and the time; it can\'t be changed later.',
    steps: [
      'Read each item and tap <b>Yes</b> or <b>No</b>. Items are worded so the passing answer turns <b>green</b>; a failing answer turns <b>red</b>.',
      'For readings (hour meter, pressure, conductivity), type the number in the box. A reading outside the allowed range counts as a fail.',
      'For every failed item, type <b>What did you find?</b> (required). You can add up to 3 photos with <b>📷 Add a photo</b> so the supervisor can see it.',
      'Need the manual? Tap <b>Manual page</b> under the item to see the OEM page it comes from. Tap the picture to zoom.',
      'Add any <b>Other notes</b>, then tap <b>Submit check</b>. It can\'t be tapped until every item is answered (the counter at the top shows how many).',
      'If anything failed, the tablet asks <b>Can the machine still run?</b> Tap <b>Yes, fine</b>, <b>Limited</b> or <b>Down</b>, then <b>Continue</b>.',
    ],
    tips: [
      'A check with a failed item still counts as done. It also goes to the Exceptions page so the supervisor can follow up.',
      'Forklifts and telehandlers ask for the hour meter on every check; vehicles ask for the odometer on the pre-trip.',
    ],
  },
  {
    id: 'skip', level: 'floor', title: 'Skipping a check',
    intro: 'If a due check can\'t be done, record why instead of leaving it. A check with nothing logged becomes "missed" once its period ends.',
    steps: [
      'On the machine screen, tap <b>Can\'t do it? Skip</b> next to the check.',
      'Pick the reason: <b>Machine is down</b>, <b>Machine isn\'t being used</b>, <b>No time / short staffed</b>, <b>Missing parts or tools</b>, or <b>Other</b>.',
      'Type a note (required) and say whether it will be made up.',
      'Tap <b>Submit skip</b>. Changed your mind? Tap <b>Do the check instead</b>.',
    ],
    tips: [
      '"Machine is down" and "Machine isn\'t being used" skips close on their own. Every other reason goes to the supervisor to review.',
    ],
  },
  {
    id: 'problem', level: 'floor', title: 'Reporting a problem',
    intro: 'Use this any time something is wrong with a machine, even outside a check.',
    steps: [
      'On the machine screen, tap <b>Report a problem</b>.',
      'Tap whether it can still run: <b>Yes, fine</b>, <b>Limited</b> or <b>Down</b>.',
      'Pick the kind of problem and type <b>What happened?</b>',
      'Tick <b>Machine is locked out / tagged out</b> if it is.',
      'Tap <b>Send report</b>. The machine\'s status changes right away on every screen and the map.',
    ],
    tips: [
      'Marking a machine Down stops its checks coming due. When it\'s fixed, log the repair and set it back to Running (see next section).',
    ],
  },
  {
    id: 'logwork', level: 'floor', title: 'Logging work and vehicle service',
    intro: 'Repairs, PM, calibration and other work that isn\'t a checklist go in the machine\'s history this way.',
    steps: [
      'On the machine screen, tap <b>Log other work</b>. For vehicles and trailers, use the <b>Log service</b> buttons (Oil change, Tires, Other vehicle service).',
      'Pick the <b>Type</b> and type <b>What was done</b>.',
      'Vehicles: enter the <b>Odometer</b> reading (required).',
      'Add details, check the <b>Date</b> (today or earlier), and if the machine was Down or Limited and is fixed, tick <b>is fixed – mark it Running</b>.',
      'Tap <b>Save</b>. It shows in the machine\'s history with your name.',
    ],
    tips: [
      'Vehicle mileage comes from the pre-trip check and service odometer readings, so enter the number every time.',
    ],
  },

  // ------------------------------------------------------------------ supervisors
  {
    id: 'dashboard', level: 'sup', title: 'Dashboard',
    intro: 'Your starting screen in the office: what needs you today, for the departments you cover.',
    steps: [
      '<b>Your to-do</b> lists exceptions waiting for your review. Tap <b>Review now</b> to go straight to them.',
      'The tiles show machines down, daily checks left today, exceptions needing review, machines with no checklist, and checks done this period.',
      '<b>By department</b> breaks it down per department; <b>Recent activity</b> shows the latest checks and reports.',
    ],
    tips: [
      'You only see your own departments (set by an admin on Admin › Logins), plus shared machines used by them. The Maintenance supervisor sees maintenance checks plant-wide.',
      'The menu on the left also has <b>Tablet check-in</b>, so you can do checks from the office.',
    ],
  },
  {
    id: 'machines', level: 'sup', title: 'Machines and Departments',
    intro: 'The office list of every machine, and the page for each one.',
    steps: [
      'Open <b>Machines</b>. Use <b>Search</b>, <b>Department</b> and status filters, then <b>Filter</b>.',
      'Tap a machine to open its page: checklists with revision and status, full history, manuals, and the shop-floor link.',
      'To change status, use <b>Change status</b>: pick the new status, add a note and your name, then <b>Save status</b>.',
      'To record work from the office, use <b>Log maintenance</b>, then <b>Add to history</b>.',
      '<b>Departments</b> shows each department\'s daily checks today and exceptions to review; <b>View machines →</b> opens its list.',
    ],
    tips: [
      '<b>Copy link</b> and <b>Print label</b> under <b>Shop-floor link</b> give the machine\'s QR code. Print label prints one 3 × 2 in label (Brady B33-19-423) on the i3300: in the print box pick the Brady, Margins None, Scale 100. The QR is optional: typing the tag works too.',
      'Vehicles have a <b>Mileage and service</b> table with <b>Download CSV</b>.',
    ],
  },
  {
    id: 'exceptions', level: 'sup', title: 'Reviewing exceptions',
    intro: 'Every check that was missed, skipped, or done with a failed item lands here. Each one needs a supervisor review (ISO 9001 corrective action).',
    steps: [
      'Open <b>Exceptions</b>. The number on the menu is how many still need review.',
      'Use the filters (review status, department, frequency, date range). <b>Missed</b> = the period ended with nothing logged; <b>Skipped</b> = done with a reason; <b>Failed items</b> = check done, at least one item failed.',
      'Tap <b>Review</b> on a row and pick the action: <b>Acknowledged</b>, <b>Made up / done later</b>, <b>Corrective action taken</b>, or (failed checks only) <b>Sent to Maintenance</b>.',
      'Type the note (required) and tap <b>Save review</b>.',
      'For a missed daily or weekly on a machine that simply wasn\'t run, tap <b>Not used</b>. It clears as "Machine not used" with no note needed.',
    ],
    tips: [
      '<b>Sent to Maintenance</b> emails the failed check, your note and any photos to the Maintenance address. <b>Email again</b> resends it.',
      'Photos from failed items open from the row. Missed checks are saved for good once missed.',
      '<b>Why checks get skipped</b> and <b>Repeat exceptions</b> (3 or more in the period) help spot problem machines. <b>Export CSV</b> downloads the list.',
    ],
  },
  {
    id: 'safety', level: 'sup', title: 'Monthly OSHA Self-Inspection',
    intro: 'One per department, done by its supervisor in the office screens (not on the tablets). Building Safety owns the form.',
    steps: [
      'Open <b>Safety self-inspection</b> (it shows <b>Due</b> on the menu when one is due) and tap your department.',
      'Fill in the date, <b>Area / Room</b> and <b>Audit performed by</b>.',
      'Answer every item <b>Yes</b>, <b>No</b> or <b>N/A</b>. Every No needs a comment.',
      'Not done yet? Tap <b>Save and finish later</b> and pick it back up from the same page.',
      'Tap <b>Submit inspection</b> when finished.',
    ],
    tips: [
      'Due by the 3rd Thursday of each month. You get an email the Monday 10 days before, and a reminder the Monday of the due week if it isn\'t done by the Friday before. Building Safety is copied.',
      'Any No sends it to Exceptions as "at least one item failed." Not submitted by the due date = missed.',
      '<b>History</b> and <b>See it with all answers</b> show past inspections.',
    ],
  },
  {
    id: 'reports', level: 'sup', title: 'Reports',
    intro: 'Proof the maintenance is being done: every check, by interval, with every question and answer.',
    steps: [
      'Open <b>Reports</b>. Under <b>Build a report</b>, pick the <b>Time frame</b>.',
      'Under <b>Report on</b>, pick a <b>Department</b> or <b>One machine</b>.',
      'Pick the <b>Format</b>: <b>Excel (.xlsx)</b>, <b>PDF</b>, or <b>View on screen</b>, then tap <b>Build report</b>.',
      'On screen, tap <b>show answers</b> under any check to see every question and answer.',
      'A PDF opens in a new tab to look at. To keep it, click <b>Save as PDF</b> and choose "Save as PDF" as the printer.',
    ],
    tips: [
      'Each check is split by interval and marked done, failed, skipped, missed or due. Answers show exactly as given on the floor, against the checklist revision in use then; any correction shows with who made it.',
      'Admins also get the Completed checks, Compliance summary, Safety equipment log, Vehicles, and Repairs & downtime reports.',
    ],
  },
  {
    id: 'email', level: 'sup', title: 'The exception email',
    intro: 'A daily email of what needs attention in the departments you cover.',
    steps: [
      'It goes out on workdays (not weekends or shop holidays) at the time set on Admin › Email.',
      'It lists today\'s daily checks not done yet, and the missed, skipped and failed checks waiting for review.',
      'Click through to the site and review each one on <b>Exceptions</b>.',
    ],
    tips: [
      'Which departments it covers, and the address it goes to, are set by an admin on Admin › Logins. Nothing ticked = no email.',
    ],
  },

  // ------------------------------------------------------------------ admins
  {
    id: 'people', level: 'admin', title: 'People and logins',
    intro: 'Add employees, give them logins, and control what each person sees.',
    steps: [
      'Open <b>Admin › People</b>. Under <b>Add a person</b>, fill in <b>Employee #</b>, <b>Full name</b>, <b>Department</b> and <b>Job title</b>.',
      'Pick the <b>Login</b> role (<b>tablet</b>, <b>supervisor</b>, <b>admin</b>, or No login) and a <b>Starting password</b>, then <b>Add</b>. They sign in with their employee number.',
      'For someone already listed, use <b>Create login</b> or <b>Reset password</b> in the Login column. To fix a name or department, edit it in the table; it saves when you click away.',
      'Open <b>Admin › Logins</b> to change a role, tick the departments a supervisor sees (or <b>Everything</b>), and set their email.',
      'When someone leaves, <b>Deactivate</b> them on People. Never delete: their history stays and they can\'t sign in.',
    ],
    tips: [
      'Tablet logins only see the floor screens and get no email. Supervisors see only their ticked departments; the <b>Maintenance</b> box covers its biweekly-and-longer checks in every department.',
      'Click any column heading on People or Logins to sort; click again to reverse.',
      'Every Admin tab with a list (Checklists, Machines, People, Holidays, Departments, Logins) has a <b>search box</b> above it. Type a name, tag, FA #, employee # or department and only matching rows show; every word typed has to match. Tap the × to clear it.',
    ],
  },
  {
    id: 'admin-machines', level: 'admin', title: 'Adding and editing machines',
    intro: 'Every machine, vehicle and safety item (eyewash, exit light) is a "machine" on the site.',
    steps: [
      'Open <b>Admin › Machines</b>. Tick every department a machine belongs to; it shows in each one. Changes save as soon as you click.',
      'Tap <b>+ Add machine</b> for a new one, or <b>Edit machine</b> on a machine\'s page.',
      'Set the name, parent machine, criticality and departments.',
      'Set <b>Active / Inactive</b>. Inactive keeps the record and history but nothing comes due.',
      'Tap <b>Save</b>.',
    ],
    tips: [
      'To put a machine on the shop map, open the map, tap <b>Place machines</b>, pick the machine, then tap where it sits. Vehicles can be turned 15° or 90°. Tap <b>Done placing</b> when finished.',
    ],
  },
  {
    id: 'checklists', level: 'admin', title: 'Building checklists',
    intro: 'Each machine gets one checklist per interval. Checklists are controlled documents (ISO 9001 7.5.2).',
    steps: [
      'Open <b>Admin › Checklists</b> and tap <b>+ New checklist</b> (or <b>Edit</b> on an existing one).',
      'Pick the <b>Machine</b> and <b>Frequency</b>, and fill in the <b>Title</b>, <b>Document ID</b> and about how many minutes it takes.',
      'Tap <b>+ Add item</b> for each item: <b>Area</b>, <b>Check</b> (the question), and <b>Pass if</b>.',
      'Pick the <b>Answer type</b>: Yes / No, Yes / No / N/A, or Number (set <b>Lowest OK</b>, <b>Highest OK</b> and the <b>Unit</b>). Word items so Yes is the passing answer.',
      'Pick yourself in <b>Approved by</b> to release it, or leave it as a draft. Tick <b>Active</b> so it shows on the shop floor. Save.',
    ],
    tips: [
      'Every save makes a new revision dated today. Old revisions are kept, and each check stores the exact wording it was answered against.',
      'A checklist with no approver shows <b>Not approved</b> everywhere.',
    ],
  },
  {
    id: 'manuals', level: 'admin', title: 'Manuals and manual pages',
    intro: 'Uploaded manuals give machines the paperclip; manual page pictures show under checklist items.',
    steps: [
      'On a machine\'s page, under <b>Manuals</b>, tap <b>+ Add manual</b>. Fill in the title, type and manual number, attach the PDF (up to 50 MB), and tap <b>Save manual</b>.',
      'If the same manual covers other machines, tap <b>Share with machines…</b> and tick them. One PDF is kept and all of them show it.',
      'For checklist page pictures, open <b>Manual pages</b> and tap <b>Upload page pictures</b>. Pick all the picture files at once.',
      'Check each row turns from <b>Missing</b> to <b>Uploaded</b>.',
    ],
    tips: [
      'Picture file names tell the site which page they are, like <b>accurpress-ed5__p151.jpg</b>, so there is nothing to type.',
      'Manuals and page pictures are private: only signed-in people can see them.',
    ],
  },
  {
    id: 'outside', level: 'admin', title: 'Outside inspections',
    intro: 'Inspections done by an outside company, such as the annual overhead crane inspections.',
    steps: [
      'Open <b>Outside inspections</b>. Under <b>Add an outside service</b>, pick the machine, the service, the vendor and how often (<b>Every (months)</b>).',
      'After a visit, tap <b>Log a visit</b>. Tick every machine the visit covered.',
      'Enter the date, vendor and result (<b>Passed</b> or <b>Failed / needs repair</b>), attach the vendor\'s report (PDF or photo, up to 25 MB), and save.',
    ],
    tips: [
      'A passed visit sets the next due date automatically. A failed one keeps the current due date until a passing visit is logged.',
      'To stop tracking a service, open its <b>Details</b> and untick <b>Active</b>.',
    ],
  },
  {
    id: 'settings', level: 'admin', title: 'Holidays, departments and email settings',
    intro: 'Site-wide settings on the Admin tabs.',
    steps: [
      '<b>Holidays</b>: the standard shop holidays fill in automatically each year. Add any extra day off (like Christmas Eve) with its date and name. Daily checks aren\'t due those days and no exception email goes out.',
      '<b>Departments</b>: add, rename or delete departments and set their list order. A rename carries over to every machine, person and login.',
      '<b>Email</b>: turn the daily report on or off and set the send time. Use <b>Test mode</b> with a test address to send everything to yourself first.',
      'Also on <b>Email</b>: set the <b>Maintenance address</b>, <b>Send a test email</b>, or <b>Preview their report</b> for any supervisor. <b>Recent emails</b> shows what went out.',
    ],
    tips: [
      'To add a Monthly OSHA Self-Inspection for another department, use <b>Add self-inspection</b> on the Safety self-inspection page. <b>Email me the due notice</b> previews this month\'s emails.',
    ],
  },
  {
    id: 'corrections', level: 'admin', title: 'Fixing a mistake (corrections)',
    intro: 'Records can\'t be edited or deleted (ISO 9001 7.5.3). A correction sits beside the original instead.',
    steps: [
      'Open the machine\'s page and find the record in <b>History</b>.',
      'Tap <b>Add correction</b>, then type what\'s wrong with the record and what\'s correct.',
      'Tap <b>Save correction</b>. It shows next to the original, and on reports, with your name and the time.',
    ],
    tips: [],
  },
];
