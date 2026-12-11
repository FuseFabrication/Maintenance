// Fuse Asset Maintenance – email notifications.
// Actions:
//   alerts  – send queued instant alerts (machine down, lockout/tagout, failed safety item). Run by the scheduler every minute.
//   digest  – the daily exception report, at the time set on Admin › Email. Run by the scheduler every 15 minutes on weekdays; sends once a day,
//             at or after the configured local time, and never on shop holidays.
//   test    – admin: send one plain test email.
//   preview – admin: build one person's report right now and send it only to the admin (or the test address).
//   self_inspection – Monday due notice / reminder for the Monthly OSHA Self-Inspection (scheduler, every 15 min on Mondays).
//   self_inspection_preview – admin: send this month's notice or reminder for every department to the admin only.
//   to_maintenance – supervisor/admin: email a failed check (with its photos attached) to the Maintenance address,
//             after they saved a "Sent to Maintenance" review on it. Body: { action, review_id }.
// Sending: uses Postmark when POSTMARK_TOKEN is set, otherwise Resend when RESEND_API_KEY is set.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const TZ = "America/New_York";
const DEFAULT_FROM = "Fuse Asset Maintenance <maintenance@notifications.fusefab.com>";
const ORANGE = "#C2410C";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const FREQ: Record<string, string> = { daily: "Daily", semiweekly: "Twice weekly", weekly: "Weekly", biweekly: "Every 2 weeks", monthly: "Monthly", quarterly: "Quarterly", semiannual: "Every 6 months", annual: "Annual", triennial: "Every 3 years" };
const KIND: Record<string, string> = { missed: "Missed", skipped: "Skipped", failed: "Failed item" };

type Settings = { test_mode: boolean; test_address: string; digest_enabled: boolean; alerts_enabled: boolean; digest_hour: number; digest_minute: number; site_url: string; maintenance_email: string };
type Attachment = { filename: string; content: string; contentType: string }; // content is base64
async function settings(): Promise<Settings> {
  const { data, error } = await db.from("email_settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return { digest_minute: 0, ...data } as Settings;
}
function localParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), weekday: p.weekday as string };
}
const dayOf = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
const fmtDay = (iso: string, opts: Intl.DateTimeFormatOptions) => dayOf(iso).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const shortDay = (iso: string) => fmtDay(iso, { weekday: "short", month: "short", day: "numeric" }); // Tue, Dec 1
const fmtWhen = (ts: string) => new Date(ts).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(" AM", " am").replace(" PM", " pm");
function periodText(freq: string, start: string) {
  if (freq === "daily") return shortDay(start);
  if (freq === "weekly" || freq === "semiweekly" || freq === "biweekly") return `Week of ${fmtDay(start, { month: "short", day: "numeric" })}`;
  if (freq === "monthly") return fmtDay(start, { month: "long", year: "numeric" });
  return `Period starting ${fmtDay(start, { month: "short", day: "numeric", year: "numeric" })}`;
}

// ------------------------------------------------------------------ sending
async function deliver(to: string, subject: string, html: string, text: string, files: Attachment[] = []) {
  const from = Deno.env.get("MAIL_FROM") || DEFAULT_FROM;
  const pm = Deno.env.get("POSTMARK_TOKEN"), rs = Deno.env.get("RESEND_API_KEY");
  if (!pm && !rs) return { status: "no_provider", provider: null, provider_id: null, error: "No POSTMARK_TOKEN or RESEND_API_KEY secret is set" };
  try {
    if (pm) {
      const r = await fetch("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": pm },
        body: JSON.stringify({ From: from, To: to, Subject: subject, HtmlBody: html, TextBody: text, MessageStream: "outbound",
          ...(files.length ? { Attachments: files.map((f) => ({ Name: f.filename, Content: f.content, ContentType: f.contentType })) } : {}) }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok || (b.ErrorCode && b.ErrorCode !== 0)) return { status: "failed", provider: "postmark", provider_id: null, error: b.Message || `HTTP ${r.status}` };
      return { status: "sent", provider: "postmark", provider_id: b.MessageID || null, error: null };
    }
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${rs}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html, text, ...(files.length ? { attachments: files.map((f) => ({ filename: f.filename, content: f.content })) } : {}) }),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return { status: "failed", provider: "resend", provider_id: null, error: b.message || `HTTP ${r.status}` };
    return { status: "sent", provider: "resend", provider_id: b.id || null, error: null };
  } catch (e) {
    return { status: "failed", provider: pm ? "postmark" : "resend", provider_id: null, error: String(e) };
  }
}

// Sends one email (redirected to the test address in test mode) and logs it.
// `wrapped` emails already carry their own page layout; others get the plain wrapper.
async function send(s: Settings, kind: string, intended: string, subject: string, bodyHtml: string, bodyText: string, ref: string, wrapped = false, files: Attachment[] = []) {
  let to = intended, subj = subject, html = bodyHtml, text = bodyText;
  if (s.test_mode) {
    if (!String(s.test_address || "").includes("@")) {
      await db.from("email_log").insert({ kind, to_address: "", intended_for: intended, subject, test: true, status: "failed", error: "Test mode is on but no test address is set", ref });
      return { status: "failed" };
    }
    to = s.test_address;
    subj = `[TEST] ${subject}`;
    const banner = `<div style="background:#FEF3C7;border:1px solid #F59E0B;padding:8px 12px;margin:0 0 14px;font:13px Arial,sans-serif;color:#1C1917">Test mode: this would have gone to <b>${esc(intended)}</b>.</div>`;
    html = wrapped ? html.replace("<!--BANNER-->", banner) : banner + html;
    text = `[Test mode: this would have gone to ${intended}]\n\n` + bodyText;
  }
  const r = await deliver(to, subj, wrapped ? html : wrap(html, s), text, files);
  await db.from("email_log").insert({ kind, to_address: to, intended_for: intended, subject: subj, test: s.test_mode, provider: r.provider, provider_id: r.provider_id, status: r.status, error: r.error, ref });
  return r;
}

