{
const $ = (s) => document.querySelector(s);
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const RANGES = [["1y","1Y",1],["3y","3Y",3],["5y","5Y",5],["10y","10Y",10],["max","Max",99]];
const WIN_LABEL = {"1y":"1 year","3y":"3 years","5y":"5 years","10y":"10 years"};
const state = {data:null, stocks:{}, idx:null, range:"10y", filter:"all", q:"", sort:{k:"vs_dma_long",d:-1}};

const pd = (s) => { const [y,m,d] = s.split("-").map(Number); return new Date(y, m-1, d); };
const fd = (s) => { const d = pd(s); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
const f = (v, n=2) => v == null || isNaN(v) ? "–" : Number(v).toLocaleString("en-IN", {minimumFractionDigits:n, maximumFractionDigits:n});
const pct = (v, n=1) => v == null ? "–" : `${f(v,n)}%`;
const sgn = (v, n=1) => v == null ? "–" : `${v > 0 ? "+" : ""}${f(v,n)}%`;
const ord = (n) => { const s = ["th","st","nd","rd"], v = n % 100; return n + (s[(v-20)%10] || s[v] || s[0]); };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cur = () => state.data.indices.find(i => i.id === state.idx);
const yearsAgo = (s, n) => { const d = pd(s); d.setFullYear(d.getFullYear() - n); return d; };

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
    el.addEventListener("pointermove", e => hover(el, e.clientX, e));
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
  if (!cfg || W < 50) return;
  const m = {l:44, r: W < 520 ? 50 : 62, t:12, b:26};
  const ts = cfg.x.map(s => pd(s).getTime());
  const vals = cfg.series.flatMap(s => s.v).filter(v => v != null);
  if (cfg.band) vals.push(cfg.band.lo, cfg.band.hi);
  (cfg.refs || []).forEach(r => vals.push(r.y));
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
  // grid + y ticks
  ticks.forEach(v => { g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--rule)"/><text x="${m.l-8}" y="${Y(v)+4}" text-anchor="end">${esc(fmt(v))}</text>`; });
  // x ticks
  const spanY = (t1 - t0) / 3.156e10, maxT = Math.max(2, Math.floor((W - m.l - m.r) / 70));
  const xt = [];
  const s0 = new Date(t0), s1 = new Date(t1);
  if (spanY > 2.5) { for (let y = s0.getFullYear() + 1; y <= s1.getFullYear(); y++) xt.push([new Date(y,0,1).getTime(), String(y)]); }
  else { for (let d = new Date(s0.getFullYear(), s0.getMonth() + 1, 1); d <= s1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) xt.push([d.getTime(), `${MON[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`]); }
  const every = Math.ceil(xt.length / maxT);
  xt.filter((_, i) => i % every === 0).forEach(([t, lab]) => { g += `<line x1="${X(t)}" x2="${X(t)}" y1="${H-m.b}" y2="${H-m.b+4}" stroke="var(--axis)"/><text x="${X(t)}" y="${H-6}" text-anchor="middle">${lab}</text>`; });
  g += `<line x1="${m.l}" x2="${W-m.r}" y1="${H-m.b}" y2="${H-m.b}" stroke="var(--axis)"/>`;
  if (cfg.zero && lo < 0) g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)"/>`;
  // band
  if (cfg.band) g += `<rect x="${m.l}" width="${W-m.l-m.r}" y="${Y(cfg.band.hi)}" height="${Math.max(0, Y(cfg.band.lo)-Y(cfg.band.hi))}" fill="var(--wash)"/>`;
  (cfg.zones || []).forEach(z => { g += `<rect x="${m.l}" width="${W-m.l-m.r}" y="${Y(z.hi)}" height="${Math.max(0, Y(z.lo)-Y(z.hi))}" fill="${z.fill}" fill-opacity=".13"/>`; });
  (cfg.refs || []).forEach(r => { g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(r.y)}" y2="${Y(r.y)}" stroke="var(--muted)" stroke-opacity=".7"/><text class="ref" x="${m.l+6}" y="${Y(r.y)-6}">${esc(r.label)}</text>`; });
  (cfg.events || []).forEach(ev => { const t = pd(ev.x).getTime(); if (t < t0 || t > t1) return; const x = X(t);
    g += `<line x1="${x}" x2="${x}" y1="${m.t}" y2="${H-m.b}" stroke="var(--axis)"/><text x="${x+5}" y="${m.t+12}">${esc(W < 520 ? ev.short : ev.label)}</text>`; });
  // series
  const ends = [];
  cfg.series.forEach(s => {
    let d = "", pen = false;
    s.v.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(ts[i]).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; });
    if (s.area) { const base = Y(Math.max(lo, 0)); let a = ""; let run = [];
      const flush = () => { if (run.length > 1) a += `M${run[0][0]},${base}` + run.map(p => `L${p[0]},${p[1]}`).join("") + `L${run[run.length-1][0]},${base}Z`; run = []; };
      s.v.forEach((v, i) => v == null ? flush() : run.push([X(ts[i]).toFixed(1), Y(v).toFixed(1)])); flush();
      g += `<path d="${a}" fill="${s.color}" fill-opacity=".1"/>`; }
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    let li = s.v.length - 1; while (li >= 0 && s.v[li] == null) li--;
    if (li >= 0) ends.push({x: X(ts[li]), y: Y(s.v[li]), v: s.v[li], color: s.color});
  });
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
  const d = document.createElement("div"); d.className = "d"; d.textContent = fd(cfg.x[i]); tip.append(d);
  cfg.series.forEach(s => { const row = document.createElement("div"); row.className = "r";
    const k = document.createElement("i"); k.style.background = s.color;
    const b = document.createElement("b"); b.textContent = fmt(s.v[i]);
    const n = document.createElement("span"); n.textContent = s.name; row.append(k, b, n); tip.append(row); });
  tip.hidden = false;
  const r = el.getBoundingClientRect(), tw = tip.offsetWidth;
  let left = r.left + x + 14; if (left + tw > window.innerWidth - 8) left = r.left + x - tw - 14;
  tip.style.left = `${Math.max(8, left)}px`; tip.style.top = `${r.top + 10}px`;
}

