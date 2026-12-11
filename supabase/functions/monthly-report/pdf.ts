// Builds the monthly detail report PDF. Pure layout: gets the pdf-lib module and the month's data, returns the bytes.
// Kept apart from index.ts so it can be tested outside Supabase.

export type Answer = { seq?: number; area?: string; prompt?: string; answer?: string; response?: string; value?: unknown; unit?: string; note?: string; photos?: string[] };
export type Check = { asset_id: string; asset_name: string; dept: string; title: string; doc_id: string; revision: number; frequency: string; performed_by: string; performed_at: string; result: string; notes: string; answers: Answer[] };
export type Review = { action: string; note: string; by: string } | null;
export type Gap = { kind: "missed" | "skipped"; asset_id: string; asset_name: string; dept: string; title: string; frequency: string; period_start: string; detail: string; review: Review };
export type ReportData = { label: string; rangeText: string; createdText: string; depts: string[]; checks: Check[]; gaps: Gap[] };

const FREQ: Record<string, string> = { daily: "Daily", semiweekly: "Twice weekly", weekly: "Weekly", biweekly: "Every 2 weeks", monthly: "Monthly", quarterly: "Quarterly", semiannual: "Every 6 months", annual: "Annual", triennial: "Every 3 years" };
const ACTIONS: Record<string, string> = { not_used: "Machine not used", acknowledged: "Acknowledged", made_up: "Made up / done later", corrective_action: "Corrective action taken", sent_to_maintenance: "Sent to Maintenance" };
const TZ = "America/New_York";

export function answerText(x: Answer) {
  if (x.value != null && x.value !== "") return `${x.value}${x.unit ? " " + x.unit : ""}`;
  const r = x.response || x.answer;
  return r === "na" ? "N/A" : r === "yes" ? "Yes" : r === "no" ? "No" : r ? String(r) : "";
}
const isFail = (x: Answer) => x.answer === "no";
// Date formatters are made once: creating them per call is slow over thousands of rows.
const DAY_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const WHEN_FMT = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayText = (iso: string) => DAY_FMT.format(new Date(iso + "T12:00:00Z"));
const whenText = (ts: string) => WHEN_FMT.format(new Date(ts)).replace(" AM", " am").replace(" PM", " pm");
export const reviewText = (r: Review) => r ? `${ACTIONS[r.action] || r.action} · ${r.by}${r.note ? ": " + r.note : ""}` : "Not reviewed";

export type Part = { kind: "front" } | { kind: "checks"; from: number; to: number };
export type Totals = { done: number; failed: number; skipped: number; missed: number; notUsed: number; other: number; open: number };

// Splits section 3 into parts of about `size` checks, so no single server call does too much work.
export function planParts(nChecks: number, size = 120): Part[] {
  const parts: Part[] = [{ kind: "front" }];
  for (let i = 0; i < nChecks; i += size) parts.push({ kind: "checks", from: i, to: Math.min(nChecks, i + size) });
  return parts;
}