function wrap(inner: string, s: Settings) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F5F5F4">
  <div style="max-width:640px;margin:0 auto;padding:20px;font:14px/1.45 Arial,Helvetica,sans-serif;color:#1C1917">
  <div style="font-weight:700;font-size:16px;margin-bottom:12px">Fuse Asset Maintenance</div>
  <div style="background:#fff;border:1px solid #E7E5E4;border-radius:8px;padding:18px 20px">${inner}</div>
  <div style="color:#78716C;font-size:12px;margin-top:12px">Sent by the maintenance site · <a href="${esc(s.site_url)}" style="color:#78716C">${esc(s.site_url)}</a>. To change what you receive, ask an admin (Admin › Logins).</div>
  </div></body></html>`;
}
const link = (s: Settings, hash: string) => s.site_url.replace(/#.*$/, "").replace(/\/?$/, "/") + "#" + hash;

// ------------------------------------------------------------------ alerts
const ALERT_TITLE: Record<string, string> = { down: "Machine down", loto: "Locked/tagged out", safety_fail: "Safety check failed" };
async function runAlerts(s: Settings) {
  if (!s.alerts_enabled) {
    // While alerts are off, clear the queue so turning them on later doesn't send a pile of old alerts.
    await db.from("email_alerts").update({ processed_at: new Date().toISOString() }).is("processed_at", null);
    return { skipped: "alerts off" };
  }
  // Claim the queue first so a slow run is never sent twice.
  const { data: rows, error } = await db.from("email_alerts").update({ processed_at: new Date().toISOString() }).is("processed_at", null).select("*");
  if (error) throw error;
  let sent = 0;
  for (const a of rows || []) {
    const { data: asset } = await db.from("assets").select("id,name,department,location,status").eq("id", a.asset_id).maybeSingle();
    let check = "";
    if (a.checklist_id) {
      const { data: c } = await db.from("checklists").select("title,frequency").eq("id", a.checklist_id).maybeSingle();
      if (c) check = `${c.title} (${FREQ[c.frequency] || c.frequency})`;
    }
    const { data: rec } = await db.rpc("email_recipients", { p_kind: "alert", p_asset: a.asset_id, p_checklist: a.checklist_id });
    const name = asset ? `${asset.id} · ${asset.name}` : a.asset_id;
    const subject = `${ALERT_TITLE[a.kind]}: ${name}`;
    const when = new Date(a.created_at).toLocaleString("en-US", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" });
    const lines = [
      ["What", ALERT_TITLE[a.kind]],
      ["Machine", name],
      ["Department", asset?.department || ""],
      ["Location", asset?.location || ""],
      ...(check ? [["Checklist", check]] : []),
      ["Reported by", a.by_name || ""],
      ["When", when],
      [a.kind === "safety_fail" ? "Failed items" : "Details", a.detail || ""],
    ];
    const html = `<div style="font-size:17px;font-weight:700;color:#B91C1C;margin-bottom:10px">${esc(ALERT_TITLE[a.kind])}</div>
      <table style="border-collapse:collapse;width:100%">${lines.map(([k, v]) => `<tr><td style="padding:5px 10px 5px 0;color:#78716C;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:5px 0;white-space:pre-line">${esc(v)}</td></tr>`).join("")}</table>
      <p style="margin:16px 0 0"><a href="${esc(link(s, "/machine/" + encodeURIComponent(a.asset_id)))}" style="background:${ORANGE};color:#fff;padding:9px 14px;border-radius:6px;text-decoration:none;font-weight:700">Open ${esc(a.asset_id)}</a></p>`;
    const text = lines.map(([k, v]) => `${k}: ${v}`).join("\n") + `\n\nOpen: ${link(s, "/machine/" + encodeURIComponent(a.asset_id))}`;
    for (const r of rec || []) { await send(s, "alert", r.email, subject, html, text, a.id); sent++; }
    if (!(rec || []).length) await db.from("email_log").insert({ kind: "alert", to_address: "", subject, test: s.test_mode, status: "no_recipients", ref: a.id });
  }
  return { alerts: (rows || []).length, emails: sent };
}

// ------------------------------------------------------------------ daily exception report (time set on Admin › Email)
type Recipient = { user_id: string; email: string; name: string; role: string; departments: string[] | null; maintenance_all: boolean; all_departments: boolean };
type Report = {
  not_done: { asset_id: string; asset_name: string; department: string; title: string; last_done_at: string | null }[];
  new: { kind: string; asset_id: string; asset_name: string; department: string; title: string; frequency: string; period_start: string; occurred_at: string; detail: string | null; by_name: string | null }[];
  new_total: number;
  older_total: number;
};

// What a report covers comes from the boxes on Admin › Logins (same for admins and supervisors).
function scopeOf(r: Recipient) {
  if (r.all_departments) return { label: "All departments", short: "All departments" };
  const d = r.departments || [];
  return { label: d.join(", "), short: d.join(" / ") };
}
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// Builds the email for one person. Returns null when there's nothing to show.
function buildReport(s: Settings, r: Recipient, d: Report, today: string) {
  const sc = scopeOf(r);
  const counts = { nd: d.not_done.length, missed: 0, skipped: 0, failed: 0 };
  for (const x of d.new) counts[x.kind as "missed" | "skipped" | "failed"]++;
  if (!counts.nd && !d.new_total) return null;

  const hdr = (label: string) => `<th align="left" style="padding:6px 8px;font-size:12px;color:#78716C;font-weight:normal;border-bottom:1px solid #E7E5E4">${label}</th>`;
  const td = (inner: string, w = "") => `<td valign="top" style="padding:8px;font-size:13px;border-bottom:1px solid #E7E5E4${w ? ";width:" + w : ""}">${inner}</td>`;
  const sub = (t: string) => `<div style="color:#78716C;font-size:12px;margin-top:2px">${esc(t)}</div>`;
  const machine = (id: string, name: string, dept: string) => `<b>${esc(id)}</b> ${esc(name)}${r.all_departments || (r.departments || []).length > 1 || r.maintenance_all ? sub(dept || "") : ""}`;
  const chip = (text: string, bg: string, fg: string) => `<span style="display:inline-block;background:${bg};color:${fg};font-size:12px;padding:2px 8px;border-radius:6px;font-weight:bold">${esc(text)}</span>`;
  const section = (chipHtml: string, title: string, note: string, head: string[], rows: string[]) => rows.length ? `
    <div style="margin:22px 0 6px;font-size:14px;font-weight:bold">${chipHtml}&nbsp; ${esc(title)}</div>
    ${note ? `<div style="font-size:12px;color:#78716C;margin:0 0 6px">${esc(note)}</div>` : ""}
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${head.map(hdr).join("")}</tr>${rows.join("")}</table>` : "";

  const ndRows = d.not_done.map((x) => `<tr>${td(machine(x.asset_id, x.asset_name, x.department), "38%")}${td(esc(x.title), "34%")}${td(x.last_done_at ? esc(fmtWhen(x.last_done_at)) : '<span style="color:#78716C">Never</span>')}</tr>`);
  const byKind = (k: string) => d.new.filter((x) => x.kind === k);
  const missedRows = byKind("missed").map((x) => `<tr>${td(machine(x.asset_id, x.asset_name, x.department), "38%")}${td(`${esc(x.title)}${sub(FREQ[x.frequency] || x.frequency)}`, "34%")}${td(esc(periodText(x.frequency, x.period_start)))}</tr>`);
  const skipRows = byKind("skipped").map((x) => `<tr>${td(machine(x.asset_id, x.asset_name, x.department), "38%")}${td(`${esc(x.title)}${sub(FREQ[x.frequency] || x.frequency)}`, "34%")}${td(`${esc(x.detail || "")}${sub(`${x.by_name || ""} · ${fmtWhen(x.occurred_at)}`)}`)}</tr>`);
  const failRows = byKind("failed").map((x) => `<tr>${td(machine(x.asset_id, x.asset_name, x.department), "38%")}${td(`${esc(x.title)}${sub(FREQ[x.frequency] || x.frequency)}`, "34%")}${td(`${esc((x.detail || "").replace(/; /g, "\n")).replace(/\n/g, "<br>")}${sub(`${x.by_name || ""} · ${fmtWhen(x.occurred_at)}`)}`)}</tr>`);

  const tile = (label: string, n: number, bg: string, fg: string) => `<td width="25%" style="padding:0 4px"><div style="background:${bg};border-radius:8px;padding:10px 12px"><div style="font-size:12px;color:${fg}">${label}</div><div style="font-size:22px;font-weight:bold;color:${fg}">${n}</div></div></td>`;
  const reviewUrl = link(s, "/exceptions");
  const more = d.new_total > d.new.length ? `<p style="font-size:13px;margin:12px 0 0">Plus ${plural(d.new_total - d.new.length, "more new exception")} on the Exceptions page.</p>` : "";
  const older = d.older_total ? `<p style="font-size:13px;margin:12px 0 0;color:#1C1917">${plural(d.older_total, "older exception")} from before the last report ${d.older_total === 1 ? "is" : "are"} still waiting for review.</p>` : "";

  const subjectBits = [counts.nd ? `${plural(counts.nd, "daily", "dailies")} not done yet` : "", d.new_total ? `${plural(d.new_total, "exception")} to review` : ""].filter(Boolean);
  const subject = `${sc.short}: ${subjectBits.join(", ")} (${shortDay(today).replace(",", "")})`;

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#F5F5F4">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#F5F5F4"><tr><td align="center" style="padding:20px 10px">
<table width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border:1px solid #E7E5E4;border-radius:10px;font-family:Arial,Helvetica,sans-serif;color:#1C1917">
<tr><td style="background:${ORANGE};color:#ffffff;padding:14px 20px;border-radius:10px 10px 0 0">
  <table width="100%" cellpadding="0" cellspacing="0"><tr><td style="color:#fff;font-size:16px;font-weight:bold">Fuse Asset Maintenance</td><td align="right" style="color:#fff;font-size:13px">Exception report · ${esc(shortDay(today).replace(",", ""))}</td></tr></table>
</td></tr>
<tr><td style="padding:18px 20px">
  <!--BANNER-->
  <p style="margin:0 0 14px;font-size:14px;line-height:1.5">Here's where <b>${esc(sc.label)}</b> stands as of ${s.digest_hour > 12 ? s.digest_hour - 12 : s.digest_hour}:${String(s.digest_minute).padStart(2, "0")} today: daily checks that aren't done yet, plus exceptions since the last report that need your review.</p>
  <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 -4px"><tr>
    ${tile("Not done yet", counts.nd, "#F5F5F4", "#1C1917")}${tile("Missed", counts.missed, "#FEE2E2", "#991B1B")}${tile("Skipped", counts.skipped, "#FEF3C7", "#92400E")}${tile("Failed items", counts.failed, "#DBEAFE", "#1E40AF")}
  </tr></table>
  ${section(chip("Heads-up", "#F5F5F4", "#44403C"), "Today's daily checks not done yet", "Not missed yet. These only become missed if the day ends without a check or skip.", ["Machine", "Check", "Last done"], ndRows)}
  ${section(chip("Missed", "#FEE2E2", "#991B1B"), "No check or skip recorded", "", ["Machine", "Check", "Period"], missedRows)}
  ${section(chip("Skipped", "#FEF3C7", "#92400E"), "Reason given by the floor", "", ["Machine", "Check", "Reason"], skipRows)}
  ${section(chip("Failed item", "#DBEAFE", "#1E40AF"), "Check done, at least one item failed", "", ["Machine", "Check", "Failed item"], failRows)}
  ${more}${older}
  <table width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 6px"><tr><td align="center">
    <a href="${esc(reviewUrl)}" style="display:inline-block;background:${ORANGE};color:#ffffff;font-size:14px;font-weight:bold;padding:10px 22px;border-radius:8px;text-decoration:none">Review exceptions</a>
  </td></tr></table>
</td></tr>
<tr><td style="border-top:1px solid #E7E5E4;padding:12px 20px;font-size:12px;color:#78716C;line-height:1.6">
  "Machine down" and "not in use" skips close on their own and aren't listed. "Each day used" checks and down machines are left out of the not-done list.
  You get this email because your login is set to ${esc(sc.label)} on the maintenance site. It's sent at ${s.digest_hour > 12 ? s.digest_hour - 12 : s.digest_hour}:${String(s.digest_minute).padStart(2, "0")} on workdays (not on shop holidays), and not at all when there's nothing to show. To change what you receive, ask an admin (Admin › Logins).
</td></tr>
</table></td></tr></table></body></html>`;

  const line = (t: string) => t;
  const text = [
    `Fuse Asset Maintenance – exception report, ${shortDay(today)} (${sc.label})`,
    "",
    `Not done yet: ${counts.nd} · Missed: ${counts.missed} · Skipped: ${counts.skipped} · Failed items: ${counts.failed}`,
    ...(d.not_done.length ? ["", "TODAY'S DAILY CHECKS NOT DONE YET (not missed yet)", ...d.not_done.map((x) => line(`- ${x.asset_id} ${x.asset_name}: ${x.title} (last done ${x.last_done_at ? fmtWhen(x.last_done_at) : "never"})`))] : []),
    ...(byKind("missed").length ? ["", "MISSED", ...byKind("missed").map((x) => `- ${x.asset_id} ${x.asset_name}: ${x.title} (${periodText(x.frequency, x.period_start)})`)] : []),
    ...(byKind("skipped").length ? ["", "SKIPPED", ...byKind("skipped").map((x) => `- ${x.asset_id} ${x.asset_name}: ${x.title} – ${x.detail || ""} (${x.by_name || ""}, ${fmtWhen(x.occurred_at)})`)] : []),
    ...(byKind("failed").length ? ["", "FAILED ITEM", ...byKind("failed").map((x) => `- ${x.asset_id} ${x.asset_name}: ${x.title} – ${x.detail || ""} (${x.by_name || ""}, ${fmtWhen(x.occurred_at)})`)] : []),
    ...(d.older_total ? ["", `${plural(d.older_total, "older exception")} still waiting for review.`] : []),
    "",
    `Review exceptions: ${reviewUrl}`,
  ].join("\n");

  return { subject, html, text };
}

