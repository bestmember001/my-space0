'use strict';
/* Моя бесконечная доска.
   Доска одна и та же на любой глубине. Карточка внутри себя такая же бесконечная доска, S говорит, на какой мы сейчас.
   Хранение: items/<id> это карточка, заметка, фото, файл, надпись, группа или рисунок: место, размер, цвет, название. p это карточка, внутри которой предмет лежит,
             без p он на основной доске. r это оформленные строки надписи: {t вид, x куски текста, c цвет, d сделано}.
             bodies/<id> остались от прошлых версий: там текст карточки одним листом. Он раскладывается по её доске при первом входе и не стирается.
   Доступ ко всему только у владельца.
   Координаты лежат числами двойной точности и рисуются относительно камеры, поэтому края у доски нет. */
(() => {
const doc = document, $ = s => doc.querySelector(s);
const board = $('#board'), grid = $('#grid'), inkC = $('#ink'), world = $('#world'), frames = $('#frames'), tabs = $('#tabs');
const selBox = $('#sel'), lasso = $('#lasso'), ctx = $('#ctx'), renameIn = $('#rename'), pop = $('#pop');
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, now = () => Date.now(), wait = ms => new Promise(r => setTimeout(r, ms));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), clone = v => JSON.parse(JSON.stringify(v));
const still = matchMedia('(prefers-reduced-motion:reduce)');
/* Одна и та же доска живёт внутри Claude и на своём сайте. site есть только на сайте: там хранилище Google Диск, см. cloud.js */
const site = window.claude?.site || null, vault = site?.vault || null;  /* vault: замок секретных карточек, см. 11-secret.js */
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('doska-' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('doska-' + k) : localStorage.setItem('doska-' + k, JSON.stringify(v)); } catch {} }
};
const icon = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c;

/* ---------- Цвета ---------- */
const PAL = {
  cobalt: { n: 'Кобальт', bg: '#2f57e6', on: '#fff' },
  tomato: { n: 'Томат', bg: '#ee4f3b', on: '#fff' },
  sun: { n: 'Солнце', bg: '#ffc63d', on: '#2c1c04' },
  grass: { n: 'Трава', bg: '#2c9f68', on: '#fff' },
  rose: { n: 'Роза', bg: '#f79dbd', on: '#3c0d23' },
  sky: { n: 'Небо', bg: '#83ccf5', on: '#052840' },
  plum: { n: 'Слива', bg: '#74459f', on: '#fff' },
  slate: { n: 'Графит', bg: '#474e69', on: '#fff' }
};
const HUES = Object.keys(PAL);
/* Цвет надписи: на белой бумаге и на ночной */
const INKS = { cobalt: ['#2342c4', '#9dbcff'], tomato: ['#c9342a', '#ffb7a2'], sun: ['#b86408', '#ffd873'], grass: ['#147a55', '#aae5bd'], rose: ['#c93a6e', '#ffc4d8'], sky: ['#1f6fb0', '#a9dcfa'], plum: ['#65358f', '#d3b7ee'], slate: ['#1a1e3a', '#f1f3ff'] };

/* ---------- Любой цвет ---------- */
/* Цвет хранится словом из PAL или записью вида #2f57e6. Оттенки считаются в OKLCH: L светлота, C сочность, H тон. Там одинаковые шаги и на глаз одинаковые */
const isHex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c), isHue = c => Object.hasOwn(PAL, c) || isHex(c);
const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, gam = v => v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055;
const rgb = h => [1, 3, 5].map(i => lin(parseInt(h.slice(i, i + 2), 16))), lum = h => { const [r, g, b] = rgb(h); return .2126 * r + .7152 * g + .0722 * b; }, contrast = (a, b) => { const x = lum(a) + .05, y = lum(b) + .05; return x > y ? x / y : y / x; };
const clear = (h, a) => `rgba(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(',')},${a})`;  /* тот же цвет, но просвечивает */
function toLch(h) {
  const [r, g, b] = rgb(h), l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b), A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return { L: .2104542553 * l + .793617785 * m - .0040720468 * s, C: Math.hypot(A, B), H: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
}
/* Если такого сочного цвета экран не умеет, берём чуть спокойнее */
function ofLch(L, C, H) {
  L = clamp(L, 0, 1); const u = Math.cos(H * Math.PI / 180), v = Math.sin(H * Math.PI / 180);
  for (;; C -= .003) {
    const A = Math.max(0, C) * u, B = Math.max(0, C) * v, l = (L + .3963377774 * A + .2158037573 * B) ** 3, m = (L - .1055613458 * A - .0638541728 * B) ** 3, s = (L - .0894841775 * A - 1.291485548 * B) ** 3, o = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
    if (C <= 0 || o.every(x => x > -.001 && x < 1.001)) return '#' + o.map(x => Math.round(gam(clamp(x, 0, 1)) * 255).toString(16).padStart(2, '0')).join('');
  }
}
/* На тёмном буквы белые, на светлом тёмные. ground: на фоне такого цвета доска становится ночной */
const ground = bg => contrast('#ffffff', bg) >= 4, kept1 = new Map(), memo1 = (k, f) => { let v = kept1.get(k); if (v === undefined) { if (kept1.size > 3000) kept1.clear(); kept1.set(k, v = f()); } return v; };
/* Тот же цвет, но настолько светлее или темнее, чтобы его было видно на каждом из фонов */
const legible = (c, on, min, up = ground([].concat(on)[0])) => memo1(c + on + min + up, () => { const l = [].concat(on), ok = x => l.every(b => contrast(x, b) >= min); if (ok(c)) return c; let { L, C, H } = toLch(c), x = c; while (up ? L < .995 : L > .02) { L += up ? .015 : -.015; x = ofLch(L, C, H); if (ok(x)) return x; } return up ? '#ffffff' : '#000000'; });
/* Карточка любого цвета: bg сам цвет, on буквы на нём */
const pal = c => PAL[c] || memo1('pal' + c, () => { const { C, H } = toLch(c); return { n: 'Свой цвет', bg: c, on: contrast('#ffffff', c) >= 3.2 ? '#fff' : legible(ofLch(.24, Math.min(.07, C * .5), H), c, 7, false) }; });
/* Надпись: цвет на белой бумаге и на ночной. Цвет, который подобрал сам владелец, почти не меняется: только если совсем не виден */
const clean = c => INKS[c] ? 4.5 : 2.5, inkPair = c => INKS[c] || memo1('ink' + c, () => [legible(c, '#ffffff', 2.5), legible(c, '#14214f', 2.5)]);
/* tx: как она выглядит сейчас. Строки заметки лежат на её листе (sheet), надписи прямо на фоне доски */
const tx = (c, sheet) => skin ? legible(inkPair(c)[skin.dark ? 1 : 0], sheet ? skin.vars['--card'] : skin.bg, clean(c), skin.dark) : `light-dark(${inkPair(c)})`, txNow = c => skin ? tx(c) : inkPair(c)[ink.dark ? 1 : 0];

/* ---------- Цвет фона ---------- */
/* У основной доски он лежит в записи space/main, у доски внутри карточки в самой карточке (bg). Если своего нет, фон такой же, как снаружи. Нет нигде: обычная бумага, светлая или ночная, как на устройстве */
/* worn: во что страница одета сейчас. При загрузке это цвет, который поставила early.js, доска его ещё не знает */
const wall = { bg: null, u: 0 }; let skin = null, worn = doc.documentElement.style.cssText ? '?' : null;
const bgOf = id => { for (let n = 0, i = id && items.get(id); i && n < 99; n++) { if (i.bg) return i.bg; i = i.p && items.get(i.p); } return wall.bg; };
/* Под один цвет подбирается всё остальное: листы, буквы, клетка, кнопки. На ярком фоне листы темнее его, на тёмном чуть светлее, на светлом белые */
function mkSkin(bg) {
  const { L, C, H } = toLch(bg), dark = ground(bg), h = C < .012 ? 270 : H, v = {};
  if (dark) {
    const hot = L > .4, sl = hot ? L - .17 : L + .035, c = k => Math.min(C * k, .2), sheet = ofLch(sl, c(hot ? .85 : 1.05), h), card = ofLch(hot ? L - .13 : L + .085, c(hot ? .9 : 1.15), h), well = ofLch(sl + .07, c(1.05), h), all = [bg, sheet, card, well], white = legible(ofLch(.975, c(.1), h), bg, 4.5, true);
    Object.assign(v, { ink: white, soft: legible(ofLch(.84, Math.min(.05, c(.45)), h), all, 4.5, true), card, sheet, well, edge: 'rgba(255,255,255,.17)', grid: `rgba(255,255,255,${hot ? .2 : .13})`, pen: legible(ofLch(.84, C < .012 ? .07 : .09, h), all, 4.5, true), margin: legible('#ff7a8b', [bg, sheet, card], 4.2, true), bar: white, 'bar-ink': ofLch(.27, Math.min(.1, c(1) + .01), h), 'bar-on': ofLch(.89, Math.min(.05, c(.4)), h), shade: 'rgba(0,0,0,.5)' });
  } else {
    const ink = ofLch(.235, Math.min(.055, .008 + C * .35), h), well = ofLch(.955, Math.min(.022, .004 + C * .2), h), all = [bg, '#ffffff', well];
    Object.assign(v, { ink, soft: legible(ofLch(.48, Math.min(.05, .012 + C * .3), h), all, 4.6, false), card: '#ffffff', sheet: '#ffffff', well, edge: clear(ink, .16), grid: L > .97 && C < .012 ? 'rgba(66,98,214,.27)' : clear(ofLch(L - .32, Math.min(.16, .03 + C), h), .3), pen: legible('#2a42d6', all, 4.5, false), margin: legible('#e8475d', [bg, '#ffffff'], 4.2, false), bar: ink, 'bar-ink': '#ffffff', 'bar-on': ofLch(.4, Math.min(.07, .01 + C * .4), h), shade: clear(ink, .3) });
  }
  return { bg, dark, vars: { 'color-scheme': dark ? 'dark' : 'light', '--paper': bg, ...Object.fromEntries(Object.entries(v).map(([k, x]) => ['--' + k, x])) } };
}
const skins = new Map(), skinOf = bg => { let s = skins.get(bg); if (!s) { if (skins.size > 400) skins.clear(); skins.set(bg, s = mkSkin(bg)); } return s; };
/* Одеть страницу в цвет открытой доски. Пока водят по палитре, сюда приходит пробный цвет */
function dress(bg = bgOf(S)) {
  bg ||= null; if (worn === bg) return; worn = bg; skin = bg ? skinOf(bg) : null; doc.documentElement.style.cssText = cssOf(bg);
  readInk(); retint(); for (const m of doc.querySelectorAll('meta[name=theme-color]')) { m.dataset.own ||= m.content; m.content = bg || m.dataset.own; } touch();
}
/* Цвет букв подстраивается под то, на чём они лежат */
function tintText(n, it) { const sheet = it.k === 'memo' && !it.fr; if (it.k === 'text') n.style.setProperty('--tx', tx(it.c)); for (const b of n.querySelectorAll('[data-c]')) b.style.color = tx(b.dataset.c, sheet); }
function retint() { for (const [id, n] of nodes) { const it = items.get(id); if (words(it)) { tintText(n, it); if (it.fr) tintFrame(n, it); } else if (it) n.classList.toggle('same', lostIn(it)); } for (const n of gnodes.values()) n.sig = ''; if (pen.on) paintPens(); }
/* Карточка или группа почти такого же цвета, как фон: её край обводится заметнее */
const paperNow = () => skin?.bg || (ink.dark ? '#14214f' : '#ffffff');
const lostIn = it => !!(isGroup(it) || (isCard(it) && it.v >= 0 && !it.ci)) && memo1('same' + it.c + paperNow(), () => { const [a, b] = [pal(it.c).bg, paperNow()].map(toLch), x = c => c.C * Math.cos(c.H * Math.PI / 180), y = c => c.C * Math.sin(c.H * Math.PI / 180); return Math.hypot(a.L - b.L, x(a) - x(b), y(a) - y(b)) < .085; });
/* Страница запоминает, в чём была, чтобы в следующий раз не мигать прежним цветом: см. early.js */
const cssOf = bg => bg ? Object.entries(skinOf(bg).vars).map(([k, v]) => `${k}:${v}`).join(';') : '';
let skinKept = null; const keepSkin = () => { const k = wall.bg + '|' + bgOf(S); if (k === skinKept) return; skinKept = k; store.set('skin', cssOf(wall.bg) || null); try { sessionStorage.setItem('doska-skin', JSON.stringify(cssOf(bgOf(S)))); } catch {} };
function saveWall(bg) { wall.bg = bg; wall.u = now(); write('space/main', { bg, u: wall.u }); }
/* Новый цвет открытой доски. Отменяется, как любое действие */
function setBg(bg) {
  if (S) { const it = items.get(S), b = keep([S]); if (it.bg === bg) { dress(); return; } it.bg = bg; commit(b, S); }
  else { if (wall.bg === bg) { dress(); return; } dropUndoToast(); hist.push(Object.assign([{ id: '~', b: { bg: wall.bg }, a: { bg } }], { sp: null })); for (let i = future.length; i--;) if (future[i].sp === null) future.splice(i, 1); saveWall(bg); }
  syncDock(); dress(); keepSkin();
}
/* ---------- Состояние ---------- */
const CW = 260, CH = 290, TINY = 34, HUGE = 3e4, TEXT = 30, DOC = .6, ZMIN = 1e-15, ZMAX = 1e12;
const KEYS = ['k', 'x', 'y', 'w', 'h', 's', 'z', 't', 'c', 'v', 'g', 'pv', 'n', 'a', 'ci', 'd', 'aw', 'b', 'r', 'p', 'f', 'mv', 'nm', 'l', 'lw', 'hl', 'o', 'tt', 'q', 'bg', 'fr', 'ah'];
const items = new Map(), nodes = new Map(), gnodes = new Map(), sel = new Set(), bodies = new Map(), late = new Map();
const cam = { x: 0, y: 0, z: 1 }, O = { x: 0, y: 0 };
let S = null;  /* на какой мы доске: null основная, иначе id карточки, внутри которой мы находимся */
let R = 1, W = 0, H = 0, dpr = 1, topZ = 1, counts = new Map(), ready = false, locked = false;
let db = null, assets = null, saver = null, ink = {}, pickMode = false;
const num = (v, d) => Number.isFinite(v) ? v : d;
/* Виды предметов: note карточка, memo заметка, text надпись, ink рисунок, group группа, photo снимок, file документ или видео.
   В хранилище заметка лежит как надпись с пометкой m: если её откроет старая версия страницы, текст не пострадает */
const KINDS = ['note', 'memo', 'text', 'ink', 'group', 'photo', 'file'], LEAST = { group: 1e-15, text: 4, ink: .5, memo: 60 };
const norm = (d, id) => { const k = d.k === 'text' && d.m ? 'memo' : KINDS.includes(d.k) ? d.k : 'note', word = k === 'text' || k === 'memo', fr = k === 'memo' && !!d.fr, least = fr ? 30 : LEAST[k] || 20; return {
  id, k, x: num(d.x, 0), y: num(d.y, 0),
  w: clamp(num(d.w, CW), least, 1e18), h: clamp(num(d.h, CH), least, 1e18), s: clamp(num(d.s, 1), 1e-15, 1e15), z: num(d.z, 0), t: String(d.t ?? ''),
  c: isHue(d.c) ? d.c : 'cobalt', bg: ['note', 'photo', 'file'].includes(k) && isHex(d.bg) ? d.bg : null, /* bg: цвет фона доски внутри карточки */ v: Number.isInteger(d.v) ? d.v : 0, g: d.g || null, pv: Array.isArray(d.pv) ? d.pv : [], n: Array.isArray(d.n) ? d.n : null,
  a: d.a && d.a.id ? d.a : null, ci: typeof d.ci === 'string' ? d.ci : null, u: num(d.u, 0), d: num(d.d, 0),
  q: k === 'note' && d.q ? 1 : null,  /* секретная карточка */
  aw: k === 'text' ? (d.aw === 0 ? 0 : 1) : null, b: k === 'text' ? (d.b === 0 ? 0 : 1) : null,  /* надпись: ширина по тексту или заданная, жирная или обычная */
  r: word && Array.isArray(d.r) && d.r.length ? d.r : null, p: d.p ? String(d.p) : null, f: d.p && d.f ? String(d.f) : null, mv: d.mv ? 1 : null,
  nm: k === 'memo' ? String(d.nm ?? '') : null,  /* заметка: название. Размер у неё тот, который ей дали, лишний текст листается внутри */
  fr: fr ? 1 : null, ah: fr && d.ah ? 1 : null,  /* текст в рамке: та же заметка, только вместо листа рамка. ah: высота пока растёт сама, см. 05d-frame.js */
  l: k === 'ink' ? (Array.isArray(d.l) ? d.l.filter(p => Array.isArray(p) && p.length > 1) : []) : null, lw: k === 'ink' ? clamp(num(d.lw, 4), .1, 1e3) : null, hl: k === 'ink' && d.hl ? 1 : null, o: k === 'ink' && d.o ? String(d.o) : null, tt: k === 'ink' && d.tt != null ? (d.tt ? 1 : 0) : null  /* рисунок: линии, толщина, маркер, к чему прикреплён, сделан ли по тексту заметки: такой листается вместе с текстом */
}; };
const pack = it => { const o = {}; for (const k of [...KEYS, 'u']) { const v = it[k]; if (v == null || (k === 'd' && !v) || (Array.isArray(v) && !v.length)) continue; o[k] = v; } if (it.k === 'memo') { o.k = 'text'; o.m = 1; } return clone(o); };
/* unit: во сколько раз предмет крупнее своего обычного размера */
const unit = i => i.k === 'text' && !i.b ? i.s / DOC : i.s;
const words = i => i?.k === 'text' || i?.k === 'memo', glyph = i => (i.k === 'memo' ? 17 : TEXT) * i.s;  /* glyph: высота букв */
const iw = i => i.w * i.s, ih = i => i.h * i.s, isGroup = i => i?.k === 'group', alive = id => { const i = items.get(id); return !!i && !i.d; };
/* isCard: карточка одного сплошного цвета с названием посередине. Что внутри, на ней не видно. v меньше нуля: без цвета, как бумага. Файл без картинки выглядит так же */
const isCard = i => i?.k === 'note' || (i?.k === 'file' && !i._src && !i.a?.p);
const roomy = i => ['note', 'photo', 'file'].includes(i?.k);  /* внутри такого предмета есть своя доска */
/* here: предмет лежит на той доске, которая сейчас открыта. reach: до него можно дойти, ни одна карточка по пути не удалена */
const here = i => !i.d && i.p === S && !i.f, samePlace = (a, b) => a?.p === b?.p;
const reach = i => { for (let n = 0; i && n < 99; n++) { if (i.d) return false; if (!i.p) return true; i = items.get(i.p); } return false; };
const members = g => [...items.values()].filter(i => i.g === g && !i.d);
/* Вместе с группой едет всё, что в ней, а вместе с предметом рисунки, сделанные на нём */
const expand = ids => { const r = new Set(ids); for (const id of ids) if (isGroup(items.get(id))) for (const m of members(id)) r.add(m.id); for (const i of items.values()) if (i.o && !i.d && r.has(i.o)) r.add(i.id); return [...r]; };
/* Строки надписи: оформленные лежат в r, простые только в t */
const linesOf = i => i.r || i.t.split('\n').map(l => ({ t: 'p', x: l ? [l] : [] }));
/* counts: сколько предметов в группе */
function recount() { counts = new Map(); for (const i of items.values()) if (i.g && !i.d && i.k !== 'ink') counts.set(i.g, (counts.get(i.g) || 0) + 1); }
/* inVault: доска лежит внутри секретной карточки или сама секретная. rootOf: самая внешняя секретная карточка над ней */
const rootOf = id => { let r = null; for (let n = 0, i = items.get(id); i && n < 99; n++) { if (i.q) r = i.id; i = i.p && items.get(i.p); } return r; }, inVault = id => !!(vault && id && rootOf(id));
/* shy: шаг истории, в котором записано что-то из секретной карточки. Такие шаги не сохраняются открытым текстом и забываются, когда замок закрывается */
const shy = ch => inVault(ch.sp) || ch.some(c => c.a?.q || c.b?.q || inVault((items.get(c.id) || c.a || c.b)?.p));
const hushed = (path, d) => path.startsWith('items/') ? inVault(d?.p) : path.startsWith('bodies/') && inVault(path.slice(7));
const blob = id => (site ? '_blob/' : '/_blob/') + encodeURIComponent(id);
const toWorld = (sx, sy) => ({ x: (sx - W / 2) / cam.z + cam.x, y: (sy - H / 2) / cam.z + cam.y });
const toScreen = (x, y) => ({ x: (x - cam.x) * cam.z + W / 2, y: (y - cam.y) * cam.z + H / 2 });
function bounds(list) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity, ids; for (const i of list) { if (i.o && textOf(i) && (ids ||= new Set(list.map(q => q.id))).has(i.o)) continue;  /* рисунок по тексту заметки внутри неё и помещается */ const y = i.y + slip(i); a = Math.min(a, i.x); b = Math.min(b, y); c = Math.max(c, i.x + iw(i)); d = Math.max(d, y + ih(i)); } return a === Infinity ? null : { x: a, y: b, w: c - a, h: d - b }; }

/* ---------- Сохранение ---------- */
const inq = new Map(), busyP = new Map(), lost = new Map(); let offline = false, stateT = 0, note = '';
const busy = p => inq.has(p) || busyP.has(p) || lost.has(p);
function write(path, data) { if (!db) { showState(); return; } lost.delete(path); inq.set(path, data); pump(); showState(); }
function pump() { while (busyP.size < 4) { const p = [...inq.keys()].find(k => !busyP.has(k)); if (!p) break; const d = inq.get(p); inq.delete(p); busyP.set(p, d); send(p, d, 0); } }
async function send(p, data, n) {
  try { const r = db.doc(p); await (data ? r.set(data, hushed(p, data) ? { secret: true } : undefined) : r.delete()); offline = false; }
  catch (e) {
    const c = e?.code || '';
    if (['unavailable', 'resource_exhausted', 'upstream_error'].includes(c) && n < 8) {
      offline = n > 1; showState(); await wait(Math.min(20000, 500 * 2 ** n) + Math.random() * 400);
      if (!inq.has(p)) return send(p, data, n + 1);
    } else { if (!inq.has(p)) lost.set(p, data); if (c === 'quota_exceeded') toast('Место для заметок закончилось. Удалите лишнее и очистите корзину.'); }
  }
  busyP.delete(p); pump(); showState();
}
const queueItem = id => { const it = items.get(id); if (it && !it._up) { it.u = now(); write('items/' + id, pack(it)); } };
function showState() {
  let s = 'Сохранено', bad = false;
  if (!ready) s = 'Открываю'; else if (!db) { s = 'Не сохраняется'; bad = true; } else if (lost.size) { s = 'Не сохранено'; bad = true; } else if (site?.note) { s = site.note.t; bad = site.note.bad; } else if (offline) { s = 'Нет связи'; bad = true; } else if (inq.size || busyP.size) s = 'Сохраняю';
  const put = () => { $('#state').textContent = s; $('#state').classList.toggle('bad', bad); };
  clearTimeout(stateT); if (s === 'Сохраняю') stateT = setTimeout(put, 280); else put();
  const q = $('#h-state'), m = !S ? '' : note || (bad ? s : ''); q.textContent = m; q.hidden = !m;  /* внутри карточки состояние видно, только если что-то не так */
}
const again = () => { if (site?.knock) { site.knock(); return; } for (const [p, d] of [...lost]) write(p, d); }; $('#h-state').onclick = again; if (site) site.onnote = () => showState();
const flushLocal = () => { saveTitle(); saveText(); saveCam(); const all = [...new Map([...busyP, ...lost, ...inq])].filter(([p, d]) => !hushed(p, d));  /* секретное открытым текстом здесь не оставляем */ store.set('pending', all.length ? all : null); };
addEventListener('pagehide', flushLocal); doc.addEventListener('visibilitychange', () => { if (doc.hidden) flushLocal(); });

/* ---------- История действий ---------- */
/* Она общая, но у каждого шага записано, на какой доске он сделан (sp): отмена трогает только ту, что открыта */
const hist = [], future = [];
const keep = ids => new Map([...ids].map(id => [id, items.has(id) ? { ...items.get(id) } : null]));
function commit(before, sp) {
  dropUndoToast(); const ch = [];
  for (const [id, b] of before) {
    const a = items.get(id); if (!a) { if (b) { ch.push({ id, b: { ...b }, a: null }); write('items/' + id, null); } continue; }  /* стёрли совсем, как ластиком */
    if (!b) { ch.push({ id, b: null, a: { ...a } }); queueItem(id); continue; }
    const kb = {}, ka = {}; for (const k of KEYS) if (!same(a[k], b[k])) { kb[k] = b[k]; ka[k] = a[k]; }
    if (Object.keys(ka).length) { ch.push({ id, b: kb, a: ka }); queueItem(id); }
  }
  if (ch.length) {
    const on = c => (items.get(c.id) || c.b).p, p = on(ch[0]); ch.sp = sp !== undefined ? sp : ch.every(c => on(c) === p) ? p : S; hist.push(ch); if (hist.length > 400) hist.shift(); for (let i = future.length; i--;) if (future[i].sp === ch.sp) future.splice(i, 1);
  }
  recount(); syncDock(); settleLate(); touch();
}
function travel(from, to, key, at = from.findLastIndex(c => c.sp === S)) {
  if (at < 0) return; const [ch] = from.splice(at, 1); to.push(ch); dropUndoToast();
  for (const c of ch) {
    const v = c[key], it = items.get(c.id); if (c.id === '~') { saveWall(v.bg); continue; }  /* цвет фона основной доски */
    if (v === null) { dropLocal(c.id); write('items/' + c.id, null); continue; }
    if (it) Object.assign(it, v); else if (v.k) items.set(c.id, { ...v }); else continue;
    queueItem(c.id); repaint(c.id);
  }
  recount(); select([...sel].filter(alive)); syncDock(); dress(); keepSkin(); hint(); touch();
}
const undo = () => { endText(); travel(hist, future, 'b'); }, redo = () => { endText(); travel(future, hist, 'a'); };
/* «Вернуть» во всплывающей строке отменяет именно то действие, о котором она говорит, даже если мы уже ушли на другую доску */
const takeBack = () => { const ch = hist.at(-1); return () => { const i = hist.indexOf(ch); if (i >= 0) travel(hist, future, 'b', i); }; };
function syncDock() { $('#undo').disabled = $('#p-undo').disabled = !hist.some(c => c.sp === S); $('#redo').disabled = !future.some(c => c.sp === S); }
function dropLocal(id) { items.delete(id); sel.delete(id); nodes.get(id)?.remove(); nodes.delete(id); }
const held = id => busy('items/' + id) || act?.from?.has(id) || act?.before?.has(id) || T?.id === id;

/* ---------- Рисование ---------- */
let raf = 0, last = 0, fly = null, glide = null, zoomer = null, roll = null, goT = 0;
const touch = () => { if (!raf) raf = requestAnimationFrame(tick); };
/* Внутри карточки верх экрана занят её названием: topIn его высота, midY середина свободного места */
const topIn = () => S ? headH : 0, foot = () => 88, midY = () => S ? (headH + H - foot() - 12) / 2 : (H - foot() + 48) / 2;  /* foot: место, которое внизу занимает панель с кнопками */
/* Пока доска едет, готовую картинку карточек держит видеокарта. На компьютере только при сдвиге: при отдалении она хранила бы карточки в прежнем крупном размере, а их на экране всё больше, и движение вязнет */
function moving(zoom) { if (!webkit) world.classList.toggle('go', !zoom || finger.matches); clearTimeout(goT); goT = setTimeout(() => { if (!webkit) world.classList.remove('go'); saveCam(); }, 200); }
/* Safari держит все карточки одной готовой картинкой в масштабе R, а при увеличении и отдалении только растягивает её: буквы мыльные и такими остаются.
   Поэтому там картинка переснимается под новый масштаб: по пути, когда он ушёл далеко, и сразу, как только движение замерло. Метка go стоит всегда, иначе после сдвига каждая карточка стала бы отдельной растянутой картинкой */
const webkit = /AppleWebKit\//.test(navigator.userAgent) && !/Chrom(e|ium)\//.test(navigator.userAgent); let seenZ = 1, crispT = 0; if (webkit) world.classList.add('go');
/* Ровно по точкам экрана: между ними Safari размывает и буквы, и рамки */
const whole = v => Math.round(v * dpr) / dpr;
function crisp() { if (cam.z !== R) { rebase(); touch(); } }
function stopMotion() { fly = glide = zoomer = roll = null; }
function tick(t) {
  raf = 0; const dt = Math.min(50, t - last || 16); last = t; let more = false;
  if (fly) {
    const k = clamp((t - fly.t0) / fly.ms, 0, 1), e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2, a = fly.a, b = fly.b;
    cam.z = a.z * (b.z / a.z) ** e; const u = Math.abs(b.z / a.z - 1) < .01 ? e : (1 - a.z / cam.z) / (1 - a.z / b.z);
    cam.x = a.x + (b.x - a.x) * u; cam.y = a.y + (b.y - a.y) * u; moving(Math.abs(b.z / a.z - 1) > .01);
    if (k < 1) more = true; else { Object.assign(cam, b); fly = null; if (webkit) rebase(); if (T) keepText(); }
  }
  if (glide) { cam.x -= glide.x * dt / cam.z; cam.y -= glide.y * dt / cam.z; const d = Math.exp(-dt / 300); glide.x *= d; glide.y *= d; moving(); if (Math.hypot(glide.x, glide.y) < .02) glide = null; else more = true; }
  if (zoomer) { const r = zoomer.z / cam.z; if (Math.abs(r - 1) < .004) { zoomAt(zoomer.x, zoomer.y, zoomer.z); zoomer = null; } else { zoomAt(zoomer.x, zoomer.y, cam.z * r ** Math.min(1, dt / (zoomer.ms || 55))); more = true; } }
  if (roll) {  /* текст заметки докатывается после броска пальцем или до места, куда велело колесо */
    const n = nodes.get(roll.id), top = tops.get(roll.id) || 0; if (!n) roll = null; else if (roll.to != null) { const to = roll.to; leafTo(n, Math.abs(to - top) < .6 ? to : top + (to - top) * Math.min(1, dt / 55)); if (Math.abs(to - top) < .6) roll = null; else more = true; }
    else if (!leafBy(roll.id, roll.v * dt) || Math.abs(roll.v) < .02) roll = null; else { roll.v *= Math.exp(-dt / 325); more = true; }
  }
  if (act && ['drag', 'size', 'lasso'].includes(act.kind)) { if (edgePan(dt)) more = true; ({ drag, size, lasso: lassoMove })[act.kind](); }
  /* Точка отсчёта O и единица масштаба R переезжают вслед за камерой: рисунок ровный на любом удалении и увеличении */
  const off = Math.abs(cam.x - O.x) + Math.abs(cam.y - O.y), k = cam.z / R;
  if (k > (webkit ? 2.2 : 32) || k < (webkit ? .6 : 1 / 32) || off * cam.z > 6e4 || off * R > 1e6) rebase();
  const at = webkit && R === cam.z ? whole : v => v;
  world.style.transform = `translate(${at(W / 2 - (cam.x - O.x) * cam.z)}px,${at(H / 2 - (cam.y - O.y) * cam.z)}px) scale(${cam.z / R})`;
  if (webkit && cam.z !== seenZ) { seenZ = cam.z; clearTimeout(crispT); if (R !== cam.z) crispT = setTimeout(crisp, 140); }
  drawGrid(); cull(); tidyNames(); drawGroups(); drawInks(); drawSel(); drawBack(); drawBar();
  const q = n => n < 1e4 ? Math.round(n) : n < 1e6 ? Math.round(n / 1e3) + ' тыс' : n < 1e9 ? Math.round(n / 1e6) + ' млн' : n < 1e12 ? Math.round(n / 1e9) + ' млрд' : Math.round(n / 1e12) + ' трлн', pc = cam.z * 100;
  $('#z-val').textContent = pc < .1 ? '1:' + q(1 / cam.z) : pc >= 9999 ? '×' + q(cam.z) : (pc < 10 ? String(+pc.toPrecision(2)).replace('.', ',') : Math.round(pc)) + '%';
  if (more) touch();
}
function rebase() { R = cam.z; O.x = cam.x; O.y = cam.y; for (const [id, n] of nodes) place(n, items.get(id)); if (stage) place(stage.n, stage.box); }
/* Масштаб без упора: отдаляться можно сколько угодно, приближаться пока хватает точности чисел у камеры */
const zoomTop = () => Math.min(ZMAX, 1e15 / (Math.abs(cam.x) + Math.abs(cam.y) + 1)), zoomClamp = z => clamp(z, ZMIN, Math.max(zoomTop(), cam.z));
function zoomAt(sx, sy, z) { z = clamp(z, ZMIN, ZMAX); const p = toWorld(sx, sy); cam.z = z; cam.x = p.x - (sx - W / 2) / z; cam.y = p.y - (sy - H / 2) / z; moving(true); touch(); }
function flyTo(b, ms = 520) { stopMotion(); b = { x: b.x, y: b.y, z: clamp(b.z, ZMIN, ZMAX) }; if (still.matches || !ms) { Object.assign(cam, b); moving(); } else fly = { a: { ...cam }, b, t0: performance.now(), ms: Math.min(2400, ms + 45 * Math.abs(Math.log2(b.z / cam.z))) }; touch(); }
function camFor(b, zmax = 1) {
  const phone = W < 760, l = phone ? 18 : 60, r = phone ? 18 : 84, t = S ? headH + 40 : 84, m = foot() + 24, z = clamp(Math.min((W - l - r) / b.w, (H - t - m) / b.h), ZMIN, zmax);
  return { z, x: b.x + b.w / 2 - (l - r) / 2 / z, y: b.y + b.h / 2 - (t - m) / 2 / z };
}
const allHere = () => [...items.values()].filter(here);
function allCam() { const l = allHere(), b = bounds(stage ? [...l, stage.box] : l); if (!b) return null; let m = stage ? 1 : 0; for (const i of l) if (i.k !== 'group' && i.k !== 'ink') m = Math.max(m, unit(i)); return camFor(b, Math.max(1, m ? 1 / m : W * .6 / b.w)); }
const fitAll = ms => flyTo(allCam() || { x: 0, y: 0, z: 1 }, ms);

