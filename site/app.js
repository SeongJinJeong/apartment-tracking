"use strict";

const PYEONG = 3.3058;
const BAND30 = [76, 102];
const cache = {};
let charts = [];

// ---------- 유틸 ----------
async function load(path) {
  if (!cache[path]) {
    cache[path] = fetch(path, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return r.json();
    });
  }
  return cache[path];
}
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function won(v) {
  // 만원 단위 → "12억 3,000만"
  if (v == null || isNaN(v)) return "—";
  v = Math.round(v);
  const eok = Math.floor(v / 10000);
  const rest = v % 10000;
  if (!eok) return `${rest.toLocaleString()}만`;
  return rest ? `${eok}억 ${rest.toLocaleString()}만` : `${eok}억`;
}
const pct = (v, digits = 1) => (v == null || isNaN(v) ? "—" : `${(v * 100).toFixed(digits)}%`);
const signed = (v) => (v == null ? "—" : `<span class="${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%</span>`);
const ym = (d) => d.slice(0, 7);
const ppp = (price, area) => price / (area / PYEONG);
const areaLabel = (a) => `전용 ${a}㎡ (${(a / PYEONG).toFixed(1)}평)`;

function addMonths(ymStr, n) {
  let [y, m] = ymStr.split("-").map(Number);
  m += n;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${String(m).padStart(2, "0")}`;
}

// ---------- 단지 지표 계산 ----------
function areaTypes(apt) {
  const cnt = {};
  for (const r of apt.trades) cnt[Math.floor(r.area)] = (cnt[Math.floor(r.area)] || 0) + 1;
  for (const r of apt.rents) if (!(Math.floor(r.area) in cnt)) cnt[Math.floor(r.area)] = 0;
  return Object.entries(cnt).map(([a, n]) => ({ area: +a, n })).sort((x, y) => x.area - y.area);
}
function defaultArea(apt, types) {
  const want = apt.meta.default_area;
  if (want && types.some((t) => t.area === Math.floor(want))) return Math.floor(want);
  const in30 = types.filter((t) => t.area >= BAND30[0] && t.area <= BAND30[1]);
  const pool = in30.length ? in30 : types;
  return pool.reduce((best, t) => (t.n > best.n ? t : best), pool[0])?.area;
}

function metrics(apt, area, opts = {}) {
  const asOf = ym(apt.meta.updated);
  const trades = apt.trades.filter((r) => Math.floor(r.area) === area && (opts.direct || !r.direct));
  const jeonse = apt.rents.filter((r) => Math.floor(r.area) === area && r.rent === 0);
  const tradeBy = groupBy(trades, (r) => ym(r.date), (r) => r.price);
  const jeonseBy = groupBy(jeonse, (r) => ym(r.date), (r) => r.deposit);

  const windowVals = (by, end, n = 3) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(...(by[addMonths(end, -i)] || []));
    return out;
  };

  // 월별 전세가율 (3개월 이동창)
  const ratio = [];
  const months = Object.keys({ ...tradeBy, ...jeonseBy }).sort();
  if (months.length) {
    for (let m = months[0]; m <= asOf; m = addMonths(m, 1)) {
      const t = median(windowVals(tradeBy, m)), j = median(windowVals(jeonseBy, m));
      if (t && j) ratio.push({ m, v: j / t });
    }
  }

  const last = trades[trades.length - 1] || null;
  const lastJ = jeonse[jeonse.length - 1] || null;
  const peak = trades.reduce((b, r) => (!b || r.price > b.price ? r : b), null);
  const nowMed = median(windowVals(tradeBy, asOf));
  const agoMed = median(windowVals(tradeBy, addMonths(asOf, -12)));

  // 최근 12개월 평당가 (없으면 최근 5건)
  const since = addMonths(asOf, -11);
  let recent = trades.filter((r) => ym(r.date) >= since);
  let pppBasis = "최근 12개월";
  if (!recent.length) { recent = trades.slice(-5); pppBasis = `최근 ${recent.length}건`; }
  const p = median(recent.map((r) => ppp(r.price, r.area)));

  return {
    trades, jeonse, tradeBy, jeonseBy, ratio, last, lastJ, peak,
    recent3: trades.slice(-3).reverse(),
    ratioNow: ratio.length && ratio[ratio.length - 1].m >= addMonths(asOf, -6) ? ratio[ratio.length - 1] : null,
    vsPeak: last && peak ? last.price / peak.price : null,
    yoy: nowMed && agoMed ? nowMed / agoMed - 1 : null,
    ppp: p, pppBasis, pppN: recent.length,
  };
}
function groupBy(rows, keyFn, valFn) {
  const out = {};
  for (const r of rows) (out[keyFn(r)] ||= []).push(valFn(r));
  return out;
}

function seoulPosition(seoul, value) {
  const gus = seoul.gus.filter((g) => g.ppp != null);
  if (value == null) return null;
  const above = gus.filter((g) => g.ppp > value);
  const rank = above.length + 1;
  return { rank, total: gus.length, upper: above[above.length - 1] || null, lower: gus[above.length] || null };
}
function positionText(pos) {
  if (!pos) return "—";
  if (!pos.upper) return `서울 1위(${pos.lower.gu})보다 높음`;
  if (!pos.lower) return `서울 최하위(${pos.upper.gu})보다 낮음`;
  return `${pos.upper.gu}와 ${pos.lower.gu} 사이`;
}

// ---------- 라우팅 ----------
async function route() {
  charts.forEach((c) => c.destroy());
  charts = [];
  const app = document.getElementById("app");
  try {
    const index = await load("data/index.json");
    renderNav(index);
    document.getElementById("updated").textContent = ` · 데이터 기준일 ${index.updated}`;
    const m = location.hash.match(/^#\/apt\/(.+)$/);
    if (m) await renderApt(app, decodeURIComponent(m[1]));
    else await renderHome(app, index);
  } catch (e) {
    app.innerHTML = `<div class="card"><h2>데이터를 불러오지 못했습니다</h2><p class="muted">${esc(e.message)}</p>
      <p class="small muted">GitHub Actions의 수집 워크플로가 한 번 이상 실행되었는지 확인하세요.</p></div>`;
  }
}
function renderNav(index) {
  const cur = location.hash;
  document.getElementById("nav").innerHTML =
    `<a href="#/" class="${!cur.startsWith("#/apt/") ? "on" : ""}">후보 비교</a>` +
    index.apartments.map((a) => `<a href="#/apt/${encodeURIComponent(a.id)}" class="${cur === `#/apt/${a.id}` ? "on" : ""}">${esc(a.name)}</a>`).join("");
}

// ---------- 홈: 후보 비교 ----------
async function renderHome(app, index) {
  const [seoul, ...apts] = await Promise.all([load("data/seoul.json").catch(() => null), ...index.apartments.map((a) => load(`data/apt/${a.id}.json`))]);
  const rows = apts.map((apt) => {
    const area = defaultArea(apt, areaTypes(apt));
    const m = area != null ? metrics(apt, area) : null;
    return { apt, area, m, pos: seoul && m ? seoulPosition(seoul, m.ppp) : null };
  });

  app.innerHTML = `
    <h1>후보 비교</h1>
    <p class="muted">각 단지는 30평대(전용 76~102㎡ 중 거래가 가장 많은 평형) 기준입니다. 단지 이름을 누르면 평형을 바꿔 볼 수 있습니다.</p>
    <div class="card table-wrap">
      <table>
        <thead><tr><th>단지</th><th>평형</th><th>최근 매매</th><th>평당가(전용)</th><th>전세가율</th><th>1년 변동</th><th>최고가 대비</th><th>서울 수준</th></tr></thead>
        <tbody>${rows.map(({ apt, area, m, pos }) => `
          <tr>
            <td><a href="#/apt/${encodeURIComponent(apt.meta.id)}">${esc(apt.meta.name)}</a></td>
            <td>${area != null ? `${area}㎡` : "—"}</td>
            <td>${m?.last ? `${won(m.last.price)} <span class="muted small">${m.last.date.slice(2, 7)}</span>` : "—"}</td>
            <td>${m?.ppp ? `${won(m.ppp)}` : "—"}</td>
            <td>${m?.ratioNow ? pct(m.ratioNow.v) : "—"}</td>
            <td>${m ? signed(m.yoy) : "—"}</td>
            <td>${m?.vsPeak ? pct(m.vsPeak, 0) : "—"}</td>
            <td>${pos ? `${pos.rank}위 / ${pos.total}` : "—"}</td>
          </tr>`).join("")}
        </tbody>
      </table>
    </div>
    ${seoul ? `<div class="card"><h2>서울 25개 구 평당가 순위에서 후보 단지 위치</h2>
      <p class="muted small">구별 값: ${seoul.period[0].slice(0, 4)}.${seoul.period[0].slice(4)}~${seoul.period[1].slice(0, 4)}.${seoul.period[1].slice(4)} 전용 ${seoul.band[0]}~${seoul.band[1]}㎡ 매매의 중위 평당가(전용 3.3㎡당). 후보 단지 값은 비교표의 평형 기준 최근 12개월 중위 평당가입니다.</p>
      ${rankBars(seoul, rows.filter((r) => r.m?.ppp).map((r) => ({ label: r.apt.meta.name, ppp: r.m.ppp })))}
    </div>` : ""}`;
}

function rankBars(seoul, targets) {
  const gus = seoul.gus.filter((g) => g.ppp != null);
  const items = gus.map((g) => ({ kind: "gu", label: g.gu, ppp: g.ppp, title: `${g.gu} · ${g.count}건 · 대표: ${g.top.map((t) => t.name).join(", ")}` }))
    .concat(targets.map((t) => ({ kind: "target", label: t.label, ppp: t.ppp, title: t.label })))
    .sort((a, b) => b.ppp - a.ppp);
  const max = Math.max(...items.map((i) => i.ppp));
  return `<div class="rank">${items.map((i) => `
    <div class="row ${i.kind === "target" ? "target" : ""}" title="${esc(i.title)}">
      <div class="name">${i.kind === "target" ? "▶ " : ""}${esc(i.label)}</div>
      <div><div class="bar" style="width:${(i.ppp / max) * 100}%"></div></div>
      <div class="val">${won(i.ppp)}</div>
    </div>`).join("")}</div>`;
}

// ---------- 단지 상세 ----------
async function renderApt(app, id) {
  const [apt, seoul] = await Promise.all([load(`data/apt/${id}.json`), load("data/seoul.json").catch(() => null)]);
  const types = areaTypes(apt);
  if (!types.length) {
    app.innerHTML = `<h1>${esc(apt.meta.name)}</h1><div class="card">아직 수집된 거래가 없습니다. apartments.yml의 match 조건(단지명/법정동)을 확인하세요.</div>`;
    return;
  }
  const state = { area: +(sessionStorage.getItem(`area:${id}`) || defaultArea(apt, types)), direct: false };
  if (!types.some((t) => t.area === state.area)) state.area = defaultArea(apt, types);

  app.innerHTML = `
    <h1>${esc(apt.meta.name)}</h1>
    <div class="muted small">${esc(apt.meta.match.dong || "")} ${esc(apt.meta.match.apt_name)} · 시군구 ${esc(apt.meta.lawd_cd)} · 기록 ${apt.trades[0]?.date.slice(0, 7) || "—"} ~</div>
    <div class="controls">
      <label>평형 <select id="area">${types.map((t) => `<option value="${t.area}" ${t.area === state.area ? "selected" : ""}>${areaLabel(t.area)} · 매매 ${t.n}건</option>`).join("")}</select></label>
      <label><input type="checkbox" id="direct"> 직거래 포함</label>
    </div>
    <div id="detail"></div>`;
  const draw = () => {
    charts.forEach((c) => c.destroy());
    charts = [];
    drawApt(document.getElementById("detail"), apt, seoul, state);
  };
  document.getElementById("area").onchange = (e) => { state.area = +e.target.value; sessionStorage.setItem(`area:${id}`, state.area); draw(); };
  document.getElementById("direct").onchange = (e) => { state.direct = e.target.checked; draw(); };
  draw();
}

function drawApt(el, apt, seoul, state) {
  const m = metrics(apt, state.area, { direct: state.direct });
  const pos = seoul ? seoulPosition(seoul, m.ppp) : null;

  el.innerHTML = `
    <div class="kpis">
      <div class="kpi"><div class="label">최근 매매</div><div class="value">${m.last ? won(m.last.price) : "—"}</div>
        <div class="sub">${m.recent3.map((r) => `${r.date.slice(2)} ${won(r.price)} ${r.floor}층`).join("<br>") || "거래 없음"}</div></div>
      <div class="kpi"><div class="label">최근 전세</div><div class="value">${m.lastJ ? won(m.lastJ.deposit) : "—"}</div>
        <div class="sub">${m.lastJ ? `${m.lastJ.date.slice(2)} · ${m.lastJ.floor}층` : ""}</div></div>
      <div class="kpi"><div class="label">전세가율 (최근 3개월)</div><div class="value">${m.ratioNow ? pct(m.ratioNow.v) : "—"}</div>
        <div class="sub">${m.ratioNow ? "" : "최근 6개월 내 매매·전세가 함께 없음"}</div></div>
      <div class="kpi"><div class="label">역대 최고가 대비</div><div class="value">${m.vsPeak ? pct(m.vsPeak, 0) : "—"}</div>
        <div class="sub">${m.peak ? `최고 ${won(m.peak.price)} (${m.peak.date.slice(0, 7)})` : ""}</div></div>
      <div class="kpi"><div class="label">1년 변동 (3개월 중위)</div><div class="value">${signed(m.yoy)}</div>
        <div class="sub">평당가 ${m.ppp ? won(m.ppp) : "—"} · ${m.pppBasis} ${m.pppN}건</div></div>
    </div>

    <div class="card">
      <h2>매매·전세 실거래 추이</h2>
      <div class="legend"><span><i style="background:var(--series-1)"></i>매매</span><span><i style="background:var(--series-2)"></i>전세</span><span class="muted">점 = 개별 거래, 선 = 월별 중위값</span></div>
      <div class="chart-box"><canvas id="c-price"></canvas></div>
    </div>

    <div class="card">
      <h2>전세가율 추이</h2>
      <p class="muted small">각 월에서 최근 3개월 전세 중위가 ÷ 매매 중위가. 매매와 전세가 같은 창에 함께 있을 때만 계산합니다.</p>
      <div class="chart-box short"><canvas id="c-ratio"></canvas></div>
    </div>

    ${seoul ? seoulSection(seoul, apt, m, pos) : ""}

    <div class="card">
      <div class="tabs"><button data-t="trade" class="on">매매</button><button data-t="rent">전월세</button></div>
      <div class="table-wrap" id="tx"></div>
    </div>`;

  // 갭(매매-전세) 문구 계산
  if (m.ratioNow) {
    const end = m.ratioNow.m;
    const win = (by) => [0, 1, 2].flatMap((i) => by[addMonths(end, -i)] || []);
    const gap = median(win(m.tradeBy)) - median(win(m.jeonseBy));
    el.querySelector(".kpis .kpi:nth-child(3) .sub").textContent = `${end} 기준 · 갭 약 ${won(gap)}`;
  }

  drawPriceChart(m);
  drawRatioChart(m);
  const txEl = el.querySelector("#tx");
  const showTx = (t) => {
    el.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    txEl.innerHTML = t === "trade" ? txTable(m.trades, "trade") : txTable(apt.rents.filter((r) => Math.floor(r.area) === state.area), "rent");
  };
  el.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showTx(b.dataset.t)));
  showTx("trade");
}

