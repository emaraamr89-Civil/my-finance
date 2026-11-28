(async function () {
"use strict";
const E = window.FinEngine;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KEY = "fin_edits_v1", KB = "fin_last_backup", KZ = "fin_zoom", KT = "fin_tab";
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } } };
function toast(t, ms) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), ms || 2600); }

let model;
try { model = await (await fetch("model.json", { cache: "no-cache" })).json(); }
catch { try { model = await (await fetch("model.json")).json(); } catch (e) { $("loading").textContent = "تعذّر تحميل ملف البيانات. افتح الصفحة مرة وإنت متصل بالإنترنت."; return; } }
const book = new E.Book(model);
const ORDER = ["الإعدادات", "الحركات", "الميزانية", "الديون", "السيولة والأهداف", "الرئيسية"].map(n => book.sid[n]).filter(x => x !== undefined);
const baseline = model.sheets.map((s, si) => { const m = new Map(); for (const e of s.cells) if (!(e[2] && typeof e[2] === "object")) m.set(e[0] + "," + e[1], e[2] ?? null); return m; });
let edits = ls.get(KEY, {});
function applyEdits() { for (const [sn, cells] of Object.entries(edits)) { const si = book.sid[sn]; if (si === undefined) continue; for (const [k, v] of Object.entries(cells)) { const [r, c] = k.split(",").map(Number); if (!book.isFormula(si, r, c)) book.setInput(si, r, c, v); } } }
function recordEdit(si, r, c, v) { const sn = model.sheets[si].name; (edits[sn] = edits[sn] || {})[r + "," + c] = v === "" ? null : v; }
function persist() { if (!ls.set(KEY, edits)) toast("تعذّر الحفظ على الجهاز — نزّل نسخة احتياطية الآن", 5000); checkBackup(); }
function recalc() { book.recalc(); book.calcAll(ORDER); }
applyEdits();
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}

// ---------- styles
const st = document.createElement("style");
st.textContent = model.styles.map((s, i) => `.s${i}{${s.bg ? `background:${s.bg};` : ""}${s.fg && s.fg !== "#000000" ? `color:${s.fg};` : ""}${s.b ? "font-weight:700;" : ""}${s.i ? "font-style:italic;" : ""}${s.sz && s.sz !== 10 ? `font-size:calc(${(s.sz * 1.3).toFixed(1)}px*var(--z));` : ""}${s.ha === "center" || s.ha === "centerContinuous" ? "text-align:center;" : s.ha === "left" ? "text-align:left;" : s.ha === "right" ? "text-align:right;" : ""}${s.bd ? "border-bottom:1px solid #9fb9b6;" : ""}}`).join("\n");
document.head.appendChild(st);

// ---------- per-sheet meta
const parseA1 = a => { const m = /^([A-Z]+)(\d+)$/.exec(a); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [+m[2], c]; };
const colName = c => { let s = ""; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = (c - m - 1) / 26; } return s; };
const meta = model.sheets.map((s, si) => {
  const cell = new Map(); for (const e of s.cells) cell.set(e[0] * 1000 + e[1], e);
  const merges = new Map(), covered = new Set();
  for (const m of s.merges) { const [a, b] = m.split(":"); const [r1, c1] = parseA1(a), [r2, c2] = parseA1(b); merges.set(r1 * 1000 + c1, [r1, c1, r2, c2]); for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(r * 1000 + c); }
  const dv = s.dv.map(d => ({ ...d, rg: d.sq.split(" ").map(x => { const [a, b] = x.split(":"); const p = parseA1(a), q = b ? parseA1(b) : p; return [p[0], p[1], q[0], q[1]]; }) }));
  const tables = model.tables.filter(t => t.sheet === s.name);
  const fr = s.freeze ? parseA1(s.freeze)[0] : 0;
  return { cell, merges, covered, dv, tables, fr };
});
const inRg = (g, r, c) => r >= g[0] && r <= g[2] && c >= g[1] && c <= g[3];
const editable = (si, r, c) => !book.isFormula(si, r, c) && model.sheets[si].ed.some(g => inRg(g, r, c));
const dvAt = (si, r, c) => meta[si].dv.find(d => d.rg.some(g => inRg(g, r, c)));
const tableAt = (si, r, c) => meta[si].tables.find(t => r > t.ref[1] && r <= t.ref[3] && c >= t.ref[0] && c <= t.ref[2]);
function listOptions(d, si) {
  if (!d) return null;
  if (!d.tpl) return d.f.replace(/^"|"$/g, "").split(",");
  const rg = parseRef(d.tpl); if (!rg) return null;
  const out = []; for (let r = rg.r1; r <= rg.r2; r++) for (let c = rg.c1; c <= rg.c2; c++) { const v = book.get(rg.si, r, c); if (v !== null && v !== "" && !E.isErr(v) && !out.includes(v)) out.push(v); }
  return out;
}
function parseRef(tpl) {
  let t = tpl; const nm = model.names[t] ?? Object.entries(model.names).find(([k]) => k.toLowerCase() === t.toLowerCase())?.[1]; if (nm) t = nm;
  const m = /^'((?:[^']|'')+)'!R(\d+)C(\d+)(?::R(\d+)C(\d+))?$/.exec(t); if (!m) return null;
  const si = book.sid[m[1].replace(/''/g, "'")]; return { si, r1: +m[2], c1: +m[3], r2: +(m[4] || m[2]), c2: +(m[5] || m[3]) };
}