/* Клетка тетради: каждый уровень вчетверо крупнее прошлого, мелкий проявляется при приближении */
function drawGrid() {
  const c = grid.getContext('2d'), z = cam.z; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  const lw = dpr >= 2 ? Math.floor(dpr * .75) / dpr || .5 : 1, snap = v => Math.round(v * dpr) / dpr, base = 28;
  let k = Math.ceil(Math.log(8 / (base * z)) / Math.log(4)), finer = 0; c.fillStyle = ink.grid;
  for (let n = 0; n < 5; n++, k++) {
    const step = base * 4 ** k, px = step * z; if (px > Math.max(W, H) * 1.5) break;
    const on = clamp((px - 8) / 22, 0, 1); c.globalAlpha = on * (1 - finer * .72); finer = on;
    for (let i = Math.floor((cam.x - W / 2 / z) / step), sx; (sx = (i * step - cam.x) * z + W / 2) < W; i++) c.fillRect(snap(sx), 0, lw, H);
    for (let i = Math.floor((cam.y - H / 2 / z) / step), sy; (sy = (i * step - cam.y) * z + H / 2) < H; i++) c.fillRect(0, snap(sy), W, lw);
  }
  c.globalAlpha = 1;
  grid._c = c;
}
const tone = it => isCard(it) && it.v >= 0 ? pal(it.c).bg : ink.card;  /* цвет карточки на холсте, когда она совсем мелкая или огромная */
function cull() {
  const a = toWorld(-W * .35, -H * .35), b = toWorld(W * 1.35, H * 1.35), seen = new Set(), c = grid._c, z = cam.z, fresh = [];
  for (const it of items.values()) {
    if (it.d || it.p !== S || it.f || it.k === 'group' || it.k === 'ink') continue; const w = iw(it), h = ih(it);
    if (T?.id === it.id) { seen.add(it.id); continue; } if (it.x > b.x || it.y > b.y || it.x + w < a.x || it.y + h < a.y) continue;
    if (it.k === 'text') { const f = TEXT * it.s * z; if (f > 5e3) continue; if (f < 3.2) { const s = toScreen(it.x, it.y); c.globalAlpha = .55; c.fillStyle = txNow(it.c); if (h * z < 22) c.fillRect(s.x, s.y + h * z * .25, Math.max(5, w * z), Math.max(1.5, h * z * .5)); else { c.globalAlpha = .28; for (let y = 2; y < h * z - 2; y += 5) c.fillRect(s.x, s.y + y, w * z * (.62 + .38 * Math.abs(Math.sin(y * 7.3))), 1.6); } c.globalAlpha = 1; continue; } }
    if (it.fr && (w * z > HUGE || w * z < TINY)) { if (w * z < TINY) { const s = toScreen(it.x, it.y), a = Math.max(5, w * z), b = Math.max(5, h * z); c.fillStyle = c.strokeStyle = lineOf(it.c); c.globalAlpha = .2; c.fillRect(s.x, s.y, a, b); c.globalAlpha = 1; c.lineWidth = 1.5; c.strokeRect(s.x + .75, s.y + .75, a - 1.5, b - 1.5); } continue; }
    if (it.k !== 'text' && w * z > HUGE) { const s = toScreen(it.x, it.y), X = v => clamp(v, -9, W + 9), Y = v => clamp(v, -9, H + 9), l = X(s.x), t = Y(s.y), wide = X(s.x + w * z) - l; c.fillStyle = tone(it); c.fillRect(l, t, wide, Y(s.y + h * z) - t); if (!isCard(it)) { c.fillStyle = pal(it.c).bg; c.fillRect(l, t, wide, Y(s.y + (it.k === 'memo' ? 44 * it.s : h * .44) * z) - t); } continue; }
    if (it.k !== 'text' && w * z < TINY) { const s = toScreen(it.x, it.y), a = Math.max(5, w * z), b = Math.max(5, h * z), plain = (isCard(it) && it.v < 0) || lostIn(it); c.fillStyle = isCard(it) ? tone(it) : pal(it.c).bg; c.fillRect(s.x, s.y, a, b); if (plain) { c.strokeStyle = ink.dark ? 'rgba(190,205,255,.4)' : 'rgba(26,30,58,.32)'; c.lineWidth = 1; c.strokeRect(s.x + .5, s.y + .5, a - 1, b - 1); } if (it.k === 'memo' && b > 7) { c.fillStyle = ink.card; c.fillRect(s.x, s.y + 2, a, b - 2); } continue; }
    seen.add(it.id); let n = nodes.get(it.id); if (!n) { n = mount(it); if (words(it)) fresh.push([it, n]); } const far = it.k !== 'text' && it.s * z < .5; if (far !== n._far) { n._far = far; n.classList.toggle('far', far); }
  }
  for (const [id, n] of nodes) if (!seen.has(id)) { n.remove(); nodes.delete(id); }
  for (const [it, n] of fresh) if (it.k === 'memo') fitMemo(n, it); else if (doc.fonts?.status !== 'loading') { const h = n.offsetHeight; if (h && Math.abs(h - it.h) > 1) it.h = h; }  /* высота надписи по факту, чтобы рамка её облегала */
}
/* Заметка держит размер, который ей дали. Текст, который не поместился, листается внутри. tops: на сколько сейчас пролистана каждая */
const tops = new Map();
/* Сколько текста видно, сколько всего и высота полосы с названием. Нужно после любой перемены текста или размера */
function fitMemo(n, it = items.get(n.dataset.id)) {
  const [h, x] = n.children, far = n._far; if (!it || !x) return; fitHeads(x, it.w - 37); n.classList.toggle('slim', it.w < (it.fr ? 170 : 250)); if (far) n.classList.remove('far'); if (it.ah) hug(n, it, x); n._cap = it.fr ? 0 : h.offsetHeight; n.style.setProperty('--cap', n._cap + 'px'); n._see = x.clientHeight; const more = x.scrollHeight - n._see; n._max = more > 3 && n._see > 8 ? more : 0; const top = T?.n === n ? x.scrollTop : tops.get(it.id) || 0; if (far) n.classList.add('far');
  leafTo(n, top);
}
function leafTo(n, top) {
  const [, x, bar] = n.children, id = n.dataset.id, max = n._max || 0; top = clamp(top, 0, max); if (top) tops.set(id, top); else tops.delete(id); if (Math.abs(x.scrollTop - top) >= .5) x.scrollTop = top;
  n.classList.toggle('leaf', max > 0); n.classList.toggle('more', top < max - 14);  /* последние точки это поле снизу, текст уже виден весь */ if (!max) return; const way = n._see - 8, len = clamp(way * n._see / (max + n._see), Math.min(26, way), way); n._run = way - len; bar.firstChild.style.cssText = `height:${len}px;transform:translateY(${n._run * top / max}px)`;
}
/* Листать на d точек экрана: вперёд или назад. Ответ говорит, сдвинулось ли что-нибудь */
function leafBy(id, d) { const n = nodes.get(id), it = items.get(id), was = tops.get(id) || 0; if (!n || !it || !n._max) return false; leafTo(n, was + d / (cam.z * it.s)); return (tops.get(id) || 0) !== was; }
const canLeaf = (id, d) => { const n = nodes.get(id), top = tops.get(id) || 0; return !!n?._max && (d > 0 ? top < n._max - 1 : top > 1); };
/* Текст может пролистаться и сам: когда курсор уходит вниз или мышью выделяют дальше края */
world.addEventListener('scroll', e => { const n = e.target.closest?.('.card.memo'); if (n && e.target === n.children[1] && Math.abs(e.target.scrollTop - (tops.get(n.dataset.id) || 0)) > 1) { leafTo(n, e.target.scrollTop); touch(); } }, true);
const mount = it => { const n = el('article'); n.dataset.id = it.id; n.tabIndex = 0; nodes.set(it.id, n); n._far = it.k !== 'text' && it.s * cam.z < .5; paint(n, it); place(n, it); world.append(n); return n; };
const place = (n, it) => { if (it) n.style.transform = `translate(${(it.x - O.x) * R}px,${(it.y - O.y) * R}px) scale(${it.s * R})`; };
const repaint = id => { const n = nodes.get(id), it = items.get(id); if (n && it) { paint(n, it); place(n, it); if (it.k === 'memo') fitMemo(n, it); } touch(); };
const label = it => it.t || (it.a?.name && it.k === 'file' ? it.a.name : '');
const kindName = a => !a ? '' : a.type === 'application/pdf' ? 'PDF' : a.type.startsWith('video/') ? 'Видео' : a.type.startsWith('audio/') ? 'Звук' : (/\.([a-zа-яё0-9]{1,5})$/i.exec(a.name || '')?.[1] || 'Файл').toUpperCase();
/* Картинка предмета: сам снимок, кадр видео, первая страница документа или фото, которое поставили на карточку */
function coverInto(box, it) { const id = it.k === 'photo' ? (it.a?.p || it.a?.id) : (it.ci || it.a?.p), src = it._src || (id && blob(id)); if (!src) return; const im = el('img'); im.alt = ''; im.draggable = false; im.decoding = 'async'; im.src = src; im.onerror = () => im.remove(); box.append(im); }
/* Название карточки стоит посередине. Короткое крупно, длинное мельче, чтобы поместилось целиком. Слово по буквам не рвётся никогда: перенос внутри слова выключен,
   а размер букв подбирается под самое длинное слово. Ширина меряется настоящим шрифтом. Пока он не пришёл, меряем тем, что есть, и не запоминаем: refit потом поправит всё.
   Рвать разрешено только то, что не влезает и самыми мелкими буквами (метка cut), например длинный адрес */
const FACE = '700 100px Geologica', wordWs = new Map(); let ruler = el('canvas').getContext('2d'), faced = !doc.fonts?.load;
const wordW = t => { let v = wordWs.get(t); if (v === undefined) { if (wordWs.size > 4000) wordWs.clear(); ruler.font = FACE + ',system-ui,sans-serif'; v = ruler.measureText(t).width / 100; if (faced) wordWs.set(t, v); } return v; };
/* Длинные имена файлов можно переносить после чёрточек, точек и подчёркиваний, обычные слова нельзя */
const bits = t => t.trim().split(/\s+/).slice(0, 80).map(w => w.length > 16 && w.match(/[^_.\-/\\@:=&?]+[_.\-/\\@:=&?]*|[_.\-/\\@:=&?]+/g) || [w]);
function nameInto(h, t) { h.textContent = ''; let first = true; for (const w of bits(t)) { if (!first) h.append(' '); first = false; w.forEach((q, i) => { if (i) h.append(el('wbr')); h.append(q); }); } h.normalize(); return h; }
function nameSize(t, w, h) {
  const l = bits(t).flatMap(p => p.map((q, i) => [wordW(q), i ? 0 : wordW(' ')])), long = Math.max(...l.map(q => q[0])); let f = Math.min(w, h * 1.3) * .145;
  for (; f > 9; f *= .96) { const room = w * .82 / f; if (long > room) continue; let n = 1, x = 0; for (const [q, gap] of l) { if (x && x + gap + q > room) { n++; x = q; } else x += (x ? gap : 0) + q; } if (n * f * 1.13 <= h * .84) break; } return [f, long * f > w * .84];
}
/* Название любого предмета под его ширину: у заметки оно в полосе, у файла с картинкой под ней */
function fitName(n, it, t) { if (it.fr) return; const [f, cut] = isCard(it) ? nameSize(t, it.w, it.k === 'file' ? it.h - 56 : it.h) : (() => { const long = Math.max(...bits(t).flat().map(wordW)), top = (it.w - 37) / long, f = Math.min(it.k === 'memo' ? 19 : 23, top); n.style.setProperty('--fm', top.toFixed(1) + 'px'); return [Math.max(10, f), f < 10]; })(); n.style.setProperty('--fs', f.toFixed(1) + 'px'); n.classList.toggle('cut', cut); untidy.add(n); }
/* Последняя проверка уже на самой карточке: если слово всё же шире места, буквы чуть уменьшаются */
const untidy = new Set();
function tidyNames() {
  if (!untidy.size) return; const l = []; for (const n of untidy) { const h = n.isConnected && !n.classList.contains('photo') && !n._far && n.querySelector('h3'), a = h && h.clientWidth, b = h && h.scrollWidth; if (a && b > a + 1) l.push([n, a / b]); } untidy.clear();
  for (const [n, k] of l) { const f = parseFloat(n.style.getPropertyValue('--fs')) * k * .985; if (f >= 8) n.style.setProperty('--fs', f.toFixed(1) + 'px'); else n.classList.add('cut'); }
}
/* Самое длинное слово, в долях от размера букв. Крупный заголовок в узкой заметке становится чуть мельче, чтобы такое слово не рвалось */
const longest = t => Math.max(0, ...bits(t).flat().map(wordW));
function fitHeads(x, room) { for (const b of x.children) { const em = { h1: 1.75, h: 1.3 }[b.dataset.t] || 0, k = em ? room * .985 / (longest(b.textContent) * em * 17) : 1, v = k < 1 ? (em * Math.max(k, .5)).toFixed(3) + 'em' : ''; if (b.style.fontSize !== v) b.style.fontSize = v; } }
/* Шрифт пришёл: всё, что померили без него, меряем заново */
function refit() { ruler = el('canvas').getContext('2d'); wordWs.clear(); if (S) fitTitle(); for (const [id, n] of nodes) { const it = items.get(id); if (!it || it.k === 'text') continue; if (T?.id === id) { if (T.key !== 't' || !T.txt) fitName(n, it, T.x.textContent || 'Название'); } else repaint(id); } touch(); }
function paint(n, it) {
  const mine = T?.id === it.id && n.contains(T.x);  /* эту сейчас правят, содержимое не трогаем */
  if (it.k === 'text') {
    n.className = `card text${it.aw ? '' : ' fix'}${it.b ? '' : ' thin'}${sel.has(it.id) ? ' on' : ''}${mine ? ' edit' : ''}`; n.style.setProperty('--w', it.w + 'px'); n.style.zIndex = it.z; n.setAttribute('aria-label', 'Текст: ' + it.t.slice(0, 200));
    n._max = 0; if (!mine) { const x = el('div', 'tx'); x.append(...linesOf(it).map(mkBlock)); n.replaceChildren(x); } tintText(n, it); return;
  }
  if (it.k === 'memo') {
    const no = it.fr ? 'Название' : 'Без названия'; n.className = `card memo${it.fr ? ' boxed' : ''}${it.fr && it.nm ? ' named' : ''}${sel.has(it.id) ? ' on' : ''}${n._far ? ' far' : ''}${mine ? ' busy' : ''}`; for (const [k, v] of [['--w', it.w + 'px'], ['--h', it.h + 'px'], ['--bg', pal(it.c).bg], ['--on', pal(it.c).on]]) n.style.setProperty(k, v); if (it.fr) tintFrame(n, it); n.style.zIndex = it.z; n.setAttribute('aria-label', (it.fr ? 'Текст: ' : 'Заметка: ') + (it.nm || it.t.slice(0, 80)));
    if (!mine) { const x = el('div', it.t || it.r ? 'tx' : 'tx none'); x.append(...linesOf(it).map(mkBlock)); const bar = el('div', 'bar'); bar.append(el('b')); n.replaceChildren(nameInto(el('h3', it.nm ? '' : 'no'), it.nm || no), x, bar); fitName(n, it, it.nm || no); } tintText(n, it); return;
  }
  if (mine) return; const p = pal(it.c), flat = isCard(it), pic = !flat || it.ci, name = label(it), kd = it.k === 'photo' ? '' : kindName(it.a);
  n.className = `card ${it.k}${flat ? ' solid' : ''}${flat && it.v < 0 ? ' plain' : ''}${pic ? ' pic' : ''}${name ? '' : ' bare'}${sel.has(it.id) ? ' on' : ''}${n._far ? ' far' : ''}${lostIn(it) ? ' same' : ''}`;
  n.style.setProperty('--w', it.w + 'px'); n.style.setProperty('--h', it.h + 'px'); n.style.setProperty('--bg', p.bg); n.style.setProperty('--on', p.on); fitName(n, it, name || 'Без названия'); n.style.zIndex = it.z;
  n.setAttribute('aria-label', name || (it.k === 'photo' ? 'Фото' : 'Карточка без названия')); const txt = el('div', 'txt'); txt.append(nameInto(el('h3', name ? '' : 'no'), name || 'Без названия')); n.replaceChildren(txt);
  if (pic) { const cov = el('div', 'cover'); coverInto(cov, it); n.prepend(cov); } if (kd) (flat ? n : n.firstChild).append(el('span', 'kind', kd)); if (it.q) { const l = el('span', 'lock'); l.innerHTML = icon(vault?.state === 'open' ? 'unlock' : 'lock'); n.append(l); } if (it._up) n.append(el('div', 'wait', it._pc ? `Загружаю, ${it._pc}%` : 'Загружаю'));
}
function drawGroups() {
  const z = cam.z, seen = new Set();
  for (const g of items.values()) {
    if (g.k !== 'group' || !here(g)) continue; const s = toScreen(g.x, g.y), w = g.w * z, h = g.h * z; if (s.x > W + 60 || s.y > H + 60 || s.x + w < -60 || s.y + h < -60) continue;
    seen.add(g.id); let n = gnodes.get(g.id);
    if (!n) { n = { f: el('div', 'frame'), t: el('div', 'tab') }; n.f.dataset.id = n.t.dataset.id = g.id; n.b = el('b'); n.c = el('span'); n.t.append(n.b, n.c); frames.append(n.f); tabs.append(n.t); gnodes.set(g.id, n); }
    const sig = g.t + '|' + g.c + '|' + (counts.get(g.id) || 0) + '|' + g.z;
    if (n.sig !== sig) { n.sig = sig; const p = pal(g.c); for (const q of [n.f, n.t]) { q.style.setProperty('--bg', p.bg); q.style.setProperty('--on', p.on); q.style.zIndex = g.z; q.classList.toggle('same', lostIn(g)); } n.b.textContent = g.t || 'Группа'; n.c.textContent = counts.get(g.id) || ''; }
    const x1 = whole(Math.max(s.x, -80)), y1 = whole(Math.max(s.y, -80)), x2 = whole(Math.min(s.x + w, W + 80)), y2 = whole(Math.min(s.y + h, H + 80)), r = clamp(Math.min(w, h) * .06, 3, 18);
    n.f.style.cssText += `;transform:translate(${x1}px,${y1}px);width:${x2 - x1}px;height:${y2 - y1}px;border-radius:0 ${r}px ${r}px ${r}px`; n.f.classList.toggle('hot', act?.hot === g.id);
    const show = w > 34 && s.y > -40 && s.y < H + 74 && s.x < W + 40 && s.x > -4e3; n.t.style.display = show ? '' : 'none'; if (show) { const sm = w < 300; n.t.classList.toggle('sm', sm); n.t.style.transform = `translate(${whole(s.x)}px,${whole(s.y) - (sm ? 26 : 34)}px)`; n.t.style.maxWidth = Math.max(w, 86) + 'px'; }
  }
  for (const [id, n] of gnodes) if (!seen.has(id)) { n.f.remove(); n.t.remove(); gnodes.delete(id); }
  if (!renameIn.hidden) { const g = items.get(renameIn.dataset.id), s = g && toScreen(g.x, g.y); if (s) renameIn.style.transform = `translate(${whole(clamp(s.x, 8, Math.max(8, W - 250)))}px,${whole(clamp(s.y - 38, topIn() + 8, H - 60))}px)`; }
}
/* Рамка выбранного. Углы меняют размер целиком, стороны растягивают: у карточек, заметок, групп и текста в рамке все четыре, у надписи без рамки левая и правая.
   У текста в рамке стороны есть всегда, даже если он в одну строку, а левый верхний угол свободен: там ярлычок с названием */
function drawSel() {
  const l = [...sel].map(id => items.get(id)).filter(Boolean), b = l.length ? bounds(l) : null; selBox.hidden = !b; if (!b) { ctx.classList.remove('near'); ctx.style.transform = ctx.style.visibility = ''; return; }
  const s = toScreen(b.x, b.y), w = b.w * cam.z, h = b.h * cam.z, top = topIn(), one = l.length === 1 ? l[0] : null; if (w > HUGE || (h > HUGE && one?.k !== 'memo') || s.x > W + 60 || s.y > H + 60 || s.x + w < -60 || s.y + h < -60) { selBox.hidden = true; ctx.style.visibility = W >= 760 ? 'hidden' : ''; return; }
  const txt = one?.k === 'text', line = one?.k === 'ink', box = !!one?.fr, pad = isGroup(one) || box ? 0 : txt || line ? 6 : 3; selBox.classList.toggle('tx', txt); selBox.classList.toggle('thin', box && h < 130); selBox.classList.toggle('leafy', one?.k === 'memo' && !!nodes.get(one.id)?._max); selBox.classList.toggle('low', (txt || line) && h < 96);
  const p = pad + 2, x1 = Math.max(s.x - p, -300), y1 = Math.max(s.y - p, -300), x2 = Math.min(s.x + w + p, W + 300), y2 = Math.min(s.y + h + p, H + 300), low = H - (W < 760 ? 96 : 0), mid = (a, b, lo, hi) => clamp((Math.max(a, lo) + Math.min(b, hi)) / 2, a, b) - a;
  selBox.style.transform = `translate(${x1}px,${y1}px)`; selBox.style.width = x2 - x1 + 'px'; selBox.style.height = y2 - y1 + 'px'; selBox.style.setProperty('--mx', mid(x1, x2, 0, W) + 'px'); selBox.style.setProperty('--my', mid(y1, y2, top, low) + 'px');
  for (const x of selBox.children) { const d = x.dataset.h, on = d.length === 2 ? (txt || line ? d === 'se' || (h >= 96 && w > 60) : box ? d !== 'nw' && w > 110 && h > 110 : w > 40 && h > 40) : !one || one.k === 'photo' || line ? false : txt ? d === 'w' || d === 'e' : box ? d === 'w' || d === 'e' ? h > 16 : w > 70 : d === 'w' || d === 'e' ? h > 96 : w > 96; x.style.display = on ? '' : 'none'; }
  if (W >= 760) {
    const cw = ctx._w || 300, up = s.y - Math.min(60, hatOf(one)) - 82; let y = up > top + (S ? 8 : 66) ? up : s.y + h + 18; if (y > H - 80) y = clamp(s.y + 14, top + 70, H - 150);
    ctx.classList.add('near'); ctx.style.transform = `translate(${whole(clamp(s.x + w / 2 - cw / 2, 10, Math.max(10, W - cw - 78)))}px,${whole(y)}px)`;
  } else { ctx.classList.remove('near'); ctx.style.transform = ''; }
  ctx.style.visibility = (act && ['drag', 'size', 'lasso'].includes(act.kind)) || (W >= 760 && (s.x > W || s.y > H || s.x + w < 0 || s.y + h < top)) ? 'hidden' : '';
}
let backTo = null;
function drawBack() {
  const b = $('#back'), top = topIn(); let best = null, bd = Infinity, seen = false, x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  if (ready && !locked && !T) for (const i of stage ? [stage.box, ...items.values()] : items.values()) {
    if (i !== stage?.box && (!here(i) || (i.o && alive(i.o)))) continue; const s = toScreen(i.x, i.y), w = iw(i) * cam.z, h = ih(i) * cam.z;
    if (s.x < W && s.y < H && s.x + w > 0 && s.y + h > top) { if (w > 16) { seen = true; break; } x1 = Math.min(x1, s.x); y1 = Math.min(y1, s.y); x2 = Math.max(x2, s.x + w); y2 = Math.max(y2, s.y + h); if (Math.max(x2 - x1, y2 - y1) > 46) { seen = true; break; } }
    const x = s.x + w / 2, y = s.y + h / 2, d = Math.hypot(x - W / 2, y - H / 2); if (d < bd) { bd = d; best = { i, x, y }; }
  }
  b.hidden = seen || !best; backTo = best?.i || null; if (b.hidden) return;
  const bw = b.offsetWidth / 2, L = bw + 14, Rt = W - bw - 76, U = top + (S ? 40 : 92), D = H - foot() - 38, near = best.x > 0 && best.y > top && best.x < W && best.y < H; let x, y, a;
  if (near) { x = clamp(best.x, L, Rt); y = best.y + 50 < D ? best.y + 50 : best.y - 50; a = Math.atan2(best.y - y, best.x - x); }
  else { const u = (best.x - W / 2) / bd, v = (best.y - H / 2) / bd, k = Math.min(u > 0 ? (Rt - W / 2) / u : u < 0 ? (L - W / 2) / u : Infinity, v > 0 ? (D - H / 2) / v : v < 0 ? (U - H / 2) / v : Infinity); x = W / 2 + u * k; y = H / 2 + v * k; a = Math.atan2(v, u); }
  b.style.transform = `translate(${whole(x - bw)}px,${whole(y - 22)}px)`; b.firstElementChild.style.transform = `rotate(${a + Math.PI / 2}rad)`;
}
$('#back').onclick = () => { const i = backTo, all = allCam(); if (!i || !all) return; const g = items.get(i.g) || i; flyTo(all.z * (isGroup(i) ? 1 : i.s) > .3 ? all : camFor(bounds([g]), isGroup(g) ? ZMAX : 1 / g.s), 700); };
/* Кнопка вида текста рядом с надписью, которую правят. Видна там, где нет мыши: на телефоне «/» спрятана в клавиатуре */
function drawBar() {
  const it = T?.txt && items.get(T.id), b = $('#tbar'); b.hidden = !it; if (!it) return; const s = toScreen(it.x, it.y), h = ih(it) * cam.z, bw = b.offsetWidth, lo = topIn() + 8;
  /* у рамки слева сверху ярлычок с названием: кнопки встают справа от него, а если не помещаются, то над ним */
  const wd = iw(it) * cam.z, side = it.fr && wd >= T.n.firstElementChild.offsetWidth * it.s * cam.z + bw + 10, up = s.y - 66 - (it.fr && !side ? hatOf(it) : 0);
  b.style.transform = `translate(${whole(clamp(side ? s.x + wd - bw : s.x - 6, 8, Math.max(8, W - bw - 8)))}px,${whole(up > lo ? up : h < H * .4 ? s.y + h + 14 : lo)}px)`;
}
/* Что сейчас за бумага: цвет клетки, листов и ночь ли на доске */
function readInk() { const s = getComputedStyle(grid), was = ink.dark; ink = { grid: s.color, card: s.caretColor, dark: !/255, 255, 255/.test(s.caretColor) }; dyes.clear(); if (was !== ink.dark) { doc.documentElement.classList.toggle('night', ink.dark); if (was !== undefined) retint(); } touch(); }
function measure() { const was = H; W = board.clientWidth; H = board.clientHeight; dpr = Math.min(3, devicePixelRatio || 1); for (const c of [grid, inkC]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); } if (S) fitTitle(); if (T && was !== H) keepText(); touch(); }
new ResizeObserver(measure).observe(board); new MutationObserver(readInk).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', readInk); board.addEventListener('scroll', () => { board.scrollLeft = board.scrollTop = 0; });