/* ------------------------------------------------------------------ render */
function sliceRange(dates, n) {
  if (n >= 99 || !dates.length) return 0;
  const from = yearsAgo(dates[dates.length-1], n).getTime();
  const i = dates.findIndex(d => pd(d).getTime() >= from); return i < 0 ? 0 : i;
}
function meanSd(a) { const v = a.filter(x => x != null); const mu = v.reduce((s,x) => s+x, 0) / v.length;
  return {mu, sd: Math.sqrt(v.reduce((s,x) => s+(x-mu)**2, 0) / v.length)}; }

function renderHeader(ix) {
  $("#tabs").innerHTML = state.data.indices.map(i => `<a href="#${esc(i.id)}"${i.id === ix.id ? ' aria-current="page"' : ""}>${esc(i.name)}</a>`).join("");
  $("#asof").textContent = `Data as of ${fd(state.data.as_of)}`;
  const s5 = ix.stats.pe["5y"];
  const p = s5 ? s5.percentile : null;
  $("#headline").textContent = p == null ? `${ix.name} trades at ${f(ix.latest.pe,1)}× earnings`
    : `${ix.name} trades at ${f(ix.latest.pe,1)}× earnings, higher than on ${p}% of days in the last 5 years`;
  const b = ix.breadth?.latest;
  const pb10 = ix.stats.pb["10y"];
  $("#dek").textContent = [
    `P/B is ${f(ix.latest.pb)}${pb10 ? `, its ${ord(pb10.percentile)} percentile over 10 years` : ""}.`,
    ix.eps_cagr["5y"] ? `Earnings have grown ${f(ix.eps_cagr["5y"].value,1)}% a year over 5 years.` : "",
    b?.above_long != null ? `${f(b.above_long,0)}% of its stocks are above their 200-day average.` : ""
  ].filter(Boolean).join(" ");
}