// Start of "new": the last time the report ran (any earlier day), or 24 hours ago.
async function reportSince(today: string) {
  const { data } = await db.from("email_log").select("created_at").eq("kind", "digest").neq("ref", today)
    .in("status", ["sent", "nothing_to_send"]).order("created_at", { ascending: false }).limit(1);
  return data && data[0] ? data[0].created_at : new Date(Date.now() - 864e5).toISOString();
}

async function runDigest(s: Settings) {
  const now = localParts();
  if (!s.digest_enabled) return { skipped: "report email is off" };
  if (["Sat", "Sun"].includes(now.weekday)) return { skipped: "weekend" };
  if (now.hour * 60 + now.minute < s.digest_hour * 60 + s.digest_minute) return { skipped: `not ${s.digest_hour}:${String(s.digest_minute).padStart(2, "0")} yet` };
  const { count: hol } = await db.from("holidays").select("day", { count: "exact", head: true }).eq("day", now.date);
  if (hol) return { skipped: "shop holiday" };
  const label = `Exception report – ${shortDay(now.date).replace(",", "")}`;
  // Today's report is finished once a run is marked done (or a nothing-to-send row exists).
  const { count: doneRuns } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "digest_run").eq("ref", now.date).eq("status", "done");
  const { count: quietDay } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "digest").eq("ref", now.date).eq("status", "nothing_to_send");
  if (doneRuns || quietDay) return { skipped: "already ran today" };
  // A run that hit errors is marked "partial" and tried again on the next scheduler call, at most 3 tries a day
  // (a run that crashed and was left "running" counts as a try too).
  const { count: tries } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "digest_run").eq("ref", now.date).in("status", ["partial", "failed", "running"]);
  if ((tries || 0) >= 3) return { skipped: "stopped after 3 tries today" };
  // Claim today's run first so two overlapping scheduler calls can't both send.
  const { data: claim, error: ce } = await db.from("email_log").insert({ kind: "digest_run", to_address: "", subject: label, test: s.test_mode, status: "running", ref: now.date }).select("id").single();
  if (ce) throw ce;
  const finish = (status: string, error: string | null = null) => db.from("email_log").update({ status, error }).eq("id", claim.id);
  // A claim older than 10 minutes that never finished is ignored, so a crashed run gets retried.
  const { data: others } = await db.from("email_log").select("id,created_at").eq("kind", "digest_run").eq("ref", now.date)
    .eq("status", "running").gte("created_at", new Date(Date.now() - 6e5).toISOString()).order("created_at").limit(1);
  if (others && others[0] && others[0].id !== claim.id) { await finish("skipped", "another run was already sending"); return { skipped: "another run is already sending" }; }

  try {
    const since = await reportSince(now.date);
    const { data: rec, error } = await db.rpc("email_recipients", { p_kind: "digest" });
    if (error) throw error;
    // People who already got today's report (from an earlier, interrupted try) are not sent it again.
    const { data: already } = await db.from("email_log").select("intended_for").eq("kind", "digest").eq("ref", now.date).eq("status", "sent");
    const gotIt = new Set((already || []).map((x) => String(x.intended_for || "").toLowerCase()));
    let sent = 0, quiet = 0, alreadySent = 0;
    const errors: string[] = [];
    for (const r of (rec || []) as Recipient[]) {
      if (gotIt.has(String(r.email || "").toLowerCase())) { alreadySent++; continue; }
      // One person's problem doesn't stop everyone else's report.
      try {
        const { data: d, error: e2 } = await db.rpc("exception_report_for", { p_user: r.user_id, p_since: since });
        if (e2) throw e2;
        const m = buildReport(s, r, d as Report, now.date);
        if (!m) { quiet++; continue; }
        const res = await send(s, "digest", r.email, m.subject, m.html, m.text, now.date, true);
        if (res.status === "sent") sent++; else errors.push(`${r.name}: ${res.status}`);
      } catch (e) {
        const msg = (e as { message?: string }).message || String(e);
        errors.push(`${r.name}: ${msg}`);
        await db.from("email_log").insert({ kind: "digest", to_address: "", intended_for: r.email, subject: `${label} (${r.name})`, test: s.test_mode, status: "failed", error: msg, ref: now.date });
      }
    }
    // Record that today's report ran, even if nobody needed an email, so the scheduler doesn't run it again.
    if (!sent && !alreadySent && !errors.length) await db.from("email_log").insert({ kind: "digest", to_address: "", subject: label, test: s.test_mode, status: "nothing_to_send", ref: now.date });
    await finish(errors.length ? "partial" : "done", errors.length ? errors.join("; ").slice(0, 1000) : null);
    return { reports: sent, quiet, already_sent: alreadySent, errors: errors.length, recipients: (rec || []).length };
  } catch (e) {
    await finish("failed", ((e as { message?: string }).message || String(e)).slice(0, 1000));
    throw e;
  }
}