/* ---------- Выбор ---------- */
function select(ids) {
  for (const id of sel) nodes.get(id)?.classList.remove('on'); sel.clear();
  for (const id of ids) { const i = items.get(id); if (i && here(i)) { sel.add(id); nodes.get(id)?.classList.add('on'); } } renderCtx(); touch();
}
const toggle = id => select(sel.has(id) ? [...sel].filter(x => x !== id) : [...sel, id]);
function renderCtx() {
  if (clip) tellClip(); const ids = [...sel], one = ids.length === 1 ? items.get(ids[0]) : null, g = isGroup(one), a = []; closePop(); doc.body.classList.toggle('has-sel', ids.length > 0); doc.body.classList.toggle('solo', ids.length === 1); ctx.hidden = !ids.length && !pickMode; if (ctx.hidden) return; if (pickMode) doc.body.classList.add('has-sel');
  if (one && !g && one.k !== 'ink') a.push(...(one.k === 'memo' ? [['line', 'Писать', () => editText(one.id)], ['name', 'Имя', () => editText(one.id, false, null, true)]] : one.k === 'text' ? [['name', 'Изменить', () => editText(one.id)]] : [['open', /^video\//.test(one.a?.type) ? 'Смотреть' : /^audio\//.test(one.a?.type) ? 'Слушать' : 'Открыть', () => enter(one.id)]]));
  if (g && !pickMode) a.push(['name', 'Имя', () => rename(one.id)]); if (vault && one?.k === 'note' && !inVault(one.p) && !pickMode) a.push(['lock', 'Секрет', e => one.q ? openLock(e.currentTarget, one.id) : makeSecret(one.id)]);
  if (ids.length > 1 && ids.some(i => !isGroup(items.get(i)))) a.push(['group', 'В группу', makeGroup]);
  if (!(one && one.k === 'photo')) a.push(['color', 'Цвет', e => openPop(e.currentTarget, [...sel])]); if (ids.some(i => items.get(i).k === 'text')) a.push(['frame', 'Рамка', () => setFrame([...sel], true)]);
  if (ids.length) a.push(['less', 'Меньше', () => scaleSel(.8)], ['more', 'Больше', () => scaleSel(1.25)]);
  if (!ids.length) a.length = 0; else a.push(['copy', 'Копия', copySel]); if (g) a.push(['split', 'Разобрать', () => ungroup(one.id)]); if (ids.length) a.push(['bin', 'Удалить', () => remove([...sel])]);
  if (pickMode) a.push(['done', 'Готово', () => { setPick(false); select([]); }]);
  ctx.replaceChildren(...a.map(([i, t, f]) => { const b = el('button'); b.innerHTML = icon(i); b.append(t); b.onclick = f; return b; })); ctx._w = ctx.offsetWidth;
}
function setPick(on) { pickMode = on; $('#pickmode').setAttribute('aria-pressed', on); board.classList.toggle('pick', on); doc.body.classList.toggle('picking', on); if (on) toast('Нажимайте на карточки или обведите их рамкой'); renderCtx(); }

/* ---------- Пальцы, мышь, колесо ---------- */
const P = new Map(); let act = null, space = false, tapped = { t: 0 }, holdT = 0, zoomSrc = { t: 0, mouse: false }, mouse = null;
/* Палец по тексту заметки листает его, за цветную полосу заметка двигается. Если листать нечего или некуда, двигается доска. Подержали и повели: едет вся заметка.
   wide: заметка выше экрана, такая тоже не уезжает из-под пальца */
const wide = id => { const i = items.get(id); return i?.k === 'memo' && ih(i) * cam.z > (H - topIn()) * .7; };
/* Пока пишем, палец по тексту прокручивает доску, два пальца меняют масштаб. Долгое нажатие остаётся телефону: он выделяет слова */
function slideText(e) { stopMotion(); P.set(e.pointerId, { x: e.clientX, y: e.clientY, finger: e.pointerType === 'touch' }); if (P.size === 2) { cancelAct(); startPinch(); } else if (P.size === 1) act = { kind: 'wait', edit: true, sheet: T.n._max ? T.id : null, t0: performance.now(), pid: e.pointerId, id: null, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, touch: true, tr: [] }; }
/* Галочка в надписи нажимается и без правки: номер строки, если попали в квадратик */
function todoAt(e) { const b = e.target.closest?.('.b[data-t=todo]'); if (!b) return -1; const r = b.getBoundingClientRect(), k = r.width / b.offsetWidth; return e.clientX - r.left < parseFloat(getComputedStyle(b).fontSize) * 1.65 * k ? [...b.parentNode.children].indexOf(b) : -1; }
/* Полоска сбоку заметки: её тянут мышью */
function startRail(e, n) { stopMotion(); P.clear(); P.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { board.setPointerCapture(e.pointerId); } catch {} act = { kind: 'rail', pid: e.pointerId, n, top: tops.get(n.dataset.id) || 0, y0: e.clientY, x: e.clientX, y: e.clientY }; }
world.addEventListener('mousedown', e => { if (e.target.closest('.bar')) e.preventDefault(); });
board.addEventListener('pointerdown', e => {
  if (e.target.closest('#tbar,video,audio,.stage .btn')) return; const rail = e.target.closest('.bar'); if (rail && e.pointerType === 'mouse' && !e.button && !pen.on && !locked) { startRail(e, rail.parentNode); return; } if (T && e.target.closest('.edit')) { if (e.pointerType !== 'mouse') slideText(e); return; }
  if (T?.txt && e.target.closest('.card.boxed h3')?.parentNode === T.n) { const id = T.id; setTimeout(() => editText(id, false, null, true)); return; }  /* пишут в рамке и нажали на ярлычок: сразу правим название, клавиатура телефона при этом не прячется */
  const t = e.target, card = t.closest('.card'), tab = t.closest('.tab'), fr = t.closest('.frame'), hd = t.closest('.grip,.edge'), todo = card && !hd ? todoAt(e) : -1, link = card && !hd ? t.closest('a')?.href : null, strip = !!t.closest('.memo h3'), text = !!t.closest('.tx,.bar'); endText();
  if (locked || e.button === 2 || e.target === renameIn) return; if (e.pointerType === 'mouse') P.clear(); if (doc.activeElement === title) title.blur();
  stopMotion(); closePop(); endRename(true); P.set(e.pointerId, { x: e.clientX, y: e.clientY, finger: e.pointerType === 'touch' }); if (e.pointerType === 'pen') pen.stylus = true; try { board.setPointerCapture(e.pointerId); } catch {}
  if (P.size === 2) { cancelAct(); startPinch(); return; } if (P.size > 2) return;
  const own = (card || tab || fr)?.dataset.id;
  act = { kind: 'wait', pid: e.pointerId, id: items.has(own) ? own : null, part: card ? 'card' : tab ? 'tab' : fr ? 'frame' : '', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, w0: toWorld(e.clientX, e.clientY), touch: e.pointerType !== 'mouse', shift: e.shiftKey || e.ctrlKey || e.metaKey, pan: e.button === 1 || space, tr: [], todo, link, strip, sheet: text && card?._max && !card._far ? own : null };
  if (pen.on && !act.pan) { startPen(); return; } if (hd && !act.pan) { startSize(hd.dataset.h); return; } if (e.button === 1) e.preventDefault();
  /* рисунок берётся за саму линию, а выбранный за любое место внутри его рамки */
  if (!act.pan && !(act.id && sel.has(act.id)) && act.part !== 'tab') {
    const on = [...sel].map(i => items.get(i)).find(i => i?.k === 'ink' && act.w0.x > i.x && act.w0.y > i.y + slip(i) && act.w0.x < i.x + iw(i) && act.w0.y < i.y + slip(i) + ih(i)), l = on || inkAt(act.w0, act.touch ? 11 : 6);
    /* прикреплённый рисунок сам по себе сдвинется, только если его сначала выбрать: иначе вместе с ним едет то, на чём он нарисован */
    if (l && l.o && !on && card && alive(l.o)) act.line = l.id; else if (l) Object.assign(act, { under: card ? act.id : null, id: l.id, part: 'card', todo: -1, link: null });
  }
  if (act.touch && act.part === 'card' && (!sel.has(act.id) || (!act.strip && (act.sheet || wide(act.id)))) && !pickMode) holdT = setTimeout(() => { if (act?.kind === 'wait') { select([act.id]); navigator.vibrate?.(10); startDrag(); } }, 330);
});
board.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') mouse = { x: e.clientX, y: e.clientY };
  const p = P.get(e.pointerId); if (!p) return; p.x = e.clientX; p.y = e.clientY; if (!act) return; if (act.kind === 'pinch') { pinch(); return; } if (e.pointerId !== act.pid) return;
  const dx = e.clientX - act.x, dy = e.clientY - act.y; act.x = e.clientX; act.y = e.clientY; if (act.kind === 'pen') { movePen(e); return; }
  if (act.kind === 'rail') { const n = act.n, it = items.get(n.dataset.id); if (it && n._run > 0) leafTo(n, act.top + (e.clientY - act.y0) / (cam.z * it.s) * n._max / n._run); touch(); return; }
  if (act.kind === 'size' && !act.live) { if (Math.hypot(act.x - act.x0, act.y - act.y0) < (act.touch ? 5 : 2)) return; act.live = true; }
  if (act.kind === 'leaf') { leafBy(act.sheet, -dy); act.tr.push([e.timeStamp, act.x, act.y]); if (act.tr.length > 12) act.tr.shift(); touch(); return; }
  if (act.kind === 'wait') {
    if (Math.hypot(act.x - act.x0, act.y - act.y0) < (act.touch ? 9 : 4)) return; clearTimeout(holdT); if (act.edit && performance.now() - act.t0 > 280) { P.delete(act.pid); act = null; return; }
    const up = act.y0 - act.y; if (act.touch && act.sheet && !act.pan && !pickMode && Math.abs(up) >= Math.abs(act.x - act.x0) && canLeaf(act.sheet, up)) { act.kind = 'leaf'; leafBy(act.sheet, up); touch(); return; }
    const mine = act.id && !act.pan && !(act.touch && !act.strip && (act.sheet || wide(act.id))) && (act.part === 'tab' || sel.has(act.id) || (act.part === 'card' && !act.touch));
    if (mine) startDrag(); else if (!act.pan && (pickMode || act.shift)) { act.kind = 'lasso'; act.base = act.shift ? [...sel] : []; } else { act.kind = 'pan'; board.classList.add('pan'); cam.x -= (act.x - act.x0 - dx) / cam.z; cam.y -= (act.y - act.y0 - dy) / cam.z; }
  }
  if (act.kind === 'pan') { cam.x -= dx / cam.z; cam.y -= dy / cam.z; act.tr.push([e.timeStamp, act.x, act.y]); if (act.tr.length > 12) act.tr.shift(); moving(); }
  touch();
});
function pointerEnd(e) {
  if (!P.delete(e.pointerId)) return; clearTimeout(holdT); if (!act) return;
  if (act.kind === 'pinch') { const r = [...P][0]; act = r ? { kind: 'pan', pid: r[0], x: r[1].x, y: r[1].y, x0: r[1].x, y0: r[1].y, touch: true, tr: [] } : null; saveCam(); return; }
  if (e.pointerId !== act.pid) return; const a = act; board.classList.remove('pan', 'drag');
  if (a.kind === 'drag') endDrag(a); else if (a.kind === 'size') { if (a.live) endSize(a); else if (e.type === 'pointerup') tapGrip(a); } else if (a.kind === 'lasso') { lasso.hidden = true; } else if (a.kind === 'pen') endPen(a); act = null;
  if (a.kind === 'leaf') { const tr = a.tr.filter(q => e.timeStamp - q[0] < 90); if (tr.length > 1 && !still.matches) { const f = tr[0], l = tr.at(-1), v = clamp((f[2] - l[2]) / Math.max(8, l[0] - f[0]), -4, 4); if (Math.abs(v) > .1) roll = { id: a.sheet, v }; } }
  if (a.kind === 'wait' && !a.edit && e.type === 'pointerup') tap(a);
  if (a.kind === 'pan') { const tr = a.tr.filter(q => e.timeStamp - q[0] < 90); if (tr.length > 1) { const f = tr[0], l = tr.at(-1), d = Math.max(8, l[0] - f[0]), v = { x: clamp((l[1] - f[1]) / d, -4, 4), y: clamp((l[2] - f[2]) / d, -4, 4) }; if (Math.hypot(v.x, v.y) > (a.touch ? .12 : 1.3) && !still.matches) glide = a.touch ? v : { x: v.x * .6, y: v.y * .6 }; } saveCam(); }
  settleLate(); touch();
}
board.addEventListener('pointerup', pointerEnd); board.addEventListener('pointercancel', pointerEnd);
function cancelAct() { clearTimeout(holdT); if (act?.kind === 'pen') { const a = act; if (a.before || (performance.now() - a.t0 > 300 && a.pts.length > 40)) endPen(a); act = null; return; } if (act?.from) { for (const [id, f] of act.from) { const i = items.get(id); if (i) { Object.assign(i, f); repaint(id); } } } lasso.hidden = true; board.classList.remove('pan', 'drag'); act = null; }
/* Ручку не потянули, а просто нажали. У невысокого предмета ручки занимают почти всё место, поэтому нажатие внутри него это нажатие на него самого */
function tapGrip(a) { act = null; const i = sel.size === 1 && items.get([...sel][0]), p = a.w0; if (i && p.x > i.x && p.y > i.y + slip(i) && p.x < i.x + iw(i) && p.y < i.y + slip(i) + ih(i)) tap({ ...a, id: i.id, part: isGroup(i) ? 'frame' : 'card', todo: -1, link: null, strip: false }); }
const tinyAt = p => { const m = 8 / cam.z; return allHere().filter(i => i.k !== 'group' && i.k !== 'ink' && (i.k === 'text' ? TEXT * i.s * cam.z < 3.2 : iw(i) * cam.z < TINY) && p.x > i.x - m && p.x < i.x + iw(i) + m && p.y > i.y - m && p.y < i.y + ih(i) + m).sort((a, b) => b.z - a.z)[0]; };
function tap(a) {
  const t = performance.now(), was = tapped, soon = t - was.t < 430 && Math.hypot(a.x0 - was.x, a.y0 - was.y) < 26, line = a.line || (items.get(a.id)?.k === 'ink' && a.id), under = a.line ? a.id : a.under;
  /* рисунок поверх предмета: первое нажатие выбирает рисунок, второе то, что под ним, а двойное сразу открывает то, что под ним */
  if (line) { if (pickMode || a.shift) { toggle(under || line); return; } if (under && soon && was.id === line) { tapped = { t: 0 }; openAny(under, { x: a.x0, y: a.y0 }); return; } tapped = { id: line, t, x: a.x0, y: a.y0 }; select([under && sel.size === 1 && sel.has(line) ? under : line]); return; }
  const id = a.id, it = items.get(id), twice = id === was.id && soon; tapped = { id, t: twice ? 0 : t, x: a.x0, y: a.y0 };
  if (!id) { const near = pickMode ? null : tinyAt(a.w0); if (near) { flyTo(camFor(bounds([near]), 1 / near.s), 700); return; }
    if (twice && !a.touch && !pickMode) newCard(a.w0); else if (!pickMode && !a.shift) select([]); return; }
  if (pickMode || a.shift) { toggle(id); return; } if (a.todo >= 0) { tapped.t = 0; flip(it, a.todo); return; } if (a.link) { const l = el('a'); l.href = a.link; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.click(); return; }
  if (isGroup(it) && a.part === 'frame') { const n = tinyAt(a.w0); if (n) { flyTo(camFor(bounds([n]), 1 / n.s), 700); return; } }
  if (isGroup(it)) { if (twice && a.part === 'tab') flyTo(camFor(bounds([it]), 4)); else if (twice && !a.touch) newCard(a.w0); else select([id]); return; }
  if (twice || ((a.touch || (a.strip && it.fr)) && sel.size === 1 && sel.has(id)) || (words(it) && left.id === id && t - left.t < 500)) openAny(id, { x: a.x0, y: a.y0 }); else select([id]);
}
function flip(it, n) { const before = keep([it.id]), r = clone(linesOf(it)); if (!r[n]) return; if (r[n].d) delete r[n].d; else r[n].d = 1; it.r = r; repaint(it.id); commit(before); }
function startPinch() { const [a, b] = [...P.values()]; act = { kind: 'pinch', lim: [ZMIN, Math.max(zoomTop(), cam.z)], d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), z: cam.z, w: toWorld((a.x + b.x) / 2, (a.y + b.y) / 2) }; }
function pinch() { const [a, b] = [...P.values()]; if (!b) return; const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2; cam.z = clamp(act.z * Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) / act.d, act.lim[0], act.lim[1]); cam.x = act.w.x - (cx - W / 2) / cam.z; cam.y = act.w.y - (cy - H / 2) / cam.z; moving(); touch(); }
/* Щипок двумя пальцами на трекпаде. Chrome присылает его как колесо с ctrlKey, где deltaY это -100·ln(масштаб пальцев), а Safari на Маке своими событиями gesture со scale.
   Пальцы на трекпаде проходят меньше, чем на экране телефона, поэтому быстрый щипок усиливается, а медленный остаётся точным.
   Ловим его на всей странице: над кнопками и шапкой браузер иначе увеличил бы саму страницу, и доска в ней застряла бы */
let padT = -1e4, padS = 0, mouseAt = null;
function padZoom(x, y, ln, t) {
  if (locked || !ln) return; fly = glide = roll = null; const v = Math.abs(ln) / clamp(t - padT, 8, 40); padT = t;
  const z = zoomClamp((zoomer?.z || cam.z) * Math.exp(ln * (1.2 + 1.2 * clamp((v - .0006) / .0045, 0, 1)))); if (still.matches) zoomAt(x, y, z); else { zoomer = { x, y, z, ms: 26 }; touch(); }
}
doc.addEventListener('wheel', e => { if (!e.ctrlKey || e.deltaMode || Math.abs(e.deltaY) >= 50) return; e.preventDefault(); e.stopPropagation(); padZoom(e.clientX, e.clientY, -e.deltaY / 100, e.timeStamp); }, { passive: false, capture: true });
doc.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') mouseAt = { x: e.clientX, y: e.clientY }; }, { passive: true, capture: true });
/* На айфоне такие же события идут вместе с касаниями, там щипок уже считает pinch() */
const byTouch = () => finger.matches || [...P.values()].some(p => p.finger);
doc.addEventListener('gesturestart', e => { e.preventDefault(); padS = byTouch() ? 0 : e.scale || 1; if (padS) padT = e.timeStamp; }, { passive: false });
doc.addEventListener('gesturechange', e => { e.preventDefault(); if (!padS || !(e.scale > 0) || byTouch()) return; const q = mouseAt || (Number.isFinite(e.clientX) ? { x: e.clientX, y: e.clientY } : { x: W / 2, y: H / 2 }), ln = Math.log(e.scale / padS); padS = e.scale; padZoom(q.x, q.y, ln, e.timeStamp); }, { passive: false });
doc.addEventListener('gestureend', e => { e.preventDefault(); padS = 0; }, { passive: false });
board.addEventListener('wheel', e => {
  e.preventDefault(); if (locked || (!e.ctrlKey && !e.metaKey && (padS || e.timeStamp - padT < 120))) return; fly = glide = null; const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? H : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
  if (e.timeStamp - zoomSrc.t > 220) { const n = e.target.closest?.('.card.memo'); zoomSrc.mouse = e.deltaMode === 1 || (!dx && Math.abs(dy) >= 40 && Math.abs(Math.abs(e.wheelDeltaY) - 3 * Math.abs(dy)) > 2); zoomSrc.leaf = n && n._max && !n._far && !pen.on && (n === T?.n || sel.has(n.dataset.id)) ? n.dataset.id : null; } zoomSrc.t = e.timeStamp;
  /* колесо над выбранной заметкой листает её текст, над остальным меняет масштаб */
  const lf = zoomSrc.leaf, li = lf && items.get(lf), ln = li && nodes.get(lf); if (ln && !e.ctrlKey && !e.metaKey && !e.shiftKey) { if (zoomSrc.mouse && !still.matches) roll = { id: lf, to: clamp((roll?.id === lf && roll.to != null ? roll.to : tops.get(lf) || 0) + dy / (cam.z * li.s), 0, ln._max) }; else { roll = null; leafBy(lf, dy); } touch(); return; }
  if (e.ctrlKey || e.metaKey) { zoomer = null; zoomAt(e.clientX, e.clientY, zoomClamp(cam.z * Math.exp(-clamp(dy, -60, 60) * .011))); }
  else if (zoomSrc.mouse && !e.shiftKey) { const z = zoomClamp((zoomer?.z || cam.z) * Math.exp(-clamp(dy, -240, 240) * .0018)); if (still.matches) zoomAt(e.clientX, e.clientY, z); else { zoomer = { x: e.clientX, y: e.clientY, z }; touch(); } }
  else { cam.x += (e.shiftKey && !dx ? dy : dx) / cam.z; cam.y += (e.shiftKey && !dx ? 0 : dy) / cam.z; moving(); touch(); }
}, { passive: false });
board.addEventListener('contextmenu', e => { if (e.target !== renameIn && !e.target.closest('.edit')) e.preventDefault(); }); board.addEventListener('dragstart', e => e.preventDefault());
function edgePan(dt) {
  const m = act.touch ? 34 : 26, f = (v, min, max) => v < min + m ? (v - min - m) / m : v > max - m ? (v - max + m) / m : 0, x = clamp(f(act.x, 0, W), -1.5, 1.5), y = clamp(f(act.y, topIn(), H), -1.5, 1.5);
  if (!x && !y) { act.arm = true; return false; } if (!act.arm) return false; cam.x += x * dt * .7 / cam.z; cam.y += y * dt * .7 / cam.z; return true;
}
function raise(ids) { for (const id of [...ids].sort((a, b) => items.get(a).z - items.get(b).z)) { const i = items.get(id); i.z = ++topZ; const n = nodes.get(id); if (n) n.style.zIndex = i.z; } }
function startDrag() {
  if (!sel.has(act.id)) select([act.id]); act.kind = 'drag'; act.ids = expand(sel).filter(alive); act.before = keep(act.ids);
  act.from = new Map(act.ids.map(id => { const i = items.get(id); return [id, { x: i.x, y: i.y }]; })); raise(act.ids); board.classList.add('drag'); touch();
}
function groupAt(x, y, skip) { let r = null; for (const g of items.values()) if (g.k === 'group' && here(g) && g.id !== skip && x >= g.x && y >= g.y && x <= g.x + g.w && y <= g.y + g.h && (!r || g.w < r.w)) r = g; return r?.id || null; }
function drag() {
  const p = toWorld(act.x, act.y), dx = p.x - act.w0.x, dy = p.y - act.w0.y; act.hot = null;
  for (const [id, f] of act.from) { const i = items.get(id); if (!i) continue; i.x = f.x + dx; i.y = f.y + dy; const n = nodes.get(id); if (n) place(n, i); }
  for (const id of sel) { const i = items.get(id); if (i && i.k !== 'group') { act.hot = groupAt(i.x + iw(i) / 2, i.y + ih(i) / 2); break; } }
}
function endDrag(a) { for (const id of sel) { const i = items.get(id); if (!i || i.k === 'group') continue; if (i.k === 'ink') { if (!sel.has(i.o)) rehome(i); } else i.g = homeGroup(i); } act = null; commit(a.before); }
/* Угол меняет размер целиком вместе с содержимым, сторона растягивает: своя едет за пальцем, противоположная стоит на месте */
function startSize(h) {
  const ids = expand(sel).filter(alive), b = bounds([...sel].map(i => items.get(i)).filter(Boolean)); if (!b) { act = null; return; } act.kind = 'size'; act.h = h; act.before = keep(ids); act.b = b;
  act.from = new Map(ids.map(id => { const { x, y, w, h, s, aw, ah } = items.get(id); return [id, { x, y, w, h, s, aw, ah }]; }));
  act.slim = 40; const t = h.length === 1 && ids.length === 1 && items.get(ids[0]).k === 'text' && nodes.get(ids[0]);  /* надпись нельзя сделать уже её самого длинного слова, иначе оно порвётся. Длинные адреса рвать можно */
  if (t) { t.classList.add('tight'); const w = t.offsetWidth; t.classList.remove('tight'); if (w < 620) act.slim = Math.max(40, w + 1); }
  const c = { x: b.x + (h.includes('w') ? 0 : b.w), y: b.y + (h.includes('n') ? 0 : b.h) }; act.off = { x: c.x - act.w0.x, y: c.y - act.w0.y };
  if (h.length === 2) { act.an = { x: b.x + (h[1] === 'e' ? 0 : b.w), y: b.y + (h[0] === 's' ? 0 : b.h) }; act.dv = { x: c.x - act.an.x, y: c.y - act.an.y }; }
}
function scaleFrom(from, an, f) { for (const [id, o] of from) { const i = items.get(id); if (!i) continue; const ay = i.o && !from.has(i.o) ? an.y - slip(i) : an.y; i.x = an.x + (o.x - an.x) * f; i.y = ay + (o.y - ay) * f; if (i.k === 'group') { i.w = o.w * f; i.h = o.h * f; } else i.s = o.s * f; const n = nodes.get(id); if (n) place(n, i); } }
function size() {
  if (!act.live) return;   const p = toWorld(act.x, act.y); p.x += act.off.x; p.y += act.off.y; const b = act.b;
  if (act.h.length === 2) { const d = act.dv, f = ((p.x - act.an.x) * d.x + (p.y - act.an.y) * d.y) / (d.x ** 2 + d.y ** 2); scaleFrom(act.from, act.an, Math.max(f, 14 / cam.z / Math.max(b.w, b.h))); return; }
  const i = items.get([...act.from.keys()][0]); if (i) stretch(i, act.h, p, b);
}
function stretch(i, e, p, b) {
  const g = isGroup(i), txt = i.k === 'text', memo = i.k === 'memo', n = nodes.get(i.id); if (i.fr && (e === 'n' || e === 's')) i.ah = null;  /* высоту рамки выбрали сами: больше она с текстом не растёт */
  if (e === 'e' || e === 'w') { const w = e === 'e' ? p.x - b.x : b.x + b.w - p.x; i.w = g ? Math.max(60 / cam.z, w) : clamp(w / i.s, txt ? act?.slim || 40 : i.fr ? 90 : memo ? 110 : 150, txt || memo ? 4000 : 900); if (e === 'w') i.x = b.x + b.w - iw(i); }
  else { const h = e === 's' ? p.y - b.y : b.y + b.h - p.y; i.h = g ? Math.max(50 / cam.z, h) : clamp(h / i.s, i.fr ? 44 : memo ? 84 : 120, memo ? 1e5 : 1200); if (e === 'n') i.y = b.y + b.h - ih(i); }
  if (n) { n.style.setProperty('--w', i.w + 'px'); n.style.setProperty('--h', i.h + 'px'); if (txt) { i.aw = 0; n.classList.add('fix'); i.h = n.offsetHeight; } if (!txt) fitName(n, i, (memo ? i.nm : label(i)) || 'Без названия'); if (memo) fitMemo(n, i); place(n, i); }
}
function endSize(a) { act = null; const g = items.get([...a.from.keys()][0]); if (a.h.length === 1 && isGroup(g)) regroup(g, a.before); commit(a.before); }
/* Рамку группы растянули или сжали: кто теперь внутри, тот и в группе */
function regroup(g, before) {
  for (const i of items.values()) { if (!here(i) || isGroup(i) || i.o) continue; const x = i.x + iw(i) / 2, y = i.y + ih(i) / 2, inn = x >= g.x && y >= g.y && x <= g.x + g.w && y <= g.y + g.h, to = inn ? i.g || g.id : i.g === g.id ? null : i.g; if (to !== i.g) { if (!before.has(i.id)) before.set(i.id, { ...i }); i.g = to; } }
}
function scaleSel(f) { const ids = expand(sel).filter(alive), b = bounds([...sel].map(i => items.get(i)).filter(Boolean)); if (!b) return; const before = keep(ids); scaleFrom(before, { x: b.x + b.w / 2, y: b.y + b.h / 2 }, f); commit(before); }
function lassoMove() {
  const p = toWorld(act.x, act.y), x = Math.min(p.x, act.w0.x), y = Math.min(p.y, act.w0.y), w = Math.abs(p.x - act.w0.x), h = Math.abs(p.y - act.w0.y), s = toScreen(x, y);
  lasso.hidden = false; lasso.style.transform = `translate(${s.x}px,${s.y}px)`; lasso.style.width = w * cam.z + 'px'; lasso.style.height = h * cam.z + 'px';
  const hit = allHere().filter(i => i.k === 'group' ? i.x >= x && i.y >= y && i.x + i.w <= x + w && i.y + i.h <= y + h : i.x < x + w && i.y + slip(i) < y + h && i.x + iw(i) > x && i.y + slip(i) + ih(i) > y && (i.k !== 'ink' || i.l.some(l => { for (let n = 0; n < l.length; n += 2) { const a = i.x + l[n] * i.s, b = i.y + slip(i) + l[n + 1] * i.s; if (a > x && b > y && a < x + w && b < y + h) return true; } return false; }))).map(i => i.id);
  const all = [...new Set([...act.base, ...hit])]; if (all.length !== sel.size || all.some(i => !sel.has(i))) select(all);
}