function kpi(label, value, note, meterPct) {
  return `<div class="kpi"><div class="l">${esc(label)}</div><div class="v">${esc(value)}</div><div class="c">${esc(note)}</div>${meterPct == null ? "" : `<div class="meter" role="img" aria-label="${meterPct}th percentile"><i style="left:${meterPct}%"></i></div>`}</div>`;
}
function renderKpis(ix) {
  const pe = ix.stats.pe["5y"], pb = ix.stats.pb["10y"], dy = ix.stats.dy["10y"];
  const w = ix.weekly, g = w.eps_yoy.filter(v => v != null).slice(-1)[0];
  const b = ix.breadth?.latest || {};
  $("#kpis").innerHTML = [
    kpi("P/E", f(ix.latest.pe), pe ? `5-yr median ${f(pe.median,1)} · ${ord(pe.percentile)} pct` : "", pe?.percentile),
    kpi("P/B", f(ix.latest.pb), pb ? `10-yr median ${f(pb.median,2)} · ${ord(pb.percentile)} pct` : "", pb?.percentile),
    kpi("Dividend yield", pct(ix.latest.dy, 2), dy ? `10-yr median ${f(dy.median,2)}%` : "", null),
    kpi("Earnings growth", sgn(g), "implied EPS, year on year", null),
    kpi("Above 200 DMA", pct(b.above_long, 0), b.n ? `of ${b.n} stocks with history` : "breadth data pending", b.above_long),
    kpi("In an uptrend", pct(b.up, 0), b.down != null ? `${f(b.down,0)}% in a downtrend` : "", b.up),
  ].join("");
}

function valChart(ix, key, el, sub, title) {
  const w = ix.weekly, n = RANGES.find(r => r[0] === state.range)[2];
  const i0 = sliceRange(w.date, n);
  const x = w.date.slice(i0), v = w[key].slice(i0);
  const st = ix.stats[key][state.range];
  const ms = st ? {mu: st.mean, sd: st.sd} : meanSd(v);
  const firstI = v.findIndex(x => x != null);
  const short = firstI >= 0 && pd(x[firstI]) - pd(x[0]) > 60 * 864e5;
  const lab = short ? `since ${MON[pd(x[firstI]).getMonth()]} ${pd(x[firstI]).getFullYear()}` : state.range === "max" ? "full history" : `${WIN_LABEL[state.range]}`;
  chart(el, {x, series:[{name: key.toUpperCase().replace("PE","P/E").replace("PB","P/B"), v, color:"var(--s1)"}],
    band:{lo: ms.mu - ms.sd, hi: ms.mu + ms.sd, label:"Average ± 1 standard deviation"},
    refs:[{y: ms.mu, label:`Average ${f(ms.mu, key === "pe" ? 1 : 2)}`}],
    events: key === "pe" ? [{x: state.data.pe_basis_change, label:"Consolidated earnings from Apr 2021", short:"Basis change"}] : [],
    fmt: v => f(v, key === "pe" ? 1 : 2)});
  $(title).textContent = `${ix.name} ${key === "pe" ? "P/E" : "P/B"} ratio`;
  const z = (ix.latest[key] - ms.mu) / ms.sd;
  $(sub).textContent = `Now ${f(ix.latest[key], key === "pe" ? 1 : 2)}, ${f(Math.abs(z),1)} standard deviations ${z >= 0 ? "above" : "below"} its average (${lab})` +
    (key === "pe" && ix.pe_from ? ". Earlier P/E is excluded: loss-makers distorted it." : "");
}

function renderStats(ix) {
  const rows = [];
  [["pe","P/E",1],["pb","P/B",2],["dy","Dividend yield %",2]].forEach(([k, name, d]) => {
    Object.keys(WIN_LABEL).forEach(w => {
      const s = ix.stats[k][w]; if (!s) return;
      rows.push(`<tr><td>${name} · ${WIN_LABEL[w]}${s.spans_basis_change ? ' <span class="star">*</span>' : ""}</td><td class="hi">${f(ix.latest[k], d)}</td><td>${f(s.median,d)}</td><td>${f(s.mean,d)}</td><td>${f(s.min,d)}</td><td>${f(s.max,d)}</td><td>${ord(s.percentile)}</td></tr>`);
    });
  });
  $("#stats").innerHTML = `<thead><tr><th>Measure</th><th>Now</th><th>Median</th><th>Average</th><th>Low</th><th>High</th><th>Percentile</th></tr></thead><tbody>${rows.join("")}</tbody>`;
}