// ---------- formatting
const isDateNf = nf => /y{2,4}|d{1,2}\/|mm\/dd/i.test(nf || "");
function ymd(n) { const [y, m, d] = E.toYMD(n); return [y, String(m).padStart(2, "0"), String(d).padStart(2, "0")]; }
function fmt(v, nf) {
  if (v === null || v === undefined || v === "") return "";
  if (E.isErr(v)) return v.err;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v !== "number") return String(v);
  nf = nf || "General";
  if (nf === "yyyy-mm") { const [y, m] = ymd(v); return y + "-" + m; }
  if (nf === "yyyy/mm/dd" || isDateNf(nf)) { const [y, m, d] = ymd(v); return y + "/" + m + "/" + d; }
  if (nf.startsWith("#,##0.00")) return Math.abs(v) < 0.005 ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (nf.startsWith("#,##0")) return Math.abs(v) < 0.5 ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (nf === "0") return String(Math.round(v));
  if (nf === "0.00%") return (v * 100).toFixed(2) + "%";
  if (nf === "0.0000") return v.toFixed(4);
  if (Number.isInteger(v)) return String(v);
  return String(+v.toPrecision(10));
}

// ---------- rendering
let cur = ls.get(KT, 0), detail = false, zoom = ls.get(KZ, 1), renderToken = 0, io = null;
if (!model.sheets[cur] || model.sheets[cur].hidden) cur = 0;
document.documentElement.style.setProperty("--z", zoom);
function visibleCols(si) { const s = model.sheets[si], out = []; for (let c = 1; c <= s.maxc; c++) { const d = s.cols[c]; if (d && d.h && !detail) continue; out.push(c); } return out; }
function visibleRows(si) {
  const s = model.sheets[si], skip = new Set();
  if (!detail) for (const t of meta[si].tables) {
    const inCols = []; for (let c = t.ref[0]; c <= t.ref[2]; c++) if (!t.calc.includes(c)) inCols.push(c);
    let last = t.ref[1];
    for (let r = t.ref[1] + 1; r <= t.ref[3]; r++) if (inCols.some(c => { const v = book.input(si, r, c); return v !== null && v !== ""; })) last = r;
    for (let r = last + 11; r <= t.ref[3]; r++) skip.add(r);
  }
  const out = []; for (let r = 1; r <= s.maxr; r++) { const d = s.rows[r]; if (skip.has(r)) continue; if (d && d.h && !detail) continue; out.push(r); }
  return out;
}
function cfStyle(si, r, c) {
  let sty = null;
  for (const rule of model.sheets[si].cf) {
    if (!rule.tpl || !rule.rg.some(g => inRg(g, r, c))) continue;
    let v; try { v = book.evalAt(rule.tpl, si, r, c); } catch { continue; }
    if (v === true || (typeof v === "number" && v !== 0)) { sty = Object.assign({}, rule.st, sty || {}); if (rule.stop) break; }
  }
  return sty;
}
function cellHtml(si, r, c, cols) {
  const M = meta[si], key = r * 1000 + c;
  if (M.covered.has(key)) return "";
  const e = M.cell.get(key), sIx = e ? e[3] : -1, nf = sIx >= 0 ? model.styles[sIx].nf : "General";
  const v = book.get(si, r, c);
  let cls = sIx >= 0 ? "s" + sIx : "", attrs = "";
  const sty = sIx >= 0 ? model.styles[sIx] : null;
  if (typeof v === "number") cls += " num";
  if ((sty && sty.wrap) || M.merges.has(key)) cls += " w"; else if (typeof v === "string" && v.length > 6) cls += " ov";
  const mg = M.merges.get(key);
  if (mg) { const cs = cols.filter(x => x >= mg[1] && x <= mg[3]).length; let rs = 0; for (let rr = mg[0]; rr <= mg[2]; rr++) { const d = model.sheets[si].rows[rr]; if (!(d && d.h && !detail)) rs++; } if (cs > 1) attrs += ` colspan="${cs}"`; if (rs > 1) attrs += ` rowspan="${rs}"`; }
  if (editable(si, r, c)) cls += " ed";
  let link = e && e[4] && e[4].link ? e[4].link : null; if (!link && book.isFormula(si, r, c)) link = book.linkAt(si, r, c);
  if (link) { cls += " lnk"; attrs += ` data-link="${esc(link)}"`; }
  const cf = M.cfAny ? cfStyle(si, r, c) : null;
  let style = "";
  if (cf) { if (cf.bg) style += `background:${cf.bg};`; if (cf.fg) style += `color:${cf.fg};`; if (cf.b) style += "font-weight:700;"; }
  return `<td class="${cls}" data-r="${r}" data-c="${c}"${attrs}${style ? ` style="${style}"` : ""}>${esc(fmt(v, nf))}</td>`;
}
meta.forEach((M, si) => { M.cfAny = model.sheets[si].cf.length > 0; });
function rowHtml(si, r, cols) {
  const s = model.sheets[si], d = s.rows[r], h = d && d.ht ? `height:calc(${(d.ht * 1.33).toFixed(0)}px*var(--z))` : "";
  const stk = meta[si].fr && r === meta[si].fr - 1 ? " stk" : "";
  return `<tr data-r="${r}"${h ? ` style="${h}"` : ""} class="${stk}"><td class="rh">${r}</td>${cols.map(c => cellHtml(si, r, c, cols)).join("")}</tr>`;
}
function render(keepScroll, targetRow) {
  const si = cur, s = model.sheets[si], view = $("view"), tok = ++renderToken;
  const top = keepScroll ? view.scrollTop : 0, left = keepScroll ? view.scrollLeft : 0;
  const cols = visibleCols(si), rows = visibleRows(si);
  const colg = `<colgroup><col style="width:calc(30px*var(--z))">${cols.map(c => { const d = s.cols[c]; const w = d && d.w ? d.w : 9; return `<col style="width:calc(${Math.round(w * 7 + 6)}px*var(--z))">`; }).join("")}</colgroup>`;
  let upto = Math.max(140, keepScroll ? (view._shown || 0) : 0);
  if (targetRow) { const ix = rows.indexOf(targetRow); if (ix >= 0) upto = Math.max(upto, ix + 40); }
  const tw = 30 + cols.reduce((a, c) => a + Math.round(((s.cols[c] && s.cols[c].w) || 9) * 7 + 6), 0);
  view.innerHTML = `<table class="g" dir="${s.rtl ? "rtl" : "ltr"}" style="width:calc(${tw}px*var(--z))">${colg}<tbody id="tb"></tbody></table><div class="more" id="more"></div>`;
  const tb = $("tb"); let shown = 0;
  function more(n) {
    const end = Math.min(rows.length, shown + n); let html = "";
    for (let i = shown; i < end; i++) html += rowHtml(si, rows[i], cols);
    tb.insertAdjacentHTML("beforeend", html); shown = end; view._shown = shown;
    $("more").textContent = shown < rows.length ? "جارٍ عرض باقي الصفوف…" : "";
    for (const tr of tb.querySelectorAll("tr.stk td")) { tr.style.position = "sticky"; tr.style.top = "0"; tr.style.zIndex = "2"; if (!tr.style.background && !/\bs\d/.test(tr.className)) tr.style.background = "#fff"; }
  }
  more(upto);
  if (io) io.disconnect();
  io = new IntersectionObserver(en => { if (tok === renderToken && en.some(x => x.isIntersecting) && shown < rows.length) more(160); }, { root: view, rootMargin: "600px" });
  io.observe($("more"));
  view.scrollTop = top; view.scrollLeft = left;
  for (const b of $("tabs").children) b.setAttribute("aria-selected", +b.dataset.si === si);
}
function renderTabs() {
  $("tabs").innerHTML = model.sheets.map((s, si) => s.hidden ? "" : `<button role="tab" data-si="${si}" aria-selected="${si === cur}">${esc(s.name)}</button>`).join("");
}
function goTo(link) {
  const m = /^#?(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)\$?(\d+)/.exec(link || ""); if (!m) return;
  const si = book.sid[(m[1] || m[2]).replace(/''/g, "'")]; if (si === undefined) return;
  const [r, c] = parseA1(m[3] + m[4]); cur = si; ls.set(KT, cur);
  const rows = visibleRows(si); let target = r; if (!rows.includes(r)) { detail = true; $("detailBtn").setAttribute("aria-pressed", "true"); }
  render(false, target);
  requestAnimationFrame(() => { const td = $("view").querySelector(`td[data-r="${r}"][data-c="${c}"]`) || $("view").querySelector(`tr[data-r="${r}"] td:nth-child(2)`); if (td) { td.scrollIntoView({ block: "center", inline: "center" }); td.classList.add("flash"); } });
  const tab = $("tabs").querySelector(`[data-si="${si}"]`); if (tab) tab.scrollIntoView({ inline: "center", block: "nearest" });
}