/* ---------- Карточки и группы ---------- */
const newScale = () => cam.z > .28 && cam.z < 3.2 ? 1 : 1 / cam.z;
function freeSpot(w, h, groups, c = toWorld(W / 2, midY()), l = stage ? [...allHere(), stage.box] : allHere(), z = cam.z) {
  const m = 10 / z, hit = (x, y) => { const a = x - w / 2, b = y - h / 2; return l.some(i => { if (a >= i.x + iw(i) + m || a + w <= i.x - m || b >= i.y + ih(i) + m || b + h <= i.y - m - (i.k === 'group' ? 36 / z : i.fr && i.nm ? HAT * i.s : 0)) return false; return groups || i.k !== 'group' || !(a >= i.x + m && b >= i.y + m && a + w <= i.x + i.w - m && b + h <= i.y + i.h - m); }); };
  for (let r = 0; r < 14; r++) for (let k = 0; k < Math.max(1, r * 8); k++) { const a = k / Math.max(1, r * 8) * Math.PI * 2, x = c.x + Math.cos(a) * r * w * .42, y = c.y + Math.sin(a) * r * h * .42; if (!hit(x, y)) return { x, y }; } return c;
}
/* Новый предмет ложится на открытую доску, если не сказано другое */
function put(d) { const it = norm({ z: ++topZ, u: now(), p: S, ...d }, d.id || uid()); if (d._src) it._src = d._src; if (d._up) it._up = true; items.set(it.id, it); it.g = it.g || homeGroup(it); return it; }
const homeGroup = i => isGroup(i) || i.p !== S ? null : groupAt(i.x + iw(i) / 2, i.y + ih(i) / 2);
const middle = it => ({ x: it.x + iw(it) / 2, y: it.y + ih(it) / 2 - (midY() - H / 2) / cam.z, z: cam.z });
const show = it => { const a = toScreen(it.x, it.y), b = toScreen(it.x + iw(it), it.y + ih(it)); if (a.x < 0 || a.y < (S ? headH + 8 : 60) || b.x > W || b.y > H - foot() + 8) flyTo(middle(it)); };
/* Новая карточка: название пишется прямо на ней */
function newCard(at) {
  endText(); const s = newScale(), c = at || freeSpot(CW * s, CH * s), it = put({ k: 'note', x: c.x - CW * s / 2, y: c.y - CH * s / 2, w: CW, h: CH, s, c: 'slate', v: -1, mv: 1 });
  commit(new Map([[it.id, null]])); hint(); show(it); editText(it.id);
}
/* Правка прямо на месте: надпись, заметка или название. T хранит, что сейчас правится, left где правка только что закончилась */
let T = null, left = { t: 0 };
/* Заметка и надпись не открываются, в них сразу пишут. В заметке нажатие на цветную полосу правит название, ниже текст */
const openAny = (id, at) => { const i = items.get(id); if (isGroup(i)) rename(id); else if (words(i)) editText(id, false, at, i.k === 'memo' && at && at.y <= (nodes.get(id)?.querySelector('h3')?.getBoundingClientRect().bottom ?? -1)); else enter(id); };
/* Новая заметка: сначала название, по Enter дальше текст. Размер потом выбирает владелец, сама она не растёт */
function newMemo(at) {
  endText(); const s = newScale(), w = Math.round(clamp((W - 56) / (cam.z * s), 260, 380)), h = 240, c = at ? { x: at.x + w * s / 2 - 30 * s, y: at.y + h * s / 2 - 22 * s } : freeSpot(w * s, h * s), it = put({ k: 'memo', x: c.x - w * s / 2, y: c.y - h * s / 2, w, h, s, c: HUES[items.size % HUES.length] });
  commit(new Map([[it.id, null]])); hint(); show(it); editText(it.id, false, null, true);
}
/* Мелкие буквы править неудобно, поэтому доска сама приближается к заметке до читаемого размера */
function closeUp(it, at) {
  const g = glyph(it), px = g * cam.z; if (px >= 12.5 && px < 64) return; const phone = W < 760, room = W - (phone ? 44 : 170), z = clamp(room / iw(it), 13 / g, 17 / g), fit = iw(it) * z <= room, p = at && toWorld(at.x, at.y), top = topIn() + (phone ? 76 : 96);
  flyTo({ z, x: fit ? it.x + iw(it) / 2 + (phone ? 0 : 32 / z) : Math.max(it.x + (W / 2 - 12) / z, p ? p.x - (W / 2 - 40) / z : -Infinity), y: p ? p.y - (clamp(at.y, top, H * .42) - H / 2) / z : it.y - (top - H / 2) / z }, 420);
}
function editText(id, fresh, at, name) {
  const it = items.get(id); if (!it || !here(it) || isGroup(it) || it.k === 'ink') return; endText(); if (pickMode) setPick(false); if (pen.on) setPen(false); select([]);
  const memo = it.k === 'memo', txt = words(it) && !(memo && name), n = nodes.get(id) || mount(it), x = n.querySelector(txt ? '.tx' : 'h3'); if (!x) return; if (memo) { n._far = false; n.classList.remove('far'); }
  T = { id, txt, n, x, key: memo ? 'nm' : 't', m: txt && !memo ? n : x, before: new Map([[id, fresh ? null : { ...it }]]), mw: Math.max(W < 760 ? (W - 40) / (cam.z * it.s) : it.b ? 620 : 1000, fresh ? 0 : it.w), hist: [], hi: 0 };
  T.m.classList.add('edit'); x.classList.remove('none'); if (T.m === n) n.style.setProperty('--mw', T.mw + 'px'); x.contentEditable = 'true'; x.spellcheck = true; doc.body.classList.add('typing');
  if (txt) B = x; else { x.textContent = it[T.key]; x.classList.remove('no'); n.classList.remove('bare'); try { x.contentEditable = 'plaintext-only'; } catch {} x.oninput = onType; x.onpaste = e => { e.preventDefault(); doc.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' ')); }; }
  x.onblur = () => { if (!T?.hold) endText(); }; x.onfocus = () => { if (T) T.hold = false; }; x.focus({ preventScroll: true }); const g = getSelection(); g.selectAllChildren(x); g.collapseToEnd();
  if (txt) { setCaret(B.lastElementChild, 1e9); const p = at && !fresh && (doc.caretRangeFromPoint?.(at.x, at.y) || (q => q && { startContainer: q.offsetNode, startOffset: q.offset })(doc.caretPositionFromPoint?.(at.x, at.y))); if (p && x.contains(p.startContainer) && p.startContainer !== x) caret(p.startContainer, p.startOffset); T.hist = [snapText()]; }
  if (memo) { sizeText(it, n); closeUp(it, at); } blank(); keepText(); touch();
}
const blank = () => T.x.classList.toggle('blank', !T.x.textContent.replace(/[\n\u200b]/g, '') && (!T.txt || (B.children.length < 2 && (B.firstElementChild?.dataset.t || 'p') === 'p')));
/* После каждой правки: размер, место на экране, сохранение */
function onType() { const it = T && items.get(T.id); if (!it) return; blank(); if (T.txt) tintText(T.n, it); if (!T.txt) fitName(T.n, it, T.x.textContent || 'Название'); if (words(it)) sizeText(it, T.n); keepText(); touch(); clearTimeout(T.t); T.t = setTimeout(saveText, inVault(it.p) ? 150 : 500); if (T.txt) { clearTimeout(T.ht); T.ht = setTimeout(remember, 300); } }
/* Что набрано: t простой текст, r строки с оформлением, если оно есть */
function typed() {
  if (!T.txt) return { t: T.x.textContent.replace(/[\s\u00a0]+/g, ' ').trim().slice(0, 300) };
  const l = readBody(), rich = isRich(l), t = l.map(plain).join('\n'); return { l, t: rich ? t.slice(0, 4000) : t, r: rich ? l : null, none: !t.trim() && !l.some(b => b.t === 'hr') };
}
const isRich = l => l.some(b => b.t !== 'p' || b.c || b.x.some(r => typeof r !== 'string'));
const heavy = v => new TextEncoder().encode(JSON.stringify([v.t, v.r])).length > 230000;
function sizeText(it, n = nodes.get(it.id)) { if (!n) return; if (it.k === 'memo') { fitMemo(n, it); return; } it.w = Math.max(8, n.offsetWidth); it.h = Math.max(20, n.offsetHeight); }
function saveText() {
  if (!T) return; clearTimeout(T.t); const it = items.get(T.id), v = typed(); if (!it) return; if (!T.txt) { if (v.t !== it[T.key]) { it[T.key] = v.t; queueItem(it.id); } return; }
  if ((v.none && it.k !== 'memo') || (v.t === it.t && same(v.r ?? null, it.r)) || heavy(v)) return; it.t = v.t; it.r = v.r; sizeText(it, T.n); queueItem(it.id);
}
/* Где на экране курсор */
function caretBox() { const q = T.txt && range(); return (q && [...q.getClientRects()].find(r => r.height)) || (T.txt && cur(q) ? cur(q) : T.x).getBoundingClientRect(); }
/* Пока пишем, курсор остаётся на виду. На телефоне держим его в верхней половине: клавиатура закрывает низ, а страница об этом узнаёт не всегда */
function keepText() {
  const it = T && items.get(T.id); if (!it) return; if (it.k === 'memo' && T.txt && T.n._max) { const r = caretBox(), b = T.x.getBoundingClientRect(), m = Math.min(10 * b.height / T.x.offsetHeight, b.height / 4), d = r.bottom > b.bottom - m ? r.bottom - b.bottom + m : r.top < b.top + m ? r.top - b.top - m : 0; if (d) { const to = T.x.scrollTop + d * T.x.offsetHeight / b.height; leafTo(T.n, d > 0 && T.n._max - to < 24 ? T.n._max : to); } }
  if (fly) return; const vv = window.visualViewport, full = Math.min(H, vv ? vv.offsetTop + vv.height : H) - 30, end = finger.matches && H > 430 ? Math.min(full, H * .54) : full, top = S ? headH + 14 : 76, right = W - (W < 760 ? 14 : 84);
  const s = toScreen(it.x, it.y), n = T.n.getBoundingClientRect(), q = T.txt && range(), c = caretBox(), y = s.y + c.top - n.top, b = y + c.height, x = s.x + c.left - n.left, e = T.txt && q ? x + 4 : x + c.width;
  if (b > end) cam.y += (b - end) / cam.z; else if (y < top) cam.y -= (top - y) / cam.z; if (x < 12) cam.x -= (12 - x) / cam.z; else if (e > right) cam.x += (e - right) / cam.z;
}
window.visualViewport?.addEventListener('resize', () => { if (T) { keepText(); touch(); } if (M) placeSlash(); });
function endText(pick) {
  if (!T) return; if (T.hold && popShut) closePop(); const { id, txt, key, before, x, n, m, mw } = T, v = typed(), it = items.get(id), memo = it?.k === 'memo'; clearTimeout(T.t); clearTimeout(T.ht); x.oninput = x.onblur = x.onfocus = x.onpaste = null; if (it && txt && !memo) { if (it.aw && n.offsetWidth >= mw - 1) it.aw = 0; sizeText(it, n); if (!it.aw && n.offsetWidth >= mw - 1) it.w = Math.min(it.w, mw); }
  T = B = null; closeSlash(); doc.body.classList.remove('typing'); x.removeAttribute('contenteditable'); m.classList.remove('edit'); x.classList.remove('blank'); if (doc.activeElement === x) x.blur(); getSelection()?.removeAllRanges(); left = { id, t: performance.now() }; if (!it) return;
  if (!txt) { it[key] = v.t; repaint(id); if (memo) sizeText(it, n); commit(before); }
  else if (v.none && !memo) { const was = before.get(id); if (was) { it.t = was.t; it.r = was.r; it.d = now(); commit(before); toast('Пустая надпись убрана', 'Вернуть', takeBack()); } else { dropLocal(id); write('items/' + id, null); recount(); } hint(); touch(); return; }
  else {
    /* в одну запись очень длинный текст не поместится: остаток ложится следующими надписями под этой */
    const [first, ...rest] = heavy(v) ? parts(v.l, memo ? 150000 : 110000) : [v.l]; setLines(it, first); repaint(id); sizeText(it, n); if (!before.get(id)) it.g = homeGroup(it);
    let y = it.y + ih(it) + 24 * it.s; if (memo) for (const q of rest) { const i = put({ k: 'memo', p: it.p, x: it.x, y, w: it.w, h: it.h, s: it.s, c: it.c, fr: it.fr, ah: it.ah, nm: (it.nm || (it.fr ? 'Текст' : 'Без названия')) + ', продолжение' }); setLines(i, q); if (i.ah) { i.h = Math.max(LOW, gauge(i)); i.y = y += HAT * i.s; } y += ih(i) + 24 * it.s; before.set(i.id, null); }
    else for (const q of rest) for (const i of sheets(q, it.p, it.x, y, it.s / DOC)) { i.w = it.w; i.b = it.b; i.c = it.c; i.h = gauge(i); i.y = y; y += ih(i) + 24 * it.s; before.set(i.id, null); } commit(before);
  }
  if (pick) select([id]);
}
function makeGroup() {
  endText(); const ids = [...sel].filter(i => !isGroup(items.get(i))), before = keep(ids), list = ids.map(i => items.get(i)); let b;
  if (list.length) { const o = bounds(list), p = list.reduce((a, i) => a + unit(i), 0) / list.length * 28; b = { x: o.x - p, y: o.y - p, w: o.w + p * 2, h: o.h + p * 2 }; }
  else { const w = Math.min(620, W * .72) / cam.z, h = Math.min(400, (H - topIn() - foot() + 88) * .42) / cam.z, c = freeSpot(w, h + 80 / cam.z, true); b = { x: c.x - w / 2, y: c.y - h / 2, w, h }; }
  const g = put({ k: 'group', ...b, c: HUES[(items.size * 5 + 5) % HUES.length], t: '' }); for (const i of list) if (!ids.includes(i.o)) { i.g = g.id; if (i.o) { i.y += slip(i); i.tt = null; i.o = null; } } before.set(g.id, null); if (pickMode) setPick(false); commit(before); hint(); select([g.id]); show(g); rename(g.id);
}
function ungroup(id) { const ids = expand([id]), before = keep(ids); for (const i of ids) { const it = items.get(i); if (i === id) it.d = now(); else it.g = null; } commit(before); select(ids.filter(i => i !== id)); toast('Группа разобрана, карточки на месте', 'Вернуть', takeBack()); }
function rename(id) { const g = items.get(id); if (!g) return; renameIn.dataset.id = id; renameIn.value = g.t; renameIn.placeholder = 'Название группы'; renameIn.hidden = false; drawGroups(); renameIn.focus({ preventScroll: true }); renameIn.select(); touch(); }
function endRename(ok) { if (renameIn.hidden) return; const id = renameIn.dataset.id, g = items.get(id), v = renameIn.value.trim(); renameIn.hidden = true; if (ok && g && v !== g.t) { const before = keep([id]); g.t = v; commit(before); } touch(); }
renameIn.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { endRename(e.key === 'Enter'); board.focus({ preventScroll: true }); } }; renameIn.onblur = () => endRename(true);
function remove(ids) {
  const all = expand(ids).filter(alive), before = keep(all), t = now(), n = all.filter(i => ids.includes(i) || !items.get(i).o).length; if (!all.length) return; for (const id of all) items.get(id).d = t; commit(before); select([]); hint();
  toast(n === 1 ? 'Удалено, лежит в корзине' : `Удалено: ${n} ${plural(n, 'предмет', 'предмета', 'предметов')}`, 'Вернуть', takeBack());
}

/* ---------- Палитра ---------- */
/* Верхний ряд от белого к чёрному, ниже двенадцать тонов: от почти белых через самые сочные к ночным. У каждого тона своя светлота, при которой он сочнее всего: у жёлтого высокая, у синего низкая */
const VIVID = [['Красный', .615, .225, 22], ['Оранжевый', .68, .19, 42], ['Янтарный', .765, .165, 64], ['Жёлтый', .865, .17, 92], ['Лаймовый', .79, .185, 122], ['Зелёный', .69, .175, 150], ['Бирюзовый', .73, .122, 180], ['Голубой', .74, .13, 218], ['Лазурный', .65, .165, 249], ['Синий', .535, .215, 267], ['Фиолетовый', .56, .215, 300], ['Розовый', .66, .21, 352]];
const TINTS = [[1, 'почти белый'], [.78, 'бледный'], [.54, 'светлый'], [.27, 'мягкий'], [0, ''], [-.19, 'глубокий'], [-.4, 'густой'], [-.61, 'тёмный'], [-.81, 'ночной'], [-1, 'почти чёрный']]; let CHART = null;
function makeChart() {
  const mix = (a, b, k) => a + (b - a) * k, lean = (h, t) => { const d = (95 - h + 540) % 360 - 180; return h + Math.sign(d) * Math.min(Math.abs(d), 20) * t; };  /* к свету тон чуть теплеет, к темноте холодеет, как у красок */
  const out = Array.from({ length: 12 }, (_, i) => [ofLch(1 - i * .0775 - (i ? .01 : 0), 0, 0), i ? i > 10 ? 'Чёрный' : `Серый ${i}` : 'Белый']);
  for (const [k, t] of TINTS) for (const [n, L, C, h] of VIVID) out.push([k > 0 ? ofLch(mix(L, .972, k), .02 + (C - .02) * (1 - k) ** .9, lean(h, k * .35)) : ofLch(mix(L, .225, -k), C * mix(.97, .27, -k), lean(h, k * .3)), t ? `${n}, ${t}` : n]); return out;
}
/* По палитре можно вести пальцем или мышью: live меняет цвет сразу, done записывает, когда отпустили */
function chart(live, done) {
  CHART ||= makeChart(); const box = el('div', 'chart'); let pid = null, was = null; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Палитра');
  for (const [c, name] of CHART) { const b = el('button'); b.type = 'button'; b.style.background = b.dataset.c = c; b.title = name; b.setAttribute('aria-label', name); box.append(b); }
  const hit = e => { const r = box.getBoundingClientRect(), n = box.children.length / 12; return box.children[clamp(Math.floor((e.clientY - r.top) / r.height * n), 0, n - 1) * 12 + clamp(Math.floor((e.clientX - r.left) / r.width * 12), 0, 11)]; }, go = b => { if (b !== was) { was = b; live(b.dataset.c); } };
  box.onpointerdown = e => { if (e.button) return; try { box.setPointerCapture(e.pointerId); } catch {} pid = e.pointerId; was = null; go(hit(e)); }; box.onpointermove = e => { if (pid === e.pointerId) go(hit(e)); }; box.onpointerup = box.onpointercancel = e => { if (pid === e.pointerId) { pid = null; done(); } };
  box.onclick = e => { if (!e.detail && e.target.dataset.c) { was = null; go(e.target); done(); } };  /* с клавиатуры: стрелками ходят, пробелом выбирают */
  box.onkeydown = e => { const l = [...box.children], i = l.indexOf(e.target), d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -12, ArrowDown: 12 }[e.key]; if (!d || i < 0) return; e.preventDefault(); e.stopPropagation(); l[i + d]?.focus(); };
  box.mark = c => { let on = null; for (const b of box.children) { const p = b.dataset.c === c; b.setAttribute('aria-pressed', p); b.tabIndex = -1; if (p) on = b; } (on || box.children[48]).tabIndex = 0; }; return box;
}
/* Цвета, которые владелец подобрал сам и уже использует: их удобно брать ещё раз */
function ownHues() { const known = new Set(CHART.map(r => r[0])), l = new Map(), add = (c, u) => { if (isHex(c) && !known.has(c)) l.set(c, Math.max(l.get(c) || 0, u)); }; add(wall.bg, wall.u); for (const i of items.values()) { add(i.c, i.u); add(i.bg, i.u); } return [...l].sort((a, b) => b[1] - a[1]).slice(0, 12).map(r => r[0]); }
/* Ряд основных цветов, палитра, свои цвета и кнопка «Любой цвет». now() говорит, что выбрано: слово, #цвет, '' без цвета, null если по-разному. extra: что ещё поставить рядом с «Любой цвет» */
function huePick({ quick, none, now, live, done, shown, extra = [] }) {
  const marks = [], show = () => { const c = now(); for (const [b, v] of marks) b.setAttribute('aria-pressed', v === c); ch.mark(c); any.firstChild.style.setProperty('--own', isHex(c) && !CHART.some(r => r[0] === c) ? c : 'transparent'); shown?.(); }, tap = c => { live(c); done(); show(); }, out = [];
  const sw = (to, c, name) => { const b = el('button', c ? '' : 'none'); b.type = 'button'; if (c) b.style.setProperty('--bg', pal(c).bg); b.title = name; b.setAttribute('aria-label', name); b.onclick = () => tap(c); marks.push([b, c]); to.append(b); };
  const ch = chart(c => { live(c); show(); }, () => { done(); show(); }), any = el('label', 'any'), inp = el('input'); let t = 0;
  if (quick) { const a = el('div', 'sw'); for (const c of HUES) sw(a, c, PAL[c].n); if (none) sw(a, '', 'Без цвета'); out.push(a); } out.push(ch); const own = ownHues(); if (own.length) { const a = el('div', 'sw own'); for (const c of own) sw(a, c, 'Ваш цвет ' + c); out.push(a); }
  inp.type = 'color'; inp.setAttribute('aria-label', 'Любой цвет'); const c0 = now(); inp.value = c0 ? pal(c0).bg : skin?.bg || (ink.dark ? '#14214f' : '#ffffff'); any.append(el('i'), 'Любой цвет', inp);
  inp.oninput = () => { live(inp.value.toLowerCase()); show(); clearTimeout(t); t = setTimeout(done, 700); }; inp.onchange = () => { clearTimeout(t); done(); show(); }; const r = el('div', 'row'); r.append(any, ...extra); out.push(r); show(); return out;
}

/* ---------- Окошки с цветом ---------- */
/* popDone: записать то, что ещё только примеряют, окошко могут закрыть посреди выбора. popShut: что сделать, когда оно закрылось */
let popFor = null, popDone = null, popShut = null;
function placePop(btn, wide, seen) {
  pop.hidden = false; const low = !!wide && W < 760; pop.classList.toggle('wide', !!wide); pop.classList.toggle('low', low); pop.style.cssText = ''; if (wide && !toastUndo) $('#toast').hidden = true; if (low) return; const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  let x = clamp(r.left + r.width / 2 - w / 2, 10, innerWidth - w - 10), y = r.bottom + 10 + h < innerHeight ? r.bottom + 10 : Math.max(10, r.top - h - 12);
  /* То, что красят (seen), должно остаться на виду: если палитра его закрывает, она встаёт сбоку */
  const s = seen && !seen.hidden && seen.getBoundingClientRect(); if (s && x < s.right + 8 && x + w > s.left - 8 && y < s.bottom + 8 && y + h > s.top - 8) { const side = s.right + w + 30 < innerWidth ? s.right + 20 : s.left - w - 30 > 0 ? s.left - w - 20 : null; if (side !== null) { x = side; y = clamp(s.top, 10, Math.max(10, innerHeight - h - 10)); } }
  pop.style.left = x + 'px'; pop.style.top = y + 'px';
}
const popCap = t => { const c = el('div', 'cap'), b = el('button', '', 'Готово'); b.type = 'button'; b.onclick = closePop; c.append(el('b', '', t), b); return c; };
const chip = c => { const i = el('i', 'chip'); i.style.background = c; return i; };
function openPop(btn, ids, title) {
  if (popFor === btn && !title) { closePop(); return; } closePop(); popFor = btn; const all = () => ids.map(i => items.get(i)).filter(Boolean), list = all(), flat = list.filter(isCard), bare = flat.length === list.length, box = !title && list.length > 0 && list.every(i => i.fr); let before = null;
  const paintAll = fn => { for (const i of all()) { fn(i); repaint(i.id); if (i.k === 'text') sizeText(i); } }, apply = fn => { popDone?.(); const b = keep(ids); paintAll(fn); commit(b); if (popDone === done) fill(); };
  const live = c => { before ||= keep(ids); paintAll(i => { if (c) i.c = c; if (isCard(i)) i.v = c ? 0 : -1; }); }, done = popDone = () => { if (before) { const b = before, l = all(); before = null; commit(b); if (box && l[0]) store.set('frame', l[0].c); } };
  const now = () => { const l = all(); return l.every(i => isCard(i) && i.v < 0) ? '' : l.every(i => i.c === l[0].c && !(isCard(i) && i.v < 0)) ? l[0].c : null; };
  const fill = () => {
    const extra = []; if (flat.length && !title) {
      const f = el('button', '', 'Своё фото'); extra.push(f); f.onclick = () => pickImage(async file => { toast('Загружаю фото'); const u = await uploadImage(file); if (u) { apply(i => { if (isCard(i)) i.ci = u.p || u.id; }); toast('Фото на карточке'); } });
      if (all().some(i => isCard(i) && i.ci)) { const n = el('button', '', 'Убрать фото'); n.onclick = () => apply(i => { if (isCard(i)) i.ci = null; }); extra.push(n); }
    }
    if (box) { const f = el('button', '', 'Убрать рамку'); f.onclick = () => { closePop(); setFrame(ids, false); }; extra.push(f); }
    pop.replaceChildren(popCap(title || (box ? 'Цвет рамки' : 'Цвет')), ...huePick({ quick: true, none: bare, now, live, done, extra }));
    if (list.every(i => i.k === 'text')) { const w = el('div', 'row'); for (const [t, v] of [['Обычный', 0], ['Жирный', 1]]) { const b = el('button', '', t); b.setAttribute('aria-pressed', all().every(i => i.b === v)); b.onclick = () => apply(i => { i.b = v; }); w.append(b); } pop.append(w); }
  };
  fill(); placePop(btn, true, !title && selBox); if (!title) peek();
}
/* На телефоне палитра встаёт снизу. То, что красят, должно остаться на виду над ней. Потом доска возвращается туда, где была */
function peek() {
  const l = [...sel].map(i => items.get(i)).filter(Boolean), b = l.length && pop.classList.contains('low') && bounds(l); if (!b) return; const top = topIn() + (S ? 16 : 66) + Math.max(...l.map(hatOf)), low = pop.getBoundingClientRect().top - 16, a = toScreen(b.x, b.y), w = b.w * cam.z, h = b.h * cam.z;
  if (a.y >= top && a.y + h <= low && a.x > -w / 3 && a.x + w < W + w / 3) return; const z = Math.min(cam.z, Math.max(40, low - top) / b.h, (W - 24) / b.w), was = { ...cam }, to = { z, x: b.x + b.w / 2, y: b.y + b.h / 2 - ((top + low) / 2 - H / 2) / z }; flyTo(to, 260);
  popShut = () => { const c = fly ? fly.b : cam; if (c.x === to.x && c.y === to.y && c.z === to.z) flyTo(was, 260); };  /* если доску за это время двигали руками, она остаётся где есть */
}
/* Цвет фона открытой доски. Пока выбирают, страница сразу в этом цвете */
function openBg(btn) {
  closePop(); popFor = btn; let c = null, on = false; const own = () => on ? c : S ? items.get(S).bg : wall.bg, done = popDone = () => { if (!on) return; on = false; setBg(c); };
  const live = v => { c = v; on = true; dress(v || undefined); if (!v) dress(S ? bgOf(items.get(S).p) : null); }, reset = el('button', '', S ? 'Как снаружи' : 'Обычный'); reset.type = 'button'; reset.onclick = () => { live(null); done(); openBg(btn); };
  pop.replaceChildren(popCap('Цвет фона'), ...huePick({ now: own, live, done, shown: () => reset.setAttribute('aria-pressed', !own()), extra: [reset] })); placePop(btn, true);
}
/* Любой цвет для строк, которые сейчас пишут. Пока открыта палитра, курсор ждёт на своём месте */
function openInk(list) {
  const me = T, it = items.get(T.id), r = range()?.getClientRects()[0] || list[0].getBoundingClientRect(), set = c => { for (const x of list) tint(x, c); if (it) tintText(me.n, it); }, done = () => { if (T === me) onType(); }, plain = el('button', '', 'Обычный'); closePop(); me.keep = markSel(); me.hold = true; me.x.blur(); popFor = menu;
  const now = () => list.every(x => x.dataset.c === list[0].dataset.c) ? list[0].dataset.c || '' : null; plain.type = 'button'; popShut = () => { if (T !== me || !me.hold) return; me.x.focus({ preventScroll: true }); me.hold = false; backSel(me.keep); };
  const parts = huePick({ now, live: set, done, shown: () => plain.setAttribute('aria-pressed', now() === ''), extra: [plain] }); plain.onclick = () => { set(null); done(); closePop(); }; pop.replaceChildren(popCap('Цвет текста'), ...parts); placePop({ getBoundingClientRect: () => r }, true, me.n);
}
/* Шестерёнка внутри карточки */
function openGear(btn) {
  if (popFor === btn) { closePop(); return; } closePop(); popFor = btn; const it = items.get(S), g = el('div', 'gear'), add = (ic, t, fn, c) => { const b = el('button'); b.innerHTML = icon(ic); b.append(t); if (c) b.append(chip(c)); b.onclick = () => { closePop(); fn(); }; g.append(b); };
  add('paper', 'Цвет фона', () => openBg(btn), 'var(--paper)'); if (it.k !== 'photo') add('color', 'Цвет карточки', () => openPop(btn, [S], 'Цвет карточки'), isCard(it) && it.v < 0 ? 'var(--card)' : pal(it.c).bg);
  if (isCard(it)) { const id = S, set = v => { const b = keep([id]), i = items.get(id); if (!i) return; i.ci = v; commit(b); repaint(id); }; add('photo', 'Своё фото', () => pickImage(async f => { toast('Загружаю фото'); const u = await uploadImage(f); if (u) { set(u.p || u.id); toast('Фото на карточке'); } })); if (it.ci) add('close', 'Убрать фото', () => set(null)); }
  if (saver) add('save', 'Скачать', saveAs); lockItems(it.id, add); add('bin', 'Удалить карточку', () => { const id = S; leave(); remove([id]); }); pop.replaceChildren(g); placePop(btn);
}
function closePop() { const f = popDone, g = popShut; popDone = popShut = null; f?.(); if (!pop.hidden) pop.hidden = true; pop.classList.remove('wide', 'low'); popFor = null; g?.(); }
doc.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && !popFor?.contains(e.target)) closePop(); }, true);
/* ---------- Рисование от руки ---------- */
/* Рисунок такой же предмет доски, как остальные: его можно выбрать, двигать, увеличить и удалить. Линии, проведённые подряд рядом друг с другом,
   складываются в один рисунок, поэтому слово от руки двигается целиком. Рисунок поверх карточки, заметки или текста прикреплён к ним и едет вместе */
const NIBS = { pen: [2.5, 4.5, 8], mark: [12, 20, 32] }, POTS = ['tomato', 'cobalt', 'grass', 'sun', 'plum', 'slate'];
/* Чернила: ручка на белой бумаге и на ночной, маркер на белой и на ночной */
const DYE = { tomato: ['#e23b27', '#ff7a66', '#ff8a76', '#ff5a3c'], cobalt: ['#2f57e6', '#93b3ff', '#86acff', '#5c8fff'], grass: ['#1d8f5b', '#6fdc9f', '#74dba0', '#2fd07c'], sun: ['#ee8413', '#ffc63d', '#ffd23c', '#ffb400'], plum: ['#7a45ab', '#c99ff2', '#c79bf0', '#b36bff'], slate: ['#1a1e3a', '#f1f3ff', '#a3abc6', '#a3abc6'], rose: ['#dd4c81', '#ffa9c6', '#ffa3c4', '#ff6fa3'], sky: ['#2b86cc', '#83ccf5', '#86d0ff', '#3fb4ff'] };
const kept = store.get('pen') || {}, pick1 = (v, l, d) => l.includes(v) || (l === POTS && isHex(v)) ? v : d;
const pen = { on: false, tool: pick1(kept.tool, ['pen', 'mark'], 'pen'), c: { pen: pick1(kept.c?.pen, POTS, 'tomato'), mark: pick1(kept.c?.mark, POTS, 'sun') }, n: { pen: pick1(kept.n?.pen, [0, 1, 2], 1), mark: pick1(kept.n?.mark, [0, 1, 2], 1) }, last: null, stylus: false };
const soft = () => ink.dark ? .45 : .42;  /* маркер просвечивает, текст под ним читается */
/* Чернила на нынешнем фоне: если линия на нём теряется, она чуть светлее или темнее */
const dyes = new Map(), dye = (c, hl) => { const k = c + (hl ? '+' : ''); let v = dyes.get(k); if (!v) { v = DYE[c]?.[(hl ? 2 : 0) + (ink.dark ? 1 : 0)] || c; dyes.set(k, v = legible(v, paperNow(), hl ? skin ? 1.5 : 1.3 : 2, ink.dark)); } return v; };

/* Рисунок по тексту заметки листается вместе с текстом и не вылезает за её края. Его место записано так, будто заметка не пролистана,
   slip говорит, на сколько он сейчас сдвинут. Рисунок поверх полосы с названием или через край заметки держится за саму заметку */
