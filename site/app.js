{
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const RANGES = [["1y","1Y",1],["3y","3Y",3],["5y","5Y",5],["10y","10Y",10],["max","Max",99]];
const WIN_LABEL = {"1y":"1 year","3y":"3 years","5y":"5 years","10y":"10 years"};
const VIEWS = ["sectors","metals","ratios","macro"];
const state = {data:null, stocks:{}, idx:null, view:"indices", range:{indices:"10y", sectors:"5y", ratios:"max"},
  filter:"all", q:"", sort:{k:"vs_dma_long",d:-1}, ssort:{k:"pe_pct",d:-1}, sector:null, cache:{}};

const pd = (s) => { const [y,m,d] = s.split("-").map(Number); return new Date(y, m-1, d || 1); };
const fd = (s) => { const d = pd(s); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
const fm = (s) => { const d = pd(s); return `${MON[d.getMonth()]} ${d.getFullYear()}`; };
const f = (v, n=2) => v == null || isNaN(v) ? "–" : Number(v).toLocaleString("en-IN", {minimumFractionDigits:n, maximumFractionDigits:n});
const pct = (v, n=1) => v == null ? "–" : `${f(v,n)}%`;
const sgn = (v, n=1) => v == null ? "–" : `${v > 0 ? "+" : ""}${f(v,n)}%`;
const ord = (n) => { if (n == null) return "–"; const s = ["th","st","nd","rd"], v = n % 100; return n + (s[(v-20)%10] || s[v] || s[0]); };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cur = () => state.data.indices.find(i => i.id === state.idx);
const yearsAgo = (s, n) => { const d = pd(s); d.setFullYear(d.getFullYear() - n); return d; };
const load = (name) => state.cache[name] ??= fetch(`data/${name}.json`).then(r => r.json());

/* ------------------------------------------------------------------ chart */
const tip = $("#tip");
function niceTicks(lo, hi, n) {
  const span = hi - lo || 1, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1,2,2.5,5,10].map(k => k*mag).find(s => span / s <= n) || 10*mag;
  const out = []; for (let v = Math.ceil(lo/step)*step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
function legendFor(el, cfg) {
  let lg = el.previousElementSibling;
  if (!lg || !lg.classList.contains("legend")) { lg = document.createElement("div"); lg.className = "legend"; el.before(lg); }
  const items = [];
  if (cfg.series.length > 1) cfg.series.forEach(s => items.push(`<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`));
  if (cfg.band) items.push(`<span><i class="band"></i>${esc(cfg.band.label)}</span>`);
  lg.innerHTML = items.join("");
  lg.hidden = !items.length;
}
function chart(el, cfg) {
  el._cfg = cfg;
  legendFor(el, cfg);
  if (!el._ro) {
    el._ro = new ResizeObserver(() => draw(el)); el._ro.observe(el);
    el.addEventListener("pointermove", e => hover(el, e.clientX));
    el.addEventListener("pointerleave", () => { tip.hidden = true; el._hv && (el._hv.innerHTML = ""); });
    el.addEventListener("blur", () => { tip.hidden = true; el._hv && (el._hv.innerHTML = ""); });
    el.addEventListener("keydown", e => {
      const n = el._cfg.x.length; if (!n || !["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
      e.preventDefault();
      let i = el._ki ?? n - 1;
      i = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : Math.max(0, Math.min(n - 1, i + (e.key === "ArrowLeft" ? -1 : 1)));
      el._ki = i; showAt(el, i);
    });
  }
  draw(el);
}
function draw(el) {
  const cfg = el._cfg, W = el.clientWidth, H = el.clientHeight;
  if (!cfg || W < 50 || !cfg.x.length) { if (cfg && !cfg.x.length) el.innerHTML = '<p class="sub">No data for this range.</p>'; return; }
  const m = {l:46, r: W < 520 ? 52 : 64, t:14, b:26};
  const ts = cfg.x.map(s => pd(s).getTime());
  const vals = cfg.series.flatMap(s => s.v).filter(v => v != null);
  (cfg.bands || []).forEach(b => b.lo.concat(b.hi).forEach(v => v != null && vals.push(v)));
  if (cfg.band) vals.push(cfg.band.lo, cfg.band.hi);
  (cfg.refs || []).forEach(r => vals.push(r.y));
  if (!vals.length) { el.innerHTML = '<p class="sub">No data for this range.</p>'; return; }
  let lo = cfg.yMin ?? Math.min(...vals), hi = cfg.yMax ?? Math.max(...vals);
  if (cfg.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo) * 0.06 || 1; if (cfg.yMin == null) lo -= pad; if (cfg.yMax == null) hi += pad;
  const ticks = niceTicks(lo, hi, H < 280 ? 4 : 5);
  lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length-1]);
  const t0 = ts[0], t1 = ts[ts.length-1] || t0 + 1;
  const X = t => m.l + (W - m.l - m.r) * (t - t0) / ((t1 - t0) || 1);
  const Y = v => m.t + (H - m.t - m.b) * (1 - (v - lo) / ((hi - lo) || 1));
  el._geo = {X, Y, ts, m, W, H};
  const fmt = cfg.fmt || (v => f(v, 1));
  let g = "";
  (cfg.zones || []).forEach(z => { g += `<rect x="${m.l}" width="${W-m.l-m.r}" y="${Y(z.hi)}" height="${Math.max(0, Y(z.lo)-Y(z.hi))}" fill="${z.fill}" fill-opacity=".13"/>`; });
  ticks.forEach(v => { g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--rule)"/><text x="${m.l-8}" y="${Y(v)+4}" text-anchor="end">${esc(fmt(v))}</text>`; });
  const spanY = (t1 - t0) / 3.156e10, maxT = Math.max(2, Math.floor((W - m.l - m.r) / 70));
  const xt = [], s0 = new Date(t0), s1 = new Date(t1);
  if (spanY > 2.5) { for (let y = s0.getFullYear() + 1; y <= s1.getFullYear(); y++) xt.push([new Date(y,0,1).getTime(), String(y)]); }
  else { for (let d = new Date(s0.getFullYear(), s0.getMonth() + 1, 1); d <= s1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) xt.push([d.getTime(), `${MON[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`]); }
  const every = Math.ceil(xt.length / maxT);
  xt.filter((_, i) => i % every === 0).forEach(([t, lab]) => { g += `<line x1="${X(t)}" x2="${X(t)}" y1="${H-m.b}" y2="${H-m.b+4}" stroke="var(--axis)"/><text x="${X(t)}" y="${H-6}" text-anchor="middle">${lab}</text>`; });
  g += `<line x1="${m.l}" x2="${W-m.r}" y1="${H-m.b}" y2="${H-m.b}" stroke="var(--axis)"/>`;
  if (cfg.zero && lo < 0) g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)"/>`;
  if (cfg.band) g += `<rect x="${m.l}" width="${W-m.l-m.r}" y="${Y(cfg.band.hi)}" height="${Math.max(0, Y(cfg.band.lo)-Y(cfg.band.hi))}" fill="var(--wash)"/>`;
  (cfg.bands || []).forEach(b => {   // band that varies over time
    let top = "", bot = "";
    b.hi.forEach((v, i) => { if (v != null && b.lo[i] != null) { top += `${top ? "L" : "M"}${X(ts[i]).toFixed(1)},${Y(v).toFixed(1)}`; bot = `L${X(ts[i]).toFixed(1)},${Y(b.lo[i]).toFixed(1)}` + bot; } });
    if (top) g += `<path d="${top}${bot}Z" fill="var(--wash)" stroke="none"/>`;
  });
  (cfg.refs || []).forEach(r => { g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(r.y)}" y2="${Y(r.y)}" stroke="var(--muted)" stroke-opacity=".7"/><text class="ref" x="${m.l+6}" y="${Y(r.y)-6}">${esc(r.label)}</text>`; });
  (cfg.events || []).forEach(ev => { const t = pd(ev.x).getTime(); if (t < t0 || t > t1) return; const x = X(t);
    g += `<line x1="${x}" x2="${x}" y1="${m.t}" y2="${H-m.b}" stroke="var(--axis)"/><text class="ref" x="${x+5}" y="${m.t+12}">${esc(W < 520 ? ev.short : ev.label)}</text>`; });
  const ends = [];
  cfg.series.forEach(s => {
    let d = "", pen = false;
    s.v.forEach((v, i) => { if (v == null) { pen = false; return; }
      if (s.step && pen) d += `L${X(ts[i]).toFixed(1)},${Y(s.v[i-1]).toFixed(1)}`;
      d += `${pen ? "L" : "M"}${X(ts[i]).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; });
    if (s.area) { const base = Y(Math.max(lo, 0)); let a = "", run = [];
      const flush = () => { if (run.length > 1) a += `M${run[0][0]},${base}` + run.map(p => `L${p[0]},${p[1]}`).join("") + `L${run[run.length-1][0]},${base}Z`; run = []; };
      s.v.forEach((v, i) => v == null ? flush() : run.push([X(ts[i]).toFixed(1), Y(v).toFixed(1)])); flush();
      g += `<path d="${a}" fill="${s.color}" fill-opacity=".1"/>`; }
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.thin ? 1.5 : 2}" ${s.dash ? 'stroke-dasharray="5 4"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
    let li = s.v.length - 1; while (li >= 0 && s.v[li] == null) li--;
    if (li >= 0 && !s.noEnd) ends.push({x: X(ts[li]), y: Y(s.v[li]), v: s.v[li], color: s.color});
  });
  (cfg.marks || []).forEach(mk => { const t = pd(mk.x).getTime(); if (t < t0 || t > t1) return;
    const x = X(t), y = Y(mk.y), above = mk.y > (lo + hi) / 2; let ty = above ? y - 12 : y + 20;
    if (ty > H - m.b - 4) ty = y - 12; if (ty < m.t + 10) ty = y + 20;
    const anchor = x > W - m.r - 60 ? "end" : x < m.l + 60 ? "start" : "middle";
    g += `<circle cx="${x}" cy="${y}" r="4.5" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/><text class="mark" x="${x}" y="${ty}" text-anchor="${anchor}">${esc(W < 520 ? mk.short : mk.label)}</text>`; });
  ends.sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => {
    g += `<circle cx="${e.x}" cy="${e.y}" r="4" fill="${e.color}" stroke="var(--panel)" stroke-width="2"/>`;
    if (i && Math.abs(e.y - ends[i-1].y) < 15) return;
    g += `<text class="end" x="${e.x+8}" y="${e.y+4}">${esc(fmt(e.v))}</text>`;
  });
  el.innerHTML = `<svg role="img" aria-label="${esc(el.getAttribute("aria-label"))}">${g}<g class="hv"></g></svg>`;
  el._hv = el.querySelector(".hv");
}
function hover(el, cx) {
  const geo = el._geo; if (!geo) return;
  const r = el.getBoundingClientRect(), x = cx - r.left;
  const t = geo.ts[0] + (x - geo.m.l) / (geo.W - geo.m.l - geo.m.r) * (geo.ts[geo.ts.length-1] - geo.ts[0]);
  let lo = 0, hi = geo.ts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; geo.ts[mid] < t ? lo = mid : hi = mid; }
  const i = Math.abs(geo.ts[lo] - t) < Math.abs(geo.ts[hi] - t) ? lo : hi;
  el._ki = i; showAt(el, i);
}
function showAt(el, i) {
  const cfg = el._cfg, geo = el._geo; if (!geo) return;
  const x = geo.X(geo.ts[i]); const fmt = cfg.fmt || (v => f(v, 1));
  let g = `<line x1="${x}" x2="${x}" y1="${geo.m.t}" y2="${geo.H-geo.m.b}" stroke="var(--muted)"/>`;
  cfg.series.forEach(s => { const v = s.v[i]; if (v != null) g += `<circle cx="${x}" cy="${geo.Y(v)}" r="4.5" fill="${s.color}" stroke="var(--panel)" stroke-width="2"/>`; });
  el._hv.innerHTML = g;
  tip.replaceChildren();
  const d = document.createElement("div"); d.className = "d"; d.textContent = cfg.monthly ? fm(cfg.x[i]) : fd(cfg.x[i]); tip.append(d);
  const rows = cfg.series.map(s => [s.name, s.v[i], s.color]);
  (cfg.tipExtra || []).forEach(e => rows.push([e.name, e.v[i], null, e.fmt]));
  rows.forEach(([name, v, color, ef]) => { if (v == null) return;
    const row = document.createElement("div"); row.className = "r";
    const k = document.createElement("i"); if (color) k.style.background = color;
    const b = document.createElement("b"); b.textContent = (ef || fmt)(v);
    const n = document.createElement("span"); n.textContent = name; row.append(k, b, n); tip.append(row); });
  tip.hidden = false;
  const r = el.getBoundingClientRect(), tw = tip.offsetWidth;
  let left = r.left + x + 14; if (left + tw > window.innerWidth - 8) left = r.left + x - tw - 14;
  tip.style.left = `${Math.max(8, left)}px`; tip.style.top = `${r.top + 10}px`;
}
function sliceRange(dates, n) {
  if (n >= 99 || !dates.length) return 0;
  const from = yearsAgo(dates[dates.length-1], n).getTime();
  const i = dates.findIndex(d => pd(d).getTime() >= from); return i < 0 ? 0 : i;
}
const rangeN = (scope) => RANGES.find(r => r[0] === state.range[scope])[2];
function meanSd(a) { const v = a.filter(x => x != null); const mu = v.reduce((s,x) => s+x, 0) / v.length;
  return {mu, sd: Math.sqrt(v.reduce((s,x) => s+(x-mu)**2, 0) / v.length)}; }
function kpi(label, value, note, meterPct) {
  return `<div class="kpi"><div class="l">${esc(label)}</div><div class="v">${esc(value)}</div><div class="c">${esc(note)}</div>${meterPct == null ? "" : `<div class="meter" role="img" aria-label="${meterPct}th percentile"><i style="left:${meterPct}%"></i></div>`}</div>`;
}
function renderRanges() {
  $$(".seg.range").forEach(el => { const sc = el.dataset.scope;
    el.innerHTML = RANGES.map(([id, l]) => `<button type="button" data-r="${id}" aria-pressed="${state.range[sc] === id}">${l}</button>`).join(""); });
}

/* ------------------------------------------------------------------ header */
function header(h1, dek) {
  $("#headline").textContent = h1;
  $("#dek").textContent = dek;
  $$("#views a").forEach(a => a.dataset.v === state.view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("#tabs").hidden = state.view !== "indices";
  $$(".view").forEach(v => v.hidden = v.dataset.view !== state.view);
}

/* ------------------------------------------------------------------ indices view */
const ZFILL = ["#2370cd","#84b9f3","#9aa3b5","#f39a9a","#dc3c3d"];
function renderMeter() {
  const M = (state.data.meters || {})[state.idx] || (state.idx === "nifty50" ? state.data.meter : null);
  $("#meter").hidden = !M; if (!M) return;
  $("#m-head").textContent = `${M.index_name || "Nifty 50"} valuation meter: ${M.score} out of 100, ${M.zone.toLowerCase()}`;
  const part = M.full_from && M.full_from !== M.from;
  $("#m-sub").textContent = `On ${fd(M.date)}. It averages where four measures stand against their weekly history since ${fm(M.from)}.` +
    (part ? ` Before ${fm(M.full_from)} only P/B and market cap to GDP are used: this index's P/E is not reliable before then.` : "");
  $("#m-trend").textContent = `Meter trend since ${fm(M.from)}`;
  const lows = [0, ...M.zones.slice(0, -1).map(z => z[0])];
  $("#gauge").innerHTML = `<div class="gnum"><b>${M.score}</b><span>${esc(M.zone)}</span><small>0 cheapest · 100 most expensive</small></div>
    <div class="gbar" role="img" aria-label="Meter ${M.score} of 100, ${esc(M.zone)}">${M.zones.map((z, i) => `<i class="z${i+1}" style="flex:${z[0]-lows[i]}"></i>`).join("")}<span class="pin" style="left:${M.score}%"></span></div>
    <div class="glab">${M.zones.map((z, i) => `<span style="flex:${z[0]-lows[i]}">${esc(z[1])}</span>`).join("")}</div>`;
  const fmtC = c => c.unit === "%" ? `${f(c.value, 0)}%` : `${f(c.value, c.id === "pe" ? 1 : 2)}${c.unit}`;
  $("#comps").innerHTML = M.components.map(c => `<div class="crow"><div class="nm">${esc(c.name)}<small>Median ${esc(fmtC({...c, value: c.median}))} · range ${esc(fmtC({...c, value: c.min}))}–${esc(fmtC({...c, value: c.max}))}${c.from && c.from !== M.from ? ` · since ${fm(c.from)}` : ""}</small></div>
    <div class="vl">${esc(fmtC(c))}</div><div class="pc">${ord(c.pct)} pct</div><div class="pbar" role="img" aria-label="${c.pct}th percentile"><i style="width:${c.pct}%"></i></div></div>`).join("");
  $("#m-ym").textContent = `, latest available month ${fm(M.yield_month)} (${f(M.yield,2)}%)`;
  const S = M.series;
  chart($("#fig-meter"), {x: S.date, yMin: 0, yMax: 100, fmt: v => f(v, 0),
    zones: M.zones.map((z, i) => ({lo: lows[i], hi: z[0], fill: ZFILL[i]})),
    events: part ? [{x: M.full_from, label: "All four inputs from here", short: "4 inputs"}] : [],
    series: [{name: "Meter", v: S.score.map(v => v == null ? null : Math.floor(v + 0.5)), color: "var(--ink)"}],
    tipExtra: [{name: "P/E pct", v: S.pe_pct, fmt: v => ord(v)}, {name: "P/B pct", v: S.pb_pct, fmt: v => ord(v)},
               {name: "Bond ÷ earnings yield pct", v: S.beer_pct, fmt: v => ord(v)}, {name: "Mcap/GDP pct", v: S.mcap_gdp_pct, fmt: v => ord(v)}],
    marks: M.key_points.filter(k => k.label !== "Now").map(k => ({x: k.date, y: k.score, label: `${k.label} ${k.score}`, short: String(k.score)}))});
  $("#kp").innerHTML = `<thead><tr><th>Moment</th><th>Date</th><th>Score</th><th>P/E</th><th>P/B</th><th>Bond ÷ earnings yield</th><th>Mcap / GDP</th></tr></thead><tbody>` +
    M.key_points.map(k => `<tr${k.label === "Now" ? ' class="now"' : ""}><td>${esc(k.label)}</td><td>${fd(k.date)}</td><td class="hi">${k.score}</td><td>${ord(k.pe)}</td><td>${ord(k.pb)}</td><td>${ord(k.beer)}</td><td>${ord(k.mcap_gdp)}</td></tr>`).join("") + "</tbody>";
}
function renderIndexHeader(ix) {
  $("#tabs").innerHTML = state.data.indices.map(i => `<a href="#${esc(i.id)}"${i.id === ix.id ? ' aria-current="page"' : ""}>${esc(i.name)}</a>`).join("");
  const s = ix.stats.pe["10y"] || ix.stats.pe["5y"], yrs = ix.stats.pe["10y"] ? 10 : 5;
  const b = ix.breadth?.latest, pb10 = ix.stats.pb["10y"];
  header(s ? `${ix.name} trades at ${f(ix.latest.pe,1)}× earnings, higher than on ${s.percentile}% of days in the last ${yrs} years` : `${ix.name} trades at ${f(ix.latest.pe,1)}× earnings`,
    [`P/B is ${f(ix.latest.pb)}${pb10 ? `, its ${ord(pb10.percentile)} percentile over 10 years` : ""}.`,
     ix.eps_cagr["5y"] ? `Earnings have grown ${f(ix.eps_cagr["5y"].value,1)}% a year over 5 years.` : "",
     b?.above_long != null ? `${f(b.above_long,0)}% of its stocks are above their 200-day average.` : ""].filter(Boolean).join(" "));
}
function renderKpis(ix) {
  const pe = ix.stats.pe["10y"] || ix.stats.pe["5y"], pb = ix.stats.pb["10y"], dy = ix.stats.dy["10y"];
  const peY = ix.stats.pe["10y"] ? 10 : 5;
  const g = ix.weekly.eps_yoy.filter(v => v != null).slice(-1)[0];
  const b = ix.breadth?.latest || {};
  $("#kpis").innerHTML = [
    kpi("P/E", f(ix.latest.pe), pe ? `${peY}-yr median ${f(pe.median,1)} · ${ord(pe.percentile)} pct` : "", pe?.percentile),
    kpi("P/B", f(ix.latest.pb), pb ? `10-yr median ${f(pb.median,2)} · ${ord(pb.percentile)} pct` : "", pb?.percentile),
    kpi("Dividend yield", pct(ix.latest.dy, 2), dy ? `10-yr median ${f(dy.median,2)}%` : "", null),
    kpi("Earnings growth", sgn(g), "implied EPS, year on year", null),
    kpi("Above 200 DMA", pct(b.above_long, 0), b.n ? `of ${b.n} stocks with history` : "breadth data pending", b.above_long),
    kpi("In an uptrend", pct(b.up, 0), b.down != null ? `${f(b.down,0)}% in a downtrend` : "", b.up),
  ].join("");
}
function valChart(ix, key, el, sub, title) {
  const w = ix.weekly, i0 = sliceRange(w.date, rangeN("indices"));
  const x = w.date.slice(i0), v = w[key].slice(i0);
  const st = ix.stats[key][state.range.indices];
  const ms = st ? {mu: st.mean, sd: st.sd} : meanSd(v);
  const firstI = v.findIndex(x => x != null);
  const short = firstI >= 0 && pd(x[firstI]) - pd(x[0]) > 60 * 864e5;
  const lab = short ? `since ${fm(x[firstI])}` : state.range.indices === "max" ? "full history" : WIN_LABEL[state.range.indices];
  const d = key === "pe" ? 1 : 2;
  chart(el, {x, series:[{name: key === "pe" ? "P/E" : "P/B", v, color:"var(--s1)"}],
    band:{lo: ms.mu - ms.sd, hi: ms.mu + ms.sd, label:"Average ± 1 standard deviation"},
    refs:[{y: ms.mu, label:`Average ${f(ms.mu, d)}`}], fmt: v => f(v, d)});
  $(title).textContent = `${ix.name} ${key === "pe" ? "P/E" : "P/B"} ratio`;
  const z = (ix.latest[key] - ms.mu) / ms.sd;
  $(sub).textContent = `Now ${f(ix.latest[key], d)}, ${f(Math.abs(z),1)} standard deviations ${z >= 0 ? "above" : "below"} its average (${lab})` +
    (key === "pe" && ix.pe_from ? `. P/E before ${fm(ix.pe_from)} is excluded: loss-makers distorted it.` : "");
}
function renderStats(ix) {
  const rows = [];
  [["pe","P/E",1],["pb","P/B",2],["dy","Dividend yield %",2]].forEach(([k, name, d]) => {
    Object.keys(WIN_LABEL).forEach(w => { const s = ix.stats[k][w]; if (!s) return;
      rows.push(`<tr><td>${name} · ${WIN_LABEL[w]}</td><td class="hi">${f(ix.latest[k], d)}</td><td>${f(s.median,d)}</td><td>${f(s.mean,d)}</td><td>${f(s.min,d)}</td><td>${f(s.max,d)}</td><td>${ord(s.percentile)}</td></tr>`); });
  });
  $("#stats").innerHTML = `<thead><tr><th>Measure</th><th>Now</th><th>Median</th><th>Average</th><th>Low</th><th>High</th><th>Percentile</th></tr></thead><tbody>${rows.join("")}</tbody>`;
}
function renderPeRanges() {
  const L = state.data.indices.map(i => ({i, s: i.stats.pe["5y"]})).filter(x => x.s);
  const lo = Math.floor(Math.min(...L.map(x => Math.min(x.s.min, x.i.latest.pe))) - 1);
  const hi = Math.ceil(Math.max(...L.map(x => Math.max(x.s.max, x.i.latest.pe))) + 1);
  const P = v => `${(100 * (v - lo) / (hi - lo)).toFixed(2)}%`;
  $("#ranges").innerHTML = L.map(({i, s}) => `<div class="rrow">
    <div class="n">${esc(i.name)}<small>5-year range ${f(s.min,1)}–${f(s.max,1)}</small></div>
    <div class="track" role="img" aria-label="${esc(i.name)} P/E ${f(i.latest.pe,1)}, median ${f(s.median,1)}">
      <div class="bar" style="left:${P(s.min)};width:calc(${P(s.max)} - ${P(s.min)})"></div>
      <div class="med" style="left:${P(s.median)}"></div><div class="now" style="left:${P(i.latest.pe)}"></div></div>
    <div class="val"><b>${f(i.latest.pe,1)}</b><small>${ord(s.percentile)} percentile</small></div></div>`).join("");
}
function renderEarnings(ix) {
  const w = ix.weekly, i0 = sliceRange(w.date, rangeN("indices"));
  chart($("#fig-epsg"), {x: w.date.slice(i0), series:[{name:"EPS growth", v: w.eps_yoy.slice(i0), color:"var(--s1)", area:true}], zero:true, fmt: v => `${f(v, 0)}%`});
  const rows = Object.keys(WIN_LABEL).map(k => ({k, e: ix.eps_cagr[k], p: ix.price_cagr[k]})).filter(r => r.e && r.p != null);
  const mx = Math.max(1, ...rows.flatMap(r => [Math.abs(r.e.value), Math.abs(r.p)]));
  const neg = rows.some(r => r.e.value < 0 || r.p < 0), zero = neg ? 50 : 0, scale = neg ? 50 : 100;
  const bar = (v, c) => { const w = Math.abs(v) / mx * scale; const left = v < 0 ? zero - w : zero;
    return `<div class="trk"><div class="z" style="left:${zero}%"></div><div class="b ${c}" style="left:${left}%;width:${w}%;border-radius:${v<0?"4px 0 0 4px":"0 4px 4px 0"}"></div></div>`; };
  $("#cagr").innerHTML = `<div class="legend"><span><i style="background:var(--s1);height:10px"></i>Earnings (EPS)</span><span><i style="background:var(--s2);height:10px"></i>Index price</span></div>` +
    rows.map(r => `<div class="bgrp"><div class="t">${WIN_LABEL[r.k]}</div>
      <div class="brow"><span class="l">Earnings</span>${bar(r.e.value, "e")}<span class="v">${sgn(r.e.value)}</span></div>
      <div class="brow"><span class="l">Price</span>${bar(r.p, "p")}<span class="v">${sgn(r.p)}</span></div></div>`).join("");
  const c5 = ix.eps_cagr["5y"], p5 = ix.price_cagr["5y"];
  $("#eps-head").textContent = c5 && p5 != null ? `Over 5 years, ${ix.name} earnings grew ${f(c5.value,1)}% a year and its price ${f(p5,1)}% a year` : `${ix.name} earnings`;
}
function renderBreadth(ix) {
  const br = ix.breadth;
  if (!br || !br.series.date.length) { $("#br-sub").textContent = "Breadth data is not available yet."; return; }
  const s = br.series, i0 = sliceRange(s.date, rangeN("indices")), x = s.date.slice(i0);
  chart($("#fig-dma"), {x, yMin:0, yMax:100, fmt: v => `${f(v,0)}%`, refs:[{y:50, label:"50%"}],
    series:[{name:"Above 200-day average", v: s.above_long.slice(i0), color:"var(--s1)"}, {name:"Above 50-day average", v: s.above_short.slice(i0), color:"var(--s2)"}]});
  chart($("#fig-trend"), {x, yMin:0, fmt: v => `${f(v,0)}%`,
    series:[{name:"Uptrend (higher high, higher low)", v: s.up.slice(i0), color:"var(--s1)"}, {name:"Downtrend (lower high, lower low)", v: s.down.slice(i0), color:"var(--s2)"}]});
  const L = br.latest;
  $("#br-head").textContent = `${f(L.above_long,0)}% of ${ix.name} stocks are above their 200-day average`;
  $("#br-sub").textContent = `On ${fd(L.date)}: ${f(L.above_short,0)}% above the 50-day average, ${f(L.up,0)}% in an uptrend, ${f(L.down,0)}% in a downtrend. Breadth history starts on ${fd(s.date[0])}, once 200 days of prices were available.`;
}
const FILTERS = [["all","All"],["above","Above 200 DMA"],["below","Below 200 DMA"],["up","Uptrend"],["down","Downtrend"]];
const COLS = [["symbol","Symbol"],["name","Company"],["industry","Sector"],["close","Close"],["vs_dma_long","vs 200 DMA"],["above_short","50 DMA"],["trend","Trend"]];
function renderStocks() {
  const all = state.stocks[state.idx] || [], q = state.q.trim().toLowerCase();
  let rows = all.filter(r => {
    if (q && !`${r.symbol} ${r.name} ${r.industry}`.toLowerCase().includes(q)) return false;
    switch (state.filter) { case "above": return r.vs_dma_long > 0; case "below": return r.vs_dma_long != null && r.vs_dma_long <= 0;
      case "up": return r.trend === "up"; case "down": return r.trend === "down"; default: return true; } });
  const {k, d} = state.sort;
  rows = rows.slice().sort((a, b) => { const x = a[k], y = b[k]; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(y) : x - y) * d; });
  $("#tf").innerHTML = FILTERS.map(([id, l]) => `<button type="button" data-f="${id}" aria-pressed="${state.filter === id}">${l}</button>`).join("");
  $("#stocks").innerHTML = `<thead><tr>${COLS.map(([id, l]) => `<th><button type="button" data-s="${id}">${l}${k === id ? (d > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead><tbody>` +
    rows.map(r => `<tr><td>${esc(r.symbol)}</td><td>${esc(r.name)}</td><td>${esc(r.industry)}</td><td>${f(r.close)}</td>
      <td class="${r.vs_dma_long > 0 ? "pos" : r.vs_dma_long < 0 ? "neg" : ""}">${sgn(r.vs_dma_long)}</td>
      <td>${r.above_short == null ? "–" : r.above_short ? "Above" : "Below"}</td>
      <td>${r.trend ? `<span class="pill ${esc(r.trend)}">${esc(r.trend[0].toUpperCase() + r.trend.slice(1))}</span>` : "–"}</td></tr>`).join("") + "</tbody>";
  $("#stock-count").textContent = `${rows.length} of ${all.length} stocks shown. Close is adjusted for splits and bonuses.`;
}
function renderIndices() {
  const ix = cur(); if (!ix) return;
  renderIndexHeader(ix); renderMeter(); renderKpis(ix);
  valChart(ix, "pe", $("#fig-pe"), "#pe-sub", "#pe-title");
  valChart(ix, "pb", $("#fig-pb"), "#pb-sub", "#pb-title");
  renderStats(ix); renderPeRanges(); renderEarnings(ix); renderBreadth(ix); renderStocks();
}

/* ------------------------------------------------------------------ sectors view */
const SCOLS = [["name","Sector"],["pe","P/E"],["pe_pct","P/E pct"],["pb","P/B"],["pb_pct","P/B pct"],["dy","Div yield"],["1m","1M"],["3m","3M"],["6m","6M"],["1y","1Y"],["3y","3Y"],["5y","5Y"]];
function sectorRows(S) {
  return S.map(s => { const pb = s.pb_stats["10y"] || s.pb_stats["5y"];
    return {id: s.id, name: s.name, pe: s.latest.pe, pe_pct: s.pe_stats?.percentile, pb: s.latest.pb, pb_pct: pb?.percentile, pb_win: s.pb_stats["10y"] ? "10y" : "5y", dy: s.latest.dy, ...s.returns}; });
}
const pctCell = (v) => v == null ? "<td>–</td>" : `<td><span class="pcell"><span class="pb2"><i style="width:${v}%"></i></span>${ord(v)}</span></td>`;
const retCell = (v) => `<td class="${v > 0 ? "pos" : v < 0 ? "neg" : ""}">${sgn(v)}</td>`;
async function renderSectors() {
  const S = await load("sectors");
  if (!state.sector) state.sector = S[0].id;
  const rows = sectorRows(S);
  const both = rows.filter(r => r.pe_pct != null && r.pb_pct != null).map(r => ({...r, avg: (r.pe_pct + r.pb_pct) / 2})).sort((a, b) => b.avg - a.avg);
  header(`${both[0].name} and ${both[1].name} are the most expensive sectors against their own history; ${both[both.length-1].name} and ${both[both.length-2].name} the cheapest`,
    `Ranked by the average of each sector's P/E and P/B percentile. ${S.length} Nifty sector indices, data as of ${fd(S[0].latest.date)}.`);
  const {k, d} = state.ssort;
  const sorted = rows.slice().sort((a, b) => { const x = a[k], y = b[k]; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(y) : x - y) * d; });
  $("#sect").innerHTML = `<thead><tr>${SCOLS.map(([id, l]) => `<th><button type="button" data-ss="${id}">${l}${k === id ? (d > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead><tbody>` +
    sorted.map(r => `<tr data-sec="${esc(r.id)}" tabindex="0"${r.id === state.sector ? ' class="sel"' : ""}><td>${esc(r.name)}</td><td>${f(r.pe,1)}</td>${pctCell(r.pe_pct)}<td>${f(r.pb,2)}</td>${pctCell(r.pb_pct)}<td>${pct(r.dy,2)}</td>${["1m","3m","6m","1y","3y","5y"].map(p => retCell(r[p])).join("")}</tr>`).join("") + "</tbody>";
  $("#sec-pick").innerHTML = S.map(s => `<option value="${esc(s.id)}"${s.id === state.sector ? " selected" : ""}>${esc(s.name)}</option>`).join("");
  const s = S.find(x => x.id === state.sector), w = s.weekly, i0 = sliceRange(w.date, rangeN("sectors")), x = w.date.slice(i0);
  $("#sec-head").textContent = `Nifty ${s.name}: P/E ${f(s.latest.pe,1)}, P/B ${f(s.latest.pb,2)}`;
  const r1 = s.returns["1y"], r5 = s.returns["5y"];
  $("#sec-px-sub").textContent = `${sgn(r1)} over 1 year${r5 != null ? `, ${sgn(r5)} a year over 5 years` : ""}`;
  chart($("#fig-sec-px"), {x, series:[{name:"Index", v: w.close.slice(i0), color:"var(--s1)"}], fmt: v => f(v, 0)});
  const pe = w.pe.slice(i0), pb = w.pb.slice(i0), mp = meanSd(pe), mb = meanSd(pb);
  $("#sec-pe-sub").textContent = s.pe_stats ? `Median ${f(s.pe_stats.median,1)} since ${fm(s.pe_stats.from)}; now ${ord(s.pe_stats.percentile)} percentile` : "";
  chart($("#fig-sec-pe"), {x, series:[{name:"P/E", v: pe, color:"var(--s1)"}], band: isNaN(mp.mu) ? null : {lo: mp.mu - mp.sd, hi: mp.mu + mp.sd, label:"Average ± 1 SD"}, refs: isNaN(mp.mu) ? [] : [{y: mp.mu, label:`Average ${f(mp.mu,1)}`}], fmt: v => f(v,1)});
  const pbs = s.pb_stats["10y"] || s.pb_stats["5y"];
  $("#sec-pb-sub").textContent = pbs ? `Median ${f(pbs.median,2)} over ${s.pb_stats["10y"] ? 10 : 5} years; now ${ord(pbs.percentile)} percentile` : "";
  chart($("#fig-sec-pb"), {x, series:[{name:"P/B", v: pb, color:"var(--s1)"}], band:{lo: mb.mu - mb.sd, hi: mb.mu + mb.sd, label:"Average ± 1 SD"}, refs:[{y: mb.mu, label:`Average ${f(mb.mu,2)}`}], fmt: v => f(v,2)});
}

/* ------------------------------------------------------------------ metals view */
async function renderMetals() {
  const M = await load("metals");
  const G = M.gold, Sv = M.silver, R = M.gsr;
  header(`Gold trades ${f(Math.abs(G.premium),0)}% ${G.premium < 0 ? "below" : "above"} its money-supply fair value; silver ${f(Math.abs(Sv.premium),0)}% ${Sv.premium < 0 ? "below" : "above"}`,
    `Gold $${f(G.price,0)} against a fair value of $${f(G.fair,0)} (range $${f(G.fair_us,0)}–$${f(G.fair,0)}). Money supply as of ${fm(M.m2_month)}, prices ${fd(M.date)}.`);
  $("#mt-kpis").innerHTML = [
    kpi("Gold, USD/oz", f(G.price,0), `Fair value ${f(G.fair,0)} · ${sgn(G.premium,0)}`, null),
    kpi("Gold fair-value range", `${f(G.fair_us,0)}–${f(G.fair,0)}`, "US M2 only → plus ½ euro M2", null),
    kpi("Silver, USD/oz", f(Sv.price,2), `Band middle ${f(Sv.mid,1)} · ${sgn(Sv.premium,0)}`, null),
    kpi("Silver fair-value band", `${f(Sv.low,0)}–${f(Sv.high,0)}`, `gold's range ÷ ${M.params.gsr}`, null),
    kpi("Gold-to-silver ratio", f(R.now,1), `median ${f(R.median,1)} since ${fm(R.from)} · ${ord(R.percentile)} pct`, R.percentile),
  ].join("");
  $("#mt-stock").textContent = `${f(M.params.stock_t,0)} tonnes in ${fm(M.params.stock_date)} as used by DSP Netra, rolled forward and back by about ${f(M.params.added_t,0)} tonnes a year of new mining (${f(G.stock_t,0)} tonnes now)`;
  const S = M.series;
  $("#gold-end").textContent = ` Monthly to ${fm(S.date[S.date.length-1])}, the latest money-supply month.`;
  chart($("#fig-gold"), {x: S.date, monthly: true, series:[{name:"Gold price", v: S.gold, color:"var(--s2)"}, {name:"Fair value", v: S.fair, color:"var(--s1)", dash:true}],
    bands:[{lo: S.fair_us, hi: S.fair}], fmt: v => f(v,0), tipExtra:[{name:"Lower band (US M2)", v: S.fair_us, fmt: v => f(v,0)}]});
  chart($("#fig-silver"), {x: S.date, monthly: true, series:[{name:"Silver price", v: S.silver, color:"var(--s2)"}, {name:"Band middle", v: S.s_low.map((l, i) => (l + S.s_high[i]) / 2), color:"var(--s1)", dash:true}],
    bands:[{lo: S.s_low, hi: S.s_high}], fmt: v => f(v,1), tipExtra:[{name:"Band low", v: S.s_low, fmt: v => f(v,1)}, {name:"Band high", v: S.s_high, fmt: v => f(v,1)}]});
  $("#gsr-head").textContent = `An ounce of gold buys ${f(R.now,0)} ounces of silver, against a median of ${f(R.median,0)}`;
  $("#gsr-sub").textContent = `Weekly since ${fm(R.from)}. Range ${f(R.min,0)}–${f(R.max,0)}. A high ratio means silver is cheap relative to gold. DSP's model assumes 60.`;
  chart($("#fig-gsr"), {x: R.date, series:[{name:"Gold ÷ silver", v: R.value, color:"var(--s1)"}], refs:[{y: R.median, label:`Median ${f(R.median,0)}`}, {y: 60, label:"Model assumption 60"}], fmt: v => f(v,0)});
}

/* ------------------------------------------------------------------ ratios view */
const RATIOS = [
  ["n500_gold", "Nifty 500 ÷ gold", "Indian equities vs gold in rupees. Rising: stocks beating gold."],
  ["acwi_n500", "ACWI ÷ Nifty 500", "World equities (MSCI ACWI, in rupees) vs Indian equities. Rising: global beating India."],
  ["n500_n50", "Nifty 500 ÷ Nifty 50", "Broad market vs large caps. Rising: mid and small caps leading."],
  ["spx_n500", "S&P 500 ÷ Nifty 500", "US large caps (in rupees) vs Indian equities. Rising: US beating India."],
];
async function renderRatios() {
  const R = await load("ratios");
  const i0 = sliceRange(R.date, rangeN("ratios")), x = R.date.slice(i0);
  const chg = {};
  if (!$("#ratio-grid").children.length) $("#ratio-grid").innerHTML = RATIOS.map(([id, t, s]) => `<figure class="card"><figcaption><h3>${esc(t)}</h3><p class="sub" id="rs-${id}">${esc(s)}</p></figcaption><div class="fig" id="fig-${id}" tabindex="0" aria-label="${esc(t)} chart"></div></figure>`).join("");
  RATIOS.forEach(([id, t, s]) => {
    const raw = R[id].slice(i0), base = raw.find(v => v != null), v = raw.map(y => y == null ? null : 100 * y / base);
    chg[id] = v[v.length-1] - 100;
    $(`#rs-${id}`).textContent = `${s} ${sgn(chg[id],0)} since ${fm(x[0])}.`;
    chart($(`#fig-${id}`), {x, series:[{name: t, v, color:"var(--s1)"}], refs:[{y:100, label:"Start = 100"}], fmt: y => f(y, 0)});
  });
  const since = fm(x[0]);
  header(`Since ${since}, Indian equities have ${chg.n500_gold < 0 ? "lagged" : "beaten"} gold by ${f(Math.abs(chg.n500_gold),0)}% and ${chg.spx_n500 > 0 ? "trailed" : "beaten"} the S&P 500 by ${f(Math.abs(chg.spx_n500),0)}% in rupees`,
    "Relative-strength charts: each line divides one asset by another and starts at 100. Change the range to see a different starting point.");
}

/* ------------------------------------------------------------------ macro view */
async function renderMacro() {
  const M = await load("macro"), L = M.latest || {}, rt = L.rates || {};
  const last = (s) => s && s.value.length ? s.value[s.value.length-1] : null;
  const lastD = (s) => s && s.date.length ? s.date[s.date.length-1] : null;
  const g10 = (L.gsec || []).find(g => g.year >= new Date().getFullYear() + 8 && g.year <= new Date().getFullYear() + 12);
  header(`RBI repo rate is ${f(rt.repo,2)}%; the 10-year government bond yields ${f(g10?.yield ?? last(M.gsec10),2)}%`,
    `Policy rates read from the RBI website on ${L.fetched ? fd(L.fetched) : "–"}. GDP growth ${f(last(M.gdp_real_yoy),1)}% in the quarter starting ${lastD(M.gdp_real_yoy) ? fm(lastD(M.gdp_real_yoy)) : "–"}.`);
  $("#mc-kpis").innerHTML = [
    kpi("Repo rate", pct(rt.repo, 2), `SDF ${pct(rt.sdf,2)} · MSF ${pct(rt.msf,2)}`, null),
    kpi("CRR · SLR", `${+rt.crr}% · ${+rt.slr}%`, `Bank rate ${pct(rt.bank_rate,2)}`, null),
    kpi("10-year G-sec", pct(g10?.yield ?? last(M.gsec10), 2), g10 ? `${g10.name}, ${L.gsec_asof || ""}` : `monthly average, ${fm(lastD(M.gsec10))}`, null),
    kpi("USD / INR", f(L.fx?.["1 USD"] ?? last(M.usdinr), 2), `RBI reference rate${L.fx_asof ? `, ${L.fx_asof}` : ""}`, null),
    kpi("Real GDP growth", pct(last(M.gdp_real_yoy), 1), `quarter from ${lastD(M.gdp_real_yoy) ? fm(lastD(M.gdp_real_yoy)) : "–"}, year on year`, null),
    kpi("Forex reserves", `$${f(last(M.reserves),0)} bn`, `excluding gold, ${lastD(M.reserves) ? fm(lastD(M.reserves)) : "–"}`, null),
  ].join("");
  // repo: step series extended to today
  const rd = M.repo.date.concat([L.fetched || M.repo.date[M.repo.date.length-1]]), rv = M.repo.value.concat([M.repo.value[M.repo.value.length-1]]);
  chart($("#fig-repo"), {x: rd, series:[{name:"Repo rate", v: rv, color:"var(--s1)", step:true}], fmt: v => `${f(v,2)}%`});
  // yield curve as rows
  const yr = new Date().getFullYear();
  const pts = [...(L.tbills || []).map(t => ({lab: `${t.days}-day T-bill`, y: t.yield})), ...(L.gsec || []).map(g => ({lab: `${g.year - yr}-yr (${g.name})`, y: g.yield}))];
  const mx = Math.max(...pts.map(p => p.y), 1), mn = Math.min(...pts.map(p => p.y)) - 0.5;
  $("#yc-sub").textContent = `T-bill cut-offs at the last auction; G-sec yields as on ${L.gsec_asof || "–"}. Repo rate shown for reference.`;
  $("#ycurve").innerHTML = pts.map(p => `<div class="yrow"><span class="l">${esc(p.lab)}</span><span class="trk"><i style="width:${(100 * (p.y - mn) / (mx - mn)).toFixed(1)}%"></i><b class="repo" style="left:${(100 * (rt.repo - mn) / (mx - mn)).toFixed(1)}%"></b></span><span class="v">${f(p.y,2)}%</span></div>`).join("") +
    `<p class="foot"><span class="repokey"></span> Repo rate ${pct(rt.repo,2)}</p>`;
  chart($("#fig-y10"), {x: M.gsec10.date, monthly: true, series:[{name:"10-year yield", v: M.gsec10.value, color:"var(--s1)"}], fmt: v => `${f(v,2)}%`});
  const ui = sliceRange(M.usdinr.date, 10);
  chart($("#fig-inr"), {x: M.usdinr.date.slice(ui), series:[{name:"USD/INR", v: M.usdinr.value.slice(ui), color:"var(--s1)"}], fmt: v => f(v,1)});
  const gd = M.gdp_real_yoy.date, nomMap = Object.fromEntries(M.gdp_nom_yoy.date.map((d, i) => [d, M.gdp_nom_yoy.value[i]]));
  chart($("#fig-gdp"), {x: gd, monthly: true, zero: true, series:[{name:"Real GDP growth", v: M.gdp_real_yoy.value, color:"var(--s1)"}, {name:"Nominal GDP growth", v: gd.map(d => nomMap[d] ?? null), color:"var(--s2)"}], fmt: v => `${f(v,0)}%`});
  chart($("#fig-res"), {x: M.reserves.date, monthly: true, series:[{name:"Reserves ex-gold", v: M.reserves.value, color:"var(--s1)"}], fmt: v => f(v,0)});
  const ln = L.lending || {};
  $("#lend").innerHTML = `<tbody>${[["Base rate", ln.base_rate], ["MCLR (overnight)", ln.mclr_overnight], ["Savings deposit rate", ln.savings], ["Term deposit rate, over 1 year", ln.term_deposit_1y_plus], ["Fixed reverse repo", pct(rt.reverse_repo,2)]].map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b ?? "–")}</td></tr>`).join("")}</tbody>`;
}

/* ------------------------------------------------------------------ notes & routing */
function renderCoverage() {
  $("#cov").innerHTML = `<thead><tr><th>Series</th><th>From</th><th>Why it starts there</th></tr></thead><tbody>` +
    (state.data.coverage || []).map(c => `<tr><td>${esc(c.what)}</td><td>${c.from ? esc(fm(c.from)) : "–"}${c.to ? `<br><small>latest ${esc(fm(c.to))}</small>` : ""}</td><td>${esc(c.why)}</td></tr>`).join("") + "</tbody>";
}
function render() {
  renderRanges();
  const run = {indices: renderIndices, sectors: renderSectors, metals: renderMetals, ratios: renderRatios, macro: renderMacro}[state.view];
  Promise.resolve(run()).catch(err => { $("#headline").textContent = "This section could not be loaded. Please refresh."; console.error(err); });
}
function route() {
  const h = location.hash.slice(1);
  if (VIEWS.includes(h)) state.view = h;
  else { state.view = "indices"; state.idx = state.data.indices.some(i => i.id === h) ? h : (state.idx || state.data.indices[0].id); }
  $$("#views a").forEach(a => a.dataset.v === "indices" && (a.href = `#${state.idx || "nifty50"}`));
  header($("#headline").textContent, $("#dek").textContent);
  render();
}

document.addEventListener("click", e => {
  const r = e.target.closest(".seg.range button[data-r]");
  if (r) { state.range[r.closest(".seg").dataset.scope] = r.dataset.r; render(); return; }
  const fb = e.target.closest("#tf button[data-f]"); if (fb) { state.filter = fb.dataset.f; renderStocks(); return; }
  const sb = e.target.closest("#stocks button[data-s]");
  if (sb) { const k = sb.dataset.s; state.sort = {k, d: state.sort.k === k ? -state.sort.d : (["symbol","name","industry","trend"].includes(k) ? 1 : -1)}; renderStocks(); return; }
  const ss = e.target.closest("#sect button[data-ss]");
  if (ss) { const k = ss.dataset.ss; state.ssort = {k, d: state.ssort.k === k ? -state.ssort.d : (k === "name" ? 1 : -1)}; renderSectors(); return; }
  const tr = e.target.closest("#sect tr[data-sec]");
  if (tr) { state.sector = tr.dataset.sec; renderSectors(); }
});
document.addEventListener("keydown", e => { const tr = e.target.closest?.("#sect tr[data-sec]"); if (tr && e.key === "Enter") { state.sector = tr.dataset.sec; renderSectors(); } });
$("#sec-pick").addEventListener("change", e => { state.sector = e.target.value; renderSectors(); });
$("#q").addEventListener("input", e => { state.q = e.target.value; renderStocks(); });
window.addEventListener("hashchange", () => state.data && route());

Promise.all([load("market"), fetch("data/stocks.json").then(r => r.json()).catch(() => ({}))])
  .then(([m, s]) => { state.data = m; state.stocks = s; $("#asof").textContent = `Data as of ${fd(m.as_of)}`; renderCoverage(); route(); })
  .catch(() => { $("#asof").textContent = "Could not load data"; $("#headline").textContent = "Data could not be loaded. Please refresh."; });
}