// ---------- cell editor
let edCell = null;
function labelFor(si, r, c) {
  const t = tableAt(si, r, c); if (t) return t.cols[c - t.ref[0]];
  for (let cc = c - 1; cc >= 1; cc--) { const v = book.get(si, r, cc); if (typeof v === "string" && v.trim()) return v; }
  for (let rr = r - 1; rr >= Math.max(1, r - 3); rr--) { const v = book.get(si, rr, c); if (typeof v === "string" && v.trim()) return v; }
  return "خلية " + colName(c) + r;
}
function fieldFor(si, r, c, id, value) {
  const d = dvAt(si, r, c), e = meta[si].cell.get(r * 1000 + c), nf = e ? model.styles[e[3]].nf : "General";
  const opts = d && d.t === "list" ? listOptions(d, si) : null;
  if (opts) return `<select id="${id}"><option value=""></option>${opts.map(o => `<option${String(o) === String(value ?? "") ? " selected" : ""}>${esc(o)}</option>`).join("")}${value !== null && value !== "" && !opts.map(String).includes(String(value)) ? `<option selected>${esc(value)}</option>` : ""}</select>`;
  if ((d && d.t === "date") || isDateNf(nf) || nf === "yyyy-mm") { const v = typeof value === "number" ? ymd(value).join("-") : ""; return `<input id="${id}" type="date" value="${v}" data-kind="date">`; }
  if ((d && (d.t === "decimal" || d.t === "whole")) || /0/.test(nf) || typeof value === "number") return `<input id="${id}" inputmode="decimal" autocomplete="off" value="${esc(value ?? "")}" data-kind="num">`;
  return `<input id="${id}" autocomplete="off" value="${esc(value ?? "")}" data-kind="text">`;
}
function readField(el) {
  const raw = el.value.trim(); if (raw === "") return "";
  if (el.dataset.kind === "date") { const [y, m, d] = raw.split("-").map(Number); return E.fromYMD(y, m, d); }
  if (el.dataset.kind === "num" || el.tagName === "SELECT") {
    const t = raw.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٬,]/g, "").replace("٫", ".");
    if (t !== "" && !isNaN(+t)) return +t;
    if (el.dataset.kind === "num") throw new Error("اكتب رقمًا صحيحًا.");
  }
  return raw;
}
function openEditor(si, r, c) {
  edCell = [si, r, c];
  $("edTitle").textContent = labelFor(si, r, c);
  $("edSub").textContent = model.sheets[si].name + " — " + colName(c) + r;
  $("edField").innerHTML = fieldFor(si, r, c, "edInput", book.input(si, r, c));
  $("edErr").textContent = ""; show("editor"); setTimeout(() => { const i = $("edInput"); if (i && i.tagName === "INPUT" && i.type !== "date") i.focus(); }, 60);
}
function saveCell(clear) {
  const [si, r, c] = edCell; let v;
  try { v = clear ? "" : readField($("edInput")); } catch (e) { $("edErr").textContent = e.message; return; }
  book.setInput(si, r, c, v); recordEdit(si, r, c, v); persist(); recalc(); hide("editor"); render(true);
}

