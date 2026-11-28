/* Excel-compatible evaluator for the finance workbook. Formulas arrive as R1C1 templates. */
(function (root) {
"use strict";
const ERR = {};
for (const k of ["#N/A", "#VALUE!", "#DIV/0!", "#NUM!", "#REF!", "#NAME?"]) ERR[k] = { err: k };
const isErr = v => v !== null && typeof v === "object" && v.err !== undefined;
const isRange = v => v !== null && typeof v === "object" && v.rg === true;
const isArr = v => v !== null && typeof v === "object" && v.arr === true;

// ---------- dates (serial, 1899-12-30 base)
const DAY = 864e5, BASE = Date.UTC(1899, 11, 30);
const toYMD = s => { const d = new Date(BASE + Math.floor(s) * DAY); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; };
const fromYMD = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - BASE) / DAY);
function serialDate(y, m, d) { y = Math.trunc(y); m = Math.trunc(m); d = Math.trunc(d); if (y < 1900) y += 1900; return Math.round((Date.UTC(y, m - 1, 1) - BASE) / DAY) + d - 1; }

// ---------- tokenizer / parser
function tokenize(s) {
  const out = []; let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === " " || ch === "\n") { i++; continue; }
    if (ch === '"') { let j = i + 1, t = ""; for (;;) { if (s[j] === '"') { if (s[j + 1] === '"') { t += '"'; j += 2; continue; } break; } t += s[j++]; } out.push({ t: "str", v: t }); i = j + 1; continue; }
    if (ch === "'") { let j = i + 1, t = ""; for (;;) { if (s[j] === "'") { if (s[j + 1] === "'") { t += "'"; j += 2; continue; } break; } t += s[j++]; } i = j + 1; if (s[i] !== "!") throw new Error("bad sheet"); i++; out.push({ t: "sheet", v: t }); continue; }
    let m;
    const rest = s.slice(i);
    if ((m = /^R(\[-?\d+\]|\d+)C(\[-?\d+\]|\d+)/.exec(rest))) {
      const pr = x => x[0] === "[" ? { rel: true, n: +x.slice(1, -1) } : { rel: false, n: +x };
      out.push({ t: "ref", r: pr(m[1]), c: pr(m[2]) }); i += m[0].length; continue;
    }
    if ((m = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(rest))) { out.push({ t: "num", v: +m[0] }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_\u0600-\u06FF][A-Za-z0-9_.\u0600-\u06FF]*/.exec(rest))) {
      const w = m[0]; i += w.length;
      if (s[i] === "(") { out.push({ t: "fn", v: w.toUpperCase() }); i++; }
      else if (/^(TRUE|FALSE)$/i.test(w)) out.push({ t: "bool", v: w.toUpperCase() === "TRUE" });
      else out.push({ t: "name", v: w });
      continue;
    }
    if ((m = /^(<>|<=|>=)/.exec(rest))) { out.push({ t: "op", v: m[0] }); i += 2; continue; }
    if ("+-*/&=<>^%".includes(ch)) { out.push({ t: "op", v: ch }); i++; continue; }
    if (ch === "(" || ch === ")" || ch === "," || ch === ":") { out.push({ t: ch }); i++; continue; }
    if (ch === "#") { m = /^#[A-Z\/0!?]+[!?A]?/.exec(rest); out.push({ t: "err", v: m[0] }); i += m[0].length; continue; }
    throw new Error("tok " + rest.slice(0, 20));
  }
  return out;
}
const PREC = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };
function parse(src) {
  const tk = tokenize(src.replace(/^=/, "")); let p = 0;
  const peek = () => tk[p], next = () => tk[p++];
  function primary() {
    const t = next();
    if (!t) throw new Error("eof");
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "bool") return { k: "bool", v: t.v };
    if (t.t === "err") return { k: "err", v: t.v };
    if (t.t === "op" && (t.v === "-" || t.v === "+")) { const a = unary(); return t.v === "-" ? { k: "neg", a } : a; }
    if (t.t === "(") { const e = expr(0); next(); return e; }
    let sheet = null, tt = t;
    if (t.t === "sheet") { sheet = t.v; tt = next(); }
    if (tt.t === "ref") {
      if (peek() && peek().t === ":") { next(); const b = next(); return { k: "range", sh: sheet, a: tt, b }; }
      return { k: "ref", sh: sheet, a: tt };
    }
    if (tt.t === "name") return { k: "name", v: tt.v };
    if (tt.t === "fn") {
      const args = [];
      if (peek().t === ")") { next(); return { k: "fn", v: tt.v, args }; }
      for (;;) { args.push(expr(0)); const s = next(); if (s.t === ")") break; if (s.t !== ",") throw new Error("args"); }
      return { k: "fn", v: tt.v, args };
    }
    throw new Error("unexpected " + JSON.stringify(t));
  }
  function unary() { let a = primary(); while (peek() && peek().t === "op" && peek().v === "%") { next(); a = { k: "bin", op: "/", a, b: { k: "num", v: 100 } }; } return a; }
  function expr(min) {
    let a = unary();
    for (;;) {
      const t = peek(); if (!t || t.t !== "op" || PREC[t.v] === undefined || PREC[t.v] < min) break;
      next(); const b = expr(PREC[t.v] + 1); a = { k: "bin", op: t.v, a, b };
    }
    return a;
  }
  const e = expr(0); if (p !== tk.length) throw new Error("trailing in " + src); return e;
}