function renderRanges() {
  const L = state.data.indices.map(i => ({i, s: i.stats.pe["5y"]})).filter(x => x.s);
  const lo = Math.floor(Math.min(...L.map(x => Math.min(x.s.min, x.i.latest.pe))) - 1);
  const hi = Math.ceil(Math.max(...L.map(x => Math.max(x.s.max, x.i.latest.pe))) + 1);
  const P = v => `${(100 * (v - lo) / (hi - lo)).toFixed(2)}%`;
  $("#ranges").innerHTML = L.map(({i, s}) => `<div class="rrow">
    <div class="n">${esc(i.name)}<small>5-year range ${f(s.min,1)}–${f(s.max,1)}</small></div>
    <div class="track" role="img" aria-label="${esc(i.name)} P/E ${f(i.latest.pe,1)}, median ${f(s.median,1)}, range ${f(s.min,1)} to ${f(s.max,1)}">
      <div class="bar" style="left:${P(s.min)};width:calc(${P(s.max)} - ${P(s.min)})"></div>
      <div class="med" style="left:${P(s.median)}"></div><div class="now" style="left:${P(i.latest.pe)}"></div></div>
    <div class="val"><b>${f(i.latest.pe,1)}</b><small>${ord(s.percentile)} percentile</small></div></div>`).join("");
}

function renderEarnings(ix) {
  const w = ix.weekly, n = RANGES.find(r => r[0] === state.range)[2], i0 = sliceRange(w.date, n);
  chart($("#fig-epsg"), {x: w.date.slice(i0), series:[{name:"EPS growth", v: w.eps_yoy.slice(i0), color:"var(--s1)", area:true}],
    zero:true, fmt: v => `${f(v, 0)}%`, events:[{x: state.data.pe_basis_change, label:"Gap: basis change", short:"Gap"}]});
  const rows = Object.keys(WIN_LABEL).map(k => ({k, e: ix.eps_cagr[k], p: ix.price_cagr[k]})).filter(r => r.e && r.p != null);
  const mx = Math.max(1, ...rows.flatMap(r => [Math.abs(r.e.value), Math.abs(r.p)]));
  const neg = rows.some(r => r.e.value < 0 || r.p < 0);
  const zero = neg ? 50 : 0, scale = neg ? 50 : 100;
  const bar = (v, c) => { const w = Math.abs(v) / mx * scale; const left = v < 0 ? zero - w : zero;
    return `<div class="trk"><div class="z" style="left:${zero}%"></div><div class="b ${c}" style="left:${left}%;width:${w}%;border-radius:${v<0?"4px 0 0 4px":"0 4px 4px 0"}"></div></div>`; };
  $("#cagr").innerHTML = `<div class="legend"><span><i style="background:var(--s1);height:10px"></i>Earnings (EPS)</span><span><i style="background:var(--s2);height:10px"></i>Index price</span></div>` +
    rows.map(r => `<div class="bgrp"><div class="t">${WIN_LABEL[r.k]}${r.e.spans_basis_change ? ' <span class="star">*</span>' : ""}</div>
      <div class="brow"><span class="l">Earnings</span>${bar(r.e.value, "e")}<span class="v">${sgn(r.e.value)}</span></div>
      <div class="brow"><span class="l">Price</span>${bar(r.p, "p")}<span class="v">${sgn(r.p)}</span></div></div>`).join("");
  const c5 = ix.eps_cagr["5y"], p5 = ix.price_cagr["5y"];
  $("#eps-head").textContent = c5 && p5 != null
    ? `Over 5 years, ${ix.name} earnings grew ${f(c5.value,1)}% a year and its price ${f(p5,1)}% a year`
    : `${ix.name} earnings`;
}

