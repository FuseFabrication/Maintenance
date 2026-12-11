// Fuse Asset Maintenance – monthly detail report (PDF), emailed on the 1st of each month.
// Actions:
//   run    – scheduler, every hour at :20 on the 1st and 2nd. Starts last month's report once, at or after the set hour,
//            only when it is switched on (Admin › Email).
//   test   – admin (or the scheduler secret): build a report now and send it only to the admin / test address.
//            Body: { action: "test", month?: "YYYY-MM" } (default: last month; the current month gives "so far").
//   part   – internal: build one part. finish – internal: join the parts, email the PDF, tidy up.
// The report is built one part per server call (each call has a small computing allowance), then joined.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as pdfLib from "npm:pdf-lib@1.17.1";
import { buildPart, finishPdf, planParts, type Check, type Gap, type ReportData, type Review, type Totals } from "./pdf.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const TZ = "America/New_York";
const GO_LIVE = "2026-12-02"; // anything before this was testing or training
const BUCKET = "monthly-reports";
const DEFAULT_FROM = "Fuse Asset Maintenance <maintenance@notifications.fusefab.com>";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const errText = (e: unknown) => ((e as { message?: string })?.message || String(e)).slice(0, 1000);

type Settings = { test_mode: boolean; test_address: string; monthly_enabled: boolean; monthly_to1: string; monthly_to2: string; monthly_hour: number };
type Job = { job: string; month: string; test: boolean; to: string[] };

function localParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, ym: `${p.year}-${p.month}`, day: Number(p.day), hour: Number(p.hour) };
}
const prevMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
const nextMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };
const monthLabel = (ym: string) => new Date(ym + "-15T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
const shopDate = (ts: string) => localParts(new Date(ts)).date;
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const shortDay = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

async function settings(): Promise<Settings> {
  const { data, error } = await db.from("email_settings").select("test_mode,test_address,monthly_enabled,monthly_to1,monthly_to2,monthly_hour").eq("id", 1).single();
  if (error) throw error;
  return data as Settings;
}

// Reads every row of a query, 1000 at a time.
// deno-lint-ignore no-explicit-any
async function all<T>(make: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await make().range(i, i + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

const SKIP: Record<string, string> = { machine_down: "Machine down", not_in_use: "Not in use", no_time: "No time / short staffed", missing_parts: "Missing parts or tools" };

// Everything the report shows for one month, gathered once and saved, so every part works from the same data.
async function loadMonth(ym: string): Promise<ReportData> {
  const today = localParts().date;
  const from = `${ym}-01` < GO_LIVE ? GO_LIVE : `${ym}-01`;
  const end = `${nextMonth(ym)}-01`; // first day after the month
  const last = addDays(end, -1) < today ? addDays(end, -1) : today;
  const [depts, assets, checklists] = await Promise.all([
    all<{ name: string }>(() => db.from("departments").select("name,sort").order("sort").order("name")),
    all<{ id: string; name: string; department: string }>(() => db.from("assets").select("id,name,department")),
    all<{ id: string; title: string; doc_id: string }>(() => db.from("checklists").select("id,title,doc_id")),
  ]);
  const asset = new Map(assets.map((a) => [a.id, a]));
  const cl = new Map(checklists.map((c) => [c.id, c]));
  const order = new Map(depts.map((d, i) => [d.name, i]));
  const deptOf = (id: string) => asset.get(id)?.department || "No department";
  const dIdx = (d: string) => order.get(d) ?? 999;

  // deno-lint-ignore no-explicit-any
  const [ins, missed, skips, reviews] = await Promise.all([
    all<any>(() => db.from("inspections").select("checklist_id,asset_id,frequency,revision,performed_by,performed_at,result,answers,notes")
      .gte("performed_at", addDays(from, -1) + "T00:00:00Z").lt("performed_at", addDays(end, 1) + "T12:00:00Z").order("performed_at")),
    all<any>(() => db.from("missed_checks").select("exception_key,asset_id,asset_name,title,frequency,period_start").gte("period_start", from).lt("period_start", end)),
    all<any>(() => db.from("skips").select("id,checklist_id,asset_id,frequency,period_start,reason,note,makeup,reported_by").gte("period_start", from).lt("period_start", end)),
    all<any>(() => db.from("exception_reviews").select("exception_key,action,note,reviewed_by,created_at").gte("created_at", from).order("created_at")),
  ]);
  const latest = new Map<string, Review>();
  for (const r of reviews) latest.set(r.exception_key, { action: r.action, note: r.note || "", by: r.reviewed_by || "" });

  const checks: Check[] = ins
    .filter((i) => { const d = shopDate(i.performed_at); return d >= from && d < end; })
    .map((i) => ({ asset_id: i.asset_id, asset_name: asset.get(i.asset_id)?.name || "", dept: deptOf(i.asset_id), title: cl.get(i.checklist_id)?.title || "",
      doc_id: cl.get(i.checklist_id)?.doc_id || "", revision: i.revision, frequency: i.frequency, performed_by: i.performed_by || "", performed_at: i.performed_at,
      result: i.result, notes: i.notes || "", answers: Array.isArray(i.answers) ? i.answers : [] }))
    .sort((a, b) => dIdx(a.dept) - dIdx(b.dept) || a.dept.localeCompare(b.dept) || a.performed_at.localeCompare(b.performed_at));
  const gaps: Gap[] = [
    ...missed.map((m) => ({ kind: "missed" as const, asset_id: m.asset_id, asset_name: m.asset_name || asset.get(m.asset_id)?.name || "", dept: deptOf(m.asset_id),
      title: m.title || "", frequency: m.frequency, period_start: m.period_start, detail: "", review: latest.get(m.exception_key) || null })),
    ...skips.map((s) => ({ kind: "skipped" as const, asset_id: s.asset_id, asset_name: asset.get(s.asset_id)?.name || "", dept: deptOf(s.asset_id),
      title: cl.get(s.checklist_id)?.title || "", frequency: s.frequency, period_start: s.period_start,
      detail: `${SKIP[s.reason] || "Other"}${s.note ? ": " + s.note : ""}${s.makeup ? ` (make-up: ${s.makeup})` : ""} · ${s.reported_by || ""}`,
      review: latest.get("skip:" + s.id) || null })),
  ].sort((a, b) => dIdx(a.dept) - dIdx(b.dept) || a.dept.localeCompare(b.dept) || a.period_start.localeCompare(b.period_start) || a.asset_id.localeCompare(b.asset_id));

  const soFar = last < addDays(end, -1);
  const created = new Date().toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).replace(" AM", " am").replace(" PM", " pm");
  return {
    label: monthLabel(ym) + (soFar ? " (so far)" : ""),
    rangeText: `${shortDay(from)}–${shortDay(last)}, ${ym.slice(0, 4)}${soFar ? " (month not finished)" : ""}`,
    createdText: created,
    depts: depts.map((d) => d.name),
    checks, gaps,
  };
}

// ------------------------------------------------------------------ storage helpers
const put = async (path: string, body: Uint8Array | string, type: string) => {
  const { error } = await db.storage.from(BUCKET).upload(path, typeof body === "string" ? new Blob([body], { type }) : new Blob([body], { type }), { upsert: true, contentType: type });
  if (error) throw error;
};
const get = async (path: string) => {
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throw error || new Error("missing " + path);
  return new Uint8Array(await data.arrayBuffer());
};
const next = async (body: Record<string, unknown>) => { const { error } = await db.rpc("monthly_report_next", { p_body: body }); if (error) throw error; };
const setJob = (job: string, status: string, error: string | null = null) => db.from("email_log").update({ status, error }).eq("id", job);

// ------------------------------------------------------------------ steps
async function startJob(s: Settings, month: string, to: string[], test: boolean) {
  const { data: row, error } = await db.from("email_log").insert({ kind: "monthly_run", to_address: to.join(", "), intended_for: to.join(", "),
    subject: `Monthly detail report – ${monthLabel(month)}`, test: test || s.test_mode, status: "building", ref: month }).select("id").single();
  if (error) throw error;
  const job: Job = { job: row.id, month, test, to };
  try {
    const data = await loadMonth(month);
    const parts = planParts(data.checks.length);
    await put(`jobs/${job.job}/data.json`, JSON.stringify({ job, data, parts: parts.length }), "application/json");
    await next({ action: "part", job: job.job, k: 0 });
    return { job: job.job, month, parts: parts.length, checks: data.checks.length, gaps: data.gaps.length, to };
  } catch (e) { await setJob(job.job, "failed", errText(e)); throw e; }
}

async function runPart(jobId: string, k: number) {
  const saved = JSON.parse(new TextDecoder().decode(await get(`jobs/${jobId}/data.json`))) as { job: Job; data: ReportData; parts: number };
  try {
    const parts = planParts(saved.data.checks.length);
    const r = await buildPart(pdfLib, saved.data, parts[k]);
    await put(`jobs/${jobId}/part-${String(k).padStart(3, "0")}.pdf`, r.bytes, "application/pdf");
    if (k === 0) await put(`jobs/${jobId}/front.json`, JSON.stringify({ pages: r.pages, tocY: (r as { tocY: number }).tocY, totals: (r as { totals: Totals }).totals }), "application/json");
    await setJob(jobId, "building", `Part ${k + 1} of ${parts.length} done`);
    await next(k + 1 < parts.length ? { action: "part", job: jobId, k: k + 1 } : { action: "finish", job: jobId });
    return { part: k + 1, of: parts.length };
  } catch (e) { await setJob(jobId, "failed", `Part ${k + 1}: ${errText(e)}`); throw e; }
}

async function finish(s: Settings, jobId: string) {
  const saved = JSON.parse(new TextDecoder().decode(await get(`jobs/${jobId}/data.json`))) as { job: Job; data: ReportData; parts: number };
  const { job, data } = saved;
  try {
    const front = JSON.parse(new TextDecoder().decode(await get(`jobs/${jobId}/front.json`))) as { pages: number; tocY: number; totals: Totals };
    const parts: Uint8Array[] = [];
    for (let k = 0; k < saved.parts; k++) parts.push(await get(`jobs/${jobId}/part-${String(k).padStart(3, "0")}.pdf`));
    const pdf = await finishPdf(pdfLib, data, parts, front.pages, front.tocY);
    const file = `Fuse-maintenance-report-${job.month}${data.label.includes("so far") ? "-so-far" : ""}.pdf`;
    await put(`reports/${job.month}/${job.test ? "test-" : ""}${file}`, pdf.bytes, "application/pdf");

    const t = front.totals;
    const subject = `Monthly maintenance report – ${data.label}`;
    const lines = [
      `Attached is the monthly detail report for ${data.label} (${pdf.pages} pages, PDF).`, "",
      `Checks done: ${t.done} (${t.done - t.failed} passed, ${t.failed} failed)`,
      `Skipped: ${t.skipped}`,
      `Missed: ${t.missed} (${t.notUsed} machine not used, ${t.other} other reason given, ${t.open} not reviewed)`, "",
      "The report has a summary by department, every missed and skipped check with its review, and every check done with every question and answer. Photos are not included; they can be seen on the maintenance site.",
    ];
    const html = `<div style="font:14px/1.5 Arial,Helvetica,sans-serif;color:#1C1917;max-width:600px">
      <div style="font-weight:700;color:#C2410C">Fuse Asset Maintenance</div>
      <h2 style="margin:4px 0 12px;font-size:18px">Monthly detail report · ${data.label}</h2>
      <p>Attached is the report as a PDF (${pdf.pages} pages).</p>
      <table style="border-collapse:collapse;margin:8px 0 14px">${[["Checks done", `${t.done} (${t.done - t.failed} passed, ${t.failed} failed)`], ["Skipped", String(t.skipped)],
        ["Missed", `${t.missed} (${t.notUsed} machine not used, ${t.other} other reason given, ${t.open} not reviewed)`]]
        .map(([a, b]) => `<tr><td style="padding:3px 14px 3px 0;color:#78716C">${a}</td><td style="padding:3px 0"><b>${b}</b></td></tr>`).join("")}</table>
      <p style="color:#57534E;font-size:13px">${lines[lines.length - 1]}</p></div>`;
    const b64 = base64(pdf.bytes);
    const results: string[] = [];
    for (const intended of job.to) {
      let to = intended, subj = subject, body = html, text = lines.join("\n");
      if (s.test_mode && !job.test) {
        to = s.test_address; subj = `[TEST] ${subject}`;
        body = `<div style="background:#FEF3C7;border:1px solid #F59E0B;padding:8px 12px;margin:0 0 14px;font:13px Arial">Test mode: this would have gone to <b>${intended}</b>.</div>` + body;
        text = `[Test mode: this would have gone to ${intended}]\n\n` + text;
      }
      if (job.test) subj = `[TEST COPY] ${subject}`;
      const r = await deliver(to, subj, body, text, file, b64);
      await db.from("email_log").insert({ kind: "monthly", to_address: to, intended_for: intended, subject: subj, test: job.test || s.test_mode, provider: r.provider, provider_id: r.provider_id, status: r.status, error: r.error, ref: job.month });
      results.push(`${intended}: ${r.status}${r.error ? " (" + r.error + ")" : ""}`);
    }
    const bad = results.filter((x) => !x.includes(": sent"));
    await setJob(jobId, bad.length ? "failed" : "done", `${pdf.pages} pages, ${Math.round(pdf.bytes.length / 1024)} KB. ${results.join("; ")}`.slice(0, 1000));
    // Tidy up the parts; the finished PDF stays under reports/.
    const { data: files } = await db.storage.from(BUCKET).list(`jobs/${jobId}`);
    if (files?.length) await db.storage.from(BUCKET).remove(files.map((f) => `jobs/${jobId}/${f.name}`));
    return { pages: pdf.pages, kb: Math.round(pdf.bytes.length / 1024), sent: results };
  } catch (e) { await setJob(jobId, "failed", `Finishing: ${errText(e)}`); throw e; }
}

function base64(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function deliver(to: string, subject: string, html: string, text: string, filename: string, b64: string) {
  const from = Deno.env.get("MAIL_FROM") || DEFAULT_FROM;
  const pm = Deno.env.get("POSTMARK_TOKEN"), rs = Deno.env.get("RESEND_API_KEY");
  if (!pm && !rs) return { status: "no_provider", provider: null, provider_id: null, error: "No POSTMARK_TOKEN or RESEND_API_KEY secret is set" };
  try {
    if (pm) {
      const r = await fetch("https://api.postmarkapp.com/email", {
        method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": pm },
        body: JSON.stringify({ From: from, To: to, Subject: subject, HtmlBody: html, TextBody: text, MessageStream: "outbound", Attachments: [{ Name: filename, Content: b64, ContentType: "application/pdf" }] }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok || (b.ErrorCode && b.ErrorCode !== 0)) return { status: "failed", provider: "postmark", provider_id: null, error: b.Message || `HTTP ${r.status}` };
      return { status: "sent", provider: "postmark", provider_id: b.MessageID || null, error: null };
    }
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${rs}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html, text, attachments: [{ filename, content: b64 }] }),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return { status: "failed", provider: "resend", provider_id: null, error: b.message || `HTTP ${r.status}` };
    return { status: "sent", provider: "resend", provider_id: b.id || null, error: null };
  } catch (e) {
    return { status: "failed", provider: pm ? "postmark" : "resend", provider_id: null, error: String(e) };
  }
}

// ------------------------------------------------------------------ scheduled start
async function scheduled(s: Settings) {
  const now = localParts();
  if (!s.monthly_enabled) return { skipped: "monthly report is off" };
  if (now.day > 2) return { skipped: "only runs on the 1st and 2nd" };
  if (now.hour < (s.monthly_hour ?? 6)) return { skipped: "not time yet" };
  const month = prevMonth(now.ym);
  if (`${nextMonth(month)}-01` <= GO_LIVE) return { skipped: "month is before go-live" };
  const { data: jobs } = await db.from("email_log").select("status,created_at").eq("kind", "monthly_run").eq("ref", month).eq("test", false);
  if ((jobs || []).some((j) => j.status === "done")) return { skipped: "already sent" };
  if ((jobs || []).some((j) => j.status === "building" && Date.now() - Date.parse(j.created_at) < 30 * 60e3)) return { skipped: "already building" };
  if ((jobs || []).filter((j) => j.status === "failed").length >= 3) return { skipped: "stopped after 3 tries" };
  const to = [s.monthly_to1, s.monthly_to2].map((x) => String(x || "").trim()).filter((x) => x.includes("@"));
  if (!to.length) return { skipped: "no address set" };
  return await startJob(s, month, to, false);
}

// ------------------------------------------------------------------ entry
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    let isCron = false, admin: { email: string } | null = null;
    const secret = req.headers.get("x-notify-secret");
    if (secret) { const { data } = await db.rpc("notify_check_secret", { p: secret }); isCron = data === true; }
    if (!isCron) {
      // Same check as notify: ask the database, as the caller, whether they are an admin.
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!token) return json({ error: "Please sign in again." }, 401);
      const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
        auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const { data: isAdm, error } = await asCaller.rpc("is_admin");
      if (error) return json({ error: "Could not check your login: " + error.message }, 401);
      if (isAdm !== true) return json({ error: "Only admins can send the monthly report." }, 403);
      let uid = "";
      try { uid = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub || ""; } catch (_) { /* bad token */ }
      const { data: p } = await db.from("profiles").select("email,role").eq("user_id", uid).maybeSingle();
      if (!p || p.role !== "admin") return json({ error: "Only admins can send the monthly report." }, 403);
      admin = { email: p.email || "" };
    }
    const s = await settings();
    if (action === "run" && isCron) return json(await scheduled(s));
    if (action === "part" && isCron) return json(await runPart(String(body.job), Number(body.k)));
    if (action === "finish" && isCron) return json(await finish(s, String(body.job)));
    if (action === "test") {
      const to = String(body.to || (admin ? admin.email : "") || s.test_address || "").trim();
      if (!to.includes("@")) return json({ error: "No address to send to. Add your email on Admin › Email first." }, 400);
      const now = localParts();
      const month = /^\d{4}-\d{2}$/.test(String(body.month || "")) ? String(body.month) : (`${now.ym}-01` > GO_LIVE ? prevMonth(now.ym) : now.ym);
      return json(await startJob(s, month, [to], true));
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: errText(e) }, 500);
  }
});
