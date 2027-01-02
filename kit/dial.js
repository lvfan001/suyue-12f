// 苏悦 12F · Theme V5 — subject-integrated live dial & sparkline renderers.
// Pure SVG strings, no text inside decorative geometry (the minute number is real data).
// Usage:  el.innerHTML = buildDial(theme, fracElapsed, minutesLeft)
//         el.innerHTML = sparkline(theme, [values...], {w, h})

let uid = 0;
const TAU = Math.PI * 2;
const pt = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
const arc = (cx, cy, r, a0, a1) => {
  const [x0, y0] = pt(cx, cy, r, a0);
  const [x1, y1] = pt(cx, cy, r, a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};
const mix = (a, b, t) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r1, g1, b1] = p(a), [r2, g2, b2] = p(b);
  const c = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
};
const hex = (cx, cy, r, rot = -Math.PI / 2) =>
  Array.from({ length: 6 }, (_, i) => pt(cx, cy, r, rot + (i * TAU) / 6).map((v) => v.toFixed(2)).join(",")).join(" ");

function center(min, ink, sub, serif) {
  const ff = serif ? `font-family:'Songti SC',Georgia,serif;` : "";
  return `<div class="dial-num" style="color:${ink};${ff}"><b>${min}</b><span class="dial-unit-full" style="color:${sub}">分钟后下课</span><span class="dial-unit-short" aria-hidden="true" style="color:${sub}">分</span></div>`;
}