// Admin preview: one person's report as of right now, sent only to the admin (or the test address).
async function runPreview(s: Settings, admin: { user_id: string; email: string; name: string }, forUser: string | null, to: string) {
  const now = localParts();
  const uid = forUser || admin.user_id;
  const { data: p, error } = await db.from("profiles").select("user_id,email,display_name,login_id,role,departments,maintenance_all,all_departments").eq("user_id", uid).maybeSingle();
  if (error) throw error;
  if (!p) return { error: "Login not found" };
  const r: Recipient = { user_id: p.user_id, email: p.email || "", name: p.display_name || p.login_id, role: p.role, departments: p.departments, maintenance_all: p.maintenance_all, all_departments: p.all_departments };
  const { data: d, error: e2 } = await db.rpc("exception_report_for", { p_user: uid, p_since: await reportSince(now.date) });
  if (e2) throw e2;
  const m = buildReport(s, r, d as Report, now.date);
  if (!m) return { status: "nothing_to_send", message: `Nothing to show for ${r.name} right now, so no email would go out.` };
  const banner = `<div style="background:#FEF3C7;border:1px solid #F59E0B;padding:8px 12px;margin:0 0 14px;font:13px Arial,sans-serif;color:#1C1917">Preview: this is ${esc(r.name)}'s report as of now${r.email ? ` (normally sent to <b>${esc(r.email)}</b>)` : " (no email address set for them yet)"}.</div>`;
  const res = await deliver(to, `[PREVIEW] ${m.subject}`, m.html.replace("<!--BANNER-->", banner), `[Preview of ${r.name}'s report]\n\n` + m.text);
  await db.from("email_log").insert({ kind: "preview", to_address: to, intended_for: r.email || r.name, subject: `[PREVIEW] ${m.subject}`, test: true, provider: res.provider, provider_id: res.provider_id, status: res.status, error: res.error });
  return res;
}