// Builds one part of the report as its own PDF (no page footers yet: finishPdf adds them once the parts are joined).
// deno-lint-ignore no-explicit-any
export async function buildPart(lib: any, d: ReportData, part: Part) {
  const { PDFDocument, StandardFonts, rgb } = lib;
  const doc = await PDFDocument.create();
  doc.setTitle(`Monthly detail report – ${d.label}`);
  doc.setAuthor("Fuse Asset Maintenance");
  const F = await doc.embedFont(StandardFonts.Helvetica);
  const B = await doc.embedFont(StandardFonts.HelveticaBold);
  const ok = new Set<number>(F.getCharacterSet());
  const cleanCache = new Map<string, string>();
  const clean = (s: unknown) => {
    const k = String(s ?? "");
    let v = cleanCache.get(k);
    if (v === undefined) {
      v = [...k.replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/[\t\r\n]+/g, " ")].map((c) => (ok.has(c.codePointAt(0)!) ? c : "?")).join("");
      cleanCache.set(k, v);
    }
    return v;
  };
  // Text widths from a per-character table: pdf-lib's own measuring is slow when called thousands of times.
  // deno-lint-ignore no-explicit-any
  const widthTables = new Map<any, Map<string, number>>();
  // deno-lint-ignore no-explicit-any
  const measure = (font: any, s: string, size: number) => {
    let t = widthTables.get(font);
    if (!t) { t = new Map(); widthTables.set(font, t); }
    let w = 0;
    for (const ch of s) {
      let cw = t.get(ch);
      if (cw === undefined) { cw = font.widthOfTextAtSize(ch, 1000); t.set(ch, cw!); }
      w += cw!;
    }
    return (w * size) / 1000;
  };

  const INK = rgb(0.11, 0.1, 0.09), MUTED = rgb(0.47, 0.44, 0.42), LINE = rgb(0.9, 0.89, 0.88), ORANGE = rgb(0.76, 0.25, 0.05);
  const RED = rgb(0.6, 0.11, 0.11), REDBG = rgb(1, 0.95, 0.95), GREEN = rgb(0.09, 0.4, 0.2), GREENBG = rgb(0.86, 0.99, 0.91), GREY = rgb(0.96, 0.96, 0.96);
  const W = 612, H = 792, M = 40, BOTTOM = 52, CW = W - 2 * M;
  // deno-lint-ignore no-explicit-any
  let page: any, y = 0;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const need = (h: number) => { if (y - h < BOTTOM) { newPage(); return true; } return false; };
  // deno-lint-ignore no-explicit-any
  const txt = (s: string, x: number, yy: number, size = 9, font: any = F, color = INK) => page.drawText(clean(s), { x, y: yy, size, font, color });
  // deno-lint-ignore no-explicit-any
  const wrapCache = new Map<string, string[]>();
  // deno-lint-ignore no-explicit-any
  const wrap = (s: unknown, font: any, size: number, width: number): string[] => {
    const key = `${font === B ? "B" : "F"}|${size}|${width}|${s ?? ""}`;
    const hit = wrapCache.get(key);
    if (hit) return hit;
    const res = wrapRaw(s, font, size, width);
    wrapCache.set(key, res);
    return res;
  };
  // deno-lint-ignore no-explicit-any
  const wrapRaw = (s: unknown, font: any, size: number, width: number): string[] => {
    const words = clean(s).split(" ").filter(Boolean);
    const out: string[] = []; let line = "";
    for (const w0 of words) {
      let w = w0;
      while (measure(font, w, size) > width) { // a single long word: break it
        let n = w.length; while (n > 1 && measure(font, w.slice(0, n), size) > width) n--;
        if (line) { out.push(line); line = ""; }
        out.push(w.slice(0, n)); w = w.slice(n);
      }
      const t = line ? line + " " + w : w;
      if (measure(font, t, size) <= width) line = t; else { out.push(line); line = w; }
    }
    if (line) out.push(line);
    return out.length ? out : [""];
  };
  const hline = (yy: number, color = LINE, x1 = M, x2 = W - M, t = 0.6) => page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: t, color });

  // A table row: cols = [{w, text, font?, color?, align?}], returns nothing; draws at y and moves y down.
  type Col = { w: number; text: string; font?: unknown; color?: unknown; align?: "right"; size?: number };
  const rowHeight = (cols: Col[], size: number) => Math.max(...cols.map((c) => wrap(c.text, c.font || F, c.size || size, c.w - 8).length)) * (size + 2.5) + 5;
  const drawRow = (cols: Col[], size: number, bg?: unknown) => {
    const h = rowHeight(cols, size);
    if (bg) page.drawRectangle({ x: M, y: y - h, width: CW, height: h, color: bg });
    let x = M;
    for (const c of cols) {
      const font = c.font || F, sz = c.size || size;
      wrap(c.text, font, sz, c.w - 8).forEach((ln, i) => {
        const tx = c.align === "right" ? x + c.w - 4 - measure(font, ln, sz) : x + 4;
        txt(ln, tx, y - 3 - sz - i * (sz + 2.5), sz, font, (c.color as any) || INK);
      });
      x += c.w;
    }
    y -= h;
    hline(y);
  };
  const headRow = (cols: Col[]) => drawRow(cols.map((c) => ({ ...c, font: B, color: MUTED, size: 7.5 })), 7.5);
  const sectionTitle = (s: string) => { need(60); txt(s, M, y - 14, 14, B); y -= 20; hline(y, ORANGE, M, W - M, 1.5); y -= 10; };
  const deptBar = (s: string) => { need(50); page.drawRectangle({ x: M, y: y - 18, width: CW, height: 18, color: GREY }); txt(s, M + 6, y - 13, 10, B); y -= 26; };

  type Row = Totals;
  const by: Record<string, Row> = {};
  const row = (k: string) => (by[k] ||= { done: 0, failed: 0, skipped: 0, missed: 0, notUsed: 0, other: 0, open: 0 });
  d.depts.forEach(row);
  for (const c of d.checks) { const r = row(c.dept || "No department"); r.done++; if (c.result === "fail") r.failed++; }
  for (const g of d.gaps) {
    const r = row(g.dept || "No department");
    if (g.kind === "skipped") { r.skipped++; continue; }
    r.missed++;
    if (!g.review) r.open++; else if (g.review.action === "not_used") r.notUsed++; else r.other++;
  }
  const keys = Object.keys(by);
  const tot = keys.reduce((t, k) => { for (const f of Object.keys(t) as (keyof Row)[]) t[f] += by[k][f]; return t; }, { done: 0, failed: 0, skipped: 0, missed: 0, notUsed: 0, other: 0, open: 0 } as Row);

  if (part.kind === "front") {
  // ---------------------------------------------------------------- page 1: summary
  newPage();
  txt("Fuse Asset Maintenance", M, y - 10, 10, B, ORANGE);
  txt(`Monthly detail report · ${d.label}`, M, y - 32, 20, B);
  txt(`All departments · ${d.rangeText} · Created ${d.createdText}`, M, y - 48, 9, F, MUTED);
  y -= 70;
  const tiles: [string, number, unknown, unknown][] = [["Checks done", tot.done, GREY, INK], ["Passed", tot.done - tot.failed, GREENBG, GREEN], ["Failed", tot.failed, REDBG, RED], ["Skipped", tot.skipped, rgb(1, 0.95, 0.78), rgb(0.57, 0.25, 0.05)], ["Missed", tot.missed, REDBG, RED]];
  const tw = (CW - 4 * 8) / 5;
  tiles.forEach(([l, n, bg, fg], i) => {
    const x = M + i * (tw + 8);
    page.drawRectangle({ x, y: y - 46, width: tw, height: 46, color: bg });
    txt(l, x + 8, y - 15, 8, F, fg as any);
    txt(String(n), x + 8, y - 38, 18, B, fg as any);
  });
  y -= 64;
  txt("By department", M, y - 12, 12, B); y -= 22;
  const sw = [128, 48, 48, 46, 48, 46, 56, 56, 56];
  const scol = (vals: string[], bold = false): Col[] => vals.map((v, i) => ({ w: sw[i], text: v, align: i ? "right" : undefined, font: bold ? B : F, color: !bold && (i === 3 || i === 8) && v !== "0" ? RED : INK }));
  headRow(["Department", "Checks done", "Passed", "Failed", "Skipped", "Missed", "Missed: not used", "Missed: other reason", "Missed: not reviewed"].map((t, i) => ({ w: sw[i], text: t, align: i ? "right" : undefined })));
  for (const k of keys) { const r = by[k]; drawRow(scol([k, r.done, r.done - r.failed, r.failed, r.skipped, r.missed, r.notUsed, r.other, r.open].map(String)), 9); }
  hline(y, INK, M, W - M, 1.2);
  drawRow(scol(["All departments", tot.done, tot.done - tot.failed, tot.failed, tot.skipped, tot.missed, tot.notUsed, tot.other, tot.open].map(String), true), 9);
  y -= 10;
  for (const ln of wrap("Each machine is counted once, under its main department. Down and Inactive machines have no checks due. \"Missed: not used\" means a supervisor reviewed it as Machine not used. Anything logged before the site went live (Dec 2, 2026) is left out.", F, 8, CW)) { txt(ln, M, y - 8, 8, F, MUTED); y -= 11; }
  y -= 14;
  txt("What's in this report", M, y - 12, 12, B); y -= 24;
  const tocY = y; // filled in by finishPdf, once the page numbers are known
  y -= 60;

  // ---------------------------------------------------------------- section 2: missed and skipped
  newPage();
  sectionTitle("2 · Missed and skipped checks");
  const gw = [62, 150, 120, 52, 148];
  const gapHead = () => headRow(["Day / period", "Machine", "Check", "Type", "Reason / review"].map((t, i) => ({ w: gw[i], text: t })));
  if (!d.gaps.length) { txt("None this month.", M, y - 12, 10, F, MUTED); y -= 20; }
  for (const dept of [...new Set(d.gaps.map((g) => g.dept || "No department"))]) {
    const list = d.gaps.filter((g) => (g.dept || "No department") === dept);
    deptBar(`${dept} · ${list.filter((g) => g.kind === "missed").length} missed, ${list.filter((g) => g.kind === "skipped").length} skipped`);
    gapHead();
    for (const g of list) {
      const cols: Col[] = [
        { w: gw[0], text: g.frequency === "daily" ? dayText(g.period_start) : `${FREQ[g.frequency] || g.frequency} from ${dayText(g.period_start)}` },
        { w: gw[1], text: `${g.asset_id} ${g.asset_name}` },
        { w: gw[2], text: g.title },
        { w: gw[3], text: g.kind === "missed" ? "Missed" : "Skipped", color: g.kind === "missed" ? RED : rgb(0.57, 0.25, 0.05), font: B },
        { w: gw[4], text: (g.detail ? g.detail + (g.review ? " · " : "") : "") + (g.review || g.kind === "missed" ? reviewText(g.review) : ""), color: g.review || g.kind === "skipped" ? INK : RED },
      ];
      if (need(rowHeight(cols, 8))) { deptBar(`${dept} (continued)`); gapHead(); }
      drawRow(cols, 8);
    }
    y -= 8;
  }

  return { bytes: (await doc.save()) as Uint8Array, pages: doc.getPageCount(), tocY, totals: tot };
  }

  // ---------------------------------------------------------------- section 3: every check, every answer (one slice)
  newPage();
  if (part.from === 0) sectionTitle("3 · Every check done");
  const slice = d.checks.slice(part.from, part.to);
  const prevDept = part.from > 0 ? (d.checks[part.from - 1].dept || "No department") : null;
  const qw = [26, 70, 266, 50, 120];
  const qaHead = () => headRow(["#", "Area", "Question", "Answer", "Note"].map((t, i) => ({ w: qw[i], text: t })));
  if (!d.checks.length) { txt("No checks this month.", M, y - 12, 10, F, MUTED); y -= 20; }
  for (const dept of [...new Set(slice.map((c) => c.dept || "No department"))]) {
    const all = d.checks.filter((c) => (c.dept || "No department") === dept);
    const list = slice.filter((c) => (c.dept || "No department") === dept);
    deptBar(dept === prevDept ? `${dept} (continued)` : `${dept} · ${all.length} check${all.length === 1 ? "" : "s"}, ${all.filter((c) => c.result === "fail").length} failed`);
    for (const c of list) {
      const meta = `${c.title} · ${c.doc_id || ""} rev ${c.revision} · ${FREQ[c.frequency] || c.frequency} · ${c.performed_by} · ${whenText(c.performed_at)}`;
      const metaLines = wrap(meta, F, 7.5, CW - 10);
      const header = () => {
        const h = 16 + metaLines.length * 10;
        page.drawRectangle({ x: M, y: y - h + 2, width: 2.5, height: h - 2, color: ORANGE });
        const name = `${c.asset_id}  ${c.asset_name}`;
        const nameLines = wrap(name, B, 9.5, CW - 70);
        txt(nameLines[0], M + 8, y - 11, 9.5, B);
        const bx = M + 8 + measure(B, nameLines[0], 9.5) + 8;
        const fail = c.result === "fail";
        page.drawRectangle({ x: bx, y: y - 13, width: fail ? 40 : 44, height: 12, color: fail ? REDBG : GREENBG });
        txt(fail ? "FAILED" : "PASSED", bx + 4, y - 10, 7.5, B, fail ? RED : GREEN);
        metaLines.forEach((ln, i) => txt(ln, M + 8, y - 22 - i * 10, 7.5, F, MUTED));
        y -= h + 2;
      };
      const rows: Col[][] = (c.answers || []).map((a, i) => {
        const photos = Array.isArray(a.photos) && a.photos.length ? `${a.note ? " " : ""}(${a.photos.length} photo${a.photos.length > 1 ? "s" : ""} on the site)` : "";
        return [
          { w: qw[0], text: `#${a.seq ?? i + 1}`, color: MUTED },
          { w: qw[1], text: a.area || "", color: MUTED },
          { w: qw[2], text: a.prompt || "" },
          { w: qw[3], text: answerText(a), font: B, color: isFail(a) ? RED : INK },
          { w: qw[4], text: (a.note || "") + photos, color: MUTED },
        ];
      });
      // Keep the header with its first rows.
      need(30 + metaLines.length * 10 + (rows[0] ? rowHeight(rows[0], 8) : 0) + 14);
      header();
      qaHead();
      rows.forEach((r, i) => {
        if (need(rowHeight(r, 8))) { txt(`${c.asset_id} ${c.title} (continued)`, M, y - 10, 8, B, MUTED); y -= 16; qaHead(); }
        drawRow(r, 8, isFail(c.answers[i]) ? REDBG : undefined);
      });
      if (c.notes) { const ls = wrap("Other notes: " + c.notes, F, 8, CW); need(ls.length * 11 + 4); ls.forEach((ln) => { txt(ln, M, y - 9, 8, F, INK); y -= 11; }); }
      y -= 12;
    }
  }

  return { bytes: (await doc.save()) as Uint8Array, pages: doc.getPageCount() };
}