const capOf = m => m.fr ? 0 : (nodes.get(m.id)?._cap ?? 45) * m.s;
const onSheet = (i, m) => { const e = 8 * m.s; return i.x > m.x - e && i.x + iw(i) < m.x + iw(m) + e && i.y > m.y + capOf(m) - e && i.y + ih(i) < m.y + ih(m) + e; };
const textOf = i => { if (i.k !== 'ink' || !i.o || i.tt === 0) return null; const m = items.get(i.o); return m?.k === 'memo' && !m.d && (i.tt || onSheet(i, { ...m, h: 1e9 })) ? m : null; };
const slip = i => { const m = i.o ? textOf(i) : null; return m ? -(tops.get(m.id) || 0) * m.s : 0; };
/* Рисунок сдвинули сам по себе: на чём он теперь лежит, к тому и относится */
function rehome(i) { i.y += slip(i); i.tt = 0; i.o = ownerOf(i); const m = items.get(i.o); if (m?.k === 'memo') { if (onSheet(i, m)) { i.tt = 1; i.y -= slip(i); } } else i.tt = null; i.g = i.o ? null : homeGroup(i); }
/* Линия это числа подряд: x, y, x, y. Рисуется плавно через середины отрезков */
function trace(p, l) {
  p.moveTo(l[0], l[1]); if (l.length < 4) { p.lineTo(l[0] + .01, l[1]); return; }
  for (let i = 2; i < l.length - 2; i += 2) p.quadraticCurveTo(l[i], l[i + 1], (l[i] + l[i + 2]) / 2, (l[i + 1] + l[i + 3]) / 2); p.lineTo(l.at(-2), l.at(-1));
}
const pathOf = i => { if (i._l !== i.l) { const p = new Path2D(); for (const l of i.l) trace(p, l); i._l = i.l; i._p = p; } return i._p; };
function drawInks() {
  const c = inkC.getContext('2d'), a = act?.kind === 'pen' ? act : null, l = []; if (inkC._full) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, inkC.width, inkC.height); inkC._full = false; }
  for (const i of items.values()) { if (i.k !== 'ink' || !here(i)) continue; const k = i.s * cam.z, m = textOf(i), s = toScreen(i.x, i.y + slip(i)); let r = null; if (m) { const a = toScreen(m.x, m.y + capOf(m)), b = toScreen(m.x + iw(m), m.y + ih(m)); r = [Math.max(a.x, -9), Math.max(a.y, -9), Math.min(b.x, W + 9), Math.min(b.y, H + 9)]; if (r[2] <= r[0] || r[3] <= r[1] || s.y > r[3] || s.y + i.h * k < r[1]) continue; }
    if (s.x > W || s.y > H || s.x + i.w * k < 0 || s.y + i.h * k < 0 || Math.max(i.w, i.h) * k < 1) continue; l.push([i, s, k, r]); }
  if (!l.length && !a) return; inkC._full = true; l.sort((a, b) => a[0].z - b[0].z); c.lineCap = c.lineJoin = 'round';
  for (const [i, s, k, r] of l) {
    if (r) { c.save(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.beginPath(); c.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]); c.clip(); }
    c.strokeStyle = dye(i.c, i.hl); c.globalAlpha = i.hl ? soft() : 1;
    if (Math.max(i.w, i.h) * k < 2e4) { c.setTransform(k * dpr, 0, 0, k * dpr, s.x * dpr, s.y * dpr); c.lineWidth = Math.max(i.lw, .9 / k); c.stroke(pathOf(i)); } else drawHuge(c, i, s, k);
    if (r) c.restore();
  }
  if (a?.pts) { const s = toScreen(a.w0.x, a.w0.y), k = cam.z / a.z0, p = new Path2D(); trace(p, a.pts); c.setTransform(k * dpr, 0, 0, k * dpr, s.x * dpr, s.y * dpr); c.strokeStyle = dye(a.c, a.hl); c.globalAlpha = a.hl ? soft() : 1; c.lineWidth = a.lw; c.stroke(p); }
  if (a?.before) { c.setTransform(dpr, 0, 0, dpr, 0, 0); c.globalAlpha = 1; c.strokeStyle = dye('slate'); c.lineWidth = 2; c.beginPath(); c.arc(a.x, a.y, a.touch ? 15 : 10, 0, 7); c.stroke(); }
  c.globalAlpha = 1;
}
/* Сильно приближенный рисунок больше экрана: рисуются только отрезки рядом с экраном, числа остаются точными */
function drawHuge(c, i, s, k) {
  const w = i.lw * k, m = w / 2 + 40; c.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (w > 3e5) { const x = (W / 2 - s.x) / k, y = (H / 2 - s.y) / k; if (i.l.some(l => gapTo(l, x, y) < i.lw / 2)) { c.fillStyle = c.strokeStyle; c.fillRect(0, 0, W, H); } return; }
  c.lineWidth = w; c.beginPath();
  for (const l of i.l) for (let n = 0; n < Math.max(1, l.length - 2); n += 2) {
    let a = s.x + l[n] * k, b = s.y + l[n + 1] * k, d = s.x + (l[n + 2] ?? l[n]) * k, e = s.y + (l[n + 3] ?? l[n + 1]) * k, t0 = 0, t1 = 1; const u = d - a, v = e - b;
    for (const [p, q] of [[-u, a + m], [u, W + m - a], [-v, b + m], [v, H + m - b]]) { if (!p) { if (q < 0) t1 = -1; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p); }
    if (t0 <= t1) { c.moveTo(a + u * t0, b + v * t0); c.lineTo(a + u * t1 + .01, b + v * t1); }
  }
  c.stroke();
}
const toSeg = (x, y, a, b, c, d) => { const u = c - a, v = d - b, q = u * u + v * v, t = q ? clamp(((x - a) * u + (y - b) * v) / q, 0, 1) : 0; return Math.hypot(x - a - u * t, y - b - v * t); };
function gapTo(l, x, y) { if (l.length < 4) return Math.hypot(x - l[0], y - l[1]); let m = Infinity; for (let i = 2; i < l.length; i += 2) m = Math.min(m, toSeg(x, y, l[i - 2], l[i - 1], l[i], l[i + 1])); return m; }
/* Пролистанная часть рисунка спрятана за краем заметки, её не задеть */
const seenAt = (i, p) => { const m = textOf(i); return !m || (p.y > m.y + capOf(m) && p.y < m.y + ih(m) && p.x > m.x && p.x < m.x + iw(m)); };
/* Рисунок под пальцем: попасть надо в саму линию, r запас в точках экрана */
function inkAt(p, r) {
  let best = null; for (const i of items.values()) {
    if (i.k !== 'ink' || !here(i) || (best && best.z > i.z) || Math.max(i.w, i.h) * i.s * cam.z < 10 || !seenAt(i, p)) continue; const m = r / cam.z / i.s + i.lw / 2, x = (p.x - i.x) / i.s, y = (p.y - i.y - slip(i)) / i.s;
    if (x > -m && y > -m && x < i.w + m && y < i.h + m && i.l.some(l => gapTo(l, x, y) < m)) best = i;
  } return best;
}
/* К чему относится рисунок: предмет под его серединой. Обводка вокруг нескольких сразу остаётся сама по себе */
function ownerOf(i) {
  const w = iw(i), h = ih(i), x = i.x + w / 2, y = i.y + h / 2, m = 18 / cam.z, more = 120 / cam.z; let r = null, inn = false;
  for (const q of items.values()) {
    if (!here(q) || isGroup(q) || q.k === 'ink') continue; const a = iw(q), b = ih(q); if (x < q.x - m || y < q.y - m || x > q.x + a + m || y > q.y + b + m || w > Math.max(a * 1.5, a + more) || h > Math.max(b * 1.5, b + more)) continue;
    const full = x >= q.x && y >= q.y && x <= q.x + a && y <= q.y + b; if (!r || (full && !inn) || (full === inn && q.z > r.z)) { r = q; inn = full; }
  } return r?.id || null;
}

function startPen() {
  const a = act, hl = pen.tool === 'mark', kit = hl ? 'mark' : 'pen'; stopMotion(); if (pen.stylus && P.get(a.pid)?.finger) { a.pan = true; return; }  /* рисуют стилусом: ладонь и пальцы только двигают доску */
  Object.assign(a, { kind: 'pen', t0: performance.now(), z0: cam.z, id: null }); if (pen.tool === 'wipe') { a.before = new Map(); a.at = a.w0; rub(a.w0); } else Object.assign(a, { pts: [0, 0], hl, c: pen.c[kit], lw: NIBS[kit][pen.n[kit]] }); touch();
}
function movePen(e) {
  const a = act, l = e.getCoalescedEvents?.() || [];
  for (const q of l.length ? l : [e]) {
    const p = toWorld(q.clientX, q.clientY); if (a.before) { const n = Math.ceil(Math.hypot(p.x - a.at.x, p.y - a.at.y) * cam.z / 6) || 1; for (let i = 1; i <= n; i++) rub({ x: a.at.x + (p.x - a.at.x) * i / n, y: a.at.y + (p.y - a.at.y) * i / n }); a.at = p; continue; }
    const x = (p.x - a.w0.x) * a.z0, y = (p.y - a.w0.y) * a.z0; if (Math.hypot(x - a.pts.at(-2), y - a.pts.at(-1)) >= .8) a.pts.push(x, y);
  } touch();
}
/* Ластик убирает линию целиком. От рисунка из нескольких линий остаются остальные */
function rub(p) {
  const r = (act.touch ? 14 : 9) / cam.z; for (const i of [...items.values()]) {
    if (i.k !== 'ink' || !here(i) || !seenAt(i, p)) continue; const m = r / i.s + i.lw / 2, x = (p.x - i.x) / i.s, y = (p.y - i.y - slip(i)) / i.s; if (x < -m || y < -m || x > i.w + m || y > i.h + m) continue;
    const l = i.l.filter(q => gapTo(q, x, y) > m); if (l.length === i.l.length) continue; if (!act.before.has(i.id)) act.before.set(i.id, { ...i }); if (l.length) fitInk(i, i.x, i.y, i.s, l); else dropLocal(i.id);
  }
}
function endPen(a) {
  if (a.before) { if (a.before.size) commit(a.before); return; } const l = neat(a.pts), n = { k: 'ink', lw: a.lw, hl: a.hl ? 1 : null, c: a.c }; fitInk(n, a.w0.x, a.w0.y, 1 / a.z0, [l]);
  const o = ownerOf(n), m = items.get(o), tt = m?.k === 'memo' ? (onSheet(n, m) ? 1 : 0) : null, lift = tt ? (tops.get(o) || 0) * m.s : 0; n.y += lift; const t = performance.now(), j = pen.last && t - pen.last.t < 1500 ? items.get(pen.last.id) : null; let id;
  if (j && here(j) && j.c === n.c && j.lw === n.lw && j.hl === n.hl && j.o === o && j.tt === tt && Math.abs(j.s / n.s - 1) < .01 && j.l.reduce((s, q) => s + q.length, 0) < 4000 && Math.hypot(Math.max(0, n.x - j.x - iw(j), j.x - n.x - iw(n)), Math.max(0, n.y - j.y - ih(j), j.y - n.y - ih(n))) * cam.z < 60) {
    const was = keep([j.id]), x = (a.w0.x - j.x) / j.s, y = (a.w0.y + lift - j.y) / j.s; fitInk(j, j.x, j.y, j.s, [...j.l, l.map((v, i) => v + (i % 2 ? y : x))]); id = j.id; commit(was);
  } else { const i = put({ ...n, o, tt }); if (o) i.g = null; id = i.id; commit(new Map([[id, null]])); hint(); } pen.last = { id, t };
}
/* Линии заданы от точки X, Y: рамка рисунка подгоняется под них. Шаг в десятую долю точки, чтобы числа не расползались от правки к правке */
function fitInk(i, X, Y, s, ls) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const l of ls) for (let n = 0; n < l.length; n += 2) { a = Math.min(a, l[n]); c = Math.max(c, l[n]); b = Math.min(b, l[n + 1]); d = Math.max(d, l[n + 1]); }
  const m = i.lw / 2, x = Math.floor((a - m) * 10) / 10, y = Math.floor((b - m) * 10) / 10; i.x = X + x * s; i.y = Y + y * s; i.s = s; i.w = Math.max(.5, c + m - x); i.h = Math.max(.5, d + m - y); i.l = ls.map(l => l.map((v, n) => Math.round((v - (n % 2 ? y : x)) * 10) / 10));
}
/* Дрожание пальца сглаживается, лишние точки убираются, а почти прямая линия становится прямой: подчёркивание выходит ровным */
function neat(raw) {
  let p = []; for (let i = 0; i < raw.length; i += 2) p.push([raw[i], raw[i + 1]]);
  for (let n = 0; n < 2 && p.length > 4; n++) p = p.map((q, i) => i && i < p.length - 1 ? [(p[i - 1][0] + q[0] * 2 + p[i + 1][0]) / 4, (p[i - 1][1] + q[1] * 2 + p[i + 1][1]) / 4] : q);
  const [a, b] = p[0], [c, d] = p.at(-1), len = Math.hypot(c - a, d - b), near = clamp(len * .025, 2.5, 8);
  if (len > 60 && p.every(q => toSeg(q[0], q[1], a, b, c, d) < near)) return Math.abs(d - b) < len * .06 ? [a, (b + d) / 2, c, (b + d) / 2] : Math.abs(c - a) < len * .06 ? [(a + c) / 2, b, (a + c) / 2, d] : [a, b, c, d];
  const on = new Uint8Array(p.length); on[0] = on[p.length - 1] = 1; const st = [[0, p.length - 1]], eps = p.length > 3000 ? 1 : .35;
  while (st.length) { const [i, j] = st.pop(); let m = 0, k = 0; for (let n = i + 1; n < j; n++) { const q = toSeg(p[n][0], p[n][1], ...p[i], ...p[j]); if (q > m) { m = q; k = n; } } if (m > eps) { on[k] = 1; st.push([i, k], [k, j]); } }
  const out = []; let way = 0; for (let i = 0; i < p.length; i++) { if (i) way += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (on[i] || way > 14) { out.push(...p[i]); way = 0; } } return out;
}

/* Лоток с ручками вместо нижней панели */
function setPen(on) {
  if (pen.on === on) return; endText(); endRename(true); closePop(); if (on && pickMode) setPick(false); select([]); if (act?.kind === 'pen') cancelAct(); pen.on = on; pen.last = null; pen.stylus = false; if (pen.tool === 'wipe') pen.tool = 'pen';
  doc.body.classList.toggle('drawing', on); board.classList.toggle('pen', on); $('#pens').hidden = !on; if (!on) { if (!toastUndo) $('#toast').hidden = true; touch(); return; } paintPens(); const n = store.get('penhint') || 0; if (n < 2) { store.set('penhint', n + 1); toast(finger.matches ? 'Рисуйте одним пальцем. Двумя можно двигать и приближать доску' : 'Рисуйте мышью. Колесо меняет масштаб, пробел с мышью двигает доску'); } touch();
}
function paintPens() {
  const hl = pen.tool === 'mark', kit = hl ? 'mark' : 'pen', wipe = pen.tool === 'wipe', look = (c, hl) => skin || !DYE[c] ? dye(c, hl) : `light-dark(${DYE[c][hl ? 2 : 0]},${DYE[c][hl ? 3 : 1]})`;
  for (const b of $('#pens .kit').children) { const t = b.dataset.tool; b.setAttribute('aria-pressed', t === pen.tool); if (t !== 'wipe') b.style.setProperty('--tip', look(pen.c[t], t === 'mark')); }
  const set = fn => { if (wipe) pen.tool = kit; fn(); store.set('pen', { tool: pen.tool, c: pen.c, n: pen.n }); paintPens(); }, box = $('#pens .pots'); box.replaceChildren();
  for (const c of POTS) { const b = el('button', 'pot'), i = el('i'); i.style.background = look(c, hl); b.append(i); b.title = c === 'slate' ? (hl ? 'Серый' : 'Чернильный') : PAL[c].n; b.setAttribute('aria-label', 'Цвет: ' + b.title); b.setAttribute('aria-pressed', !wipe && pen.c[kit] === c); b.onclick = () => set(() => { pen.c[kit] = c; }); box.append(b); }
  { const b = el('button', 'pot'), i = el('i', 'rain'), own = !POTS.includes(pen.c[kit]); i.style.setProperty('--own', own ? look(pen.c[kit], hl) : 'transparent'); b.append(i); b.title = 'Другой цвет'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', !wipe && own); b.onclick = () => openPen(b, kit, hl, set); box.append(b); if (popFor?.classList?.contains('pot')) popFor = b; }
  box.append(el('span'));
  for (const [n, t] of [[0, 'Тонко'], [1, 'Средне'], [2, 'Толсто']]) { const b = el('button', 'nib'), i = el('i'), d = [6, 11, 18][n]; i.style.cssText = `width:${d}px;height:${d}px`; b.append(i); b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', !wipe && pen.n[kit] === n); b.onclick = () => set(() => { pen.n[kit] = n; }); box.append(b); }
}
/* Любой цвет для ручки и маркера */
function openPen(btn, kit, hl, set) { if (popFor === btn) { closePop(); return; } closePop(); popFor = btn; pop.replaceChildren(popCap(hl ? 'Цвет маркера' : 'Цвет ручки'), ...huePick({ now: () => pen.c[kit], live: c => set(() => { pen.c[kit] = c; }), done() {} })); placePop(btn, true); }
for (const b of $('#pens .kit').children) b.onclick = () => { pen.tool = b.dataset.tool; pen.last = null; if (pen.tool !== 'wipe') store.set('pen', { tool: pen.tool, c: pen.c, n: pen.n }); paintPens(); };
board.addEventListener('mousedown', e => { if (pen.on) e.preventDefault(); });
$('#p-undo').onclick = () => { pen.last = null; undo(); }; $('#p-done').onclick = () => setPen(false); $('#add-pen').onclick = () => setPen(true);
/* ---------- Копия: рядом или внутрь другой карточки ---------- */
/* «Копия» запоминает выбранное, и внизу появляется строка с кнопкой «Вставить». Строка остаётся на виду на любой доске, пока копию не положат.
   Копия ложится на открытую доску, а если выбрана другая карточка, то прямо внутрь неё. Сами предметы остаются на месте: запоминаются только их номера,
   а содержимое, на любую глубину, берётся в момент вставки.
   clip: ids что скопировано вместе с группой и рисунками, top что из этого выбирали, mine само скопированное и уже вставленное (в них копия не кладётся),
         from с какой доски, hush лежало под замком, up строка видна, mark отпечаток текста, который ушёл в буфер устройства */
let clip = null, clipT = 0; const strip = $('#clip'), many = n => `${n} ${plural(n, 'предмет', 'предмета', 'предметов')}`;
const markOf = s => { s = s.replace(/\r\n?/g, '\n').trim(); let h = 7; for (let i = 0; i < s.length; i++) h = h * 31 + s.charCodeAt(i) | 0; return s.length + ':' + h; };
/* Предметы и всё, что внутри них */
function deep(src) {
  const kids = new Map(), all = [...src], seen = new Set(src); for (const i of items.values()) if (i.p && !i.d && !i._up) { const l = kids.get(i.p); if (l) l.push(i); else kids.set(i.p, [i]); }
  for (const i of all) for (const k of kids.get(i.id) || []) if (!seen.has(k)) { seen.add(k); all.push(k); } return all;
}
/* Точные копии с новыми номерами. at говорит, что поменять у верхних: место, размер, группу. Сначала всё собирается, потом кладётся, поэтому карточку можно вставить и в неё саму */
function sprout(src, to, at) {
  const all = deep(src), top = new Set(src), map = new Map(), used = new Set(), before = new Map(); for (const o of all) { let id; do id = uid(); while (used.has(id) || items.has(id)); used.add(id); map.set(o.id, id); }
  for (const o of all.sort((a, b) => a.z - b.z)) { const id = map.get(o.id); items.set(id, norm({ ...pack(o), z: ++topZ, u: now(), d: 0, g: map.get(o.g) || null, o: map.get(o.o) || null, p: top.has(o) ? to : map.get(o.p), ...(top.has(o) && at(o, map)) }, id)); before.set(id, null); }
  /* у карточек из прошлых версий, в которые ещё не заходили, текст лежит отдельно */
  (async () => { for (const o of all) if (roomy(o) && !o.mv) { const x = await sheetOf(o.id).catch(() => []), id = map.get(o.id); if (x.length && items.has(id)) { bodies.set(id, clone(x)); write('bodies/' + id, { b: x, u: now() }); } } })();
  return { map, before };
}
/* Сразу копия рядом, без вставки: ⌘D */
function duplicate() {
  const was = [...sel], src = expand(was).map(i => items.get(i)).filter(i => i && !i.d && !i._up), d = 26 / cam.z; if (!src.length) return; endText();
  if (vault?.state === 'locked' && deep(src).some(i => i.q)) { askOpen(duplicate, 'Нужен пароль'); return; }
  const { map, before } = sprout(src, S, (o, m) => ({ x: o.x + d, y: o.y + d, g: m.get(o.g) || o.g, o: m.get(o.o) || o.o })); commit(before); select(was.map(i => map.get(i)).filter(Boolean));
}
/* Текстом копия уходит и в буфер устройства: заметку можно вставить в любое другое приложение. Из секретной карточки туда ничего не попадает */
const spoken = l => { let n = 0; return l.map(b => { const s = plain(b); n = b.t === 'ol' ? n + 1 : 0; return b.t === 'li' ? '• ' + s : b.t === 'ol' ? n + '. ' + s : b.t === 'todo' ? `• [${b.d ? 'x' : ' '}] ${s}` : b.t === 'hr' ? '---' : s; }).join('\n'); };
const asText = i => i.k === 'memo' ? [i.nm.trim(), spoken(linesOf(i))].filter(Boolean).join('\n\n') || nameOf(i) : i.k === 'text' ? spoken(linesOf(i)) : nameOf(i);
function copySel() {
  endText(); const ids = expand(sel).filter(i => alive(i) && !items.get(i)._up), top = [...sel].filter(i => ids.includes(i)); if (!top.length) { if (sel.size) toast('Файл ещё загружается. Скопируйте его, когда загрузка закончится'); return; }
  const hush = inVault(S), text = hush ? 'Секретная карточка' : top.map(i => asText(items.get(i))).join('\n\n'), me = clip = { ids, top, mine: new Set(ids), from: S, hush, up: true, mark: markOf(text) };
  try { navigator.clipboard.writeText(text).catch(() => { me.mark = null; }); } catch { me.mark = null; } if (pickMode) { setPick(false); if (!toastUndo) $('#toast').hidden = true; } if (W < 760) select([]); tellClip();
}
addEventListener('blur', () => { if (clip && clip.mark === null) clip.mark = ''; });  /* в буфер записать не вышло: тогда ⌘V кладёт копию, только пока мы отсюда не уходили */
/* Карточка, внутрь которой ляжет копия: выбрана одна, и это не то, что копировали */
const nest = () => { const i = sel.size === 1 ? items.get([...sel][0]) : null; return clip && roomy(i) && !i._up && !clip.mine.has(i.id) ? i.id : null; };
const into = i => { const t = nameOf(i); return t === 'Без названия' ? 'карточку без названия' : `«${t}»`; };
function tellClip() {
  const l = clip ? clip.top.map(i => items.get(i)).filter(Boolean) : []; if (clip && !l.length && !(clip.hush && vault?.state === 'locked')) clip = null;
  const on = !!clip?.up && !locked, [name, where] = strip.querySelectorAll('b,small'), inn = nest(); doc.body.classList.toggle('clipped', on); strip.hidden = !on; if (!on) { name.textContent = where.textContent = strip._k = ''; strip.firstElementChild.replaceChildren(); return; }
  const k = l[0] ? l[0].id + l[0].u : 'замок'; if (strip._k !== k) { strip._k = k; const d = l[0] ? dot(l[0]) : el('div', 'dot t'); if (!l[0]) d.innerHTML = icon('lock'); strip.firstElementChild.replaceWith(d); }
  name.textContent = l.length === 1 ? nameOf(l[0]) : l.length ? many(l.length) : 'Из секретной карточки'; const at = items.get(inn || S); where.textContent = inn || (S && S !== clip.from) ? (nameOf(at) === 'Без названия' ? 'в эту карточку' : 'в ' + into(at)) : S === clip.from ? 'Выберите карточку' : 'на главную доску';
}
$('#clip-in').onclick = () => putClip(); $('#clip-x').onclick = () => { if (clip) clip.up = false; tellClip(); };
async function putClip(sure) {
  clearTimeout(clipT); if (!clip || locked || !ready) return; endText(); endRename(true); cancelAct(); saveTitle(); if (pickMode) setPick(false);
  const me = clip, inn = nest(), to = inn || S, src = me.ids.map(i => items.get(i)).filter(i => i && !i._up);
  if (vault?.state === 'locked' && (inVault(to) || (me.hush && src.length < me.ids.length) || deep(src).some(i => i.q))) { askOpen(() => putClip(sure), 'Нужен пароль'); return; }
  if (!src.length) { clip = null; tellClip(); toast('Того, что вы скопировали, больше нет'); return; }
  if (!sure && !inVault(to) && src.some(i => !i.q && inVault(i.p))) { askBox({ title: 'Вставить без замка?', text: 'Вы копировали под замком, а здесь его нет. Копия будет лежать на Диске без шифра.', button: 'Вставить', fn: () => { closeBox(); putClip(true); } }); return; }
  if (inn && !items.get(inn).mv) await adopt(inn);
  /* Размер остаётся прежним, если рядом лежат предметы такого же размера или копию на этом масштабе хорошо видно. Иначе она вышла бы точкой или больше экрана и становится как новая карточка */
  const b = bounds(src), thing = i => !isGroup(i) && i.k !== 'ink' && i.k !== 'stage', full = src.filter(thing), u = Math.max(...(full.length ? full.map(unit) : src.map(i => isGroup(i) ? i.w / 620 : i.s))), frame = src.some(isGroup), v = inn && camOf(inn), z = inn ? v?.z || 1 / u : cam.z;
  const t = inn && items.get(inn), l = inn ? [...items.values()].filter(i => i.p === inn && !i.d && !i.f) : allHere(); if (t?.a) l.push({ k: 'stage', x: 0, y: 0, s: 1, ...stageBox(t) }); else if (!inn && stage) l.push(stage.box); const kin = l.some(i => thing(i) && unit(i) < u * 3.1 && unit(i) > u / 3.1);
  const a = toScreen(b.x, b.y), e = toScreen(b.x + b.w, b.y + b.h), near = !inn && S === me.from && src.some(i => !i.d) && a.x < W && a.y < H && e.x > 0 && e.y > topIn(), k = u * z, f = near || (k > .13 && k < 6) || (kin && (inn || (k > .03 && k < 20))) ? 1 : (z > .28 && z < 3.2 ? 1 : 1 / z) / u;
  /* Место: рядом с тем, что копировали, если оно на экране, иначе свободное посередине. В неоткрытой карточке там, где на неё смотрели в последний раз */
  const q = Math.max(z, .3 / (u * f)), hat = frame ? 40 / q : 0, w = b.w * f, h = b.h * f + hat, lb = l.length && bounds(l);
  const c = near ? freeSpot(w, h, frame, { x: b.x + b.w * 1.5 + 26 * u, y: b.y + b.h / 2 - hat / 2 }, l, q) : !inn ? freeSpot(w, h, frame, undefined, l, q) : !lb ? v || { x: 0, y: 0 } : freeSpot(w, h, true, v || { x: lb.x + lb.w + 40 * u * f + w / 2, y: lb.y + h / 2 }, l, q), x0 = c.x - w / 2, y0 = c.y - h / 2 + hat;
  const { map, before } = sprout(src, to, (o, m) => { const host = m.get(o.o) || null; return { f: null, g: m.get(o.g) || null, o: host, ...(o.o && !host && { tt: null }), x: x0 + (o.x - b.x) * f, y: y0 + (o.y + (host ? 0 : slip(o)) - b.y) * f, ...(isGroup(o) ? { w: o.w * f, h: o.h * f } : { s: o.s * f }) }; });
  if (!inn) for (const o of src) { const i = items.get(map.get(o.id)); if (isGroup(i) || i.g || i.o) continue; if (i.k === 'ink') rehome(i); else i.g = homeGroup(i); }
  commit(before); const made = me.top.map(i => map.get(i)).filter(Boolean); for (const i of made) me.mine.add(i); me.up = false;
  if (inn) {
    /* отменить можно на той доске, откуда вставляли. Войдут в карточку, и копия будет перед глазами */
    hist.at(-1).sp = S; syncDock(); const r = Math.min(1, (W - 40) / (w * z), (H - 240) / (h * z)); if (lb && (r < 1 || !v || Math.abs(c.x - v.x) * z > W / 2 - w * z / 2 || Math.abs(c.y - v.y) * z > H / 2 - 90 - h * z / 2)) keepCam(inn, { x: c.x, y: c.y, z: z * r });
    tellClip(); toast('Вставлено в ' + into(t), 'Открыть', () => enter(inn, { goto: made })); return;
  }
  hint(); select(made); const p1 = toScreen(x0, y0 - hat), p2 = toScreen(x0 + w, y0 - hat + h); if (p1.x < 0 || p1.y < (S ? headH + 8 : 60) || p2.x > W || p2.y > H - foot() + 8) flyTo(camFor({ x: x0, y: y0 - hat, w, h }, cam.z));
}
/* ---------- Текст в рамке ---------- */
/* Новый текст сразу в рамке. У неё есть название, свой цвет и ручки с четырёх сторон. Рамка растёт вместе с текстом, пока её высоту не выберут руками: дальше лишнее листается внутри, как в заметке.
   В хранилище это заметка с пометкой fr, поэтому всё, что умеет заметка, работает и здесь, а старая версия страницы покажет её обычной заметкой.
   Название стоит ярлычком над левым верхним углом, снаружи: текст от него не сдвигается */
const LOW = 56, SIDE = 18, OVER = 13, HAT = 28, HATFAR = 46;  /* LOW самая низкая рамка, в одну строку. SIDE, OVER поля вокруг текста. HAT высота ярлычка, HATFAR она же издалека */
/* Сколько точек экрана занимает ярлычок над предметом */
const hatOf = i => !i ? 0 : isGroup(i) ? 34 : i.fr ? (i.s * cam.z < .5 ? HATFAR : HAT) * i.s * cam.z : 0;
/* Новая рамка того цвета, который выбирали в прошлый раз */
const frameHue = () => { const c = store.get('frame'); return isHue(c) ? c : 'cobalt'; };
/* Линия видна на любом фоне: если цвет на нём теряется, она чуть светлее или темнее */
const lineOf = c => memo1('line' + c + paperNow(), () => legible(pal(c).bg, paperNow(), 1.9, ink.dark));
function tintFrame(n, it) { const c = lineOf(it.c); n.style.setProperty('--bg', c); n.style.setProperty('--on', pal(c).on); }
/* Высота по последней строке */
function hug(n, it, x) { const l = x.lastElementChild, h = Math.max(LOW, l ? l.offsetTop + l.offsetHeight + 16 : 0); if (Math.abs(h - it.h) > .5) { it.h = h; n.style.setProperty('--h', h + 'px'); } }
function newText(at) {
  endText(); const s = newScale(), phone = W < 760, w = Math.round(clamp((W - 56) / (cam.z * s), 240, phone ? 340 : 400)), room = 120 + HAT, c = at || freeSpot(w * s, room * s);
  const it = put({ k: 'memo', fr: 1, ah: 1, x: at ? at.x - 20 * s : c.x - w * s / 2, y: at ? at.y - 25 * s : c.y - (room / 2 - HAT) * s, w, h: LOW, s, c: frameHue() }); commit(new Map([[it.id, null]])); hint();
  /* на телефоне рамка встаёт повыше: низ экрана займёт клавиатура */
  if (phone) flyTo({ x: it.x + iw(it) / 2, y: it.y + (H / 2 - Math.max(topIn() + 84, H * .24)) / cam.z, z: cam.z }, 240);
  else { const a = toScreen(it.x, it.y), b = toScreen(it.x + iw(it), it.y + 120 * s); if (a.x < 16 || a.y < topIn() + 84 || b.x > W - 84 || b.y > H - 100) flyTo({ x: it.x + iw(it) / 2, y: it.y + 50 * s - (midY() - H / 2) / cam.z, z: cam.z }, 300); }
  editText(it.id);
}
/* Готовый текст сразу в рамке */
function frameWith(l, d) { const it = put({ k: 'memo', fr: 1, ah: 1, w: 340, h: LOW, c: frameHue(), ...d }); setLines(it, trim(l)); it.h = Math.max(LOW, gauge(it)); return it; }
/* Рамка вокруг обычных надписей или обратно. Буквы остаются того же размера и на том же месте, жирные жирными, цветные цветными */
function setFrame(ids, on) {
  const l = ids.map(i => items.get(i)).filter(i => i && !i.d && (on ? i.k === 'text' : i.fr)); if (!l.length) return; endText(); const before = keep(l.map(i => i.id)), bare = [];
  for (const i of l) {
    const r = clone(linesOf(i)).map(b => typeof b.x === 'string' ? { ...b, x: [b.x] } : b), p = i.s;
    if (on) {
      const s = p * TEXT / 17; for (const b of r) { if (b.t === 'hr') continue; if (i.b) b.x = (b.x || []).map(q => typeof q === 'string' ? { s: q, b: 1 } : { ...q, b: 1 }); if (!b.c && i.c !== 'slate') b.c = i.c; }
      Object.assign(i, { k: 'memo', fr: 1, ah: 1, nm: '', aw: null, b: null, s, x: i.x - SIDE * s, y: i.y - OVER * s, w: clamp(Math.ceil(i.w * p / s * 1.03) + SIDE * 2 + 3, 90, 4000), c: frameHue() }); setLines(i, r); i.h = Math.max(LOW, gauge(i));
    } else {
      const s = p * 17 / TEXT, t = i.nm.trim(); if (t) r.unshift({ t: 'h', x: [t] }); if (!r.some(b => b.t === 'hr' || plain(b).trim())) { bare.push(i.id); continue; }
      Object.assign(i, { k: 'text', fr: null, ah: null, nm: null, aw: 0, b: 0, s, x: i.x + SIDE * p, y: i.y + OVER * p, w: Math.max(40, (i.w - SIDE * 2) * p / s), c: 'slate' }); setLines(i, r); i.h = gauge(i);
    }
    tops.delete(i.id); nodes.get(i.id)?.remove(); nodes.delete(i.id);
  }
  if (bare.length === l.length) { remove(bare); return; }  /* без рамки от пустого текста ничего не останется */
  commit(before); select(ids.filter(alive));
}
/* ---------- Фото и файлы ---------- */
const LIMIT = site ? site.limit : 32 * 1024 * 1024;
const whyNot = site ? { full: 'Диск Google заполнен. Освободите место или расширьте хранилище', login: 'Вход закончился. Войдите снова и добавьте файл ещё раз', store_unavailable: 'Нет связи. Добавьте файл, когда интернет появится' } : { too_large: 'Файл больше 32 МБ, в пробную доску он не поместится', unsupported_type: 'Такой файл пробная доска не принимает. Подойдут фото, видео MP4 и WebM, PDF и текст', quota_or_state: 'Место для файлов в пробной доске закончилось', rate_limited: 'Слишком много файлов сразу, добавьте остальные через минуту' };
async function upload(b, type, progress, on = S) {
  if (!assets) { toast('Здесь файлы не загружаются. Откройте доску под своим аккаунтом'); return null; } if (b.size > LIMIT) { toast(whyNot.too_large); return null; }
  for (let n = 0; ; n++) try { return await assets.upload(b, { type, progress, secret: inVault(on) ? rootOf(on) : undefined }); } catch (e) { if (n < 2 && ['store_unavailable', 'upstream_error', 'rate_limited'].includes(e?.code)) { await wait(1200 * (n + 1)); continue; } toast(whyNot[e?.code] || 'Файл не загрузился, попробуйте ещё раз'); return null; }
}
const toBlob = (c, t, q) => new Promise(r => c.toBlob(r, t, q));
async function shrink(src, w, h, max, alpha) { const k = Math.min(1, max / Math.max(w, h)), c = el('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); let b = alpha ? await toBlob(c, 'image/webp', .85) : null; if (!b || b.type !== 'image/webp') b = await toBlob(c, alpha ? 'image/png' : 'image/jpeg', .84); return b; }
/* Для доски из снимка делается лёгкая картинка. Формат айфона HEIC понимает не каждый браузер, поэтому ему такая картинка нужна всегда, а сам снимок лежит нетронутым */
async function lookImage(f) {
  const web = /^image\/(png|jpeg|webp|gif|svg\+xml|avif)$/.test(f.type), small = async (m, w, h) => ({ w, h, prev: (Math.max(w, h) > 1500 && f.type !== 'image/gif') || !web ? await shrink(m, w, h, 1200, web && f.type !== 'image/jpeg') : null });
  try { const m = await createImageBitmap(f), r = await small(m, m.width, m.height); m.close?.(); return r; }
  catch { return new Promise(r => { const i = new Image(), u = URL.createObjectURL(f), end = v => { URL.revokeObjectURL(u); r(v); }; i.onload = () => { const w = i.naturalWidth || 800, h = i.naturalHeight || 600; small(i, w, h).then(end, () => end(web ? { w, h, prev: null } : null)); }; i.onerror = () => end(null); i.src = u; }); }
}
function lookVideo(f) { return new Promise(res => { const v = el('video'), u = URL.createObjectURL(f), t = setTimeout(() => res({ prev: null }), 5000); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.onloadeddata = () => { v.currentTime = Math.min(.4, (v.duration || 1) / 3); }; v.onseeked = async () => { clearTimeout(t); try { res({ w: v.videoWidth, h: v.videoHeight, prev: await shrink(v, v.videoWidth, v.videoHeight, 900) }); } catch { res({ prev: null }); } URL.revokeObjectURL(u); }; v.onerror = () => { clearTimeout(t); res({ prev: null }); }; v.src = u; }); }
let pdfLib = null; const pdf = async () => { if (!pdfLib) { pdfLib = await import(new URL('pdf/pdf.js', doc.baseURI).href); pdfLib.GlobalWorkerOptions.workerSrc = new URL('pdf/pdf.worker.js', doc.baseURI).href; } return pdfLib; };
async function lookPdf(f) { try { const d = await (await pdf()).getDocument({ data: await f.arrayBuffer() }).promise, p = await d.getPage(1), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: 700 / v0.width }), c = el('canvas'); c.width = v.width; c.height = v.height; await p.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: v }).promise; const b = await toBlob(c, 'image/jpeg', .85); d.destroy?.(); return { w: v.width, h: v.height, prev: b }; } catch { return { prev: null }; } }
async function uploadImage(f) { const l = await lookImage(f); if (!l) { toast('Это фото не открылось. Подойдут JPEG, PNG, WebP и GIF'); return null; } const p = l.prev ? await upload(l.prev, l.prev.type) : null; if (l.prev && !p) return null; const o = await upload(f, f.type); return o ? { id: o.id, p: p?.id || null, w: l.w, h: l.h, type: f.type, name: f.name || 'Фото', size: f.size } : null; }
const typeOf = f => { const x = (f.name || '').split('.').pop().toLowerCase(); return f.type && f.type !== 'application/octet-stream' && x !== 'md' ? f.type : ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf', txt: 'text/plain', md: 'text/plain' })[x] || f.type || ''; };
/* Снимки и документы ложатся на ту доску, что открыта сейчас. Если за время загрузки ушли на другую, они всё равно попадут сюда */
async function addFiles(files, at) {
  const list = [...files], bad = [], me = S; if (!list.length) return; endText(); const s = newScale(), cols = Math.ceil(Math.sqrt(list.length)), gap = 26 * s, jobs = []; let c = at, made = [];
  if (!c) { const rows = Math.ceil(list.length / cols), w = (300 * cols + 26 * (cols - 1)) * s, h = (CH * rows + 26 * (rows - 1)) * s, f = freeSpot(w, h); c = { x: f.x - w / 2, y: f.y - h / 2 }; }
  let x = c.x, y = c.y, row = 0, k = 0; const step = (w, h) => { const r = { x, y, p: me }; row = Math.max(row, h * s); x += w * s + gap; if (++k % cols === 0) { x = c.x; y += row + gap; row = 0; } return r; };
  for (const raw of list) {
    const type = typeOf(raw), f = raw.type === type ? raw : new File([raw], raw.name || 'Файл', { type }), name = f.name.replace(/\.[^.]+$/, '');
    if (type === 'text/plain' && f.size < 1e6) { const b = parseText(await f.text()), t = isHead(b[0]) ? plain(b.shift()) : name, l = memoWith(b, { p: me, x: 0, y: 0, s, nm: t }), q = step(420, l.reduce((h, i) => h + i.h + 24, -24)); for (const i of l) { i.x += q.x; i.y += q.y; i.g = homeGroup(i); } commit(new Map(l.map(i => [i.id, null]))); made.push(...l); continue; }
    let img = (site ? /^image\// : /^image\/(png|jpeg|webp|gif|svg\+xml)$/).test(type); const vid = (site ? /^video\// : /^video\/(mp4|webm)$/).test(type), doc1 = type === 'application/pdf'; if (!img && !vid && !doc1 && !site) { bad.push(f.name); continue; } if (f.size > LIMIT) { toast(whyNot.too_large); continue; }
    let l = img ? await lookImage(f) : vid ? await lookVideo(f) : doc1 && f.size < 2e8 ? await lookPdf(f) : { prev: null }; if (!l && site) { img = false; l = { prev: null }; } if (!l) { bad.push(f.name); continue; }
    const r = img ? clamp(l.h / l.w, .3, 2.6) : 0, w = img ? (r > 1 ? 250 : 320) : CW, h = img ? Math.round(w * r) : CH, it = put({ k: img ? 'photo' : 'file', ...step(w, h), w, h, s, c: vid ? 'plum' : 'slate', v: 0, mv: 1, _up: true, _src: img || l.prev ? URL.createObjectURL(l.prev || f) : '' }); if (!img) it.t = name; made.push(it); hint(); touch(); jobs.push([it, f, l]);
  }
  if (made.length && S === me) { const b = bounds(made), a = toScreen(b.x, b.y), z = toScreen(b.x + b.w, b.y + b.h); if (a.x < 0 || a.y < topIn() + 60 || z.x > W || z.y > H - foot() + 8) flyTo(made.length === 1 ? viewOf(made[0]) : camFor(b, cam.z)); }
  if (bad.length) toast(`${bad.length === 1 ? '«' + bad[0] + '»: такой файл' : 'Часть файлов'} пробная доска не принимает. Подойдут фото, видео MP4 и WebM, PDF и текст`);
  for (const [it, f, l] of jobs) {
    const p = l.prev ? await upload(l.prev, l.prev.type, null, me) : null, o = l.prev && !p ? null : await upload(f, f.type, k => { const pc = Math.floor(k * 100); if (pc !== it._pc) { it._pc = pc; const w = nodes.get(it.id)?.querySelector('.wait'); if (w) w.textContent = `Загружаю, ${pc}%`; } }, me); if (!o || it.d) { dropLocal(it.id); hint(); touch(); continue; }
    it.a = { id: o.id, p: p?.id || null, type: f.type, name: f.name, size: f.size, w: l.w || 0, h: l.h || 0 }; delete it._up; delete it._pc; commit(new Map([[it.id, null]])); repaint(it.id);
  }
}
let pickCb = null; const pickImage = cb => { pickCb = cb; $('#in-img').value = ''; $('#in-img').click(); }; $('#in-img').onchange = e => { const f = e.target.files[0]; if (f) pickCb?.(f); };
let askAt = null; const askFiles = at => { askAt = at || null; $('#in-board').value = ''; $('#in-board').click(); }; $('#in-board').onchange = e => addFiles(e.target.files, askAt);
let dragDepth = 0; const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e) && !locked) { e.preventDefault(); dragDepth++; $('#drop').hidden = false; } }); addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); }); addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; if (!locked) addFiles(e.dataTransfer.files, toWorld(e.clientX, e.clientY)); });