// ------------------------------------------------------------------ monthly OSHA self-inspection emails
// Due by the 3rd Thursday of the month. Run by the scheduler every 15 minutes on Mondays; sends at or after
// the report time set on Admin › Email (same as the exception report), once per inspection per email:
//   notice   – the Monday 10 days before the due Thursday
//   reminder – the Monday of the due week, only if it still isn't submitted
// To: the department's supervisor(s). Cc: Building Safety's supervisor(s) (the owner, e.g. Kati).
// Uses the report email switch (Admin › Email) and test mode like every other email.
const isoAdd = (iso: string, n: number) => { const d = dayOf(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function thirdThursday(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1, 12));
  const d = 1 + ((4 - first.getUTCDay() + 7) % 7) + 14;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const longDay = (iso: string) => fmtDay(iso, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

async function runSelfInspection(s: Settings, force?: { kind: "notice" | "reminder"; to: string }) {
  const now = localParts();
  const due = thirdThursday(now.date);
  const kind: "notice" | "reminder" | null = force ? force.kind : now.date === isoAdd(due, -10) ? "notice" : now.date === isoAdd(due, -3) ? "reminder" : null;
  if (!kind) return { skipped: `not a self-inspection email day (due ${due})` };
  if (!force) {
    if (!s.digest_enabled) return { skipped: "report email is off" };
    if (now.hour * 60 + now.minute < s.digest_hour * 60 + s.digest_minute) return { skipped: "not report time yet" };
  }
  const periodStart = now.date.slice(0, 8) + "01";
  const { data: assets, error } = await db.from("assets").select("id,name,department,status").eq("asset_type", "Safety Self-Inspection").neq("status", "retired");
  if (error) throw error;
  const { data: sups } = await db.from("profiles").select("login_id,display_name,email,departments").eq("role", "supervisor");
  const { data: gone } = await db.from("people").select("employee_number").eq("active", false);
  const inactive = new Set((gone || []).map((p) => String(p.employee_number || "").toLowerCase()));
  const people = (sups || []).filter((p) => String(p.email || "").includes("@") && !inactive.has(String(p.login_id || "").toLowerCase()));
  const forDept = (d: string) => people.filter((p) => (p.departments || []).includes(d));
  let sent = 0;
  const out: string[] = [];
  for (const a of assets || []) {
    const { data: cl } = await db.from("checklists").select("id,title").eq("asset_id", a.id).eq("active", true).eq("due_rule", "third_thursday").maybeSingle();
    if (!cl) continue;
    const ref = `${kind}:${cl.id}:${due}`;
    if (!force) {
      const { count } = await db.from("email_log").select("id", { count: "exact", head: true }).eq("kind", "self_inspection").eq("ref", ref).in("status", ["sent", "no_recipients"]);
      if (count) continue;
    }
    const { count: done } = await db.from("inspections").select("id", { count: "exact", head: true }).eq("checklist_id", cl.id).eq("period_start", periodStart);
    if (done && !force) { out.push(`${a.id}: already submitted`); continue; }
    const { data: shared } = await db.from("asset_departments").select("department").eq("asset_id", a.id);
    const depts = (shared || []).map((x) => x.department).filter((d) => d !== a.department);
    const to = depts.flatMap(forDept);
    const cc = forDept(a.department || "").filter((p) => !to.some((t) => t.email === p.email));
    const { data: dr } = await db.from("inspection_drafts").select("answers,saved_by,saved_at").eq("checklist_id", cl.id).eq("period_start", periodStart).maybeSingle();
    const { count: nItems } = await db.from("checklist_items").select("id", { count: "exact", head: true }).eq("checklist_id", cl.id);
    const deptName = depts.join(", ") || a.name;
    const month = fmtDay(periodStart, { month: "long" });
    const first = (p: { display_name: string; login_id: string }) => String(p.display_name || p.login_id).split(/\s+/)[0];
    const hello = to.length ? to.map(first).join(" and ") : "Hello";
    const url = link(s, "/safety/" + cl.id);
    const friday = isoAdd(due, -6);
    const statusLine = dr ? `Started, not submitted (${Object.keys(dr.answers || {}).length} of ${nItems || "?"} answered, saved ${fmtWhen(dr.saved_at)} by ${dr.saved_by})` : "Not started";
    const subject = kind === "notice"
      ? `Monthly OSHA Self-Inspection – ${deptName} – due ${shortDay(due)}`
      : `REMINDER: Monthly OSHA Self-Inspection – ${deptName} – due this Thursday, ${fmtDay(due, { month: "short", day: "numeric" })}`;
    const html = kind === "notice"
      ? `<div style="font-size:18px;font-weight:700;margin-bottom:10px">Your monthly safety self-inspection is due</div>
        <p style="margin:0 0 10px">${esc(hello)},</p>
        <p style="margin:0 0 10px">The ${esc(month)} <b>Monthly OSHA Self-Inspection</b> for <b>${esc(deptName)}</b> is due by <b>${esc(longDay(due))}</b>.</p>
        <p style="margin:0 0 14px">It has ${nItems || ""} items (sections A–L). Answer each one Yes, No or N/A, and add a comment to any No. You can save and finish later.</p>
        <p style="margin:0 0 12px"><a href="${esc(url)}" style="background:${ORANGE};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:700">Open the inspection</a></p>
        <p style="margin:0;font-size:12px;color:#78716C">Sign in with your own employee number. It isn't on the floor tablets.</p>`
      : `<div style="font-size:18px;font-weight:700;color:#991B1B;margin-bottom:10px">Reminder: not submitted yet</div>
        <p style="margin:0 0 10px">${esc(hello)},</p>
        <p style="margin:0 0 10px">The ${esc(month)} <b>Monthly OSHA Self-Inspection</b> for <b>${esc(deptName)}</b> wasn't submitted by Friday, ${esc(fmtDay(friday, { month: "long", day: "numeric" }))}. It is due by <b>${esc(longDay(due))}</b>.</p>
        <div style="background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:10px 14px;margin:0 0 12px">Status: <b>${esc(statusLine)}</b></div>
        <p style="margin:0 0 14px">If it isn't submitted by ${esc(fmtDay(due, { month: "long", day: "numeric" }))}, it's recorded as a missed check and listed on the Exceptions page.</p>
        <p style="margin:0"><a href="${esc(url)}" style="background:${ORANGE};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:700">Finish the inspection</a></p>`;
    const text = kind === "notice"
      ? `${hello},\n\nThe ${month} Monthly OSHA Self-Inspection for ${deptName} is due by ${longDay(due)}.\nAnswer each item Yes, No or N/A, and add a comment to any No.\n\nOpen it: ${url}`
      : `${hello},\n\nREMINDER: the ${month} Monthly OSHA Self-Inspection for ${deptName} wasn't submitted by Friday. It is due by ${longDay(due)}.\nStatus: ${statusLine}\n\nFinish it: ${url}`;
    if (force) {
      const banner = `<div style="background:#FEF3C7;border:1px solid #F59E0B;padding:8px 12px;margin:0 0 14px;font:13px Arial,sans-serif">Preview: normally to ${esc(to.map((p) => p.email).join(", ") || "nobody (no supervisor set)")}${cc.length ? `, cc ${esc(cc.map((p) => p.email).join(", "))}` : ""}.</div>`;
      const r = await deliver(force.to, `[PREVIEW] ${subject}`, wrap(banner + html, s), text);
      await db.from("email_log").insert({ kind: "preview", to_address: force.to, intended_for: deptName, subject: `[PREVIEW] ${subject}`, test: true, provider: r.provider, provider_id: r.provider_id, status: r.status, error: r.error });
      sent++;
      continue;
    }
    if (!to.length) {
      await db.from("email_log").insert({ kind: "self_inspection", to_address: "", intended_for: deptName, subject, test: s.test_mode, status: "no_recipients", ref });
      out.push(`${a.id}: no supervisor with an email`);
      continue;
    }
    await sendCc(s, to.map((p) => p.email), cc.map((p) => p.email), subject, html, text, ref);
    sent++;
    out.push(`${a.id}: ${kind} sent`);
  }
  return { kind, due, emails: sent, detail: out };
}

// Like send(), but one email to several people with copies; logged once.
async function sendCc(s: Settings, to: string[], cc: string[], subject: string, bodyHtml: string, bodyText: string, ref: string) {
  const intended = to.join(", ") + (cc.length ? ` (cc ${cc.join(", ")})` : "");
  let html = bodyHtml, subj = subject, text = bodyText, rTo = to, rCc = cc;
  if (s.test_mode) {
    if (!String(s.test_address || "").includes("@")) {
      await db.from("email_log").insert({ kind: "self_inspection", to_address: "", intended_for: intended, subject, test: true, status: "failed", error: "Test mode is on but no test address is set", ref });
      return;
    }
    html = `<div style="background:#FEF3C7;border:1px solid #F59E0B;padding:8px 12px;margin:0 0 14px;font:13px Arial,sans-serif;color:#1C1917">Test mode: this would have gone to <b>${esc(intended)}</b>.</div>` + html;
    subj = `[TEST] ${subject}`; text = `[Test mode: this would have gone to ${intended}]\n\n` + text;
    rTo = [s.test_address]; rCc = [];
  }
  const r = await deliverMany(rTo, rCc, subj, wrap(html, s), text);
  await db.from("email_log").insert({ kind: "self_inspection", to_address: rTo.concat(rCc).join(", "), intended_for: intended, subject: subj, test: s.test_mode, provider: r.provider, provider_id: r.provider_id, status: r.status, error: r.error, ref });
}
async function deliverMany(to: string[], cc: string[], subject: string, html: string, text: string) {
  const from = Deno.env.get("MAIL_FROM") || DEFAULT_FROM;
  const pm = Deno.env.get("POSTMARK_TOKEN"), rs = Deno.env.get("RESEND_API_KEY");
  if (!pm && !rs) return { status: "no_provider", provider: null, provider_id: null, error: "No POSTMARK_TOKEN or RESEND_API_KEY secret is set" };
  try {
    if (pm) {
      const r = await fetch("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": pm },
        body: JSON.stringify({ From: from, To: to.join(", "), ...(cc.length ? { Cc: cc.join(", ") } : {}), Subject: subject, HtmlBody: html, TextBody: text, MessageStream: "outbound" }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok || (b.ErrorCode && b.ErrorCode !== 0)) return { status: "failed", provider: "postmark", provider_id: null, error: b.Message || `HTTP ${r.status}` };
      return { status: "sent", provider: "postmark", provider_id: b.MessageID || null, error: null };
    }
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${rs}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, ...(cc.length ? { cc } : {}), subject, html, text }),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return { status: "failed", provider: "resend", provider_id: null, error: b.message || `HTTP ${r.status}` };
    return { status: "sent", provider: "resend", provider_id: b.id || null, error: null };
  } catch (e) {
    return { status: "failed", provider: pm ? "postmark" : "resend", provider_id: null, error: String(e) };
  }
}