function renderBreadth(ix) {
  const br = ix.breadth;
  if (!br || !br.series.date.length) { $("#br-sub").textContent = "Breadth data is not available yet."; return; }
  const s = br.series, n = RANGES.find(r => r[0] === state.range)[2], i0 = sliceRange(s.date, n), x = s.date.slice(i0);
  chart($("#fig-dma"), {x, yMin:0, yMax:100, fmt: v => `${f(v,0)}%`, refs:[{y:50, label:"50%"}],
    series:[{name:"Above 200-day average", v: s.above_long.slice(i0), color:"var(--s1)"},
            {name:"Above 50-day average", v: s.above_short.slice(i0), color:"var(--s2)"}]});
  chart($("#fig-trend"), {x, yMin:0, fmt: v => `${f(v,0)}%`,
    series:[{name:"Uptrend (higher high, higher low)", v: s.up.slice(i0), color:"var(--s1)"},
            {name:"Downtrend (lower high, lower low)", v: s.down.slice(i0), color:"var(--s2)"}]});
  const L = br.latest;
  $("#br-head").textContent = `${f(L.above_long,0)}% of ${ix.name} stocks are above their 200-day average`;
  $("#br-sub").textContent = `On ${fd(L.date)}: ${f(L.above_short,0)}% above the 50-day average, ${f(L.up,0)}% in an uptrend, ${f(L.down,0)}% in a downtrend. Breadth history starts once 200 days of prices are available.`;
}