/* ---------- Внутри карточки: её название, линия и такая же бесконечная доска ---------- */
const head = $('#head'), title = $('#h-title'); let headH = 0, titleT = 0, stage = null;
const cams = new Map(), camsKept = new Map((store.get('cams') || []).filter(c => Array.isArray(c) && Array.isArray(c[1])));  /* где остановились на каждой доске */
function saveCam() { if (!ready || locked) return; if (S) { keepCam(S, cam); return; } cams.set(S, { ...cam }); store.set('cam', { ...cam }); }
function keepCam(id, c) { cams.set(id, { ...c }); camsKept.delete(id); camsKept.set(id, [c.x, c.y, c.z]); if (camsKept.size > 200) camsKept.delete(camsKept.keys().next().value); store.set('cams', [...camsKept]); }
const okCam = c => c && [c.x, c.y, c.z].every(Number.isFinite) && c.z > 0;
const camOf = id => { const k = camsKept.get(id), c = cams.get(id) || (k && { x: k[0], y: k[1], z: k[2] }); return okCam(c) ? c : null; };
/* Переход на другую доску: id карточки или null для основной */
function go(id) {
  if (pen.on) setPen(false); endText(); endRename(true); cancelAct(); stopMotion(); closePop(); closeSlash(); P.clear(); if (pickMode) setPick(false); select([]); saveTitle(); saveCam(); doc.activeElement?.blur?.();
  for (const n of nodes.values()) n.remove(); nodes.clear(); for (const g of gnodes.values()) { g.f.remove(); g.t.remove(); } gnodes.clear(); stage?.off(); stage = null; note = '';
  S = id; const it = id && items.get(id), c = camOf(id); doc.body.classList.toggle('inside', !!id); head.hidden = !id; dress(); keepSkin();
  if (it) { title.value = it.t; fitTitle(); if (it.a) setStage(it); }
  if (c) Object.assign(cam, c, { z: clamp(c.z, ZMIN, ZMAX) }); else first0(); rebase(); hint(); syncDock(); showState(); if (clip) tellClip(); touch();
}
/* Войти в карточку. Доска вырастает из неё, а при выходе уменьшается обратно */
function enter(id, o = {}) {
  const it = items.get(id); if (!roomy(it) || it._up || !reach(it)) return; if (it.q && vault?.state !== 'open') { if (!o.flat) askOpen(() => enter(id, o), nameOf(it)); return; } const r = !o.flat && nodes.get(id)?.getBoundingClientRect(), seen = cams.has(id) || camsKept.has(id); go(id); if (!o.flat && !o.goto) stage?.n.querySelector('video,audio')?.play().catch(() => {});  /* видео и звук запускаются сразу */
  if (r) grow([{ transform: `translate(${r.left}px,${r.top}px) scale(${r.width / W},${r.height / H})`, opacity: .15 }, { transform: 'none', opacity: 1 }]);
  adopt(id).then(moved => { if (S !== id) return; if (moved && !seen) { first0(); rebase(); } hint(); touch(); if (o.goto) { const l = [].concat(o.goto).map(g => items.get(g)).filter(i => i && here(i)); if (l.length) { select(l.map(i => i.id)); flyTo(l.length === 1 ? viewOf(l[0]) : camFor(bounds(l), 1 / Math.max(...l.map(unit))), 0); } } });
}
/* Куда смотреть, чтобы увидеть предмет. Длинная заметка показывается с начала и читаемым размером */
function viewOf(i) {
  const c = camFor(bounds([i]), isGroup(i) ? 4 : (i.k === 'text' && S ? .8 : 1) / i.s), g = glyph(i); if (i.k !== 'memo' || g * c.z > 11) return c;
  const phone = W < 760, room = W - (phone ? 44 : 170), z = clamp(room / iw(i), 12.5 / g, 17 / g); return { z, x: iw(i) * z <= room ? i.x + iw(i) / 2 + (phone ? 0 : 32 / z) : i.x + (W / 2 - 12) / z, y: i.y - (topIn() + (S ? 24 : 84) - H / 2) / z };
}
function leave() {
  const it = items.get(S); if (!S) return; go(it?.p && reach(items.get(it.p)) ? it.p : null); if (!it || !here(it)) return; const a = toScreen(it.x, it.y), w = iw(it) * cam.z, h = ih(it) * cam.z, k = clamp(Math.min(W / w, H / h), 1, 7);
  if (a.x < W && a.y < H && a.x + w > 0 && a.y + h > 0) grow([{ transform: `translate(${W / 2 - (a.x + w / 2) * k}px,${H / 2 - (a.y + h / 2) * k}px) scale(${k})`, opacity: .15 }, { transform: 'none', opacity: 1 }]);
}
function grow(f) { if (still.matches || !board.animate) return; board.animate(f, { duration: 260, easing: 'cubic-bezier(.2,.8,.25,1)' }); if (S) head.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 }); }
/* Первый вход: вся доска целиком, а если текст при этом мельче читаемого, то от левого верхнего угла */
function first0() {
  Object.assign(cam, { x: 0, y: 0, z: 1 }); const phone = W < 760, l = allHere(), b = bounds(stage ? [...l, stage.first || stage.box] : l); if (!b) return; const m = Math.max(...l.filter(i => i.k !== 'group' && i.k !== 'ink').map(unit), stage ? 1 : 0), top = m > 0 ? Math.max(1, 1 / m) : 1, c = camFor(b, top);
  const s = Math.min(...(S ? l : []).filter(words).map(glyph)), to = Number.isFinite(s) ? Math.min(14 / s, top) : .62 / (m || 1), least = Number.isFinite(s) ? to * .7 : phone && !stage ? to * .8 : 0;
  if (c.z >= least) { Object.assign(cam, c); return; } const x = phone ? 18 : 60; cam.z = to; cam.x = phone || b.w * to > W - x * 2 ? b.x + (W / 2 - x) / to : b.x + b.w / 2; cam.y = b.y + (H / 2 - (S ? headH + 50 : 104)) / to;
}
/* Название карточки. Сохраняется само */
function fitTitle() { title.style.fontSize = ''; const f = parseFloat(getComputedStyle(title).fontSize), k = title.clientWidth * .98 / (longest(title.value) * f); if (k < 1) title.style.fontSize = Math.max(17, f * k).toFixed(1) + 'px'; title.style.height = 'auto'; title.style.height = Math.min(title.scrollHeight, H * .3) + 'px'; const h = head.offsetHeight; if (h !== headH) { headH = h; touch(); } }
function saveTitle() { clearTimeout(titleT); const it = S && items.get(S); if (!it || head.hidden) return; const t = title.value.replace(/\s*\n\s*/g, ' ').trim(); if (t !== it.t) { it.t = t; queueItem(S); if (clip) tellClip(); } }
title.addEventListener('input', () => { fitTitle(); clearTimeout(titleT); titleT = setTimeout(saveTitle, 420); }); title.addEventListener('blur', saveTitle); title.addEventListener('focus', () => { endText(); select([]); });
title.addEventListener('keydown', e => { if ((e.key === 'Enter' && !e.isComposing) || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); title.blur(); board.focus({ preventScroll: true }); } });
$('#h-back').onclick = leave; $('#h-set').onclick = e => { const b = e.currentTarget; endText(); select([]); openGear(b); };