// ------------------------------------------------------------------ failed check to Maintenance
const b64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
async function runToMaintenance(s: Settings, caller: { user_id: string; name: string }, reviewId: string) {
  const to = String(s.maintenance_email || "").trim();
  if (!to.includes("@")) return { status: "failed", error: "No Maintenance address is set on Admin › Email." };
  const { data: rv } = await db.from("exception_reviews").select("*").eq("id", reviewId).maybeSingle();
  if (!rv || rv.action !== "sent_to_maintenance" || !String(rv.exception_key).startsWith("fail:")) return { status: "failed", error: "That review isn't a Sent to Maintenance review of a failed check." };
  const { data: ins } = await db.from("inspections").select("*").eq("id", String(rv.exception_key).slice(5)).maybeSingle();
  if (!ins) return { status: "failed", error: "The failed check was not found." };
  const { data: ok } = await db.rpc("user_can_see", { p_user: caller.user_id, p_asset: ins.asset_id, p_checklist: ins.checklist_id });
  if (ok !== true) return { status: "failed", error: "That machine isn't in your departments." };
  const [{ data: a }, { data: cl }] = await Promise.all([
    db.from("assets").select("id,name,department,status").eq("id", ins.asset_id).maybeSingle(),
    db.from("checklists").select("title,doc_id,frequency").eq("id", ins.checklist_id).maybeSingle(),
  ]);
  const failed = ((ins.answers || []) as any[]).filter((x) => x.answer === "no");
  // Photos: attach each one (up to 9, about 25 MB in all) so whoever reads the mailbox sees them without signing in.
  const files: Attachment[] = []; let size = 0, n = 0, skipped = 0;
  for (const x of failed) for (const p of (Array.isArray(x.photos) ? x.photos : [])) {
    n++;
    if (files.length >= 9) { skipped++; continue; }
    const { data: blob, error } = await db.storage.from("check-photos").download(p);
    if (error || !blob) { skipped++; continue; }
    const buf = await blob.arrayBuffer();
    if (size + buf.byteLength > 25 * 1024 * 1024) { skipped++; continue; }
    size += buf.byteLength;
    files.push({ filename: `${ins.asset_id}-item${x.seq}-${files.length + 1}.jpg`, content: b64(buf), contentType: blob.type || "image/jpeg" });
  }
  const STATUS: Record<string, string> = { running: "Running", limited: "Running limited", down: "Down", retired: "Inactive" };
  const machineUrl = link(s, "/machine/" + encodeURIComponent(ins.asset_id));
  const subject = `Maintenance needed: ${ins.asset_id} ${a?.name || ""} – failed ${FREQ[ins.frequency] || ""} check`.replace(/\s+/g, " ").trim();
  const ansText = (x: any) => x.value != null && x.value !== "" ? `${x.value}${x.unit ? " " + x.unit : ""}` : x.response === "na" ? "N/A" : x.response === "yes" ? "Yes" : x.response === "no" ? "No" : "Failed";
  const html = `<div style="font-size:18px;font-weight:700;margin:0 0 4px">${esc(ins.asset_id)} · ${esc(a?.name || "")}</div>
  <div style="color:#57534E;margin:0 0 14px">${esc(a?.department || "")} · now marked <b>${esc(STATUS[a?.status] || a?.status || "")}</b></div>
  <div style="background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:12px 14px;margin:0 0 14px"><b>${esc(rv.reviewed_by)}</b> sent this to Maintenance:<br>${esc(rv.note)}</div>
  <div style="margin:0 0 6px"><b>${esc(cl?.title || "")}</b> <span style="color:#57534E">(${esc(cl?.doc_id || "")} rev ${esc(ins.revision)})</span></div>
  <div style="color:#57534E;margin:0 0 10px">Done by ${esc(ins.performed_by)}, ${esc(fmtWhen(ins.performed_at))}</div>
  <table style="border-collapse:collapse;width:100%;font-size:14px">${failed.map((x) => `<tr><td style="border-top:1px solid #E7E5E4;padding:8px 6px;vertical-align:top;width:28px;color:#78716C">#${esc(x.seq)}</td>
    <td style="border-top:1px solid #E7E5E4;padding:8px 6px"><b>${esc(x.prompt)}</b>${x.criteria ? `<div style="color:#78716C;font-size:12px">Pass if: ${esc(x.criteria)}</div>` : ""}
    <div style="color:#991B1B;margin-top:4px">Answer: ${esc(ansText(x))}${x.note ? ` – ${esc(x.note)}` : ""}</div>${(x.photos || []).length ? `<div style="color:#57534E;font-size:12px;margin-top:2px">${(x.photos || []).length} photo${(x.photos || []).length > 1 ? "s" : ""} attached</div>` : ""}</td></tr>`).join("")}</table>
  ${ins.notes ? `<p style="margin:12px 0 0"><b>Other notes:</b> ${esc(ins.notes)}</p>` : ""}
  ${skipped ? `<p style="margin:12px 0 0;color:#92400E">${skipped} of ${n} photos could not be attached. They can be seen on the site.</p>` : ""}
  <p style="margin:18px 0 0"><a href="${esc(machineUrl)}" style="display:inline-block;background:${ORANGE};color:#ffffff;font-weight:bold;padding:10px 22px;border-radius:8px;text-decoration:none">Open ${esc(ins.asset_id)} on the site</a></p>`;
  const text = [`${ins.asset_id} ${a?.name || ""} (${a?.department || ""}), now marked ${STATUS[a?.status] || a?.status || ""}`, "",
    `${rv.reviewed_by} sent this to Maintenance: ${rv.note}`, "",
    `${cl?.title || ""} (${cl?.doc_id || ""} rev ${ins.revision}), done by ${ins.performed_by}, ${fmtWhen(ins.performed_at)}`, "",
    ...failed.map((x) => `#${x.seq} ${x.prompt}\n   Answer: ${ansText(x)}${x.note ? " – " + x.note : ""}${(x.photos || []).length ? ` (${x.photos.length} photo(s) attached)` : ""}`),
    ...(ins.notes ? ["", "Other notes: " + ins.notes] : []), "", `Open on the site: ${machineUrl}`].join("\n");
  const r = await send(s, "maintenance", to, subject, html, text, reviewId, false, files);
  return { ...r, to: s.test_mode ? s.test_address : to, photos: files.length };
}