const FILTERS = [["all","All"],["above","Above 200 DMA"],["below","Below 200 DMA"],["up","Uptrend"],["down","Downtrend"]];
const COLS = [["symbol","Symbol"],["name","Company"],["industry","Sector"],["close","Close"],["vs_dma_long","vs 200 DMA"],["above_short","50 DMA"],["trend","Trend"]];
function renderStocks() {
  const all = state.stocks[state.idx] || [];
  const q = state.q.trim().toLowerCase();
  let rows = all.filter(r => {
    if (q && !`${r.symbol} ${r.name} ${r.industry}`.toLowerCase().includes(q)) return false;
    switch (state.filter) {
      case "above": return r.vs_dma_long > 0; case "below": return r.vs_dma_long != null && r.vs_dma_long <= 0;
      case "up": return r.trend === "up"; case "down": return r.trend === "down"; default: return true; }
  });
  const {k, d} = state.sort;
  rows = rows.slice().sort((a, b) => { const x = a[k], y = b[k]; if (x == null) return 1; if (y == null) return -1;
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * d; });
  $("#tf").innerHTML = FILTERS.map(([id, l]) => `<button type="button" data-f="${id}" aria-pressed="${state.filter === id}">${l}</button>`).join("");
  $("#stocks").innerHTML = `<thead><tr>${COLS.map(([id, l]) => `<th><button type="button" data-s="${id}">${l}${k === id ? (d > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead><tbody>` +
    rows.map(r => `<tr><td>${esc(r.symbol)}</td><td>${esc(r.name)}</td><td>${esc(r.industry)}</td><td>${f(r.close)}</td>
      <td class="${r.vs_dma_long > 0 ? "pos" : r.vs_dma_long < 0 ? "neg" : ""}">${sgn(r.vs_dma_long)}</td>
      <td>${r.above_short == null ? "–" : r.above_short ? "Above" : "Below"}</td>
      <td>${r.trend ? `<span class="pill ${esc(r.trend)}">${esc(r.trend[0].toUpperCase() + r.trend.slice(1))}</span>` : "–"}</td></tr>`).join("") + "</tbody>";
  $("#stock-count").textContent = `${rows.length} of ${all.length} stocks shown. Close is adjusted for splits and bonuses.`;
}

const ZFILL = ["#2370cd","#84b9f3","#9aa3b5","#f39a9a","#dc3c3d"];
function renderMeter() {
  const M = state.data.meter; if (!M) return;
  $("#meter").hidden = false;
  $("#m-head").textContent = `Indian equities score ${M.score} out of 100: ${M.zone.toLowerCase()}`;
  $("#m-sub").textContent = `Valuation meter on ${fd(M.date)}. It averages where four measures stand against their history since ${MON[pd(M.from).getMonth()]} ${pd(M.from).getFullYear()}.`;
  const lows = [0, ...M.zones.slice(0, -1).map(z => z[0])];
  $("#gauge").innerHTML = `<div class="gnum"><b>${M.score}</b><span>${esc(M.zone)}</span><small>0 cheapest · 100 most expensive</small></div>
    <div class="gbar" role="img" aria-label="Meter ${M.score} of 100, ${esc(M.zone)}">${M.zones.map((z, i) => `<i class="z${i+1}" style="flex:${z[0]-lows[i]}"></i>`).join("")}<span class="pin" style="left:${M.score}%"></span></div>
    <div class="glab">${M.zones.map((z, i) => `<span style="flex:${z[0]-lows[i]}">${esc(z[1])}</span>`).join("")}</div>`;
  const fmtC = c => c.unit === "%" ? `${f(c.value, 0)}%` : `${f(c.value, c.id === "pe" ? 1 : 2)}${c.unit}`;
  $("#comps").innerHTML = M.components.map(c => `<div class="crow"><div class="nm">${esc(c.name)}<small>Median ${esc(fmtC({...c, value: c.median}))} · range ${esc(fmtC({...c, value: c.min}))}–${esc(fmtC({...c, value: c.max}))}</small></div>
    <div class="vl">${esc(fmtC(c))}</div><div class="pc">${ord(c.pct)} pct</div><div class="pbar" role="img" aria-label="${c.pct}th percentile"><i style="width:${c.pct}%"></i></div></div>`).join("");
  $("#m-splice").textContent = f(M.splice, 2);
  $("#m-ym").textContent = `, latest available month ${MON[+M.yield_month.slice(5)-1]} ${M.yield_month.slice(0,4)} (${f(M.yield,2)}%)`;
  chart($("#fig-meter"), {x: M.series.date, yMin: 0, yMax: 100, fmt: v => f(v, 0),
    zones: M.zones.map((z, i) => ({lo: lows[i], hi: z[0], fill: ZFILL[i]})),
    series: [{name: "Meter", v: M.series.score, color: "var(--ink)"}]});
}

function render() {
  const ix = cur(); if (!ix) return;
  renderHeader(ix); renderKpis(ix);
  $("#range").innerHTML = RANGES.map(([id, l]) => `<button type="button" data-r="${id}" aria-pressed="${state.range === id}">${l}</button>`).join("");
  valChart(ix, "pe", $("#fig-pe"), "#pe-sub", "#pe-title");
  valChart(ix, "pb", $("#fig-pb"), "#pb-sub", "#pb-title");
  renderMeter(); renderStats(ix); renderRanges(); renderEarnings(ix); renderBreadth(ix); renderStocks();
}

function route() {
  const h = location.hash.slice(1);
  state.idx = state.data.indices.some(i => i.id === h) ? h : state.data.indices[0].id;
  render();
}

$("#range").addEventListener("click", e => { const b = e.target.closest("button[data-r]"); if (!b) return; state.range = b.dataset.r; render(); });
$("#tf").addEventListener("click", e => { const b = e.target.closest("button[data-f]"); if (!b) return; state.filter = b.dataset.f; renderStocks(); });
$("#stocks").addEventListener("click", e => { const b = e.target.closest("button[data-s]"); if (!b) return;
  const k = b.dataset.s; state.sort = {k, d: state.sort.k === k ? -state.sort.d : (["symbol","name","industry","trend"].includes(k) ? 1 : -1)}; renderStocks(); });
$("#q").addEventListener("input", e => { state.q = e.target.value; renderStocks(); });
window.addEventListener("hashchange", () => state.data && route());

Promise.all([fetch("data/market.json").then(r => r.json()), fetch("data/stocks.json").then(r => r.json()).catch(() => ({}))])
  .then(([m, s]) => { state.data = m; state.stocks = s; route(); })
  .catch(() => { $("#asof").textContent = "Could not load data"; $("#headline").textContent = "Data could not be loaded. Please refresh."; });
}