/* Сколько места файл занимает на своей доске, пока она закрыта. Сколько в документе страниц, тогда ещё неизвестно, поэтому с большим запасом */
function stageBox({ k, a }) { const r = a.w && a.h ? a.h / a.w : 0, vid = a.type.startsWith('video/'), pdf = a.type === 'application/pdf', w = k === 'photo' ? (r > 1.3 ? 640 : 900) : vid ? (r > 1.3 ? 560 : 900) : pdf ? 760 : 620; return { w, h: k === 'photo' ? w * (r || .66) : vid ? w * (r || .5625) : pdf ? 1e5 : 250 }; }
/* Снимок, видео или документ лежит на своей доске в самом начале, вокруг него можно писать и класть карточки */
function setStage(it) {
  const a = it.a, n = el('div', 'stage'), box = { k: 'stage', x: 0, y: 0, w: 900, h: 600, s: 1 }, me = stage = { n, box, off() { n.remove(); this.io?.disconnect(); this.doc?.destroy?.(); n.querySelector('video')?.pause(); } }, r = a.w && a.h ? a.h / a.w : 0;
  if (it.k === 'photo') { box.w = r > 1.3 ? 640 : 900; box.h = Math.round(box.w * (r || .66)); const i = el('img'); i.src = blob(a.id); if (a.p) i.onerror = () => { i.onerror = null; i.src = blob(a.p); }; i.alt = it.t || 'Фото'; i.draggable = false; if (!r) i.onload = () => { box.h = box.w * i.naturalHeight / i.naturalWidth; n.style.height = box.h + 'px'; touch(); }; n.append(i); }
  else if (a.type.startsWith('video/')) { box.w = r > 1.3 ? 560 : 900; box.h = Math.round(box.w * (r || .5625)); const v = el('video'); v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.src = blob(a.id); if (a.p) v.poster = blob(a.p); v.onerror = async () => { const r = await fetch(blob(a.id), { headers: { range: 'bytes=0-1' } }).catch(() => null); if (stage === me) { n.classList.add('any'); n.replaceChildren(el('p', '', r?.ok ? 'Это видео в таком браузере не играет. Скачайте его через шестерёнку вверху.' : 'Видео не загрузилось. Проверьте связь и откройте ещё раз.')); } }; n.append(v); }
  else if (a.type.startsWith('audio/')) { box.w = 620; box.h = 96; n.classList.add('doc'); const v = el('audio'); v.controls = true; v.preload = 'metadata'; v.src = blob(a.id); n.append(v); }
  else if (a.type !== 'application/pdf') { box.w = 620; box.h = 250; n.classList.add('doc', 'any'); const b = el('button', 'btn', 'Скачать файл'); b.onclick = () => saveAs(); n.append(el('p', '', `${a.name}, ${sizeOf(a.size)}. Такие файлы доска хранит, но показать внутри не может.`), b); }
  else { box.w = 760; box.h = Math.round(760 * (r || 1.414)); n.classList.add('doc'); n.append(el('p', '', 'Открываю документ')); showPdf(me, a); }
  n.style.width = box.w + 'px'; n.style.height = box.h + 'px'; world.prepend(n); place(n, box);
}
const sizeOf = n => n >= 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' ГБ' : n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' МБ' : Math.max(1, Math.round(n / 1e3)) + ' КБ';
async function showPdf(me, a) {
  const { n, box } = me;
  try {
    const d = me.doc = await (await pdf()).getDocument({ data: await (await fetch(blob(a.id))).arrayBuffer() }).promise; if (stage !== me) { d.destroy?.(); return; } const v1 = (await d.getPage(1)).getViewport({ scale: 1 }), h = Math.round(760 * v1.height / v1.width); n.replaceChildren(); me.first = { ...box, h };
    /* рисуются только страницы рядом с экраном, ушедшие далеко освобождают память */
    const io = me.io = new IntersectionObserver(es => { for (const e of es) { const g = e.target; g._on = e.isIntersecting; if (g._on) draw(g); else if (g.firstChild) { g.firstChild.width = 0; g.replaceChildren(); } } }, { root: board, rootMargin: '700px' });
    const draw = async g => { if (g.firstChild || g._busy) return; g._busy = 1; try { const p = await d.getPage(g._n), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: (W < 760 ? 1100 : 760 * Math.min(2, dpr)) / v0.width }), c = el('canvas'); c.width = v.width; c.height = v.height; await p.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: v }).promise; if (g._on && stage === me) g.replaceChildren(c); } finally { g._busy = 0; } };
    for (let i = 1; i <= d.numPages; i++) { const g = el('div', 'pg'); g._n = i; g.style.height = h + 'px'; n.append(g); io.observe(g); } box.h = d.numPages * (h + 18) - 18; n.style.height = box.h + 'px'; if (!cams.has(S)) { first0(); rebase(); } touch();
  } catch { if (stage === me) n.replaceChildren(el('p', '', 'Документ не открылся здесь. Скачайте его через шестерёнку вверху.')); }
}
async function saveAs() {
  const it = items.get(S); saveTitle(); const base = (label(it) || 'Без названия').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 90), l = allHere().filter(i => !isGroup(i) && i.k !== 'ink').sort((a, b) => a.y - b.y || a.x - b.x);
  if (site && it.a) { toast('Скачиваю'); site.download(it.a.id, it.a.name || base, it.a.size || 0).catch(() => toast('Скачать не получилось. Проверьте связь и попробуйте ещё раз')); return; }
  try { if (it.a) await saver.save({ filename: it.a.name || base, data: await (await fetch(blob(it.a.id))).blob() }); else await saver.save({ filename: base + '.md', data: `# ${it.t || 'Без названия'}\n\n${l.map(i => words(i) ? (i.k === 'memo' && (i.nm || !i.fr) ? `## ${i.nm || 'Без названия'}\n\n` : '') + toMd(linesOf(i)) : `[${nameOf(i)}]`).join('\n\n')}\n` }); } catch (e) { if (e?.code !== 'declined') toast('Скачать не получилось. Попробуйте открыть доску в браузере'); }
}

/* ---------- Текст надписями и перенос из прошлых версий ---------- */
/* Высота надписи до того, как она появится на экране */
function gauge(it) { const n = el('article'); n.dataset.id = it.id; paint(n, it); if (it.k === 'memo') n.style.height = 'auto'; $('#gauge').append(n); const h = n.offsetHeight; n.remove(); return Math.max(20, h); }
function setLines(it, l) { const rich = isRich(l), t = l.map(plain).join('\n'); it.t = rich ? t.slice(0, 4000) : t; it.r = rich ? l : null; }
/* Одна запись в хранилище не бесконечная, очень длинный текст делится на несколько надписей */
function parts(l, cap = 110000) { const out = [[]], enc = new TextEncoder(); let n = 0; for (const b of l.flatMap(b => b.x?.length === 1 && b.x[0].length > 5e4 ? b.x[0].match(/[^]{1,50000}/g).map(s => ({ ...b, x: [s] })) : [b])) { const k = enc.encode(JSON.stringify(b)).length; if (n + k > cap && out.at(-1).length) { out.push([]); n = 0; } out.at(-1).push(b); n += k; } return out; }
const trim = l => { let a = 0, b = l.length; const no = i => l[i].t === 'p' && !plain(l[i]); while (a < b && no(a)) a++; while (b > a && no(b - 1)) b--; return l.slice(a, b); };
function sheets(l, p, x = 0, y = 0, k = 1, id) {
  l = trim(l); if (!l.length) return [];
  return parts(l).map(q => { const it = norm({ z: ++topZ, u: now(), k: 'text', p, x, y, s: DOC * k, w: 460 / DOC, h: 36, aw: 0, b: 0, c: 'slate' }, id ? id() : uid()); setLines(it, q); it.h = gauge(it); items.set(it.id, it); it.g = homeGroup(it); y += ih(it) + 24 * k; return it; });
}
/* Готовый текст сразу заметкой: из файла или вставленный. Очень длинный делится на несколько, они ложатся одна под другой */
function memoWith(l, d) {
  const c = HUES[items.size % HUES.length]; let y = d.y; l = trim(l); return (l.length ? parts(l, 150000) : [[]]).map((q, n) => { const it = put({ k: 'memo', w: 420, h: 60, c, ...d, y, ...(n && { nm: (d.nm || 'Без названия') + ', продолжение' }) }); setLines(it, q); it.h = clamp(gauge(it) + 6, 140, 560); y += ih(it) + 24 * it.s; return it; });
}
/* Карточка сразу с текстом внутри */
function noteWith(l, d) { const it = put({ k: 'note', w: CW, h: CH, c: 'slate', v: -1, mv: 1, ...d }), all = [it, ...sheets(l, it.id)]; commit(new Map(all.map(i => [i.id, null]))); return it; }
async function sheetOf(id) { if (bodies.has(id) || !db) return bodies.get(id) || []; const s = await db.doc('bodies/' + id).get(), l = s.exists ? clone(s.data().b || []) : []; if (!busy('bodies/' + id)) bodies.set(id, l); return bodies.get(id) || l; }
/* Раньше карточка открывалась листом: текст сверху вниз, а между строками поля с вложенными карточками. При первом входе всё это
   раскладывается на её доску в том же порядке. Старый лист в bodies остаётся нетронутым. Номера предметов одинаковы на любом устройстве, поэтому дважды не разложится */
async function adopt(id) {
  let it = items.get(id), l; if (!it || it.mv) return false;
  try { l = await sheetOf(id); await Promise.race([doc.fonts?.load?.('400 30px Geologica', 'Аб'), wait(1500)]); } catch { if (S === id) { note = 'Старый текст не загрузился. Проверьте связь и откройте карточку снова'; showState(); } return false; }
  it = items.get(id); if (!it || it.mv) return false; const old = [...items.values()].filter(i => i.p === id && i.f), made = []; let y = stage && S === id ? stage.box.h + 40 : it.a ? 900 : 0, n = 0, run = []; const next = () => `${id}-${n++}`;
  const words = () => { const t = sheets(run, id, 0, y, 1, next); run = []; for (const i of t) { made.push(i); y = i.y + ih(i) + 28; } };
  const field = l => { if (!l.length) return; const live = l.filter(i => !i.d), b = bounds(live.length ? live : l), up = live.some(i => isGroup(i) && i.y - b.y < 40) ? 40 : 0; for (const i of l) { i.y += y + up; i.f = null; made.push(i); } if (live.length) y += up + b.y + b.h + 32; };
  for (const b of l) {
    if (b.t === 'field') { words(); field(old.filter(i => i.f === b.id)); }
    else if (b.t === 'img') { words(); const w = clamp(b.w || 640, 120, 640), h = Math.round(w * (b.w ? b.h / b.w : .66)), i = norm({ z: ++topZ, u: now(), k: 'photo', p: id, x: 0, y, w, h, s: 1, c: 'slate', v: 4, mv: 1, a: { id: b.id, p: b.p || null, type: 'image/jpeg', name: 'Фото', size: 0, w: b.w || 0, h: b.h || 0 } }, next()); items.set(i.id, i); made.push(i); y += h + 28; }
    else run.push(b);
  }
  words(); field(old.filter(i => i.f)); it.mv = 1; it.pv = []; it.n = null; for (const i of made) queueItem(i.id); queueItem(id); recount(); return made.length > 0;
}

/* ---------- Текст надписи: строки, буквы, вставка ---------- */
/* B это надпись, которую сейчас правят. Она состоит из строк .b, у каждой свой вид: обычная, заголовок, список, галочка, цитата, линия */
let B = null; const menu = $('#slash');
const plain = b => (b.x || []).map(r => typeof r === 'string' ? r : r.s).join(''), isHead = b => b?.t === 'h1' || b?.t === 'h', solid = n => n?.dataset.t === 'hr';
const LIKE = { h1: 'h', ol: 'li' }, LISTS = ['li', 'ol', 'todo', 'quote'];
/* Начало текста для карточки, на которой он виден */
function digest(l) { const o = []; for (const b of l) { const s = plain(b).trim(); if (s) o.push([LIKE[b.t] || b.t, s.slice(0, 160), ...(b.d ? [1] : [])]); if (o.length === 9) break; } return o; }
function parseLine(l) {
  let m; if (m = l.match(/^\s*[-*•]\s\[( |x|х)\]\s(.*)$/i)) return { t: 'todo', x: m[2] ? [m[2]] : [], ...(m[1] !== ' ' && { d: 1 }) };
  if (m = l.match(/^(#{1,6})\s+(.*)$/)) return { t: m[1].length === 1 ? 'h1' : 'h', x: [m[2]] }; if (m = l.match(/^\s*[-*•]\s+(.*)$/)) return { t: 'li', x: [m[1]] }; if (m = l.match(/^\s*\d{1,3}[.)]\s+(.*)$/)) return { t: 'ol', x: [m[1]] };
  if (m = l.match(/^>\s?(.*)$/)) return { t: 'quote', x: [m[1]] }; if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) return { t: 'hr' }; return { t: 'p', x: l ? [l] : [] };
}
const parseText = s => { const o = []; for (const l of s.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n')) if (l.trim() || o.length) o.push(parseLine(l)); while (o.length && !plain(o.at(-1)) && o.at(-1).t === 'p') o.pop(); return o.filter((b, i) => !(b.t === 'p' && !plain(b) && o[i - 1]?.t === 'p' && !plain(o[i - 1]))); };
const toMd = l => { let n = 0; return l.map(b => { const s = (b.x || []).map(r => typeof r === 'string' ? r : `${r.b ? '**' : ''}${r.i ? '_' : ''}${r.k ? '~~' : ''}${r.s}${r.k ? '~~' : ''}${r.i ? '_' : ''}${r.b ? '**' : ''}`).join(''); n = b.t === 'ol' ? n + 1 : 0; return b.t === 'h1' ? '# ' + s : b.t === 'h' ? '## ' + s : b.t === 'li' ? '- ' + s : b.t === 'ol' ? n + '. ' + s : b.t === 'todo' ? `- [${b.d ? 'x' : ' '}] ${s}` : b.t === 'quote' ? '> ' + s : b.t === 'hr' ? '---' : s; }).join('\n'); };
const URLS = /https?:\/\/[^\s<>"«»]*[^\s<>"«».,;:!?)\]]/g;
function addText(to, s) { let i = 0; for (const m of s.matchAll(URLS)) { if (m.index > i) to.append(s.slice(i, m.index)); const a = el('a', '', m[0]); a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.contentEditable = 'false'; a.draggable = false; to.append(a); i = m.index + m[0].length; } if (i < s.length) to.append(s.slice(i)); }
const tint = (n, c) => { if (isHue(c)) { n.dataset.c = c; n.style.color = `light-dark(${inkPair(c)})`; } else { delete n.dataset.c; n.style.color = ''; } };
function mkBlock(b) {
  const n = el('div', 'b'); n.dataset.t = b.t; if (b.d) n.dataset.d = 1; if (b.c) tint(n, b.c); if (b.t === 'hr') { n.contentEditable = 'false'; n.append(el('hr')); return n; }
  for (const r of b.x || []) { if (typeof r === 'string') { addText(n, r); continue; } let to = n; for (const [k, t] of [['b', 'b'], ['i', 'i'], ['k', 's']]) if (r[k]) { const w = el(t); to.append(w); to = w; } addText(to, r.s); } tidy(n); return n;
}
function tidy(b) { if (solid(b)) return; if (!b.textContent) { if (b.childNodes.length !== 1 || b.firstChild.nodeName !== 'BR') b.replaceChildren(el('br')); } else for (const x of [...b.querySelectorAll('br')]) x.remove(); }
function readRuns(n, fl, out) { for (const c of n.childNodes) { if (c.nodeType === 3) { const s = c.data.replace(/\u200b/g, '').replace(/\u00a0/g, ' '); if (!s) continue; const l = out.at(-1), f = Object.keys(fl).length; if (!f && typeof l === 'string') out[out.length - 1] = l + s; else if (f && l && typeof l === 'object' && same({ ...l, s: 0 }, { s: 0, ...fl })) l.s += s; else out.push(f ? { s, ...fl } : s); } else if (c.nodeType === 1) { const t = c.nodeName, a = t === 'B' || t === 'STRONG' ? { b: 1 } : t === 'I' || t === 'EM' ? { i: 1 } : t === 'S' || t === 'STRIKE' || t === 'DEL' ? { k: 1 } : {}; readRuns(c, { ...fl, ...a }, out); } } return out; }
function readBody() {
  const o = []; for (const n of B.children) { const t = n.dataset.t || 'p'; if (t === 'hr') { o.push({ t }); continue; } const x = readRuns(n, {}, []); if (typeof x.at(-1) === 'string') { x[x.length - 1] = x.at(-1).replace(/\n$/, ''); if (!x.at(-1)) x.pop(); } const b = { t, x }; if (n.dataset.d) b.d = 1; if (n.dataset.c) b.c = n.dataset.c; o.push(b); }
  while (o.length && o.at(-1).t === 'p' && !o.at(-1).x.length) o.pop(); return o;
}
const blockOf = n => { while (n && n.parentNode !== B) n = n.parentNode; return n?.nodeType === 1 ? n : null; };
function range() { const s = getSelection(); if (!B || !s.rangeCount) return null; const r = s.getRangeAt(0); return B.contains(r.commonAncestorContainer) ? r : null; }
const cur = r => !r ? null : r.startContainer === B ? B.children[Math.min(r.startOffset, B.children.length - 1)] || null : blockOf(r.startContainer), curEnd = r => !r ? null : r.endContainer === B ? B.children[clamp(r.endOffset - 1, 0, B.children.length - 1)] || null : blockOf(r.endContainer);
function offsetIn(b, n, o) { const r = doc.createRange(); r.selectNodeContents(b); try { r.setEnd(n, o); } catch { return 0; } return r.toString().length; }
function caret(n, o) { const r = doc.createRange(); r.setStart(n, o); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
const posIn = (b, o) => { const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT); let t, l = null; while (t = w.nextNode()) { l = t; if (o <= t.data.length) return [t, o]; o -= t.data.length; } return l ? [l, l.data.length] : [b, 0]; };
function setCaret(b, o) { if (!b) return; const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT); let t, l = null; while (t = w.nextNode()) { l = t; if (o <= t.data.length) { const a = t.parentElement.closest('a'); if (a) { const k = [...a.parentNode.childNodes].indexOf(a); caret(a.parentNode, o ? k + 1 : k); } else caret(t, o); return; } o -= t.data.length; } if (l && !l.parentElement.closest('a')) caret(l, l.data.length); else caret(b, l ? b.childNodes.length : 0); }
/* Где курсор, числами: чтобы вернуть его на место после меню */
const markSel = () => { const r = range(), a = cur(r), b = curEnd(r), all = [...B.children]; return a ? { i: all.indexOf(a), o: r.startContainer === B ? 0 : offsetIn(a, r.startContainer, r.startOffset), j: all.indexOf(b), e: r.endContainer === B ? b.textContent.length : offsetIn(b, r.endContainer, r.endOffset), flat: r.collapsed } : null; };
function backSel(m) { const a = B.children[m?.i ?? B.children.length - 1] || B.lastElementChild; if (!m || m.flat) { setCaret(a, m ? m.o : 1e9); return; } const r = doc.createRange(); r.setStart(...posIn(a, m.o)); r.setEnd(...posIn(B.children[m.j] || a, m.e)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
/* Браузер иногда оставляет после себя лишнюю разметку, возвращаем всё к строкам */
function normalize() {
  for (const n of [...B.childNodes]) { if (n.nodeType === 1 && n.classList.contains('b') && n.dataset.t) continue; const b = mkBlock({ t: 'p' }); b.replaceChildren(); B.insertBefore(b, n); if (n.nodeType === 1 && /^(DIV|P|H\d|LI|UL|OL|BLOCKQUOTE)$/.test(n.nodeName)) { b.append(...n.childNodes); n.remove(); } else b.append(n); tidy(b); setCaret(b, b.textContent.length); }
  if (![...B.children].some(n => !solid(n))) { const b = mkBlock({ t: 'p' }); B.append(b); setCaret(b, 0); }
  const odd = B.querySelectorAll('span,font,b[style],i[style],s[style]'); if (odd.length) { const r = range(), c = cur(r), o = c ? offsetIn(c, r.startContainer, r.startOffset) : 0; for (const x of odd) if (/^(SPAN|FONT)$/.test(x.nodeName)) x.replaceWith(...x.childNodes); else x.removeAttribute('style'); if (c) { c.normalize(); setCaret(c, o); } }
}
function cut(r) {
  const a = cur(r), b = curEnd(r); if (!a) return; const o = r.startContainer === B ? 0 : offsetIn(a, r.startContainer, r.startOffset); r.deleteContents(); const text = n => n?.parentNode === B && !solid(n);
  if (a !== b && text(a) && text(b)) { a.append(...b.childNodes); b.remove(); } const at = text(a) ? a : text(b) ? b : mkBlock({ t: 'p' }); if (at.parentNode !== B) B.append(at); at.normalize(); tidy(at); if (a !== b && !at.textContent) { at.dataset.t = 'p'; delete at.dataset.d; tint(at, null); } setCaret(at, at === a ? o : 0);
}
function split() {
  const r = range(), b = cur(r); if (!b) return; if (solid(b)) { const p = mkBlock({ t: 'p' }); b.after(p); setCaret(p, 0); return; } const t = b.dataset.t, c = b.dataset.c, next = LISTS.includes(t) ? t : 'p'; if (!b.textContent && t !== 'p') { b.dataset.t = 'p'; delete b.dataset.d; return; }
  autolink(b); const q = range() || r; if (!offsetIn(b, q.startContainer, q.startOffset) && b.textContent) { b.before(mkBlock({ t: next, c })); return; }
  const tail = doc.createRange(); tail.setStart(q.startContainer, q.startOffset); tail.setEnd(b, b.childNodes.length); const n = mkBlock({ t: next, c: next === 'p' && t !== 'p' ? null : c }); n.replaceChildren(tail.extractContents()); b.after(n); for (const e of n.querySelectorAll('b:empty,i:empty,s:empty')) e.remove(); tidy(b); tidy(n); setCaret(n, 0);
}
function joinBack(b) {
  if (b.dataset.t !== 'p') { b.dataset.t = 'p'; delete b.dataset.d; return; } const p = b.previousElementSibling; if (!p) return; if (solid(p)) { p.remove(); return; }
  const o = p.textContent.length; if (b.textContent) { if (!o) p.replaceChildren(); p.append(...b.childNodes); } b.remove(); p.normalize(); tidy(p); setCaret(p, o);
}
function typeIn(s) { const r = range(), b = cur(r); if (!b) return; if (solid(b)) { const p = mkBlock({ t: 'p', x: [s] }); b.after(p); setCaret(p, s.length); return; } if (!b.textContent) b.replaceChildren(); const o = b.textContent ? offsetIn(b, r.startContainer, r.startOffset) : 0, n = doc.createTextNode(s); if (b.textContent) r.insertNode(n); else b.append(n); b.normalize(); setCaret(b, o + s.length); }
function autolink(b) { if (!b || solid(b)) return; const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT), hits = []; let t; while (t = w.nextNode()) if (!t.parentElement.closest('a') && t.data.search(URLS) >= 0) hits.push(t); if (!hits.length) return; const r = range(), at = r && cur(r) === b, o = at ? offsetIn(b, r.startContainer, r.startOffset) : 0; for (const h of hits) { const f = doc.createDocumentFragment(); addText(f, h.data); h.replaceWith(f); } if (at) setCaret(b, o); }
/* События надписи всплывают к доске, поэтому обработчики одни на все */
world.addEventListener('beforeinput', e => {
  if (!B) return; const r = range(), k = e.inputType; if (!r) return; const a = cur(r), b = curEnd(r);
  if (k === 'historyUndo' || k === 'historyRedo') { e.preventDefault(); rewind(k === 'historyUndo' ? -1 : 1); return; } if (/^format(?!Bold|Italic|StrikeThrough)/.test(k) || k === 'insertFromDrop' || k === 'deleteByDrag') { e.preventDefault(); return; }
  if (M?.mode === 'sel' && (k === 'insertText' || k.startsWith('delete'))) { e.preventDefault(); if (k === 'insertText') M.q += e.data || ''; else if (M.q) M.q = M.q.slice(0, -1); else { closeSlash(); return; } paintSlash(); return; }
  if (k === 'insertText' && (e.data === '/' || e.data === '\\') && !r.collapsed && r.toString().trim()) { e.preventDefault(); openSlash('sel', a, 0, '', r.getBoundingClientRect()); return; }
  if (k === 'insertParagraph') { e.preventDefault(); if (M?.mode === 'key' && M.l.length) { M.l[M.i].click(); return; } if (!r.collapsed) cut(r); split(); onType(); return; }
  if (k === 'insertLineBreak') { e.preventDefault(); if (!r.collapsed) cut(r); const q = range(), c = cur(q), end = c && offsetIn(c, q.startContainer, q.startOffset) === c.textContent.length; typeIn(end && !c.textContent.endsWith('\n') ? '\n\n' : '\n'); if (end) setCaret(c, Math.max(0, c.textContent.length - 1)); onType(); return; }
  if (!r.collapsed && (a !== b || r.startContainer === B)) { if (k.startsWith('delete')) { e.preventDefault(); cut(r); onType(); } else if (k === 'insertText' && e.data != null) { e.preventDefault(); cut(r); typeIn(e.data); onType(); } else if (k === 'insertCompositionText') cut(r); return; }
  if (r.collapsed && a && k.startsWith('delete')) {
    if (solid(a)) { e.preventDefault(); a.remove(); normalize(); onType(); return; } const o = offsetIn(a, r.startContainer, r.startOffset);
    if (k.endsWith('Backward') && o === 0) { e.preventDefault(); joinBack(a); onType(); } else if (k.endsWith('Forward') && o === a.textContent.length) { e.preventDefault(); const n = a.nextElementSibling; if (n) { if (solid(n)) n.remove(); else { if (n.textContent) { if (!a.textContent) a.replaceChildren(); a.append(...n.childNodes); } n.remove(); a.normalize(); tidy(a); setCaret(a, o); } onType(); } }
  } else if (k === 'insertText' && e.data != null && a && solid(a)) { e.preventDefault(); typeIn(e.data); slashCheck(); onType(); }
});
world.addEventListener('input', e => { if (!B) return; if (!e.isComposing) { normalize(); if (e.data === ' ' || e.data === '\u00a0') shorthand(); } slashCheck(); onType(); }); world.addEventListener('compositionend', () => { if (!B) return; normalize(); shorthand(); slashCheck(); onType(); });
/* «- », «1. », «[] », «# », «> » в начале строки сразу меняют её вид */
function shorthand() { const r = range(), b = cur(r); if (!b || solid(b)) return; const o = offsetIn(b, r.startContainer, r.startOffset), h = b.textContent.slice(0, o).replace(/\u00a0/g, ' '), t = b.dataset.t !== 'p' ? null : /^# $/.test(h) ? 'h1' : /^#{2,3} $/.test(h) ? 'h' : /^[-*•] $/.test(h) ? 'li' : /^1[.)] $/.test(h) ? 'ol' : /^\[ ?\] $/.test(h) ? 'todo' : /^> $/.test(h) ? 'quote' : null; if (t || (b.dataset.t === 'li' && /^\[ ?\] $/.test(h))) { const d = doc.createRange(); d.setStart(b, 0); d.setEnd(r.startContainer, r.startOffset); d.deleteContents(); b.dataset.t = t || 'todo'; b.normalize(); tidy(b); setCaret(b, 0); } else autolink(b); }
world.addEventListener('keydown', e => {
  if (!T || !T.x.contains(e.target)) return; const m = e.ctrlKey || e.metaKey; if (!T.txt) { const id = T.id, memo = items.get(id)?.k === 'memo'; if (!e.isComposing && (e.key === 'Enter' || (memo && (e.key === 'Tab' || e.key === 'ArrowDown')))) { e.preventDefault(); e.stopPropagation(); endText(!memo); if (memo) editText(id); } return; }
  if (M && !m && menuKey(e)) return; if (m && e.code === 'KeyZ') { e.preventDefault(); rewind(e.shiftKey ? 1 : -1); } else if (m && e.code === 'KeyY') { e.preventDefault(); rewind(1); } else if (m && e.key === 'Enter') { e.preventDefault(); const b = cur(range()); if (b?.dataset.t === 'todo') tick1(b); }
});
const tick1 = b => { if (b.dataset.d) delete b.dataset.d; else b.dataset.d = 1; onType(); };
world.addEventListener('mousedown', e => { if (B?.contains(e.target) && todoAt(e) >= 0) e.preventDefault(); }); world.addEventListener('click', e => { if (B?.contains(e.target) && todoAt(e) >= 0) tick1(blockOf(e.target)); });
/* Отмена, пока правим текст. Когда правка закончена, она целиком становится одним шагом на доске */
const snapText = () => JSON.stringify(readBody());
function remember() { if (!B || M?.mode === 'key') return; const j = snapText(); if (j === T.hist[T.hi]) return; T.hist.length = T.hi + 1; T.hist.push(j); if (T.hist.length > 200) T.hist.shift(); T.hi = T.hist.length - 1; }
function rewind(d) { closeSlash(); remember(); const i = T.hi + d; if (i < 0 || i >= T.hist.length) return; const a = JSON.parse(T.hist[T.hi]), b = JSON.parse(T.hist[i]); B.replaceChildren(...b.map(mkBlock)); T.hi = i; if (!B.children.length) B.append(mkBlock({ t: 'p' })); const k = Math.max(0, b.findIndex((x, n) => !same(x, a[n]))), n = B.children[Math.min(k, B.children.length - 1)]; setCaret(n, n.textContent.length); onType(); clearTimeout(T.ht); }
world.addEventListener('paste', e => { if (!B) return; e.preventDefault(); const f = [...e.clipboardData.files], s = e.clipboardData.getData('text/plain'); if (f.length && !s) { addFiles(f); return; } if (s) { pasteText(s); onType(); } });
function pasteText(s) {
  let r = range(); if (!r) return; if (!r.collapsed) cut(r); const ls = s.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n'); if (ls.length === 1) { typeIn(ls[0]); autolink(cur(range())); return; }
  r = range(); let b = cur(r); if (!b) return; const o = offsetIn(b, r.startContainer, r.startOffset), whole = !b.textContent && !solid(b), bs = parseText(s).map(mkBlock); if (!bs.length) return; if (whole) b.replaceWith(...bs); else { if (!solid(b) && o < b.textContent.length) { split(); b = cur(range())?.previousElementSibling || b; } b.after(...bs); } const l = bs.at(-1); if (solid(l)) { const p = mkBlock({ t: 'p' }); l.after(p); setCaret(p, 0); } else setCaret(l, l.textContent.length);
}

/* ---------- Меню по косой черте ---------- */
/* В тексте оно меняет вид строк и букв, на пустой доске предлагает, что положить */
const SLASH = {
  add: ['Положить на доску', [['note', 'Карточка', 'card', 'новая'], ['memo', 'Заметка', 'memo', 'лист документ записка текстовый файл'], ['text', 'Текст', 'text', 'надпись подпись рамка'], ['pen', 'Рисовать', 'pen', 'ручка маркер обвести подчеркнуть карандаш'], ['group', 'Группа', 'group', 'рамка папка'], ['photo', 'Фото или файл', 'photo', 'картинка видео pdf загрузить изображение']]],
  line: ['Вид строки', [['h1', 'Крупный заголовок', 'head', 'большой'], ['h', 'Заголовок', 'head2', 'подзаголовок'], ['p', 'Обычный текст', 'line', 'абзац простой'], ['li', 'Список', 'list', 'точки пункты'], ['ol', 'Список с номерами', 'nums', 'нумерованный цифры'], ['todo', 'Галочки', 'check', 'список дел задачи чеклист'], ['quote', 'Цитата', 'quote', ''], ['hr', 'Линия', 'minus', 'разделитель черта']]],
  abc: ['Буквы', [['bold', 'Жирный', 'bold', 'выделить'], ['italic', 'Курсив', 'ital', 'наклонный'], ['strikeThrough', 'Зачёркнутый', 'strike', 'зачеркнуть']]]
};
/* Черту часто набирают в английской раскладке, поэтому «rfh» тоже находит «кар» */
const EN = 'qwertyuiop[]asdfghjkl;\'zxcvbnm,.`', RU = 'йцукенгшщзхъфывапролджэячсмитьбюё', toRu = s => [...s].map(c => { const i = EN.indexOf(c); return i < 0 ? c : RU[i]; }).join(''), finger = matchMedia('(hover:none)');
let M = null;
function closeSlash() { if (!M) return; M = null; menu.hidden = true; $('#t-look').setAttribute('aria-expanded', 'false'); }
function openSlash(mode, b, at, q, rect, pick) { M = { mode, b, at, q, i: 0, l: [], rect, pick: pick || mode === 'sel' }; menu.hidden = false; menu.classList.toggle('low', mode === 'btn'); paintSlash(); }
function paintSlash() {
  const q = M.q.trim().toLowerCase(), q2 = toRu(q), out = [], hits = []; M.l = [];
  const rank = (n, k) => { n = n.toLowerCase(); return Math.min(...[q, q2].map(v => n.startsWith(v) ? 0 : n.includes(' ' + v) ? 1 : n.includes(v) ? 2 : k.split(' ').some(w => w.startsWith(v)) ? 3 : 9)); };
  const add = (id, name, ic) => { const b = el('button', 'sl'); b.type = 'button'; b.setAttribute('role', 'option'); b.innerHTML = icon(ic); b.append(name); b.onclick = () => runSlash(id); M.l.push(b); return b; };
  const inks = () => { if (q && rank('Цвет текста', '') > 8) return; const r = el('div', 'inks'); for (const c of ['slate', ...HUES.filter(c => c !== 'slate')]) { const b = el('button', '', 'А'); b.type = 'button'; b.title = c === 'slate' ? 'Обычный' : PAL[c].n; b.setAttribute('aria-label', 'Цвет: ' + b.title); b.style.color = `light-dark(${INKS[c]})`; b.onclick = () => runSlash('ink', c); r.append(b); } const any = el('button', 'more'); any.type = 'button'; any.append(el('i', 'rain'), 'Другой'); any.setAttribute('aria-label', 'Другой цвет текста'); any.onclick = () => runSlash('ink', 'any'); r.append(any); out.push(el('p', '', 'Цвет текста'), r); };
  for (const s of M.mode === 'add' ? ['add'] : M.pick ? ['abc', 'line'] : ['line', 'abc']) { const [name, all] = SLASH[s], l = all.filter(i => !(M.pick && i[0] === 'hr')); if (q) hits.push(...l); else out.push(el('p', '', name), ...l.map(i => add(...i))); if (s === 'abc') inks(); }
  if (q) out.unshift(...hits.map(h => [rank(h[1], h[3]), h]).filter(h => h[0] < 9).sort((a, b) => a[0] - b[0]).map(([, i]) => add(...i)));
  if (!out.length) { if (q.includes(' ') || q.length > 14) { closeSlash(); return; } out.push(el('p', '', 'Такого пункта нет')); } menu.replaceChildren(...out); menu.scrollTop = 0; pickSlash(0); placeSlash();
}
function pickSlash(i) { if (!M.l.length) return; M.i = (i + M.l.length) % M.l.length; M.l.forEach((b, k) => { b.classList.toggle('at', k === M.i); b.setAttribute('aria-selected', k === M.i); }); if (M.i) M.l[M.i].scrollIntoView({ block: 'nearest' }); else menu.scrollTop = 0; }
function placeSlash() {
  if (M.mode === 'btn') { menu.style.cssText = ''; return; } let r = M.rect; if (!r) { const g = range(); r = g?.getClientRects()[0]; if (!r || (!r.height && !r.top)) r = M.b.getBoundingClientRect(); } const vv = window.visualViewport, top = vv ? vv.offsetTop : 0, end = vv ? vv.offsetTop + vv.height : innerHeight, under = end - r.bottom - 16, over = r.top - top - 16, up = (finger.matches && over > 190) || (under < 260 && over > under);
  menu.style.maxHeight = clamp(up ? over : under, 150, 430) + 'px'; const h = menu.offsetHeight, w = menu.offsetWidth; menu.style.left = clamp(r.left - 8, 10, Math.max(10, innerWidth - w - 10)) + 'px'; menu.style.top = Math.max(top + 8, up ? r.top - h - 8 : r.bottom + 8) + 'px';
}
/* Косая черта в начале слова открывает меню, дальше буквы сужают список. Годится и обратная: в русской раскладке это та же клавиша без Shift */
function slashCheck() {
  const r = range(), b = r?.collapsed ? cur(r) : null; if (!b || solid(b)) { if (M?.mode === 'key') closeSlash(); return; } const o = offsetIn(b, r.startContainer, r.startOffset), m = b.textContent.slice(0, o).replace(/\u00a0/g, ' ').match(/(?:^|\s)[\/\\](\S[^\/\\]{0,20})?$/);
  if (!m) { if (M?.mode === 'key') closeSlash(); T.mute = null; return; } const q = m[1] || '', at = o - q.length - 1; if (T.mute?.b === b && T.mute.at === at) return; if (M?.mode === 'key' && M.b === b && M.at === at) { if (M.q !== q) { M.q = q; paintSlash(); } } else openSlash('key', b, at, q);
}
function runSlash(id, c) {
  const m = M; closeSlash(); if (!m) return; if (m.mode === 'add') { if (id === 'note') newCard(m.at); else if (id === 'memo') newMemo(m.at); else if (id === 'pen') setPen(true); else if (id === 'text') newText(m.at); else if (id === 'group') makeGroup(); else askFiles(m.at); return; }
  if (!B) return; if (T.hold) { T.x.focus({ preventScroll: true }); T.hold = false; backSel(T.keep); } let b = m.b; const own = b?.parentNode === B; if (!own) b = cur(range()) || B.lastElementChild;
  if (m.mode === 'key' && own) { const r = range(), o = r && cur(r) === b ? offsetIn(b, r.startContainer, r.startOffset) : m.at + 1 + m.q.length, d = doc.createRange(); d.setStart(...posIn(b, m.at)); d.setEnd(...posIn(b, o)); d.deleteContents(); b.normalize(); tidy(b); setCaret(b, m.at); }
  if (id === 'hr') { const h = mkBlock({ t: 'hr' }); if (b.textContent) { b.after(h); if (!h.nextElementSibling || solid(h.nextElementSibling)) h.after(mkBlock({ t: 'p' })); setCaret(h.nextElementSibling, 0); } else { b.before(h); setCaret(b, 0); } onType(); return; }
  const r = range(), flat = !r || r.collapsed, all = [...B.children], list = flat ? [b] : all.slice(all.indexOf(cur(r)), all.indexOf(curEnd(r)) + 1).filter(x => !solid(x));
  if (id === 'ink' && c === 'any') { normalize(); onType(); openInk(list); return; }
  if (id === 'ink') for (const x of list) tint(x, c === 'slate' ? null : c);
  else if (['bold', 'italic', 'strikeThrough'].includes(id)) { doc.execCommand('styleWithCSS', false, false); if (flat && b.textContent) { getSelection().selectAllChildren(b); doc.execCommand(id); setCaret(b, b.textContent.length); } else doc.execCommand(id); }
  else { const off = id !== 'p' && list.every(x => x.dataset.t === id); for (const x of list) { x.dataset.t = off ? 'p' : id; if (id !== 'todo') delete x.dataset.d; } } normalize(); onType();
}
function menuKey(e) {
  const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d && M.l.length) pickSlash(M.i + d); else if ((e.key === 'Enter' || e.key === 'Tab') && M.l.length) M.l[M.i].click(); else if (e.key === 'Escape') { if (M.mode === 'key') T.mute = { b: M.b, at: M.at }; closeSlash(); }
  else if (M.mode === 'add' && e.key === 'Backspace') { if (M.q) { M.q = M.q.slice(0, -1); paintSlash(); } else closeSlash(); } else if (M.mode === 'add' && e.key.length === 1) { M.q += e.key; paintSlash(); } else return false;
  e.preventDefault(); e.stopPropagation(); return true;
}
/* На телефоне: кнопка рядом с надписью. Клавиатура прячется, список встаёт снизу, после выбора курсор возвращается на место */
$('#t-look').onclick = e => { if (!B) return; if (M) { closeSlash(); if (T.hold) { T.x.focus({ preventScroll: true }); T.hold = false; backSel(T.keep); } return; } T.keep = markSel(); const r = range(), b = cur(r) || B.lastElementChild, pick = r && !r.collapsed; T.hold = true; T.x.blur(); openSlash('btn', b, 0, '', null, pick); e.currentTarget.setAttribute('aria-expanded', 'true'); };
$('#t-done').onclick = () => endText(true); for (const b of [$('#t-look'), $('#t-done'), menu]) b.addEventListener('mousedown', e => e.preventDefault());
doc.addEventListener('pointerdown', e => { if (M && !menu.contains(e.target) && !$('#tbar').contains(e.target)) closeSlash(); }, true);
doc.addEventListener('selectionchange', () => { if (!B || T?.hold) return; if (M?.mode === 'key') slashCheck(); else if (M?.mode === 'sel' && range()?.collapsed !== false) closeSlash(); });

/* ---------- Копия всей доски одним файлом ---------- */
/* В файле все предметы, старые листы и сами файлы. Его можно хранить как запасной или перенести доску на сайт */
const to64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
const from64 = (s, type) => { const t = atob(s), a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return new Blob([a], { type }); };
async function copyAll() {
  endText(); saveTitle(); toast('Собираю копию доски'); const out = { format: 'my-space-copy', v: 1, made: new Date().toISOString(), items: {}, bodies: {}, files: {}, ...(wall.bg && { space: { bg: wall.bg } }) }, need = new Map(); let miss = 0;
  for (const i of items.values()) { if (i._up || inVault(i.p)) continue; out.items[i.id] = pack(i); if (i.a?.id) need.set(i.a.id, { name: i.a.name || '', type: i.a.type || '' }); for (const q of [i.a?.p, i.ci]) if (q && !need.has(q)) need.set(q, { name: '', type: '' }); }
  for (const i of items.values()) if (roomy(i) && !i._up && !inVault(i.id)) { try { const s = await db.doc('bodies/' + i.id).get(); if (s.exists) out.bodies[i.id] = clone(s.data()); } catch { if (!i.mv) miss++; } }
  let n = 0; for (const [id, f] of need) { n++; if (need.size > 3) toast(`Собираю копию доски, файл ${n} из ${need.size}`); try { const r = await fetch(blob(id)); if (!r.ok) throw 0; const b = await r.blob(); out.files[id] = { name: f.name, type: f.type || b.type, size: b.size, data: await to64(b) }; } catch { miss++; } }
  /* секретные карточки едут в копии зашифрованными, как и лежат на Диске */
  if (vault && vault.state !== 'none') try { out.sealed = vault.pack(); out.sealedFiles = {}; for (const [id, f] of Object.entries(await vault.files([...items.values()].filter(i => i.q).map(i => i.id)))) out.sealedFiles[id] = { ms: f.ms, s: f.s, data: await to64(f.body) }; } catch { miss++; }
  if (miss) { toast(`Не получилось прочитать: ${miss} ${plural(miss, 'файл', 'файла', 'файлов')}. Проверьте связь и попробуйте ещё раз`); return; }
  try { await saver.save({ filename: `My space копия ${out.made.slice(0, 10)}.json`, data: JSON.stringify(out) }); toast('Копия скачана'); } catch (e) { if (e?.code !== 'declined') toast('Скачать копию не получилось. Попробуйте на компьютере'); else $('#toast').hidden = true; }
}
/* Загрузка копии: файлы ложатся в хранилище заново, предметы получают новые номера файлов. То, что здесь уже новее, не трогаем */
async function bringCopy(file) {
  let c; try { c = JSON.parse(await file.text()); } catch {} if (c?.format !== 'my-space-copy' || !c.items) { toast('Это не копия доски'); return; }
  const l = Object.entries(c.items).filter(([id, d]) => d && (!items.has(id) || (items.get(id).u || 0) < (d.u || 0))), used = new Set(l.flatMap(([, d]) => [d.a?.id, d.a?.p, d.ci]).filter(Boolean)), ids = new Map(), files = Object.entries(c.files || {}).filter(([id]) => used.has(id)), hid = c.sealed && vault ? vault.fresh(c.sealed) : 0; let n = 0;
  if (!l.length && !hid) { toast('Всё из этой копии здесь уже есть'); return; }
  for (const [id, f] of files) { n++; toast(`Переношу файлы: ${n} из ${files.length}`); const b = from64(f.data, f.type), r = await upload(f.name ? new File([b], f.name, { type: f.type }) : b, f.type); if (!r) { toast('Перенос остановился: файл не загрузился. Попробуйте ещё раз, лишнего не появится'); return; } ids.set(id, r.id); }
  toast('Переношу карточки'); if (!wall.bg && isHex(c.space?.bg)) { saveWall(c.space.bg); dress(); keepSkin(); } const at = id => id ? ids.get(id) || id : id;
  for (const [id, b] of Object.entries(c.bodies || {})) if (c.items[id]) { const s = await db.doc('bodies/' + id).get(); if (!s.exists) await db.doc('bodies/' + id).set({ ...b, b: (b.b || []).map(q => q.a ? { ...q, a: { ...q.a, id: at(q.a.id), p: at(q.a.p) } } : q) }); }
  for (const [id, d] of l) { const v = { ...d, ...(d.a && { a: { ...d.a, id: at(d.a.id), p: at(d.a.p) } }), ...(d.ci && { ci: at(d.ci) }) }; take(id, v); write('items/' + id, v); }
  if (hid) try { await settled(); await vault.bring(c.sealed, Object.fromEntries(Object.entries(c.sealedFiles || {}).map(([id, f]) => [id, { ms: f.ms, s: f.s, body: from64(f.data, 'application/octet-stream') }]))); } catch { toast('Секретные карточки перенеслись не полностью. Загрузите копию ещё раз'); return; }
  recount(); hint(); if (!S) fitAll(700); touch(); const k = l.filter(([, d]) => !d.d).length; toast(`Перенёс ${k} ${plural(k, 'предмет', 'предмета', 'предметов')}`);
}
const copyIn = el('input'); copyIn.type = 'file'; copyIn.accept = 'application/json,.json'; copyIn.onchange = () => { const f = copyIn.files[0]; copyIn.value = ''; if (f) bringCopy(f); };
/* Меню под названием доски */
function openMain() {
  const btn = $('#top'); if (popFor === btn) { closePop(); return; } endText(); closePop(); popFor = btn; const g = el('div', 'gear'), add = (ic, t, fn, c) => { const b = el('button'); b.innerHTML = icon(ic); b.append(t); if (c) b.append(chip(c)); b.onclick = () => { closePop(); fn(); }; g.append(b); };
  add('paper', 'Цвет фона', () => openBg(btn), 'var(--paper)'); pop.replaceChildren(); for (const s of [site?.email, site?.room]) if (s) pop.append(el('p', 'mail', s)); if (site?.folder()) add('open', 'Открыть папку на Диске', () => { const l = el('a'); l.href = site.folder(); l.target = '_blank'; l.rel = 'noopener noreferrer'; l.click(); });
  if (saver && db) add('save', 'Скачать копию доски', copyAll); if (site) { add('photo', 'Загрузить копию', () => copyIn.click()); add('back', 'Выйти', () => site.logout()); } pop.append(g); pop.style.cssText = ''; pop.hidden = false; const r = btn.getBoundingClientRect(); pop.style.left = Math.max(10, r.left) + 'px'; pop.style.top = r.bottom + 10 + 'px';
}
$('#top').onclick = () => { if (lost.size || site?.knock) again(); else if (!locked && ready) openMain(); };
/* ---------- Секретные карточки ---------- */
/* Обычная карточка с замком (q). Шифрует и хранит ключ cloud.js, здесь только окошки, кнопки и то, что доска забывает, когда замок закрыли. inVault и vault объявлены в начале */
const box = el('div'); box.id = 'lockbox'; box.hidden = true; doc.body.append(box); for (const t of ['keydown', 'keyup', 'pointerdown', 'paste', 'wheel', 'contextmenu']) box.addEventListener(t, e => { e.stopPropagation(); if (t === 'keydown' && e.key === 'Escape') closeBox(); });
function closeBox() { if (box.dataset.stay) return; box.hidden = true; box.replaceChildren(); board.focus({ preventScroll: true }); }
/* Окошко с полями для пароля. fn возвращает текст ошибки или ничего, если всё получилось. Скрытое имя нужно, чтобы «Пароли» на iPhone и Mac предложили сохранить пароль и подставили его потом */
function askBox({ title, text, fields = [], button, busyText, fn, extra }) {
  endText(); closePop(); const f = el('form'), who = el('input', 'ghost'), err = el('p', 'err'), ok = el('button', 'btn', button), no = el('button', 'btn ghosty', 'Отмена'), row = el('div', 'row2'); delete box.dataset.stay; f.noValidate = true; f.setAttribute('autocomplete', 'on'); who.type = 'text'; who.name = 'username'; who.autocomplete = 'username'; who.value = 'Секретные карточки'; who.tabIndex = -1; who.setAttribute('aria-hidden', 'true'); err.setAttribute('role', 'alert'); no.type = 'button'; no.onclick = closeBox;
  const inputs = fields.map(([name, kind], n) => { const l = el('label', '', name), w = el('div', 'pw'), i = el('input'), see = el('button', '', 'Показать'); i.type = 'password'; i.name = kind + n; i.autocomplete = kind; i.spellcheck = false; i.autocapitalize = 'off'; see.type = 'button'; see.onclick = () => { const on = i.type === 'password'; i.type = on ? 'text' : 'password'; see.textContent = on ? 'Скрыть' : 'Показать'; i.focus(); }; w.append(i, see); l.append(w); return [l, i]; });
  const h = el('h2'); h.innerHTML = icon('lock'); h.append(title); f.append(h, ...(text ? [el('p', '', text)] : []), who, ...inputs.map(x => x[0]), err, row); row.append(ok, no); if (extra) f.append(extra);
  f.onsubmit = async e => { e.preventDefault(); if (ok.disabled) return; err.textContent = ''; ok.disabled = true; if (busyText) ok.textContent = busyText; let bad; try { bad = await fn(...inputs.map(x => x[1].value)); } catch (x) { console.error(x); bad = 'Не получилось. Попробуйте ещё раз'; } ok.disabled = false; ok.textContent = button; if (bad) { err.textContent = bad; inputs[0]?.[1].focus(); } };
  box.replaceChildren(f); box.hidden = false; box.onclick = e => { if (e.target === box) closeBox(); }; (inputs[0]?.[1] || ok).focus({ preventScroll: true });
}
const weak = (a, b) => a.length < 8 ? 'Нужно хотя бы 8 знаков' : /^(.)\1*$/.test(a) || /^\d{1,11}$/.test(a) || '0123456789qwertyuiopйцукенгшщзхъ'.includes(a.toLowerCase()) ? 'Такой пароль легко подобрать. Лучше фраза из нескольких слов' : a !== b ? 'Пароли не совпали' : '';
function askNew(then) {
  askBox({ title: 'Придумайте пароль', text: 'Он один на все секретные карточки. Лучше всего фраза из трёх или четырёх слов.', fields: [['Новый пароль', 'new-password'], ['Ещё раз', 'new-password']], button: 'Дальше', busyText: 'Минуту', fn: async (a, b) => { const w = weak(a, b); if (w) return w; showCode(await vault.make(a), then); } });
}
/* Запасной код показывается один раз */
function showCode(code, then) {
  const c = el('div'), h = el('h2'), k = el('code', '', code), row = el('div', 'row2'), copy = el('button', 'btn', 'Скопировать'), ok = el('button', 'btn ghosty', 'Сохранил, дальше'); h.innerHTML = icon('lock'); h.append('Запасной код'); copy.onclick = async () => { try { await navigator.clipboard.writeText(code); copy.textContent = 'Скопировано'; } catch { const r = doc.createRange(); r.selectNodeContents(k); getSelection().removeAllRanges(); getSelection().addRange(r); } }; ok.onclick = () => { delete box.dataset.stay; closeBox(); then?.(); };
  c.className = 'form'; row.append(copy, ok); c.append(h, el('p', '', 'Если забудете пароль, карточки откроет этот код. Больше он нигде не покажется. Сохраните его в приложении «Пароли» или запишите на бумаге.'), k, row); box.replaceChildren(c); box.hidden = false; box.dataset.stay = 1; copy.focus({ preventScroll: true });
}
function askOpen(then, name) {
  const help = el('p', 'help', 'Забыли пароль? Введите сюда запасной код, буквы и цифры по четыре через чёрточку.');
  askBox({ title: name || 'Секретная карточка', text: 'Введите пароль от секретных карточек.', fields: [['Пароль', 'current-password']], button: 'Открыть', busyText: 'Открываю', extra: help, fn: async a => { if (!a) return 'Введите пароль'; if (!await vault.open(a)) return 'Пароль не подошёл'; closeBox(); then?.(); } });
}
const askChange = () => askBox({ title: 'Сменить пароль', text: 'Новый пароль подойдёт ко всем секретным карточкам. Запасной код останется прежним.', fields: [['Старый пароль или запасной код', 'current-password'], ['Новый пароль', 'new-password'], ['Ещё раз', 'new-password']], button: 'Сменить', busyText: 'Меняю', fn: async (o, a, b) => { const w = weak(a, b); if (w) return w; if (!await vault.change(o, a)) return 'Старый пароль не подошёл'; closeBox(); toast('Пароль сменён'); } });
/* Дождаться, пока всё набранное попадёт в хранилище */
async function settled() { endText(); saveTitle(); for (let n = 0; n < 160 && (inq.size || busyP.size); n++) await wait(25); }
const withKey = (fn, name) => vault.state === 'open' ? fn() : vault.state === 'none' ? askNew(fn) : askOpen(fn, name);
function makeSecret(id) { withKey(async () => { await settled(); if (!alive(id)) return; await vault.cover(id, true); toast('Карточка теперь секретная'); renderCtx(); }, 'Нужен пароль'); }
function dropSecret(id) { withKey(() => askBox({ title: 'Снять замок?', text: 'Карточка станет обычной. Всё, что внутри, будет лежать на Диске без шифра.', button: 'Снять замок', busyText: 'Снимаю', fn: async () => { await settled(); await vault.cover(id, false); closeBox(); toast('Замок снят'); renderCtx(); } }), nameOf(items.get(id))); }
/* Кнопки замка в меню карточки. Внутри секретной всё и так закрыто, там они не нужны */
function lockItems(id, add) {
  const it = items.get(id); if (!vault || it?.k !== 'note' || inVault(it.p)) return; if (!it.q) { add('lock', 'Сделать секретной', () => makeSecret(id)); return; }
  if (vault.state === 'open') add('lock', 'Закрыть на замок', () => lockNow()); add('key', 'Сменить пароль', askChange); add('unlock', 'Снять замок', () => dropSecret(id));
}
function openLock(btn, id) {
  if (popFor === btn) { closePop(); return; } closePop(); popFor = btn; pop.style.cssText = ''; const g = el('div', 'gear'); lockItems(id, (ic, t, fn) => { const b = el('button'); b.innerHTML = icon(ic); b.append(t); b.onclick = () => { closePop(); fn(); }; g.append(b); }); pop.replaceChildren(g); pop.hidden = false; const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight; pop.style.left = clamp(r.left + r.width / 2 - w / 2, 10, innerWidth - w - 10) + 'px'; pop.style.top = (r.bottom + 10 + h < innerHeight ? r.bottom + 10 : Math.max(10, r.top - h - 12)) + 'px';
}
async function lockNow() { if ([...items.values()].some(i => i._up && inVault(i.p))) { toast('Подождите, пока загрузятся файлы'); return; } await vault.lock(); }
if (vault) {
  /* Замок закрывается: сохранить набранное, выйти из карточки и забыть всё, что было внутри */
  vault.onlock = async () => {
    await settled(); let to = S; while (to && inVault(to)) to = items.get(to)?.p || null; const was = to !== S; if (was) go(to); closePop(); closeBox(); $('#toast').hidden = true; $('#toast').replaceChildren(); $('#find').hidden = $('#bin').hidden = true; $('#q').value = ''; $('#found').replaceChildren();
    for (const i of items.values()) if (i._src && inVault(i.p)) { URL.revokeObjectURL(i._src); delete i._src; }
    for (const l of [hist, future]) for (let i = l.length; i--;) if (shy(l[i])) l.splice(i, 1); for (const id of [...bodies.keys()]) if (inVault(id)) bodies.delete(id); await settled(); syncDock(); if (was) toast('Секретная карточка закрылась');
  };
  vault.onchange = () => { for (const i of items.values()) if (i.q) repaint(i.id); if (clip) tellClip(); }; let told = 0;
  vault.onwork = n => { if (n) toast(`Перекладываю файлы: осталось ${n}`); else if (told) toast('Файлы готовы'); told = n; };
}

/* ---------- Поиск и корзина ---------- */
const dot = it => { const d = el('div', 'dot'); d.style.setProperty('--bg', pal(it.c).bg); if (it.k === 'text') { d.textContent = 'Т'; d.classList.add('t'); d.style.color = `light-dark(${inkPair(it.c)})`; } else if (it.k === 'ink') { d.classList.add('t'); d.innerHTML = icon('pen'); d.style.color = dye(it.c); } else if (it.fr) { d.textContent = 'Т'; d.classList.add('t', 'fr'); d.style.setProperty('--bg', lineOf(it.c)); } else if (it.k === 'memo') d.classList.add('m'); else if (it.k !== 'group') { d.classList.toggle('n', isCard(it) && it.v < 0); coverInto(d, it); } return d; };
const nameOf = it => it.k === 'ink' ? 'Рисунок' : it.k === 'memo' ? (it.nm || it.t.split('\n').find(l => l.trim()) || (it.fr ? 'Текст' : 'Заметка')).replace(/\s+/g, ' ').trim() : (it.k === 'text' ? it.t.split('\n').find(l => l.trim()) || 'Текст' : label(it)).replace(/\s+/g, ' ').trim() || (it.k === 'photo' ? it.a?.name || 'Фото' : it.k === 'group' ? 'Группа' : 'Без названия');
const whereIs = it => it.p && items.get(it.p) ? `Внутри карточки «${nameOf(items.get(it.p))}»` : (it.g && items.get(it.g)?.t) || '';
function openPanel(p) { endText(); select([]); p.hidden = false; }
function closePanel(p) { p.hidden = true; board.focus({ preventScroll: true }); }
for (const p of [$('#find'), $('#bin')]) { p.querySelector('.scrim').onclick = p.querySelector('[data-x]').onclick = () => closePanel(p); }
/* Показать предмет: на этой доске подлететь к нему, на другой сначала перейти туда */
/* Если искали слово, длинная заметка сразу пролистывается до него */
function leafToWord(id, q, n = 0) { const c = nodes.get(id), it = items.get(id), k = it?.k === 'memo' && q ? linesOf(it).findIndex(b => plain(b).toLowerCase().includes(q)) : -1; if (k < 0) return; if (!c) { if (n < 40) setTimeout(() => leafToWord(id, q, n + 1), 50); return; } const b = c.children[1].children[k]; if (b && c._max) { leafTo(c, b.offsetTop - Math.min(40, c._see / 4)); touch(); } }
function goTo(i) {
  if (i.p === S) { select([i.id]); flyTo(viewOf(i), 700); return; } if (i.p) { enter(i.p, { flat: true, goto: i.id }); return; }
  go(null); select([i.id]); flyTo(viewOf(i), 700);
}
function search() {
  const q = $('#q').value.trim().toLowerCase(), box = $('#found'), rows = i => [nameOf(i), ...(words(i) ? linesOf(i).map(plain) : i.mv ? [] : i.pv.map(l => String(l[1])))], all = [...items.values()].filter(i => i.k !== 'ink' && reach(i) && !i._up), hit = (q ? all.filter(i => rows(i).join(' ').toLowerCase().includes(q)) : all).sort((a, b) => b.u - a.u).slice(0, 40);
  box.replaceChildren(...(hit.length ? hit.map(i => { const b = el('button', 'r'), d = el('div'), l = q && rows(i).slice(1).find(s => s.toLowerCase().includes(q)); d.append(el('b', '', nameOf(i)), el('small', '', isGroup(i) ? `Группа, ${counts.get(i.id) || 0} внутри` : (l && l.trim() !== nameOf(i) ? l : '') || whereIs(i) || (i.mv ? '' : i.pv[0]?.[1]) || '')); b.append(dot(i), d); b.onclick = () => { closePanel($('#find')); goTo(i); if (l) leafToWord(i.id, q); }; return b; }) : [el('p', '', q ? 'Ничего не нашлось. Поиск смотрит названия и тексты.' : 'На доске пока ничего нет.')]));
}
$('#q').oninput = search; $('#q').onkeydown = e => { if (e.key === 'Enter') $('#found button')?.click(); }; $('#b-find').onclick = () => { openPanel($('#find')); $('#q').value = ''; search(); $('#q').focus(); };
function fillBin() {
  const gone = [...items.values()].filter(i => i.d).sort((a, b) => b.d - a.d); $('#bin-foot').hidden = !gone.length; $('#purge').textContent = 'Очистить корзину'; $('#purge').dataset.sure = '';
  const with1 = i => { const o = i.k === 'ink' && items.get(i.o); return o && o.d === i.d; }, heads = gone.filter((i, n) => !with1(i) && !(i.k === 'ink' && gone.findIndex(x => x.k === 'ink' && x.d === i.d && !with1(x)) !== n));
  $('#gone').replaceChildren(...(gone.length ? heads.slice(0, 200).map(i => {
    const r = el('div', 'r'), d = el('div'), b = el('button', 'act', 'Вернуть'), from = items.get(i.p); d.append(el('b', '', nameOf(i)), el('small', '', new Date(i.d).toLocaleDateString('ru', { day: 'numeric', month: 'long' }) + (from ? `, из карточки «${nameOf(from)}»` : '')));
    b.onclick = () => {
      const lot = new Set(i.k === 'group' ? gone.filter(x => x.id === i.id || (x.g === i.id && x.d === i.d)).map(x => x.id) : i.k === 'ink' ? gone.filter(x => x.k === 'ink' && x.d === i.d && !with1(x)).map(x => x.id) : [i.id]), ids = [...lot, ...gone.filter(x => x.o && x.d === i.d && lot.has(x.o) && !lot.has(x.id)).map(x => x.id)], before = keep(ids), out = i.p && !reach(from) && i.p !== S, b0 = bounds(ids.map(x => items.get(x))), c = out && freeSpot(b0.w, b0.h, true);
      /* карточки, где это лежало, больше нет: кладём на открытую доску */
      for (const x of ids) { const it = items.get(x); it.d = 0; if (it.g && !ids.includes(it.g) && !alive(it.g)) it.g = null; if (out) { it.x += c.x - b0.w / 2 - b0.x; it.y += c.y - b0.h / 2 - b0.y; it.p = S; it.f = null; } } commit(before); hint(); closePanel($('#bin')); if (i.p === S) { select([i.id]); show(i); } else goTo(i);
    }; r.append(dot(i), d, b); return r;
  }) : [el('p', '', 'Корзина пустая. Удалённое попадает сюда, и его можно вернуть.')]));
}
$('#b-bin').onclick = () => { openPanel($('#bin')); fillBin(); };
$('#purge').onclick = e => {
  const b = e.currentTarget, gone = [...items.values()].filter(i => i.d), ids = new Set(gone.map(i => i.id)); if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = `Удалить навсегда: ${gone.length} ${plural(gone.length, 'предмет', 'предмета', 'предметов')}`; return; }
  for (let n = -1; n !== ids.size;) { n = ids.size; for (const i of items.values()) if (i.p && ids.has(i.p) && !ids.has(i.id)) { ids.add(i.id); gone.push(i); } }  /* вместе с карточкой уходит всё, что лежит внутри */
  for (const i of gone) { dropLocal(i.id); write('items/' + i.id, null); if (roomy(i)) write('bodies/' + i.id, null); bodies.delete(i.id); } const used = new Set([...items.values()].flatMap(i => [i.a?.id, i.a?.p, i.ci]).filter(Boolean)); for (const i of gone) for (const a of [i.a?.id, i.a?.p]) if (a && !used.has(a)) assets?.delete(a).catch(() => {}); hist.length = future.length = 0; recount(); syncDock(); fillBin();
};

/* ---------- Кнопки, клавиши, подсказки ---------- */
let toastT = 0, toastUndo = false;
function dropUndoToast() { if (toastUndo) { $('#toast').hidden = true; toastUndo = false; } }
function toast(text, btn, fn) { const t = $('#toast'); toastUndo = !!btn; t.replaceChildren(el('span', '', text)); if (btn) { const b = el('button', '', btn); b.onclick = () => { t.hidden = true; toastUndo = false; fn(); }; t.append(b); } t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, btn ? 7000 : 4500); }
function hint() { const any = !!stage || [...items.values()].some(here); $('#hint').hidden = ready && any && !locked; $('#hint-load').hidden = ready; $('#hint-empty').hidden = !ready || any || locked || !!S; $('#hint-in').hidden = !ready || any || !S; $('#hint-lock').hidden = !locked; }
$('#add').onclick = $('#e-add').onclick = () => newCard(); $('#add-file').onclick = $('#e-file').onclick = () => askFiles(); $('#add-text').onclick = () => newText(); $('#add-memo').onclick = () => newMemo(); $('#add-group').onclick = makeGroup; $('#pickmode').onclick = () => { endText(); setPick(!pickMode); }; $('#undo').onclick = undo; $('#redo').onclick = redo;
/* Панель с кнопками всплывает над плюсом: мышью достаточно навести, пальцем нажать. Прячется после выбора, щелчка по доске и когда мышь ушла. «Отменить» и «Повторить» её не закрывают, их жмут по нескольку раз */
const plus = $('#plus'), dock = $('#dock'); let riseT = 0, riseAt = 0, hover = false; const risen = () => doc.body.classList.contains('risen');
function rise(on, by) { clearTimeout(riseT); if (on === risen()) return; hover = by === 1; doc.body.classList.toggle('risen', on); plus.setAttribute('aria-expanded', on); plus.title = on ? 'Убрать' : 'Добавить'; plus.setAttribute('aria-label', plus.title); riseAt = performance.now(); }
plus.onclick = () => rise(!risen() || (hover && performance.now() - riseAt < 900));  /* навели и тут же щёлкнули: панель уже открылась от наведения, щелчок её не закрывает */
for (const n of [plus, dock]) {
  n.addEventListener('pointerenter', e => { if (e.pointerType !== 'mouse' || e.buttons) return; clearTimeout(riseT); if (n === plus && !risen()) riseT = setTimeout(rise, 60, true, 1); });
  n.addEventListener('pointerleave', e => { if (e.pointerType !== 'mouse') return; clearTimeout(riseT); if (risen()) riseT = setTimeout(rise, 450, false); });
}
dock.addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.id !== 'undo' && b.id !== 'redo') rise(false); }); board.addEventListener('pointerdown', () => rise(false), true);
doc.addEventListener('focusin', e => { if (byKey && risen() && !plus.contains(e.target) && !dock.contains(e.target)) rise(false); });
const zoomBy = f => { fly = glide = null; const z = zoomClamp((zoomer?.z || cam.z) * f), y = S ? midY() : H / 2; if (still.matches) zoomAt(W / 2, y, z); else { zoomer = { x: W / 2, y, z }; touch(); } };
for (const [id, f] of [['#z-in', 1.4], ['#z-out', 1 / 1.4]]) {
  const b = $(id); let t = 0, held = false; const stop = () => { clearTimeout(t); clearInterval(t); };
  b.onpointerdown = () => { held = false; t = setTimeout(() => { held = true; t = setInterval(() => zoomBy(f ** .28), 40); }, 320); }; b.onpointerup = b.onpointerleave = b.onpointercancel = stop; b.onclick = () => { if (!held) zoomBy(f); held = false; };
}
$('#z-val').onclick = () => flyTo({ x: cam.x, y: cam.y, z: 1 }, 320); $('#z-fit').onclick = () => fitAll(600);
let byKey = false; const tabbing = on => { byKey = on; doc.body.classList.toggle('tabbing', on); }; doc.addEventListener('pointerdown', () => tabbing(false), true);  /* рамка вокруг кнопок видна, только если ходят клавишей Tab */
doc.addEventListener('keydown', e => {
  if (e.key === 'Tab') tabbing(true); const m = e.ctrlKey || e.metaKey, typing = /^(INPUT|TEXTAREA)$/.test(e.target.nodeName) || e.target.isContentEditable, c = e.code, one = sel.size === 1 && [...sel][0];
  if (M && !m && !typing && menuKey(e)) return;
  if (e.key === 'Escape') { if (!pop.hidden) closePop(); else if (T) endText(true); else if (M) closeSlash(); else if (risen()) rise(false); else if (!$('#find').hidden) closePanel($('#find')); else if (!$('#bin').hidden) closePanel($('#bin')); else if (act) { cancelAct(); touch(); } else if (pen.on) setPen(false); else if (pickMode) setPick(false); else if (sel.size) select([]); else if (S) leave(); return; }
  if (typing || locked || !$('#find').hidden || !$('#bin').hidden) return;
  if (c === 'Space') { if (e.target.nodeName !== 'BUTTON') { e.preventDefault(); space = true; } } else if (m && c === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (m && c === 'KeyY') { e.preventDefault(); redo(); } else if (m && c === 'KeyA') { e.preventDefault(); select(allHere().map(i => i.id)); } else if (m && c === 'KeyD') { e.preventDefault(); if (sel.size) duplicate(); } else if (m && c === 'KeyC' && !e.shiftKey && !e.altKey) { if (sel.size && !String(getSelection())) { e.preventDefault(); copySel(); } }
  else if (m && c === 'KeyV' && !e.shiftKey && !e.altKey) { if (clip && !e.repeat) { clearTimeout(clipT); clipT = setTimeout(putClip, 220); } }  /* браузер сам скажет, что лежит в буфере, см. paste ниже. Промолчит, значит, кладём копию */
  else if (m && c === 'KeyF') { e.preventDefault(); $('#b-find').click(); }
  else if (!m && (e.key === '/' || e.key === '\\')) { e.preventDefault(); const p = mouse && mouse.y > topIn() ? mouse : { x: W / 2, y: midY() }; select([]); openSlash('add', null, null, '', { left: p.x, right: p.x, top: p.y, bottom: p.y }); M.at = toWorld(p.x, p.y); }
  else if (!m && (c === 'Delete' || c === 'Backspace')) { if (sel.size) { e.preventDefault(); remove([...sel]); } } else if (!m && c === 'Enter' && e.target.nodeName !== 'BUTTON') { const id = e.target.dataset?.id || one; if (id) { e.preventDefault(); openAny(id); } } else if (!m && c === 'KeyN') { e.preventDefault(); newCard(); } else if (!m && c === 'KeyT') { e.preventDefault(); newText(); } else if (!m && c === 'KeyG') { e.preventDefault(); makeGroup(); } else if (!m && c === 'KeyM') { e.preventDefault(); newMemo(); } else if (!m && c === 'KeyP') { e.preventDefault(); setPen(!pen.on); }
  else if (['Equal', 'NumpadAdd'].includes(c)) { e.preventDefault(); zoomBy(1.4); } else if (['Minus', 'NumpadSubtract'].includes(c)) { e.preventDefault(); zoomBy(1 / 1.4); } else if (c === 'Digit0' || c === 'Numpad0') { e.preventDefault(); fitAll(600); }
  else if (c.startsWith('Arrow')) { e.preventDefault(); const d = (e.shiftKey ? 60 : 12) / cam.z, x = c === 'ArrowLeft' ? -d : c === 'ArrowRight' ? d : 0, y = c === 'ArrowUp' ? -d : c === 'ArrowDown' ? d : 0; if (sel.size) { const ids = expand(sel), b = keep(ids); for (const id of ids) { const i = items.get(id); i.x += x; i.y += y; repaint(id); } commit(b); } else { cam.x += x * 5; cam.y += y * 5; moving(); touch(); } }
}); doc.addEventListener('keyup', e => { if (e.code === 'Space') space = false; }); addEventListener('blur', () => { space = false; });
world.addEventListener('focusin', e => { const id = e.target.dataset?.id; if (byKey && id && !T) { select([id]); show(items.get(id)); } });
/* Вставка на доску: фото и файлы ложатся как есть, длинный текст становится заметкой, а короткая строка карточкой или, внутри карточки, текстом в рамке */
doc.addEventListener('paste', e => {
  if (locked || /^(INPUT|TEXTAREA)$/.test(e.target.nodeName) || e.target.isContentEditable || !$('#find').hidden || !$('#bin').hidden) return; const fs = e.clipboardData.files, s0 = e.clipboardData.getData('text/plain'); clearTimeout(clipT);
  if (clip && !fs.length && (clip.mark === null || !s0.trim() || markOf(s0) === clip.mark)) { e.preventDefault(); putClip(); return; }  /* скопировали предмет доски. Если после него в другом приложении скопировали что-то ещё, вставится оно */
  if (fs.length) { e.preventDefault(); addFiles(fs); return; } const s = s0.trim(); if (!s) return; e.preventDefault(); const b = parseText(s), k = newScale(), before = new Map(); let it;
  const short = b.length === 1 && s.length < 90;
  if (!short) { const t = isHead(b[0]) ? plain(b.shift()) : '', c = freeSpot(420 * k, 300 * k), l = memoWith(b, { x: c.x - 210 * k, y: c.y - 150 * k, s: k, nm: t }); for (const i of l) before.set(i.id, null); commit(before); hint(); select([l[0].id]); flyTo(viewOf(l[0]), 500); return; }
  if (S) { const c = freeSpot(360 * k, 110 * k); it = frameWith(b, { x: c.x - 170 * k, y: c.y - 28 * k, s: k }); before.set(it.id, null); commit(before); }
  else { const t = !/^https?:/.test(s) || isHead(b[0]) ? plain(b.shift()) : '', c = freeSpot(CW * k, CH * k); it = noteWith(b, { x: c.x - CW * k / 2, y: c.y - CH * k / 2, s: k, t }); }
  if (it) { hint(); select([it.id]); show(it); }
});

/* ---------- Загрузка ---------- */
function take(id, raw) { const it = norm(raw, id), old = items.get(id); if (old && same(pack(old), pack(it))) return; items.set(id, it); topZ = Math.max(topZ, it.z); repaint(id); if (id === S && doc.activeElement !== title && title.value !== it.t) { title.value = it.t; fitTitle(); } }
function settleLate() { for (const [id, raw] of [...late]) { if (held(id)) continue; late.delete(id); if (raw) take(id, raw); else dropLocal(id); } }
async function replay(k, v) { const mine = k.startsWith('items/'), id = k.slice(k.indexOf('/') + 1); try { const s = await db.doc(k).get(), u = s.exists ? s.data().u || 0 : 0; if (busy(k) || (v.u || 0) <= u) return; if (k === 'space/main') { wall.bg = v.bg; wall.u = v.u; dress(); keepSkin(); } else if (mine) { take(id, v); recount(); hint(); } else bodies.set(id, clone(v.b || [])); write(k, v); } catch {} }
async function boot(d) {
  readInk(); measure(); hint(); showState(); const use = n => window.claude?.use ? window.claude.use(n).catch(() => null) : null; let shown = false;
  const open = () => {
    if (shown) return; shown = true; ready = true; recount(); const c = d?.cam || store.get('cam'); if (okCam(c) && items.size) Object.assign(cam, c, { z: clamp(c.z, ZMIN, ZMAX) }); else first0(); rebase(); hint(); showState(); touch();
    /* страница обновилась сама: возвращаемся туда же, где были. draft остался от прошлой версии, где в карточке был один лист текста */
    if (d?.draft?.id && alive(d.draft.id)) { const it = items.get(d.draft.id); if (Array.isArray(d.draft.b)) bodies.set(it.id, d.draft.b); if (typeof d.draft.t === 'string' && d.draft.t !== it.t) { it.t = d.draft.t; queueItem(it.id); } }
    if (site && Array.isArray(d?.steps)) { d.steps.forEach((l, i) => (i ? future : hist).push(...l.map(([sp, c]) => Object.assign(c, { sp })))); syncDock(); }
    if (Array.isArray(d?.clip?.ids)) { clip = { ...d.clip, mine: new Set(d.clip.mine) }; tellClip(); }
    if (d?.open && alive(d.open)) { if (okCam(d.inner)) cams.set(d.open, d.inner); enter(d.open, { flat: true }); } dress(); keepSkin();
  };
  use('assets')?.then(a => { assets = a; }); use('downloads')?.then(s => { saver = s; }); db = await use('db'); const user = await use('user'); if (user && !(await user.isOwner()) && (await user.can('data.write')) !== null) { locked = true; ready = true; doc.body.classList.add('locked'); for (const s of ['#plus', '#dock', '#tools', '#zoom']) $(s).hidden = true; hint(); $('#state').textContent = ''; return; }
  if (!db) { open(); return; } let first = true; const slow = setTimeout(() => { if (first) $('#hint-load').textContent = 'Доска ещё загружается. Проверьте связь, она откроется сама.'; }, 10000);
  db.collection('space').onSnapshot(s => { for (const c of s.docChanges()) if (c.doc.id === 'main' && !busy('space/main')) { const d = c.type === 'removed' ? {} : c.doc.data(); wall.bg = isHex(d.bg) ? d.bg : null; wall.u = d.u || 0; } if (ready && !popDone) { dress(); keepSkin(); } }, () => {});
  db.collection('items').onSnapshot(s => {
    for (const c of s.docChanges()) { const id = c.doc.id, raw = c.type === 'removed' ? null : c.doc.data(); if (held(id)) { late.set(id, raw); continue; } late.delete(id); if (raw) take(id, raw); else dropLocal(id); }
    if (first && (!s.metadata.fromCache || s.size)) { clearTimeout(slow); first = false; open(); }
    if (!s.metadata.fromCache) { const p = store.get('pending'); if (p) { store.set('pending', null); for (const [k, v] of p) if (v) replay(k, v); } }
    recount(); if (S && !reach(items.get(S))) { go(null); toast('Эту карточку удалили на другом устройстве'); } for (const id of [...sel]) if (!alive(id)) { select([...sel].filter(alive)); break; } if (clip) tellClip(); if (ready && !popDone) { dress(); keepSkin(); } if (ready) hint(); touch();
  }, () => { clearTimeout(slow); if (first) { $('#hint-load').textContent = 'Доска не загрузилась. Обновите страницу.'; } else { offline = true; showState(); } });
}
if (doc.fonts?.load) { Promise.all(['Я', 'A'].map(t => doc.fonts.load(FACE, t))).catch(() => {}).then(() => { faced = true; refit(); }); doc.fonts.addEventListener?.('loadingdone', () => { if (faced) refit(); }); }
const start = d => boot(d).catch(() => { $('#hint-load').textContent = 'Доска не загрузилась. Обновите страницу.'; });
/* Сайт раз в час обновляет себя сам, чтобы взять новый ключ к Диску. «Отменить» после этого должно работать как раньше */
const stepsOut = () => [hist, future].map(l => l.filter(c => !shy(c)).slice(-60).map(c => [c.sp, JSON.parse(JSON.stringify(c, (k, v) => k[0] === '_' ? undefined : v))]));
const hot = window.claude?.hot; hot?.snapshot?.(() => { saveTitle(); saveText(); return { cam: { ...(S ? cams.get(null) || cam : cam) }, open: S, inner: S ? { ...cam } : null, ...(clip && { clip: { ...clip, mine: [...clip.mine] } }), ...(site && { steps: stepsOut() }) }; }); if (hot?.ready) hot.ready(start); else start(hot?.data);
})();