function seoulSection(seoul, apt, m, pos) {
  if (!pos) return `<div class="card"><h2>서울 비교</h2><p class="muted">이 평형의 거래가 없어 비교할 수 없습니다.</p></div>`;
  const neighbors = [pos.upper, pos.lower].filter(Boolean);
  const similar = [...seoul.complexes].sort((a, b) => Math.abs(a.ppp - m.ppp) - Math.abs(b.ppp - m.ppp)).slice(0, 5);
  return `
    <div class="card">
      <h2>서울 25개 구와 비교</h2>
      <p class="verdict">전용 평당 <b>${won(m.ppp)}</b> → 서울 25개 구 중 <b>${pos.rank}위 수준</b> (${esc(positionText(pos))})</p>
      <div class="grid2">
        <div>${rankBars(seoul, [{ label: apt.meta.name, ppp: m.ppp }])}</div>
        <div>
          ${neighbors.map((g) => `
            <h2 style="margin-top:4px">${esc(g.gu)} <span class="muted small">중위 ${won(g.ppp)} · ${g.count}건</span></h2>
            <table><thead><tr><th>대표 단지 (거래 많은 순)</th><th>준공</th><th>거래</th><th>평당가</th></tr></thead>
            <tbody>${g.top.map((t) => `<tr><td>${esc(t.name)} <span class="muted small">${esc(t.dong)}</span></td><td>${t.built}</td><td>${t.count}</td><td>${won(t.ppp)}</td></tr>`).join("")}</tbody></table>
            <div style="height:14px"></div>`).join("")}
          <h2>평당가가 가장 비슷한 서울 단지</h2>
          <table><thead><tr><th>단지</th><th>구</th><th>준공</th><th>거래</th><th>평당가</th></tr></thead>
          <tbody>${similar.map((c) => `<tr><td>${esc(c.name)} <span class="muted small">${esc(c.dong)}</span></td><td>${esc(c.gu)}</td><td>${c.built}</td><td>${c.count}</td><td>${won(c.ppp)}</td></tr>`).join("")}</tbody></table>
        </div>
      </div>
      <p class="muted small">서울 값: ${seoul.period[0]}~${seoul.period[1]} 전용 ${seoul.band[0]}~${seoul.band[1]}㎡ 매매 중위 평당가(직거래 제외). 이 단지 값: 선택 평형 ${m.pppBasis} ${m.pppN}건의 중위 평당가.</p>
    </div>`;
}