// ---------- value helpers
function num(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (isErr(v)) return v;
  if (typeof v === "string") { const t = v.trim(); if (t !== "" && !isNaN(+t)) return +t; return ERR["#VALUE!"]; }
  return ERR["#VALUE!"];
}
const str = v => v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? fmtNum(v) : String(v);
function fmtNum(n) { if (Number.isInteger(n)) return String(n); return String(+n.toPrecision(15)); }
function truthy(v) { if (typeof v === "string") { const u = v.toUpperCase(); if (u === "TRUE") return true; if (u === "FALSE") return false; return ERR["#VALUE!"]; } const n = num(v); return isErr(n) ? n : n !== 0; }
const eqN = (a, b) => a === b || Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-14;
function cmp(a, b, op) {
  if (a === null || a === undefined) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null || b === undefined) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const rank = x => typeof x === "number" ? 0 : typeof x === "string" ? 1 : 2;
  let d;
  if (rank(a) !== rank(b)) d = rank(a) - rank(b);
  else if (typeof a === "string") { const x = a.toLowerCase(), y = b.toLowerCase(); d = x < y ? -1 : x > y ? 1 : 0; }
  else if (typeof a === "number") d = eqN(a, b) ? 0 : a < b ? -1 : 1;
  else d = (a === b) ? 0 : a < b ? -1 : 1;
  switch (op) { case "=": return d === 0; case "<>": return d !== 0; case "<": return d < 0; case ">": return d > 0; case "<=": return d <= 0; case ">=": return d >= 0; }
}
function binop(op, a, b) {
  if (isErr(a)) return a; if (isErr(b)) return b;
  if (op === "&") return str(a) + str(b);
  if (PREC[op] === 1) return cmp(a, b, op);
  const x = num(a), y = num(b); if (isErr(x)) return x; if (isErr(y)) return y;
  switch (op) { case "+": return x + y; case "-": return x - y; case "*": return x * y; case "/": return y === 0 ? ERR["#DIV/0!"] : x / y; case "^": return Math.pow(x, y); }
}
function mkArr(rows, cols, data) { return { arr: true, rows, cols, data }; }
function broadcast(a, b, f) {
  const ra = isArr(a) ? a.rows : 1, ca = isArr(a) ? a.cols : 1, rb = isArr(b) ? b.rows : 1, cb = isArr(b) ? b.cols : 1;
  const R = Math.max(ra, rb), C = Math.max(ca, cb), out = new Array(R * C);
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) {
    const x = isArr(a) ? a.data[(ra === 1 ? 0 : i) * ca + (ca === 1 ? 0 : j)] : a;
    const y = isArr(b) ? b.data[(rb === 1 ? 0 : i) * cb + (cb === 1 ? 0 : j)] : b;
    out[i * C + j] = f(x, y);
  }
  return mkArr(R, C, out);
}
const mapArr = (a, f) => isArr(a) ? mkArr(a.rows, a.cols, a.data.map(f)) : f(a);