// ---------- quick add / row edit for the transactions table
const TX = model.tables.find(t => t.name === "tblTx"), TXS = book.sid[TX.sheet];
const txInputCols = []; for (let c = TX.ref[0]; c <= TX.ref[2]; c++) if (!TX.calc.includes(c)) txInputCols.push(c);
const MAIN = new Set(["التاريخ", "النوع", "التصنيف", "المبلغ", "الحساب", "الحساب المقابل", "الوصف"]);
let adRow = null;
function openAdder(row) {
  adRow = row || null;
  let r = row; if (!r) { for (let x = TX.ref[1] + 1; x <= TX.ref[3]; x++) if (txInputCols.every(c => { const v = book.input(TXS, x, c); return v === null || v === ""; })) { r = x; break; } }
  if (!r) { toast("جدول الحركات ممتلئ."); return; }
  const fld = c => { const name = TX.cols[c - TX.ref[0]]; let v = book.input(TXS, r, c); if (!row && name === "التاريخ") { const d = new Date(); v = E.fromYMD(d.getFullYear(), d.getMonth() + 1, d.getDate()); } return `<div><label class="f" for="ad_${c}">${esc(name)}</label>${fieldFor(TXS, r, c, "ad_" + c, v)}</div>`; };
  const main = txInputCols.filter(c => MAIN.has(TX.cols[c - TX.ref[0]])), adv = txInputCols.filter(c => !MAIN.has(TX.cols[c - TX.ref[0]]));
  $("adForm").innerHTML = `<div class="grid2">${main.map(fld).join("")}</div><details class="adv"><summary>حقول إضافية (رابط البند، وسيلة الدفع، تحويل دولي…)</summary><div class="grid2">${adv.map(fld).join("")}</div></details>${row ? '<button class="btn danger" type="button" id="adDel">حذف الحركة</button><div class="row hidden" id="adDelC"><button class="btn danger" type="button" id="adDelYes">تأكيد الحذف</button><button class="btn ghost" type="button" id="adDelNo">رجوع</button></div>' : ""}`;
  $("adTitle").textContent = row ? "تعديل الحركة — صف " + row : "تسجيل حركة";
  $("adForm").dataset.row = r; $("adErr").textContent = ""; show("adder");
  if (row) { $("adDel").onclick = () => { $("adDel").classList.add("hidden"); $("adDelC").classList.remove("hidden"); }; $("adDelNo").onclick = () => { $("adDel").classList.remove("hidden"); $("adDelC").classList.add("hidden"); }; $("adDelYes").onclick = () => deleteTx(row); }
}
function deleteTx(r) {
  // shift later rows up so the table keeps no gaps
  let last = r; for (let x = r; x <= TX.ref[3]; x++) if (txInputCols.some(c => { const v = book.input(TXS, x, c); return v !== null && v !== ""; })) last = x;
  for (let x = r; x <= last; x++) for (const c of txInputCols) { const v = x < last ? book.input(TXS, x + 1, c) : null; book.setInput(TXS, x, c, v); recordEdit(TXS, x, c, v); }
  persist(); recalc(); hide("adder"); render(true); toast("اتحذفت الحركة.");
}
function saveTx() {
  const r = +$("adForm").dataset.row, vals = {};
  try { for (const c of txInputCols) vals[c] = readField($("ad_" + c)); } catch (e) { $("adErr").textContent = e.message; return; }
  const by = n => vals[TX.ref[0] + TX.cols.indexOf(n)];
  if (by("التاريخ") === "" || by("النوع") === "" || by("المبلغ") === "" || by("الحساب") === "") { $("adErr").textContent = "التاريخ والنوع والمبلغ والحساب مطلوبين."; return; }
  if (!(by("المبلغ") > 0)) { $("adErr").textContent = "المبلغ لازم يكون أكبر من صفر."; return; }
  for (const c of txInputCols) { book.setInput(TXS, r, c, vals[c]); recordEdit(TXS, r, c, vals[c]); }
  persist(); recalc();
  const warnCol = TX.ref[0] + TX.cols.indexOf("تنبيه"), w = warnCol >= TX.ref[0] ? book.get(TXS, r, warnCol) : "";
  hide("adder");
  if (cur === TXS || adRow) render(true);
  else render(true);
  toast(w ? "اتحفظت — تنبيه: " + w : "اتحفظت الحركة.", w ? 6000 : 2200);
}