function txTable(rows, kind) {
  const list = [...rows].reverse().slice(0, 60);
  if (!list.length) return `<p class="muted">거래 없음</p>`;
  if (kind === "trade") {
    return `<table><thead><tr><th>계약일</th><th>층</th><th>전용</th><th>거래가</th><th>평당가</th><th>비고</th></tr></thead><tbody>${list
      .map((r) => `<tr><td>${r.date}</td><td>${r.floor}</td><td>${r.area}㎡</td><td>${won(r.price)}</td><td>${won(ppp(r.price, r.area))}</td><td>${r.direct ? "직거래" : ""}</td></tr>`).join("")}</tbody></table>`;
  }
  return `<table><thead><tr><th>계약일</th><th>층</th><th>전용</th><th>보증금</th><th>월세</th><th>구분</th></tr></thead><tbody>${list
    .map((r) => `<tr><td>${r.date}</td><td>${r.floor}</td><td>${r.area}㎡</td><td>${won(r.deposit)}</td><td>${r.rent ? `${r.rent.toLocaleString()}만` : "—"}</td><td>${r.rent ? "월세" : "전세"}</td></tr>`).join("")}</tbody></table>`;
}

// ---------- 차트 ----------
function baseOptions(yFmt) {
  const text = css("--text-secondary"), grid = css("--grid");
  return {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "nearest", intersect: false },
    plugins: { legend: { display: false } },
    scales: {
      x: {
        type: "linear", grid: { display: false }, border: { color: grid },
        ticks: { color: text, maxRotation: 0, autoSkipPadding: 18, callback: (v) => new Date(v).getFullYear() },
      },
      y: { grid: { color: grid }, border: { display: false }, ticks: { color: text, callback: yFmt } },
    },
  };
}
const ts = (d) => new Date(d.length === 7 ? `${d}-15` : d).getTime();