export function buildDial(theme, frac, min, size = 96) {
  uid++;
  const c = size / 2, R = size / 2 - 6, a0 = -Math.PI / 2, a1 = a0 + TAU * Math.min(.999999, frac);
  let g = "";
  if (theme === "green") {
    g += `<circle cx="${c}" cy="${c}" r="${R}" stroke="var(--hero-ring-track)" stroke-width="4"/>`;
    for (let i = 0; i < 24; i++) {
      const a = a0 + (i * TAU) / 24, [x0, y0] = pt(c, c, R + 4.5, a), [x1, y1] = pt(c, c, R + 2.5, a);
      g += `<path d="M${x0} ${y0}L${x1} ${y1}" stroke="#bcf8e2" stroke-opacity="${i % 6 ? 0.25 : 0.6}" stroke-width="1"/>`;
    }
    g += `<path class="progress" d="${arc(c, c, R, a0, a1)}" stroke="#7cf0c6" stroke-width="4" stroke-linecap="round"/>`;
    const [x, y] = pt(c, c, R, a1);
    g += `<g transform="translate(${x} ${y}) rotate(${(a1 * 180) / Math.PI + 90})"><path d="M0 -7 L4 -3 L4 4 L0 7 L-4 4 L-4 -3Z" fill="#e8fff6" stroke="#7cf0c6" stroke-width="1"/><path d="M0 -7V7" stroke="#7cf0c6" stroke-width=".8"/></g>`;
    return wrapDial(size, g, center(min, "#f3fbf8", "#b9d8cd"));
  }
  if (theme === "chem-light") {
    // Valence & Prism light: copper-cobalt -> Balmer cyan -> Balmer H-alpha rose with exact benzene + pi-ring
    const tip = mix("#67b8fa", "#f47a8e", Math.pow(frac, 1.5));
    g += `<defs><linearGradient id="tt${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#86e2f5"/><stop offset="1" stop-color="${tip}"/></linearGradient></defs>`;
    g += `<circle cx="${c}" cy="${c}" r="${R}" stroke="var(--hero-ring-track)" stroke-width="4"/>`;
    g += `<polygon points="${hex(c, c, R - 9)}" stroke="#f8fbff" stroke-opacity=".26" stroke-width="1.2"/>`;
    g += `<circle cx="${c}" cy="${c}" r="${(R - 9) * 0.60}" stroke="#9ee6f5" stroke-opacity=".20"/>`;
    g += `<path class="progress" d="${arc(c, c, R, a0, a1)}" stroke="url(#tt${uid})" stroke-width="4" stroke-linecap="round"/>`;
    const [x, y] = pt(c, c, R, a1);
    g += `<path d="M${x} ${y - 7} C${x - 4.5} ${y - 1} ${x - 4.5} ${y + 4} ${x} ${y + 4.5} C${x + 4.5} ${y + 4} ${x + 4.5} ${y - 1} ${x} ${y - 7}Z" fill="${tip}" stroke="#f8fbff" stroke-width="1.2"/>`;
    return wrapDial(size, g, center(min, "#f8fbff", "#d4e8f8"));
  }
  if (theme === "chem-dark") {
    // Valence & Prism dark: spectrometer dispersion ticks + regular planar benzene ring + Balmer H-beta cyan arc
    const balmerTicks = [[0, "#9b6df5"], [2, "#c294fa"], [4, "#67a2fa"], [7, "#45c8dc"], [12, "#52d69b"], [16, "#f2b95e"], [20, "#f47a8e"]];
    const tickMap = new Map(balmerTicks);
    for (let i = 0; i < 24; i++) {
      const a = a0 + (i * TAU) / 24, [x0, y0] = pt(c, c, R + 4.5, a), [x1, y1] = pt(c, c, R + 2.2, a);
      const col = tickMap.get(i);
      g += `<path d="M${x0} ${y0}L${x1} ${y1}" stroke="${col || "#74c8ee"}" stroke-opacity="${col ? 0.78 : 0.22}" stroke-width="${col ? 1.4 : 0.9}" stroke-linecap="round"/>`;
    }
    g += `<circle cx="${c}" cy="${c}" r="${R}" stroke="var(--hero-ring-track)" stroke-width="3"/>`;
    g += `<polygon points="${hex(c, c, R - 9)}" stroke="#67b8fa" stroke-opacity=".22" stroke-width="1.1"/>`;
    g += `<circle cx="${c}" cy="${c}" r="${(R - 9) * 0.58}" stroke="#c294fa" stroke-opacity=".16"/>`;
    g += `<path class="progress" d="${arc(c, c, R, a0, a1)}" stroke="#45c8dc" stroke-width="3" stroke-linecap="round" style="filter:drop-shadow(0 0 4px #45c8dc)"/>`;
    const [x, y] = pt(c, c, R, a1);
    g += `<circle cx="${x}" cy="${y}" r="7" fill="#45c8dc" fill-opacity=".26"/><circle cx="${x}" cy="${y}" r="3.6" fill="#ecf8ff"/>`;
    return wrapDial(size, g, center(min, "#ecf3fa", "#b6d0e8"));
  }
  if (theme === "econ-light") {
    // pie chart: elapsed share as a sector, gold rim with 12 graduations
    const [x0, y0] = pt(c, c, R - 3, a0), [x1, y1] = pt(c, c, R - 3, a1);
    g += `<circle cx="${c}" cy="${c}" r="${R}" stroke="#f2d39a" stroke-opacity=".55" stroke-width="1.2"/>`;
    g += `<path d="M${c} ${c} L${x0} ${y0} A${R - 3} ${R - 3} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1}Z" fill="#fff3dc" fill-opacity=".16"/>`;
    g += `<path d="M${c} ${c} L${x1} ${y1}" stroke="#f2d39a" stroke-opacity=".8" stroke-width="1.2"/><path d="M${c} ${c} L${x0} ${y0}" stroke="#f2d39a" stroke-opacity=".45"/>`;
    for (let i = 0; i < 12; i++) {
      const a = a0 + (i * TAU) / 12, [p0, q0] = pt(c, c, R + 1, a), [p1, q1] = pt(c, c, R + 5, a);
      g += `<path d="M${p0} ${q0}L${p1} ${q1}" stroke="#f2d39a" stroke-opacity=".7"/>`;
    }
    g += `<circle cx="${x1}" cy="${y1}" r="3.4" fill="#f2d39a"/>`;
    return wrapDial(size, g, center(min, "#fff8ee", "#f0d3c4", true));
  }
  // econ-dark: 270° gauge
  const s0 = Math.PI * 0.75, s1 = s0 + Math.PI * 1.5 * Math.min(.999999, frac);
  g += `<path d="${arc(c, c, R, s0, s0 + Math.PI * 1.5)}" stroke="var(--hero-ring-track)" stroke-width="3" stroke-linecap="round"/>`;
  for (let i = 0; i <= 30; i++) {
    const a = s0 + (i * Math.PI * 1.5) / 30, [p0, q0] = pt(c, c, R - 6, a), [p1, q1] = pt(c, c, R - (i % 5 ? 9 : 12), a);
    g += `<path d="M${p0} ${q0}L${p1} ${q1}" stroke="#e8c27a" stroke-opacity="${i % 5 ? 0.3 : 0.65}"/>`;
  }
  g += `<path class="progress" d="${arc(c, c, R, s0, s1)}" stroke="#e8c27a" stroke-width="3" stroke-linecap="round" style="filter:drop-shadow(0 0 3px rgba(232,194,122,.7))"/>`;
  const [x, y] = pt(c, c, R, s1);
  g += `<circle cx="${x}" cy="${y}" r="4" fill="#fff3d1"/>`;
  return wrapDial(size, g, center(min, "#f6efe2", "#cdbf9f", true));
}