// ---------- backup / import / export
function download(name, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
const stamp = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
function backup() { download("نسخة_مالية_" + stamp() + ".json", new Blob([JSON.stringify({ app: "fin-dashboard", v: 1, savedAt: new Date().toISOString(), edits })], { type: "application/json" })); ls.set(KB, Date.now()); checkBackup(); toast("اتنزّلت النسخة الاحتياطية."); }
async function restore(file) {
  try { const j = JSON.parse(await file.text()); if (j.app !== "fin-dashboard" || typeof j.edits !== "object") throw 0; resetBook(); edits = j.edits; applyEdits(); persist(); recalc(); render(); hide("menu"); toast("اترجعت النسخة."); }
  catch { $("mErr").textContent = "الملف ده مش نسخة احتياطية من اللوحة."; }
}
function resetBook() { model.sheets.forEach((s, si) => { const sh = book.sheets[si]; for (let i = 0; i < sh.v.length; i++) if (sh.f[i] < 0) sh.v[i] = null; for (const [k, v] of baseline[si]) { const [r, c] = k.split(",").map(Number); sh.v[r * sh.C + c] = v; } }); }
function loadXLSX() { return window.XLSX ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement("script"); s.src = "xlsx.full.min.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
async function importExcel(file) {
  $("mErr").textContent = "جارٍ قراءة الملف…";
  try {
    await loadXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false, cellFormula: true });
    let n = 0, sheets = 0; const next = {};
    model.sheets.forEach((s, si) => {
      const ws = wb.Sheets[s.name]; if (!ws) return; sheets++;
      const pos = new Set(); for (const g of s.ed) for (let r = g[0]; r <= g[2]; r++) for (let c = g[1]; c <= g[3]; c++) pos.add(r + "," + c);
      for (const k of baseline[si].keys()) pos.add(k);
      for (const k of pos) { const [r, c] = k.split(",").map(Number);
        if (book.isFormula(si, r, c)) continue;
        const cell = ws[colName(c) + r]; let v = null;
        if (cell && cell.f) continue;
        if (cell && cell.v !== undefined && cell.v !== "") v = cell.v;
        if (v === null && baseline[si].get(k) === undefined && !s.ed.some(g => inRg(g, r, c))) continue;
        (next[s.name] = next[s.name] || {})[r + "," + c] = v; if (v !== null && s.ed.some(g => inRg(g, r, c))) n++;
      }
    });
    if (!sheets) throw new Error("مش لاقي تابات اللوحة في الملف ده.");
    resetBook(); edits = next; applyEdits(); persist(); recalc(); render(); hide("menu"); toast("اتنقلت " + n + " قيمة من ملف Excel.", 4000);
  } catch (e) { $("mErr").textContent = "تعذّر الاستيراد: " + (e.message || "ملف غير مدعوم"); }
}
async function exportTx() {
  try {
    await loadXLSX();
    const aoa = [TX.cols.filter((_, i) => !TX.calc.includes(TX.ref[0] + i))];
    for (let r = TX.ref[1] + 1; r <= TX.ref[3]; r++) { const row = txInputCols.map(c => book.input(TXS, r, c)); if (row.every(v => v === null || v === "")) continue; aoa.push(row.map((v, i) => { const e = meta[TXS].cell.get(r * 1000 + txInputCols[i]); const nf = e ? model.styles[e[3]].nf : ""; return typeof v === "number" && (i === 0 || isDateNf(nf)) ? new Date(Date.UTC(1899, 11, 30) + v * 864e5) : v; })); }
    const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: "yyyy-mm-dd" }); ws["!views"] = [{ RTL: true }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "الحركات"); wb.Workbook = { Views: [{ RTL: true }] };
    download("الحركات_" + stamp() + ".xlsx", new Blob([XLSX.write(wb, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  } catch (e) { $("mErr").textContent = "تعذّر التصدير."; }
}
function checkBackup() {
  const has = Object.values(edits).some(o => Object.keys(o).length), last = ls.get(KB, 0), days = (Date.now() - last) / 864e5;
  const n = $("notice");
  if (!has) { n.innerHTML = `ابدأ بنقل بياناتك: <button id="nb">استيراد ملف Excel بتاعك</button>`; n.classList.remove("hidden"); $("nb").onclick = () => $("mImport").click(); }
  else if (days > 7) { n.innerHTML = (last ? "آخر نسخة احتياطية من " + Math.floor(days) + " يوم." : "لسه ما خدتش نسخة احتياطية.") + ` <button id="nb">نزّل نسخة الآن</button>`; n.classList.remove("hidden"); $("nb").onclick = backup; }
  else n.classList.add("hidden");
  $("mnInfo").textContent = last ? "آخر نسخة احتياطية: " + new Date(last).toLocaleDateString("ar-EG-u-nu-latn") : "لسه ما خدتش نسخة احتياطية.";
}

// ---------- dialogs & events
function show(id) { $(id).classList.remove("hidden"); }
function hide(id) { $(id).classList.add("hidden"); }
for (const d of document.querySelectorAll(".sheet")) d.addEventListener("click", e => { if (e.target === d || e.target.closest("[data-close]")) d.classList.add("hidden"); });
document.addEventListener("keydown", e => { if (e.key === "Escape") for (const d of document.querySelectorAll(".sheet")) d.classList.add("hidden"); });
$("tabs").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; cur = +b.dataset.si; ls.set(KT, cur); render(); });
$("view").addEventListener("click", e => {
  const td = e.target.closest("td"); if (!td) return;
  if (td.classList.contains("rh")) { const r = +td.parentElement.dataset.r; if (cur === TXS && r > TX.ref[1] && r <= TX.ref[3] && txInputCols.some(c => { const v = book.input(TXS, r, c); return v !== null && v !== ""; })) openAdder(r); return; }
  if (td.dataset.link) { goTo(td.dataset.link); return; }
  if (td.classList.contains("ed")) openEditor(cur, +td.dataset.r, +td.dataset.c);
});
$("edSave").onclick = () => saveCell(false); $("edClear").onclick = () => saveCell(true);
$("editor").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); saveCell(false); } });
$("fab").onclick = () => openAdder(null); $("adSave").onclick = saveTx;
$("menuBtn").onclick = () => { $("mErr").textContent = ""; checkBackup(); show("menu"); };
$("mBackup").onclick = backup;
$("mRestore").onchange = e => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ""; };
$("mImport").onchange = e => { if (e.target.files[0]) importExcel(e.target.files[0]); e.target.value = ""; };
$("mExportTx").onclick = exportTx;
$("mReset").onclick = () => { $("mReset").classList.add("hidden"); $("mResetConfirm").classList.remove("hidden"); };
$("mResetNo").onclick = () => { $("mReset").classList.remove("hidden"); $("mResetConfirm").classList.add("hidden"); };
$("mResetYes").onclick = () => { edits = {}; resetBook(); persist(); recalc(); render(); $("mResetNo").onclick(); hide("menu"); toast("رجعت للقالب."); };
$("detailBtn").onclick = () => { detail = !detail; $("detailBtn").setAttribute("aria-pressed", detail); render(true); };
const setZoom = z => { zoom = Math.min(1.6, Math.max(0.6, Math.round(z * 10) / 10)); ls.set(KZ, zoom); document.documentElement.style.setProperty("--z", zoom); render(true); };
$("zoomIn").onclick = () => setZoom(zoom + 0.1); $("zoomOut").onclick = () => setZoom(zoom - 0.1);

// ---------- start
renderTabs();
setTimeout(() => {
  try { book.calcAll(ORDER); } catch (e) { $("loading").textContent = "حصل خطأ أثناء الحساب: " + e.message; return; }
  render(); checkBackup();
  if (location.hash.length > 1) goTo(decodeURIComponent(location.hash));
}, 30);
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
window.__app = { book, model, goTo, render };
})();