function drawPriceChart(m) {
  const s1 = css("--series-1"), s2 = css("--series-2"), s1s = css("--series-1-soft"), s2s = css("--series-2-soft"), surface = css("--surface-1");
  const medLine = (by) => Object.keys(by).sort().map((k) => ({ x: ts(k), y: median(by[k]) }));
  const opts = baseOptions((v) => won(v));
  opts.plugins.tooltip = {
    callbacks: {
      title: (items) => {
        const r = items[0].raw;
        return r.d || `${new Date(r.x).getFullYear()}-${String(new Date(r.x).getMonth() + 1).padStart(2, "0")} 중위`;
      },
      label: (it) => `${it.dataset.label}: ${won(it.raw.y)}${it.raw.f ? ` · ${it.raw.f}층` : ""}`,
    },
  };
  opts.interaction = { mode: "nearest", intersect: true };
  const xs = [...m.trades, ...m.jeonse].map((r) => ts(r.date));
  if (xs.length) { opts.scales.x.min = Math.min(...xs); opts.scales.x.max = Math.max(...xs); }
  charts.push(new Chart(document.getElementById("c-price"), {
    type: "scatter",
    data: {
      datasets: [
        { label: "매매 중위", type: "line", data: medLine(m.tradeBy), borderColor: s1, borderWidth: 2, pointRadius: 0, pointHitRadius: 6, tension: 0.25, spanGaps: true },
        { label: "전세 중위", type: "line", data: medLine(m.jeonseBy), borderColor: s2, borderWidth: 2, pointRadius: 0, pointHitRadius: 6, tension: 0.25, spanGaps: true },
        { label: "매매", data: m.trades.map((r) => ({ x: ts(r.date), y: r.price, d: r.date, f: r.floor })), backgroundColor: s1s, borderColor: surface, borderWidth: 1, pointRadius: 3.5, pointHoverRadius: 6, pointHitRadius: 6 },
        { label: "전세", data: m.jeonse.map((r) => ({ x: ts(r.date), y: r.deposit, d: r.date, f: r.floor })), backgroundColor: s2s, borderColor: surface, borderWidth: 1, pointRadius: 3.5, pointHoverRadius: 6, pointHitRadius: 6 },
      ],
    },
    options: opts,
  }));
}

function drawRatioChart(m) {
  const s1 = css("--series-1");
  const opts = baseOptions((v) => `${Math.round(v * 100)}%`);
  opts.interaction = { mode: "index", intersect: false };
  opts.plugins.tooltip = {
    callbacks: {
      title: (items) => items[0].raw.m,
      label: (it) => `전세가율 ${pct(it.raw.y)}`,
    },
  };
  if (m.ratio.length) { opts.scales.x.min = ts(m.ratio[0].m); opts.scales.x.max = ts(m.ratio[m.ratio.length - 1].m); }
  opts.scales.y.suggestedMin = 0.3;
  opts.scales.y.suggestedMax = 0.8;
  charts.push(new Chart(document.getElementById("c-ratio"), {
    type: "line",
    data: { datasets: [{ label: "전세가율", data: m.ratio.map((r) => ({ x: ts(r.m), y: r.v, m: r.m })), borderColor: s1, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: 0.2, spanGaps: false }] },
    options: opts,
  }));
}

window.addEventListener("hashchange", route);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", route);
route();