function wrapDial(size, g, inner) {
  return `<div class="dial" style="width:${size}px;height:${size}px"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none">${g}</svg>${inner}</div>`;
}

export function sparkline(theme, vals, { w = 84, h = 26 } = {}) {
  uid++;
  if (vals.length < 2) return "";
  const n = vals.length, lo = Math.min(...vals), hi = Math.max(...vals), pad = 3;
  const X = (i) => pad + (i * (w - pad * 2)) / (n - 1);
  const Y = (v) => h - pad - ((v - lo) / (hi - lo || 1)) * (h - pad * 2);
  const line = vals.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(" ");
  const lx = X(n - 1), ly = Y(vals[n - 1]);
  let g = "";
  if (theme === "chem-dark") {
    // Balmer emission stick spectrum: each attempt a cyan line; latest in dichromate amber
    vals.forEach((v, i) => {
      const last = i === n - 1;
      g += `<path d="M${X(i).toFixed(1)} ${h - 1}V${Y(v).toFixed(1)}" stroke="${last ? "#f2b95e" : "#45c8dc"}" stroke-width="${last ? 2.2 : 1.6}" stroke-linecap="round" stroke-opacity="${last ? 1 : 0.78}"/>`;
    });
    g += `<path d="M0 ${h - 0.5}H${w}" stroke="#45c8dc" stroke-opacity=".28"/>`;
  } else if (theme.startsWith("econ")) {
    // area chart + least-squares trend (dashed)
    const mx = (n - 1) / 2, my = vals.reduce((a, b) => a + b, 0) / n;
    const k = vals.reduce((s, v, i) => s + (i - mx) * (v - my), 0) / vals.reduce((s, _, i) => s + (i - mx) ** 2, 0);
    const key = theme === "econ-light" ? "#8e2232" : "#e8c27a", tr = theme === "econ-light" ? "#a65c1b" : "#7fa7d9";
    g += `<defs><linearGradient id="ar${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${key}" stop-opacity=".28"/><stop offset="1" stop-color="${key}" stop-opacity="0"/></linearGradient></defs>`;
    g += `<path d="${line} L${lx} ${h} L${X(0)} ${h}Z" fill="url(#ar${uid})"/>`;
    g += `<path d="M${X(0)} ${Y(my - k * mx).toFixed(1)} L${lx} ${Y(my + k * mx).toFixed(1)}" stroke="${tr}" stroke-dasharray="3 3" stroke-opacity=".8"/>`;
    g += `<path d="${line}" stroke="${key}" stroke-width="1.5" stroke-linejoin="round"/><circle cx="${lx}" cy="${ly}" r="2.6" fill="${key}"/>`;
  } else if (theme === "chem-light") {
    g += `<path d="${line}" stroke="#1862a8" stroke-width="1.5" stroke-linejoin="round"/>`;
    vals.forEach((v, i) => { if (i < n - 1) g += `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="1.6" fill="#fcfdfe" stroke="#1862a8"/>`; });
    g += `<circle cx="${lx}" cy="${ly}" r="3" fill="#b82848"/>`;
  } else {
    g += `<path d="${line}" stroke="#7cf0c6" stroke-width="1.5" stroke-linejoin="round"/>`;
    g += `<path d="M${lx} ${ly - 4} L${lx + 3} ${ly} L${lx} ${ly + 4} L${lx - 3} ${ly}Z" fill="#bcf8e2"/>`;
  }
  return `<svg aria-hidden="true" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none">${g}</svg>`;
}

// 无依赖。复用课表的 focus.kind 和 getLessonProgressRatio()。
// 创建和时钟刷新都调用 updateDial。不要另外开 setInterval。
export function dialState(kind, progress) {
  if (!['current', 'upcoming'].includes(kind) || !progress ||
      !Number.isFinite(progress.ratio) || !Number.isFinite(progress.minutes)) return null;
  const ratio = Math.max(0, Math.min(1, progress.ratio));
  const minutes = Math.max(0, Math.ceil(progress.minutes));
  const live = kind === 'current';
  // public v4.1.2 对 current 返回剩余比例，对 upcoming 返回趋近开课的进度。
  const fraction = live ? 1 - ratio : ratio;
  const angle = (fraction - .25) * Math.PI * 2;
  return {
    fraction, text: String(minutes),
    caption: live ? '分钟后下课' : '分钟后开课',
    x: 50 + 100 * 39 / 108 * Math.cos(angle),
    y: 50 + 100 * 39 / 108 * Math.sin(angle)
  };
}