// ------------------------------------------------------------------ entry
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    // Who is calling: the scheduler (shared secret), a signed-in admin, or (for to_maintenance only) a supervisor.
    let isCron = false, admin: { user_id: string; email: string; name: string } | null = null;
    let sup: { user_id: string; name: string } | null = null;
    const secret = req.headers.get("x-notify-secret");
    if (secret) {
      const { data } = await db.rpc("notify_check_secret", { p: secret });
      isCron = data === true;
    }
    if (!isCron) {
      // Same check as manage-login: ask the database, as the caller, whether they're an admin.
      // The database verifies the sign-in token, so its user id can be trusted once is_admin says yes.
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!token) return json({ error: "Please sign in again." }, 401);
      const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
        auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const forMaint = action === "to_maintenance";
      const { data: allowed, error: roleErr } = await asCaller.rpc(forMaint ? "is_supervisor" : "is_admin");
      if (roleErr) return json({ error: "Could not check your login: " + roleErr.message }, 401);
      if (allowed !== true) return json({ error: forMaint ? "Only supervisors and admins can send to Maintenance." : "Only admins can send test emails." }, 403);
      let uid = "";
      try { uid = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub || ""; } catch (_) { /* bad token */ }
      const { data: p } = await db.from("profiles").select("role,email,display_name").eq("user_id", uid).maybeSingle();
      if (forMaint) {
        if (!p || (p.role !== "admin" && p.role !== "supervisor")) return json({ error: "Only supervisors and admins can send to Maintenance." }, 403);
        sup = { user_id: uid, name: p.display_name || "" };
      } else {
        if (!p || p.role !== "admin") return json({ error: "Only admins can send test emails." }, 403);
        admin = { user_id: uid, email: p.email || "", name: p.display_name || "" };
      }
    }
    const s = await settings();
    if (action === "alerts") return json(await runAlerts(s));
    if (action === "digest") return json(await runDigest(s));
    if (action === "self_inspection") return json(await runSelfInspection(s));
    if (action === "to_maintenance") {
      if (!sup) return json({ error: "Not allowed" }, 403);
      return json(await runToMaintenance(s, sup, String(body.review_id || "")));
    }
    if (!admin) return json({ error: "Not allowed" }, 403);
    const to = String(body.to || s.test_address || admin.email || "").trim();
    if (action === "self_inspection_preview") {
      if (!to.includes("@")) return json({ error: "No address to send to. Add your email on Admin › Email first." }, 400);
      return json(await runSelfInspection(s, { kind: body.kind === "reminder" ? "reminder" : "notice", to }));
    }
    if (action === "preview") {
      if (!to.includes("@")) return json({ error: "No address to send to. Add your email on Admin › Email first." }, 400);
      return json(await runPreview(s, admin, body.user_id ? String(body.user_id) : null, to));
    }
    if (action === "test") {
      if (!to.includes("@")) return json({ error: "No address to send to. Add your email on Admin › Email first." }, 400);
      const r = await deliver(to, "Fuse Asset Maintenance: test email",
        wrap(`<div style="font-size:17px;font-weight:700">It works.</div><p>This is a test email from the maintenance site, sent by ${esc(admin.name)}.</p>`, s),
        `It works. This is a test email from the maintenance site, sent by ${admin.name}.`);
      await db.from("email_log").insert({ kind: "test", to_address: to, intended_for: to, subject: "Fuse Asset Maintenance: test email", test: true, provider: r.provider, provider_id: r.provider_id, status: r.status, error: r.error });
      return json(r);
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