// criteria for *IFS
function wildRe(s) { return new RegExp("^" + s.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/~\*/g, "\u0001").replace(/~\?/g, "\u0002").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\u0001/g, "\\*").replace(/\u0002/g, "\\?") + "$", "is"); }
const critCache = new Map();
function crit(c) {
  if (typeof c === "number" || typeof c === "boolean") { const n = num(c); return { blank: false, f: v => (typeof v === "number" && v === n) || (typeof v === "string" && v.trim() !== "" && +v === n) || (typeof v === "boolean" && typeof c === "boolean" && v === c) }; }
  if (c === null || c === undefined) c = "";
  const key = String(c); if (critCache.has(key)) return critCache.get(key);
  let m = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(key), op = m[1] || "=", val = m[2], r;
  const isNum = val.trim() !== "" && !isNaN(+val);
  if (op === "=" && val === "") r = { blank: true, f: v => v === null || v === "" };
  else if (op === "<>" && val === "") r = { blank: false, f: v => !(v === null || v === "") };
  else if (isNum) { const n = +val; r = { blank: op === "<>", f: v => { if (typeof v === "string" && op === "=" ) return v.trim() !== "" && +v === n; if (typeof v !== "number") return op === "<>"; return cmp(v, n, op); } }; }
  else if (op === "=" || op === "<>") { const re = /[*?]/.test(val) ? wildRe(val) : null, low = val.toLowerCase(); const eq = v => typeof v === "string" && (re ? re.test(v) : v.toLowerCase() === low); r = { blank: op === "<>", f: op === "=" ? eq : v => !eq(v) }; }
  else r = { blank: false, f: v => typeof v === "string" && cmp(v, val, op) };
  critCache.set(key, r); return r;
}