const easing = "cubic-bezier(.23,1,.32,1)";

export function createDial(kind, progress) {
  const node = document.createElement("span");
  node.className = "sy-dial";
  node.setAttribute("role", "img");
  node.dataset.syLive = "";
  updateDial(node, kind, progress, true);
  return node;
}

// Only edit the moving geometry. The dial face, graduations and unit stay mounted.
function paintArc(node, fraction) {
  node.fraction = fraction;
  const svg = node.firstElementChild.firstElementChild;
  const gauge = node.theme === "econ-dark";
  const start = gauge ? .75 * Math.PI : -Math.PI / 2;
  const end = start + (gauge ? 1.5 * Math.PI : TAU) * Math.min(.99999, fraction);
  const sector = node.theme === "econ-light";
  const radius = sector ? 39 : 42;
  const [x, y] = pt(48, 48, radius, end);
  if (sector) {
    const wedge = svg.children[1];
    wedge.setAttribute("d", "M48 48 L" + arc(48,48,radius,start,end).slice(1) + "Z");
    wedge.nextElementSibling.setAttribute("d", `M48 48 L${x} ${y}`);
  } else {
    const path = svg.querySelector(".progress");
    path.setAttribute("d", arc(48,48,radius,start,end));
    path.setAttribute("opacity", fraction ? 1 : 0);
  }
  const tip = svg.lastElementChild;
  if (node.theme === "green") {
    tip.setAttribute("transform", `translate(${x} ${y}) rotate(${end * 180 / Math.PI + 90})`);
  } else if (node.theme === "chem-light") {
    const color = mix("#67b8fa", "#f47a8e", Math.pow(fraction, 1.5));
    svg.querySelector("stop:last-child").setAttribute("stop-color", color);
    tip.setAttribute("fill", color);
    tip.setAttribute("d", `M${x} ${y-7}c-4.5 6 -4.5 11 0 11.5c4.5-.5 4.5-5.5 0-11.5Z`);
  } else {
    for (const dot of node.theme === "chem-dark" ? [tip, tip.previousElementSibling] : [tip]) {
      dot.setAttribute("cx", x);
      dot.setAttribute("cy", y);
    }
  }
}

export function updateDial(node, kind, progress, instant = false) {
  const state = dialState(kind, progress);
  node.hidden = !state;
  if (!state) {
    node.motion?.cancel();
    node.motion = null;
    node.minutes = null;
    return;
  }
  const theme = document.documentElement.dataset.theme || "green";
  const rebuild = node.theme !== theme || kind !== node.kind;
  if (!rebuild && !instant && state.text === node.minutes) return;
  node.motion?.cancel();
  node.theme = theme;
  node.kind = kind;
  node.progress = progress;
  node.minutes = state.text;
  const animate = !instant && !rebuild && node.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (rebuild) {
    node.innerHTML = buildDial(theme, state.fraction, "", 96);
    node.querySelector("svg").setAttribute("aria-hidden","true");
    const fullUnit = node.querySelector(".dial-num .dial-unit-full") || node.querySelector(".dial-num span");
    if (fullUnit) fullUnit.textContent = state.caption;
  }
  node.setAttribute("aria-label", state.text + " " + state.caption);
  const digits = node.querySelector("b");
  while (digits.childElementCount > state.text.length) digits.firstChild.remove();
  while (digits.childElementCount < state.text.length) digits.prepend(document.createElement("i"));
  Array.from(digits.children).forEach((digit, i) => {
    if (digit.textContent === state.text[i]) return;
    digit.textContent = state.text[i];
    if (animate) digit.animate([{transform:"translateY(-65%)", opacity:0}, {transform:"none", opacity:1}], {duration:240, easing});
  });
  if (!animate) return paintArc(node, state.fraction);
  const from = node.fraction;
  const motion = node.motion = node.animate([{},{}], {duration:320, easing});
  const tick = () => {
    if (motion !== node.motion || !node.isConnected) return;
    const t = motion.effect.getComputedTiming().progress;
    if (t === null || matchMedia("(prefers-reduced-motion: reduce)").matches) return paintArc(node, state.fraction);
    paintArc(node, from + (state.fraction - from) * t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