// Joins the parts into one PDF, then adds the contents list on page 1 and a footer with "Page X of N" on every page.
// deno-lint-ignore no-explicit-any
export async function finishPdf(lib: any, d: ReportData, parts: Uint8Array[], frontPages: number, tocY: number) {
  const { PDFDocument, StandardFonts, rgb } = lib;
  const out = await PDFDocument.create();
  out.setTitle(`Monthly detail report – ${d.label}`);
  out.setAuthor("Fuse Asset Maintenance");
  for (const b of parts) {
    const src = await PDFDocument.load(b);
    (await out.copyPages(src, src.getPageIndices())).forEach((pg: unknown) => out.addPage(pg));
  }
  const F = await out.embedFont(StandardFonts.Helvetica);
  const INK = rgb(0.11, 0.1, 0.09), MUTED = rgb(0.47, 0.44, 0.42), LINE = rgb(0.9, 0.89, 0.88);
  const W = 612, M = 40, n = out.getPageCount();
  const pages = out.getPages();
  const toc = [["1. Summary", "page 1"], ["2. Missed and skipped checks, with each supervisor review", "page 2"],
    ["3. Every check done, by department, with every question and answer", `page ${frontPages + 1}`]];
  toc.forEach(([a, b], i) => {
    pages[0].drawText(a, { x: M + 6, y: tocY - i * 15, size: 9.5, font: F, color: INK });
    pages[0].drawText(b, { x: W - M - F.widthOfTextAtSize(b, 9.5), y: tocY - i * 15, size: 9.5, font: F, color: MUTED });
  });
  const label = `Fuse Asset Maintenance · Monthly detail report · ${d.label}`;
  // deno-lint-ignore no-explicit-any
  pages.forEach((p: any, i: number) => {
    p.drawLine({ start: { x: M, y: 36 }, end: { x: W - M, y: 36 }, thickness: 0.5, color: LINE });
    p.drawText(label, { x: M, y: 24, size: 7.5, font: F, color: MUTED });
    const pg = `Page ${i + 1} of ${n}`;
    p.drawText(pg, { x: W - M - F.widthOfTextAtSize(pg, 7.5), y: 24, size: 7.5, font: F, color: MUTED });
  });
  const bytes: Uint8Array = await out.save();
  return { bytes, pages: n };
}