// ---------- workbook
class Book {
  constructor(model) {
    this.model = model; this.gen = 1; this.sheets = []; this.sid = {};
    this.tpl = model.tpl; this.fns = new Array(this.tpl.length);
    model.sheets.forEach((s, i) => {
      const R = s.maxr + 1, C = s.maxc + 1;
      const sh = { name: s.name, R, C, f: new Int32Array(R * C).fill(-1), v: new Array(R * C).fill(null), cache: new Array(R * C), cg: new Int32Array(R * C), busy: new Uint8Array(R * C) };
      for (const e of s.cells) { const k = e[0] * C + e[1]; if (e[2] !== undefined && e[2] !== null) { if (typeof e[2] === "object" && "t" in e[2]) sh.f[k] = e[2].t; else sh.v[k] = e[2]; } }
      this.sheets.push(sh); this.sid[s.name] = i;
    });
    this.names = {}; for (const [n, t] of Object.entries(model.names)) this.names[n.toLowerCase()] = t;
    this.nameFns = {}; this.rcache = new Map(); this.today = null;
  }
  setToday(serial) { this.today = serial; }
  todaySerial() { if (this.today !== null) return this.today; const d = new Date(); return fromYMD(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  recalc() { this.gen++; this.rcache.clear(); }
  isFormula(si, r, c) { const s = this.sheets[si]; return s.f[r * s.C + c] >= 0; }
  input(si, r, c) { const s = this.sheets[si]; return s.v[r * s.C + c]; }
  setInput(si, r, c, v) { const s = this.sheets[si]; s.v[r * s.C + c] = v === "" ? null : v; }
  get(si, r, c) {
    const s = this.sheets[si]; if (r >= s.R || c >= s.C || r < 1 || c < 1) return null;
    const k = r * s.C + c, t = s.f[k];
    if (t < 0) return s.v[k];
    if (s.cg[k] === this.gen) return s.cache[k];
    if (s.busy[k]) return 0;
    s.busy[k] = 1; const am = this.arrMode; this.arrMode = false;
    let fn = this.fns[t]; if (!fn) fn = this.fns[t] = this.compile(parse(this.tpl[t]), si);
    let v;
    try { v = fn(r, c); if (isRange(v)) v = this.deref(v, r, c); if (isArr(v)) v = v.data[0]; if (v === undefined) v = null; }
    catch (e) { if (e instanceof RangeError) { s.busy[k] = 0; this.arrMode = am; throw e; } v = ERR["#VALUE!"]; }
    this.arrMode = am; s.busy[k] = 0; s.cache[k] = v; s.cg[k] = this.gen; return v;
  }
  deref(rg, r, c) {
    if (rg.r1 === rg.r2 && rg.c1 === rg.c2) return this.get(rg.si, rg.r1, rg.c1);
    if (rg.c1 === rg.c2 && r >= rg.r1 && r <= rg.r2) return this.get(rg.si, r, rg.c1);
    if (rg.r1 === rg.r2 && c >= rg.c1 && c <= rg.c2) return this.get(rg.si, rg.r1, c);
    return ERR["#VALUE!"];
  }
  vals(rg) {
    const key = rg.si + ":" + rg.r1 + ":" + rg.c1 + ":" + rg.r2 + ":" + rg.c2;
    let a = this.rcache.get(key); if (a && a.gen === this.gen) return a;
    const R = rg.r2 - rg.r1 + 1, C = rg.c2 - rg.c1 + 1, d = new Array(R * C);
    let last = -1;
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { const v = this.get(rg.si, rg.r1 + i, rg.c1 + j); d[i * C + j] = v; if (v !== null && v !== "") last = i * C + j; }
    a = mkArr(R, C, d); a.gen = this.gen; a.last = last; this.rcache.set(key, a); return a;
  }
  toArr(v) { return isRange(v) ? this.vals(v) : isArr(v) ? v : mkArr(1, 1, [v]); }
  flat(args) { const out = []; for (const a of args) { if (isRange(a) || isArr(a)) { const A = this.toArr(a); for (const x of A.data) out.push({ v: x, ref: true }); } else out.push({ v: a, ref: false }); } return out; }

  compile(node, si) {
    const self = this;
    const C = n => this.compile(n, si);
    switch (node.k) {
      case "num": case "str": case "bool": { const v = node.v; return () => v; }
      case "err": { const v = ERR[node.v] || ERR["#VALUE!"]; return () => v; }
      case "neg": { const a = C(node.a); return (r, c) => { let x = a(r, c); if (isRange(x)) x = self.arrOrScalar(x, r, c); return mapArr(x, v => { const n = num(v); return isErr(n) ? n : -n; }); }; }
      case "ref": {
        const s = node.sh === null ? si : this.sid[node.sh]; const A = node.a;
        if (s === undefined) return () => ERR["#REF!"];
        return (r, c) => { const rr = A.r.rel ? r + A.r.n : A.r.n, cc = A.c.rel ? c + A.c.n : A.c.n; return { rg: true, si: s, r1: rr, c1: cc, r2: rr, c2: cc }; };
      }
      case "range": {
        const s = node.sh === null ? si : this.sid[node.sh]; const A = node.a, B = node.b;
        return (r, c) => { const r1 = A.r.rel ? r + A.r.n : A.r.n, c1 = A.c.rel ? c + A.c.n : A.c.n, r2 = B.r.rel ? r + B.r.n : B.r.n, c2 = B.c.rel ? c + B.c.n : B.c.n; return { rg: true, si: s, r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) }; };
      }
      case "name": {
        const key = node.v.toLowerCase();
        return (r, c) => {
          let f = self.nameFns[key];
          if (!f) { const t = self.names[key]; if (t === undefined) return ERR["#NAME?"]; f = self.nameFns[key] = self.compile(parse(t), 0); }
          return f(r, c);
        };
      }
      case "bin": {
        const a = C(node.a), b = C(node.b), op = node.op;
        return (r, c) => {
          let x = a(r, c), y = b(r, c);
          if (isRange(x)) x = self.arrOrScalar(x, r, c); if (isRange(y)) y = self.arrOrScalar(y, r, c);
          if (isArr(x) || isArr(y)) return broadcast(x, y, (p, q) => binop(op, p, q));
          return binop(op, x, y);
        };
      }
      case "fn": return this.fnCompile(node, si);
    }
    throw new Error("node " + node.k);
  }
  arrOrScalar(rg, r, c) { return (rg.r1 === rg.r2 && rg.c1 === rg.c2) ? this.get(rg.si, rg.r1, rg.c1) : (this.arrMode ? this.vals(rg) : this.deref(rg, r, c)); }

  fnCompile(node, si) {
    const self = this, name = node.v, args = node.args.map(n => this.compile(n, si));
    const S = (f, r, c) => { let v = f(r, c); if (isRange(v)) v = self.deref(v, r, c); if (isArr(v)) v = v.data[0]; return v; };
    const E = (f, r, c) => { let v = f(r, c); if (isRange(v) && self.arrMode) v = self.vals(v); else if (isRange(v)) v = self.deref(v, r, c); return v; };
    const N = (f, r, c) => num(S(f, r, c));
    const unaryNum = g => (r, c) => mapArr(E(args[0], r, c), v => { const n = num(v); return isErr(n) ? n : g(n); });
    switch (name) {
      case "IF": return (r, c) => {
        const t = E(args[0], r, c);
        if (isArr(t)) { const A = args[1] ? E(args[1], r, c) : true, B = args[2] ? E(args[2], r, c) : false; return broadcast(broadcast(t, A, (q, a) => [q, a]), B, (qa, b) => { const q = qa[0]; if (isErr(q)) return q; const tb = truthy(q); if (isErr(tb)) return tb; return tb ? qa[1] : b; }); }
        if (isErr(t)) return t; const b = truthy(t); if (isErr(b)) return b;
        if (b) return args[1] ? args[1](r, c) : true; return args[2] ? args[2](r, c) : false;
      };
      case "IFERROR": return (r, c) => { const v = E(args[0], r, c); if (isArr(v)) return mapArr(v, x => isErr(x) ? S(args[1], r, c) : x); return isErr(v) ? args[1](r, c) : (isRange(v) ? v : v); };
      case "AND": case "OR": return (r, c) => {
        const isAnd = name === "AND";
        for (const a of args) {
          let v = a(r, c);
          const list = isRange(v) || isArr(v) ? self.toArr(v).data.filter(x => x !== null && typeof x !== "string") : [v];
          for (const x of list) { if (isErr(x)) return x; const b = truthy(x); if (isErr(b)) return b; if (isAnd && !b) return false; if (!isAnd && b) return true; }
        }
        return isAnd;
      };
      case "NOT": return (r, c) => mapArr(E(args[0], r, c), v => { const b = truthy(v); return isErr(b) ? b : !b; });
      case "N": return (r, c) => mapArr(E(args[0], r, c), v => typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : isErr(v) ? v : 0);
      case "ISNUMBER": return (r, c) => mapArr(E(args[0], r, c), v => typeof v === "number");
      case "ISTEXT": return (r, c) => mapArr(E(args[0], r, c), v => typeof v === "string");
      case "ROW": return (r, c) => { if (!args.length) return r; const v = args[0](r, c); return v.r1; };
      case "COLUMN": return (r, c) => { if (!args.length) return c; const v = args[0](r, c); return v.c1; };
      case "YEAR": case "MONTH": case "DAY": { const ix = { YEAR: 0, MONTH: 1, DAY: 2 }[name]; return (r, c) => mapArr(E(args[0], r, c), v => { const n = num(v); if (isErr(n)) return n; if (n < 0) return ERR["#NUM!"]; return toYMD(n)[ix]; }); }
      case "DATE": return (r, c) => { const y = N(args[0], r, c), m = N(args[1], r, c), d = N(args[2], r, c); for (const x of [y, m, d]) if (isErr(x)) return x; return serialDate(y, m, d); };
      case "EOMONTH": case "EDATE": return (r, c) => {
        const s = N(args[0], r, c), k = N(args[1], r, c); if (isErr(s)) return s; if (isErr(k)) return k;
        const [y, m, d] = toYMD(s); const t = m - 1 + Math.trunc(k), yy = y + Math.floor(t / 12), mm = ((t % 12) + 12) % 12 + 1;
        const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
        return name === "EOMONTH" ? fromYMD(yy, mm, last) : fromYMD(yy, mm, Math.min(d, last));
      };
      case "TODAY": return () => self.todaySerial();
      case "NOW": return () => { const d = new Date(); return self.todaySerial() + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; };
      case "INT": return unaryNum(Math.floor);
      case "ABS": return unaryNum(Math.abs);
      case "ROUND": case "ROUNDUP": return (r, c) => {
        const x = N(args[0], r, c), d = args[1] ? N(args[1], r, c) : 0; if (isErr(x)) return x; if (isErr(d)) return d;
        const p = Math.pow(10, d), y = Math.abs(x) * p, s = Math.sign(x);
        if (name === "ROUND") return s * Math.round(+(y).toPrecision(15)) / p;
        return s * Math.ceil(+(y).toPrecision(15)) / p;
      };
      case "SUM": case "MAX": case "MIN": case "COUNT": return (r, c) => {
        const vals = []; for (const a of args) { let v = a(r, c); if (isRange(v) || isArr(v)) { for (const x of self.toArr(v).data) { if (isErr(x)) return x; if (typeof x === "number") vals.push(x); } } else { if (name === "COUNT") { if (typeof v === "number") vals.push(v); continue; } const n = num(v); if (isErr(n)) return n; vals.push(n); } }
        if (name === "COUNT") return vals.length;
        if (name === "SUM") { let s = 0; for (const x of vals) s += x; return s; }
        if (!vals.length) return 0; let m = vals[0]; for (const x of vals) m = name === "MAX" ? Math.max(m, x) : Math.min(m, x); return m;
      };
      case "SMALL": return (r, c) => { const A = self.toArr(args[0](r, c)), k = N(args[1], r, c); const xs = A.data.filter(x => typeof x === "number").sort((a, b) => a - b); if (isErr(k)) return k; if (k < 1 || k > xs.length) return ERR["#NUM!"]; return xs[Math.ceil(k) - 1]; };
      case "SUMPRODUCT": return (r, c) => {
        const prev = self.arrMode; self.arrMode = true;
        try {
          const arrs = args.map(a => { const v = a(r, c); return self.toArr(v); });
          const n = arrs[0].data.length; let s = 0;
          for (let i = 0; i < n; i++) { let p = 1; for (const A of arrs) { const v = A.data.length === 1 ? A.data[0] : A.data[i]; if (isErr(v)) return v; p *= typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : 0; } s += p; }
          return s;
        } finally { self.arrMode = prev; }
      };
      case "SUMIFS": case "COUNTIFS": case "MAXIFS": case "MINIFS": case "COUNTIF": return (r, c) => {
        let sumA = null, pairs;
        if (name === "COUNTIFS" || name === "COUNTIF") pairs = args; else { sumA = self.toArr(args[0](r, c)); pairs = args.slice(1); }
        const P = [];
        for (let i = 0; i < pairs.length; i += 2) { const A = self.toArr(pairs[i](r, c)); let cv = S(pairs[i + 1], r, c); if (isErr(cv)) return cv; P.push([A, crit(cv)]); }
        const n = P[0][0].data.length; let lim = n;
        for (const [A, k] of P) if (!k.blank) lim = Math.min(lim, A.last + 1);
        let s = 0, cnt = 0, best = null;
        outer: for (let i = 0; i < lim; i++) {
          for (const [A, k] of P) { if (!k.f(A.data[i])) continue outer; }
          if (sumA) { const v = sumA.data[i]; if (name === "SUMIFS") { if (typeof v === "number") s += v; } else if (typeof v === "number") best = best === null ? v : name === "MAXIFS" ? Math.max(best, v) : Math.min(best, v); }
          cnt++;
        }
        if (name === "SUMIFS") return s; if (name === "COUNTIFS" || name === "COUNTIF") return cnt; return best === null ? 0 : best;
      };
      case "INDEX": return (r, c) => {
        const base = args[0](r, c); const ri = args[1] ? N(args[1], r, c) : 0, ci = args[2] ? N(args[2], r, c) : 0;
        if (isErr(ri)) return ri; if (isErr(ci)) return ci;
        if (isArr(base)) { const i = Math.trunc(ri) || 1, j = Math.trunc(ci) || 1; if (base.rows === 1 && !args[2]) return base.data[i - 1] ?? ERR["#REF!"]; return base.data[(i - 1) * base.cols + (j - 1)] ?? ERR["#REF!"]; }
        if (!isRange(base)) return base;
        const R = base.r2 - base.r1 + 1, Cc = base.c2 - base.c1 + 1;
        let i = Math.trunc(ri), j = Math.trunc(ci);
        if (!args[2] && R === 1 && Cc > 1) { j = i; i = 1; }
        if (i < 0 || j < 0 || i > R || j > Cc) return ERR["#REF!"];
        if (i === 0 && j === 0) return base;
        if (i === 0) return { rg: true, si: base.si, r1: base.r1, r2: base.r2, c1: base.c1 + j - 1, c2: base.c1 + j - 1 };
        if (j === 0) { if (Cc === 1) j = 1; else return { rg: true, si: base.si, r1: base.r1 + i - 1, r2: base.r1 + i - 1, c1: base.c1, c2: base.c2 }; }
        const rr = base.r1 + i - 1, cc = base.c1 + j - 1; return { rg: true, si: base.si, r1: rr, r2: rr, c1: cc, c2: cc };
      };
      case "MATCH": return (r, c) => {
        const x = S(args[0], r, c); if (isErr(x)) return x; const A = self.toArr(args[1](r, c)); const t = args[2] ? N(args[2], r, c) : 1;
        if (x === null) return ERR["#N/A"];
        if (t === 0) {
          if (typeof x === "string" && /[*?]/.test(x)) { const re = wildRe(x); for (let i = 0; i < A.data.length; i++) if (typeof A.data[i] === "string" && re.test(A.data[i])) return i + 1; return ERR["#N/A"]; }
          const lx = typeof x === "string" ? x.toLowerCase() : x;
          for (let i = 0; i < A.data.length; i++) { const v = A.data[i]; if (v === null) continue; if (typeof v === typeof x && (typeof v === "string" ? v.toLowerCase() === lx : v === x)) return i + 1; }
          return ERR["#N/A"];
        }
        let best = -1;
        for (let i = 0; i < A.data.length; i++) { const v = A.data[i]; if (v === null || typeof v !== typeof x) continue; if (t > 0 ? cmp(v, x, "<=") : cmp(v, x, ">=")) best = i; else if (t > 0) break; }
        return best < 0 ? ERR["#N/A"] : best + 1;
      };
      case "TEXT": return (r, c) => {
        const v = S(args[0], r, c), f = S(args[1], r, c); if (isErr(v)) return v; const n = num(v); if (isErr(n)) return str(v);
        if (f === "00") return (n < 0 ? "-" : "") + String(Math.round(Math.abs(n))).padStart(2, "0");
        const m = /^#,##0(\.(0+))?$/.exec(f); if (m) { const d = m[2] ? m[2].length : 0; return n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); }
        return str(n);
      };
      case "TRIM": return (r, c) => str(S(args[0], r, c)).trim().replace(/ +/g, " ");
      case "LEFT": return (r, c) => { const s = str(S(args[0], r, c)), n = args[1] ? N(args[1], r, c) : 1; return s.slice(0, n); };
      case "SEARCH": return (r, c) => mapArr(E(args[1], r, c), w => {
        const f = str(S(args[0], r, c)), s = str(w), st = args[2] ? N(args[2], r, c) : 1;
        const i = /[*?]/.test(f) ? (() => { const re = new RegExp(wildRe(f).source.slice(1, -1), "is"); const m = re.exec(s.slice(st - 1)); return m ? m.index + st - 1 : -1; })() : s.toLowerCase().indexOf(f.toLowerCase(), st - 1);
        return i < 0 ? ERR["#VALUE!"] : i + 1;
      });
      case "HYPERLINK": return (r, c) => args[1] ? S(args[1], r, c) : S(args[0], r, c);
      case "VALUE": return (r, c) => num(S(args[0], r, c));
      case "MOD": return (r, c) => { const a = N(args[0], r, c), b = N(args[1], r, c); if (isErr(a)) return a; if (isErr(b)) return b; if (b === 0) return ERR["#DIV/0!"]; return a - b * Math.floor(a / b); };
    }
    return () => ERR["#NAME?"];
  }
  // evaluate an ad-hoc template (conditional formatting) at a cell
  evalAt(tplText, si, r, c) {
    const key = si + "|" + tplText; this._adhoc = this._adhoc || new Map();
    let f = this._adhoc.get(key); if (!f) { f = this.compile(parse(tplText), si); this._adhoc.set(key, f); }
    let v = f(r, c); if (isRange(v)) v = this.deref(v, r, c); if (isArr(v)) v = v.data[0]; return v;
  }
  linkAt(si, r, c) {
    const s = this.sheets[si], t = s.f[r * s.C + c]; if (t < 0) return null;
    this._lk = this._lk || {};
    if (!(t in this._lk)) { const ast = parse(this.tpl[t]); this._lk[t] = ast.k === "fn" && ast.v === "HYPERLINK" ? this.compile(ast.args[0], si) : null; }
    const f = this._lk[t]; if (!f) return null;
    let v = f(r, c); if (isRange(v)) v = this.deref(v, r, c); return isErr(v) ? null : str(v);
  }
  calcAll(order) {
    for (const si of order) { const s = this.sheets[si]; for (let r = 1; r < s.R; r++) for (let c = 1; c < s.C; c++) if (s.f[r * s.C + c] >= 0) this.get(si, r, c); }
  }
}
const api = { Book, parse, isErr, toYMD, fromYMD, ERR };
if (typeof module !== "undefined") module.exports = api; else root.FinEngine = api;
})(this);
