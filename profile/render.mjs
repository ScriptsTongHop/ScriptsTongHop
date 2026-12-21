import { readFile, writeFile, mkdir, rm, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const config = JSON.parse(await readFile(path('config.json'), 'utf8'));
const fonts = { 400: await readFile(path('fonts/JetBrainsMono-Regular.ttf')), 700: await readFile(path('fonts/JetBrainsMono-Bold.ttf')) };

const THEMES = {
  light: { card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A', sq: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    face: ['#F7C6BF', '#F3A89F', '#F08A80', '#E94F4D', '#E1141A', '#BD0F15', '#9A0B10'] },
  dark: { card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B', sq: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    face: ['#5A0D12', '#7A0F15', '#9A1218', '#BD1319', '#E1141A', '#F0373C', '#FF5A5E'] },
};

/* ---------- data ---------- */
function rng(seed) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}
function sampleData() {
  const r = rng(7), today = new Date();
  const days = Array.from({ length: 365 }, (_, i) => {
    const date = new Date(today - (364 - i) * 864e5).toISOString().slice(0, 10);
    const count = (i > 280 && i < 299) || i > 358 || r() > 0.55 ? 1 + Math.floor(r() * 8) : 0;
    return { date, count, level: Math.min(4, Math.ceil(count / 2)) };
  });
  return { sample: true, commits: 320, prs: 24, issues: 7, stars: 41, repos: 18, followers: 12,
    total: days.reduce((s, d) => s + d.count, 0), days,
    languages: { TypeScript: 46, JavaScript: 27, Python: 15, CSS: 8, HTML: 4 } };
}
let data;
try { data = JSON.parse(await readFile(path('data/github.json'), 'utf8')); }
catch (e) { if (e.code !== 'ENOENT') throw e; data = sampleData(); }

/* ---------- drawing helpers ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rect = (x, y, w, h, fill, extra = '', r = Math.min(w, h) * 0.2) =>
  `<rect x="${+x.toFixed(2)}" y="${+y.toFixed(2)}" width="${+w.toFixed(2)}" height="${+h.toFixed(2)}" rx="${+r.toFixed(2)}" fill="${fill}" ${extra}/>`;
const anim = (cls, delay) => `class="${cls}" style="animation-delay:${delay.toFixed(2)}s"`;
const fit = (str, size, width) => Math.min(size, width / (Math.max(1, [...str].length) * 0.6));
function wrap(str, max, lines) {
  const out = [''];
  for (const word of String(str).split(/\s+/)) {
    const last = out.length - 1;
    if ((out[last] + ' ' + word).trim().length <= max || !out[last]) out[last] = (out[last] + ' ' + word).trim();
    else out.push(word);
  }
  if (out.length > lines) out[lines - 1] = out[lines - 1].slice(0, max - 1) + '…';
  return out.slice(0, lines);
}

const CSS = `
text{font-family:JBM,monospace}
.pop,.drop,.flip,.fade,.lit,.draw{transform-box:fill-box;transform-origin:center;animation-duration:12s;animation-iteration-count:infinite;animation-fill-mode:both}
.pop{animation-name:pop}.drop{animation-name:drop}.flip{animation-name:flip}.fade{animation-name:fade}.lit{animation-name:lit}
.draw{transform-origin:top;animation-name:draw}
@keyframes pop{0%{opacity:0;transform:scale(.2)}4%,88%{opacity:1;transform:scale(1)}92%,100%{opacity:0;transform:scale(.2)}}
@keyframes drop{0%{opacity:0;transform:translateY(-60px)}5%,88%{opacity:1;transform:none}92%,100%{opacity:0;transform:none}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}5%,88%{opacity:1;transform:none}92%,100%{opacity:0;transform:scaleX(0)}}
@keyframes fade{0%{opacity:0}4%,88%{opacity:1}92%,100%{opacity:0}}
@keyframes lit{0%,16%{opacity:0}20%,88%{opacity:1}92%,100%{opacity:0}}
@keyframes draw{0%{transform:scaleY(0)}22%,88%{transform:scaleY(1)}92%,100%{transform:scaleY(0)}}
.noise{opacity:0;animation:noise 12s infinite}
@keyframes noise{0%{opacity:0}4%,18%{opacity:1}30%,100%{opacity:0}}
.sweep{opacity:0;animation:sweep 12s infinite}
@keyframes sweep{0%,42%{opacity:0;transform:translateX(0)}44%{opacity:1}58%{opacity:1}60%,100%{opacity:0;transform:translateX(900px)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

// Each card is a function (theme, text) => body; text() records letters for font subsetting.
async function svg(w, h, theme, title, draw, sample = false) {
  const used = { 400: new Set(), 700: new Set() };
  const text = (x, y, str, { size = 22, fill = theme.text, weight = 400, anchor = 'start', extra = '' } = {}) => {
    for (const c of String(str)) used[weight].add(c);
    return `<text x="${x}" y="${y}" font-size="${+size.toFixed(1)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" ${extra}>${esc(str)}</text>`;
  };
  let body = draw(theme, text);
  if (sample) body += text(w - 24, 34, 'Sample data', { size: 16, fill: theme.muted, anchor: 'end' });
  let faces = '';
  for (const weight of [400, 700]) {
    if (!used[weight].size) continue;
    const font = await subsetFont(fonts[weight], [...used[weight]].join(''), { targetFormat: 'woff' });
    faces += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff;base64,${font.toString('base64')}) format('woff')}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}"><style>${faces}${CSS}</style>` +
    rect(1, 1, w - 2, h - 2, theme.card, `stroke="${theme.border}" stroke-width="2"`, 18) + body + '</svg>';
}

/* ---------- photo ---------- */
// Returns 1600 cells: null for background, otherwise brightness 0..1.
async function portrait() {
  try { return JSON.parse(await readFile(path('face.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const file = path(config.photo);
  try { await access(file); } catch {
    console.log(`No ${config.photo} in profile/: drawing a placeholder silhouette.`);
    return Array.from({ length: 1600 }, (_, i) => {
      const x = i % 40, y = Math.floor(i / 40);
      const head = ((x - 19.5) / 10) ** 2 + ((y - 17) / 12.5) ** 2 < 1;
      const body = y > 29 && ((x - 19.5) / 18) ** 2 + ((y - 43) / 13) ** 2 < 1;
      return head || body ? Math.max(0.05, 0.85 - (x + y) / 100) : null;
    });
  }
  const { data: px, info } = await sharp(file).rotate().flatten({ background: '#fff' }).toColourspace('srgb')
    .resize(400, 400, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const at = (x, y) => [0, 1, 2].map((k) => px[(y * W + x) * C + k]);
  const corners = [at(2, 2), at(W - 3, 2), at(2, Math.floor(H / 3)), at(W - 3, Math.floor(H / 3))];
  const bg = [0, 1, 2].map((k) => corners.map((c) => c[k]).sort((a, b) => a - b)[1]);
  const isSubject = (p) => Math.hypot(...p.map((v, k) => v - bg[k])) > 40;

  let box = config.photoCrop; // fractions of the image: { left, top, size } (size relative to width)
  if (box) box = { left: box.left * W, top: box.top * H, size: box.size * W };
  else {
    const rows = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => x).filter((x) => isSubject(at(x, y))));
    const top = Math.max(0, rows.findIndex((r) => r.length > W * 0.03));
    const headRows = rows.slice(top, top + Math.round(H * 0.25)).filter((r) => r.length);
    const widths = headRows.map((r) => r.at(-1) - r[0]).sort((a, b) => a - b);
    const size = Math.min(W, H, (widths[Math.floor(widths.length / 2)] || W * 0.6) * 1.45);
    const centre = headRows.reduce((s, r) => s + (r[0] + r.at(-1)) / 2, 0) / (headRows.length || 1) || W / 2;
    box = { left: centre - size / 2, top: top - size * 0.08, size };
  }
  const size = Math.round(Math.max(40, Math.min(box.size, W, H)));
  const left = Math.round(Math.max(0, Math.min(box.left, W - size)));
  const top = Math.round(Math.max(0, Math.min(box.top, H - size)));
  const small = await sharp(px, { raw: { width: W, height: H, channels: C } })
    .extract({ left, top, width: size, height: size }).resize(40, 40).raw().toBuffer();
  const cells = Array.from({ length: 1600 }, (_, i) => {
    const p = [0, 1, 2].map((k) => small[i * C + k]);
    return isSubject(p) ? (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255 : null;
  });
  const values = cells.filter((v) => v !== null);
  const lo = Math.min(...values), hi = Math.max(...values);
  return cells.map((v) => (v === null ? null : (v - lo) / (hi - lo || 1)));
}
const face = await portrait();

/* ---------- cards ---------- */
const GLYPHS = Object.fromEntries(('A:01110,10001,10001,11111,10001,10001,10001 B:11110,10001,11110,10001,10001,10001,11110 C:01110,10001,10000,10000,10000,10001,01110 ' +
  'D:11110,10001,10001,10001,10001,10001,11110 E:11111,10000,10000,11110,10000,10000,11111 F:11111,10000,10000,11110,10000,10000,10000 G:01110,10001,10000,10111,10001,10001,01110 ' +
  'H:10001,10001,10001,11111,10001,10001,10001 I:11111,00100,00100,00100,00100,00100,11111 J:00111,00010,00010,00010,00010,10010,01100 K:10001,10010,10100,11000,10100,10010,10001 ' +
  'L:10000,10000,10000,10000,10000,10000,11111 M:10001,11011,10101,10101,10001,10001,10001 N:10001,11001,10101,10011,10001,10001,10001 O:01110,10001,10001,10001,10001,10001,01110 ' +
  'P:11110,10001,10001,11110,10000,10000,10000 Q:01110,10001,10001,10001,10101,10010,01101 R:11110,10001,10001,11110,10100,10010,10001 S:01111,10000,10000,01110,00001,00001,11110 ' +
  'T:11111,00100,00100,00100,00100,00100,00100 U:10001,10001,10001,10001,10001,10001,01110 V:10001,10001,10001,10001,10001,01010,00100 W:10001,10001,10001,10101,10101,11011,10001 ' +
  'X:10001,10001,01010,00100,01010,10001,10001 Y:10001,10001,01010,00100,00100,00100,00100 Z:11111,00001,00010,00100,01000,10000,11111 0:01110,10011,10101,10101,10101,11001,01110 ' +
  '1:00100,01100,00100,00100,00100,00100,01110 2:01110,10001,00001,00010,00100,01000,11111 3:11110,00001,00001,01110,00001,00001,11110 4:00010,00110,01010,10010,11111,00010,00010 ' +
  '5:11111,10000,11110,00001,00001,10001,01110 6:01110,10000,11110,10001,10001,10001,01110 7:11111,00001,00010,00100,01000,01000,01000 8:01110,10001,01110,10001,10001,10001,01110 ' +
  '9:01110,10001,10001,01111,00001,00001,01110 -:00000,00000,00000,11111,00000,00000,00000 .:00000,00000,00000,00000,00000,01100,01100')
  .split(' ').map((g) => [g[0], g.slice(2).split(',')]));
GLYPHS[' '] = Array(7).fill('000');

const header = (t, text) => {
  let out = '';
  face.forEach((v, i) => {
    const x = 40 + (i % 40) * 9, y = 30 + Math.floor(i / 40) * 9;
    out += rect(x, y, 7.6, 7.6, t.sq[0]);
    if (v === null) return;
    const shade = Math.round((t === THEMES.dark ? v : 1 - v) * 6);
    out += rect(x, y, 7.6, 7.6, t.face[shade], anim('pop', ((i % 40) + Math.floor(i / 40)) * 0.025));
  });
  const name = [...config.name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'D').toUpperCase()].filter((c) => GLYPHS[c]).slice(0, 8);
  const on = new Set();
  let col = 0;
  for (const c of name) {
    GLYPHS[c].forEach((row, y) => [...row].forEach((bit, x) => bit === '1' && on.add(`${col + x},${y}`)));
    col += GLYPHS[c][0].length + 1;
  }
  const cols = Math.max(col + 1, 36), rows = 11, cell = 790 / cols, gx = 450, gy = 185 - (rows * cell) / 2 - 45;
  const offset = Math.floor((cols - col + 1) / 2), r = rng(11);
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
    const px = gx + x * cell, py = gy + y * cell, s = cell * 0.82;
    out += rect(px, py, s, s, t.sq[0]);
    const noise = r();
    if (noise > 0.55) out += rect(px, py, s, s, t.sq[1 + Math.floor((noise - 0.55) * 8.8)], 'class="noise"');
    if (on.has(`${x - offset},${y - 2}`)) out += rect(px, py, s, s, t === THEMES.dark ? t.sq[3] : t.sq[4], anim('lit', x * 0.04));
  }
  out += `<defs><linearGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  out += rect(gx - 100, gy, 100, rows * cell, 'url(#g)', 'class="sweep"');
  out += text(845, 325, config.role, { size: fit(config.role, 30, 780), weight: 700, anchor: 'middle' });
  out += text(845, 368, `⌖ ${config.location}`, { size: 24, fill: t.muted, anchor: 'middle' });
  return out;
};

const heading = (text, str) => text(30, 50, `$ ${str}`, { size: 28, weight: 700 });

const about = (t, text) => {
  let out = heading(text, 'git log --graph');
  const items = config.about;
  out += rect(44, 100, 4, (items.length - 1) * 58, t.sq[2], 'class="draw"', 2);
  items.forEach((c, i) => {
    const y = 100 + i * 58, d = 0.3 + i * 0.55;
    const hash = createHash('sha1').update(c.message).digest('hex').slice(0, 7);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    const x = 195 + head.length * 13.2;
    out += rect(36, y - 10, 20, 20, t.sq[i ? 3 : 4], anim('pop', d));
    out += `<g ${anim('fade', d)}>` + text(78, y + 8, hash, { fill: t.sq[3], weight: 700 }) +
      (head ? text(195, y + 8, head, { fill: t.sq[3], weight: 700 }) : '') +
      text(x, y + 8, c.message, { size: fit(c.message, 22, 1080 - x) }) +
      text(1250, y + 8, c.date, { size: 20, fill: t.muted, anchor: 'end' }) + '</g>';
  });
  return out;
};

const allIcons = Object.values(simpleIcons).filter((i) => i && i.path);
const norm = (s) => s.toLowerCase().replace(/\.js$/, 'dotjs').replace(/[^a-z0-9]/g, '');
const ALIASES = { java: 'openjdk', email: null, linkedin: null };
const LINE = {
  linkedin: 'M4 3h16a1 1 0 011 1v16a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1zM7 10v7M7 7v.1M11 17v-7M11 13a3 3 0 016 0v4',
  email: 'M3 5h18v14H3zM3 6l9 7 9-7',
  code: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
};
function icon(name, x, y, size, color) {
  const key = norm(name);
  const found = ALIASES[key] === null ? null : allIcons.find((i) => i.slug === (ALIASES[key] ?? key) || norm(i.title) === key);
  const paint = found ? `fill="${color}"` : `fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  return `<path transform="translate(${x} ${y}) scale(${size / 24})" ${paint} d="${found ? found.path : LINE[key] ?? LINE.code}"/>`;
}

const tools = config.stack.slice(0, 16);
const stack = (t, text) => heading(text, 'ls stack/') + tools.map((name, i) => {
  const x = 28 + (i % 8) * 154, y = 76 + Math.floor(i / 8) * 154;
  return `<g ${anim('flip', 0.2 + i * 0.14)}>` + rect(x, y, 142, 142, t.sq[0], '', 14) + icon(name, x + 43, y + 24, 56, t.text) +
    text(x + 71, y + 118, name, { size: fit(name, 20, 130), anchor: 'middle' }) + '</g>';
}).join('');

const stats = (t, text) => {
  const items = [['commits*', data.commits], ['PRs', data.prs], ['issues', data.issues], ['stars', data.stars], ['repos', data.repos]];
  const max = Math.max(1, ...items.map(([, v]) => v));
  let out = heading(text, 'git stats');
  items.forEach(([label, v], i) => {
    const x = 40 + i * 114, levels = v ? Math.max(1, Math.round((Math.log1p(v) / Math.log1p(max)) * 10)) : 0;
    for (let l = 0; l < levels; l++) for (let c = 0; c < 3; c++)
      out += rect(x + c * 28, 296 - l * 19, 24, 16, t.sq[1 + Math.min(3, Math.floor(l / 2.5))], anim('drop', i * 0.3 + l * 0.1));
    out += text(x + 40, 300 - levels * 19, v.toLocaleString('en-US'), { size: 26, weight: 700, anchor: 'middle', extra: anim('fade', i * 0.3 + 1) });
    out += text(x + 40, 342, label, { size: 20, fill: t.muted, anchor: 'middle' });
  });
  return out + text(30, 376, `*commits: past year · followers: ${data.followers}`, { size: 16, fill: t.muted });
};

const languages = (t, text) => {
  const sorted = Object.entries(data.languages).sort((a, b) => b[1] - a[1]);
  const total = sorted.reduce((s, [, v]) => s + v, 0);
  let out = heading(text, 'cloc --languages');
  if (!total) return out + text(315, 210, 'No public code yet', { anchor: 'middle', fill: t.muted });
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((s, [, v]) => s + v, 0);
  if (rest) top.push(['Other', rest]);
  const parts = top.map(([name, v]) => ({ name, exact: (v / total) * 100, n: Math.floor((v / total) * 100) }));
  let left = 100 - parts.reduce((s, p) => s + p.n, 0);
  [...parts].sort((a, b) => (b.exact % 1) - (a.exact % 1)).forEach((p) => left-- > 0 && p.n++);
  const colours = [t.sq[4], t.sq[3], t.sq[2], t.sq[1], t.muted, t.border];
  parts.flatMap((p, i) => Array(p.n).fill(colours[i])).forEach((fill, i) => {
    out += rect(30 + (i % 10) * 28, 80 + Math.floor(i / 10) * 28, 24, 24, fill, anim('pop', i * 0.025));
  });
  parts.forEach((p, i) => {
    const y = 104 + i * 46;
    out += rect(338, y - 16, 18, 18, colours[i]) + text(368, y, p.name.length > 13 ? p.name.slice(0, 12) + '…' : p.name, { size: 21 }) +
      text(602, y, `${p.n}%`, { size: 21, fill: t.muted, anchor: 'end' });
  });
  return out;
};

const day = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
function streaks(days) {
  let longest = [], run = [];
  for (const d of days) {
    run = d.count ? [...run, d] : [];
    if (run.length > longest.length) longest = run;
  }
  let end = days.length - 1;
  if (end >= 0 && !days[end].count) end--; // today may simply not have started yet
  const current = [];
  while (end >= 0 && days[end].count) current.unshift(days[end--]);
  return { longest, current };
}

const streak = (t, text) => {
  const { longest, current } = streaks(data.days);
  const best = new Map(longest.map((d, i) => [d.date, i]));
  const first = new Date(data.days[0].date + 'T00:00:00Z').getUTCDay();
  let out = heading(text, 'git log --since="1 year ago"'), month = -1, lastX = -99;
  data.days.forEach((d, i) => {
    const week = Math.floor((i + first) / 7), dow = (i + first) % 7;
    const x = 30 + week * 16.5, y = 120 + dow * 16.5, m = +d.date.slice(5, 7) - 1;
    if (m !== month && dow <= 1) {
      month = m;
      if (x - lastX > 45 && x < 880) { out += text(x, 104, 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m], { size: 15, fill: t.muted }); lastX = x; }
    }
    out += rect(x, y, 13.5, 13.5, t.sq[d.level], anim('pop', week * 0.035));
    if (best.has(d.date)) out += rect(x, y, 13.5, 13.5, t.sq[4], `stroke="${t.text}" stroke-width="1.5" ` + anim('lit', best.get(d.date) * Math.min(0.15, 3 / longest.length)));
  });
  out += text(30, 270, 'outlined squares = longest streak', { size: 15, fill: t.muted });
  const range = (r) => (r.length ? `${day(r[0].date)} – ${day(r.at(-1).date)}` : 'no streak yet');
  [['total contributions', data.total.toLocaleString('en-US'), range(data.days)],
    ['current streak', `${current.length} days`, range(current)],
    ['longest streak', `${longest.length} days`, range(longest)]].forEach(([label, value, dates], i) => {
    const y = 80 + i * 74;
    out += text(950, y, label, { size: 16, fill: t.muted }) + text(950, y + 30, value, { size: 30, weight: 700, fill: t.sq[3] }) +
      text(950, y + 50, dates, { size: 15, fill: t.muted });
  });
  return out;
};

const projectsHead = (t, text) => heading(text, 'ls projects/') +
  Array.from({ length: 22 }, (_, i) => rect(830 + i * 19, 32, 15, 15, t.sq[1 + (i % 4)], anim('pop', i * 0.08))).join('');

const LANG = { Luau: '#00A2FF', Lua: '#000080', TypeScript: '#3178C6', JavaScript: '#F1E05A', Python: '#3572A5', HTML: '#E34C26', CSS: '#663399', Java: '#B07219', Go: '#00ADD8', Rust: '#DEA584', 'C++': '#F34B7D', 'C#': '#178600', PHP: '#4F5D95', Dart: '#00B4AB', Swift: '#F05138', Kotlin: '#A97BFF' };
const project = (p) => (t, text) => {
  let out = rect(30, 33, 18, 18, t.sq[3], anim('pop', 0.1)) + text(60, 50, p.name, { size: fit(p.name, 28, 540), weight: 700 });
  wrap(p.description, 48, 3).forEach((line, i) => (out += text(30, 100 + i * 30, line, { size: 20, fill: t.muted, extra: anim('fade', 0.4 + i * 0.2) })));
  let x = 30;
  p.tags.slice(0, 3).forEach((tag, i) => {
    const size = fit(tag, 18, 150), w = [...tag].length * size * 0.6 + 24;
    out += `<g ${anim('pop', 1 + i * 0.2)}>` + rect(x, 200, w, 34, t.sq[0], '', 7) + text(x + 12, 223, tag, { size }) + '</g>';
    x += w + 12;
  });
  return out + rect(30, 260, 16, 16, LANG[p.language] ?? t.muted, anim('pop', 1.7)) + text(56, 274, p.language, { size: 20 });
};

const button = (link) => (t, text) => {
  const size = fit(link.label, 28, 190), width = 34 + 14 + [...link.label].length * size * 0.6, x = (300 - width) / 2;
  return `<g ${anim('pop', 0.2)}>` + icon(link.label, x, 33, 34, t.sq[3]) + text(x + 48, 60, link.label, { size, weight: 700 }) + '</g>';
};

const footer = (t, text) => heading(text, 'git push origin main') +
  Array.from({ length: 60 }, (_, i) => rect(30 + i * 20.4, 74, 16, 30, t.sq[0]) + rect(30 + i * 20.4, 74, 16, 30, t.sq[1 + Math.floor(i / 15)], anim('pop', i * 0.06))).join('') +
  text(30, 140, 'Everything up-to-date', { size: 24, fill: t.muted, extra: anim('fade', 4) });

/* ---------- output ---------- */
const cards = [
  ['header', 1280, 420, `${config.name}: ${config.role}, ${config.location}`, header],
  ['about', 1280, 130 + config.about.length * 58, 'About: ' + config.about.map((a) => `${a.message} (${a.date})`).join('; '), about],
  ['stack', 1280, 76 + Math.ceil(tools.length / 8) * 154 + 16, 'Stack: ' + tools.join(', '), stack],
  ['stats', 630, 390, `GitHub stats: ${data.commits} commits in the past year, ${data.prs} pull requests, ${data.issues} issues, ${data.stars} stars, ${data.repos} repositories`, stats, data.sample],
  ['languages', 630, 390, 'Most used languages', languages, data.sample],
  ['streak', 1280, 300, `${data.total} contributions in the past year`, streak, data.sample],
  ['projects', 1280, 80, 'Projects', projectsHead],
  ...config.projects.slice(0, 4).map((p, i) => [`project-${i + 1}`, 630, 300, `${p.name}: ${p.description}`, project(p)]),
  ...config.links.slice(0, 4).map((l, i) => [`link-${i + 1}`, 300, 100, l.label, button(l)]),
  ['footer', 1280, 165, 'git push origin main: Everything up-to-date', footer],
];

await rm(path('cards/'), { recursive: true, force: true });
await mkdir(path('cards/'), { recursive: true });
const alts = {};
for (const [name, w, h, title, draw, sample] of cards) {
  alts[name] = title + (sample ? ' (sample data)' : '');
  for (const [mode, theme] of Object.entries(THEMES)) {
    const out = await svg(w, h, theme, alts[name], draw, sample);
    await sharp(Buffer.from(out)).metadata(); // throws if the SVG cannot be parsed
    await writeFile(path(`cards/${name}-${mode}.svg`), out);
  }
}

const picture = (name, width) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alts[name])}"></picture>`;
const row = (...items) => `<p align="center">\n${items.join('\n')}\n</p>\n`;
const linked = (url, html) => `<a href="${esc(url)}">${html}</a>`;
const projects = config.projects.slice(0, 4).map((p, i) => linked(p.link, picture(`project-${i + 1}`, '49%')));
await writeFile(path('../README.md'), [
  row(picture('header', '100%')), row(picture('about', '100%')), row(picture('stack', '100%')),
  row(picture('stats', '49%'), picture('languages', '49%')), row(picture('streak', '100%')), row(picture('projects', '100%')),
  row(...projects.slice(0, 2)), row(...projects.slice(2)),
  row(...config.links.slice(0, 4).map((l, i) => linked(l.url, picture(`link-${i + 1}`, '23%')))),
  row(picture('footer', '100%')),
].join('\n'));
console.log(`Rendered ${cards.length * 2} cards and README.md.`);
