'use strict';
/* Хранение My space на Google Диске. Своего сервера у сайта нет: страница сама заходит через Google и сама говорит с Диском.
   Доска сначала сохраняет всё на этом устройстве, поэтому работает сразу и без связи, а потом отправляет изменения на Диск и забирает чужие.
   На Диске лежит обычная папка «My space»: в «Файлах» фото, видео и документы как есть, в «Данных» по одному файлу на каждую доску.
   У каждой записи есть время последнего изменения u. Если её поменяли на двух устройствах, остаётся более новая, остальные записи не страдают.
   Кто может войти, решает Google: вход создан в режиме «только для себя», чужому аккаунту он откажет сам. И видит доска только те файлы, которые создала. */
(() => {
const doc = document, $ = s => doc.querySelector(s), wait = ms => new Promise(r => setTimeout(r, ms)), YEAR = 365 * 864e5;
if (top !== self) { doc.documentElement.textContent = ''; return; }  /* внутри чужой страницы доска не открывается */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const conf = $('meta[name="google-client"]'), CLIENT = conf.content, API = conf.dataset.api || 'https://www.googleapis.com', AUTH = conf.dataset.auth || 'https://accounts.google.com/o/oauth2/v2/auth', SCOPE = 'https://www.googleapis.com/auth/drive.file';
const HOME = new URL('./', location.href).href, BLOB = new URL('_blob/', HOME).pathname; let me = null;

/* ---------- Память устройства ---------- */
const idb = new Promise((ok, no) => { const r = indexedDB.open('my-space', 1); r.onupgradeneeded = () => { r.result.createObjectStore('docs'); r.result.createObjectStore('kv'); }; r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; r.onerror = () => no(r.error); }); idb.catch(() => {});
const tx = async (names, fn) => { const db = await idb; return new Promise((ok, no) => { const t = db.transaction(names, 'readwrite'); const v = fn(t); t.oncomplete = () => ok(v); t.onerror = t.onabort = () => no(t.error); }); };
const readAll = async name => { const db = await idb; return new Promise((ok, no) => { const o = db.transaction(name).objectStore(name), k = o.getAllKeys(), v = o.getAll(); v.onsuccess = () => ok(k.result.map((q, i) => [q, v.result[i]])); v.onerror = () => no(v.error); }); };
const kv = {}; const setKv = (k, v) => { kv[k] = v; return tx(['kv'], t => { v == null ? t.objectStore('kv').delete(k) : t.objectStore('kv').put(v, k); }).catch(() => {}); };

/* docs: адрес записи -> { u время, b доска, d данные } или { u, b, gone: 1 }, если её удалили */
const docs = new Map(), dirty = new Set(), subs = new Set(), shards = new Map(); let last = 0;
const tick = () => last = Math.max(Date.now(), last + 1);
const boardOf = (path, d) => path.startsWith('bodies/') ? path.slice(7) : d?.p || 'main';
let quiet = Promise.resolve();
function keepDocs(paths) { const l = paths.map(p => [p, docs.get(p)]); return quiet = quiet.then(() => tx(['docs', 'kv'], t => { for (const [p, v] of l) v ? t.objectStore('docs').put(v, p) : t.objectStore('docs').delete(p); t.objectStore('kv').put([...dirty], 'dirty'); })).catch(() => {}); }
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('my-space') : null;
async function put(path, data) {
  const was = docs.get(path), b = data ? boardOf(path, data) : was?.b || boardOf(path, null); if (!data && (!was || was.gone)) return;
  const v = data ? { u: tick(), b, d: JSON.parse(JSON.stringify(data)) } : { u: tick(), b, gone: 1 }; docs.set(path, v); dirty.add(b); if (was && was.b !== b) dirty.add(was.b); await keepDocs([path]); chan?.postMessage({ docs: [[path, v]] }); say(); soon(700);
}
/* Изменения с других устройств приходят доске так же, как свои */
function tell(paths) { if (paths.length) for (const s of subs) s(paths); }
if (chan) chan.onmessage = e => { if (e.data.out) { location.replace(HOME); return; } if (e.data.pass) { newKey(e.data.pass); return; } const ch = []; for (const [p, v] of e.data.docs || []) if (!docs.has(p) || docs.get(p).u < v.u) { docs.set(p, v); ch.push(p); } tell(ch); };

/* ---------- Что показать рядом с названием ---------- */
const site = { note: null, onnote: null, knock: null, limit: 5 * 2 ** 40, room: '', get email() { return me?.email || null; } }; let online = navigator.onLine, err = '';
function say() {
  const n = err ? { t: err, bad: true } : site.knock ? { t: 'Нажмите, чтобы обновить', bad: true } : !online ? { t: dirty.size ? 'Нет связи, сохранено здесь' : 'Нет связи', bad: false } : dirty.size ? { t: left() > 0 ? 'Сохраняю' : 'Сохранено здесь', bad: false } : null;
  if (!same(n, site.note)) { site.note = n; site.onnote?.(); }
}

/* ---------- Ключ к Диску ---------- */
/* Google выдаёт его на час. Новый берётся сам и без вопросов: страница на мгновение заходит к Google и возвращается на то же место.
   Делается это, только когда человек ничего не трогает, не пишет и ничего не загружается */
let pass = null, leaving = false, knockT = 0, sending = 0, touched = 0, hiddenAt = 0;
const left = () => pass ? pass.exp - Date.now() - 2e4 : 0, DOOR = 'my-space-door';
const alone = navigator.standalone === true;  /* значок на экране «Домой» на iPhone: к Google оттуда можно зайти только отдельным окошком и только по нажатию */
function door(still, pop) {
  const s = [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(16).padStart(2, '0')).join(''); try { localStorage.setItem(DOOR, JSON.stringify({ s, t: Date.now(), still, pop })); } catch {}
  const u = new URL(AUTH); for (const [k, v] of Object.entries({ client_id: CLIENT, redirect_uri: HOME, response_type: 'token', scope: SCOPE, state: s, ...(kv.who && { login_hint: kv.who }), ...(still ? { prompt: 'none' } : !kv.who && { prompt: 'select_account' }) })) u.searchParams.set(k, v); return u.href;
}
/* Вернулись от Google: ключ лежит в адресе после решётки, сразу убираем его оттуда. state доказывает, что за ключом ходили именно мы */
function back() {
  const h = new URLSearchParams(location.hash.slice(1) || location.search.slice(1)); if (!h.has('state')) return null; history.replaceState(null, '', HOME); let d = null; try { d = JSON.parse(localStorage.getItem(DOOR)); localStorage.removeItem(DOOR); } catch {}
  if (!d || d.s !== h.get('state') || Date.now() - d.t > 36e5) return { e: 'again' }; if (h.get('error') || !h.get('access_token')) return { e: d.still ? 'back' : h.get('error') === 'access_denied' ? 'cancelled' : 'again' };
  if (!(h.get('scope') || '').split(' ').includes(SCOPE)) return { e: 'drive' }; return { still: d.still, pop: d.pop, pass: { token: h.get('access_token'), got: Date.now(), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 } };
}
const reach = async () => { if (!navigator.onLine) return false; try { await fetch(API + '/generate_204', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(6000) }); return true; } catch { return false; } };
const writing = () => { const a = doc.activeElement; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.nodeName)); };
async function renew(early = 0) {
  clearTimeout(knockT); if (leaving || !me || left() > early || !$('#gate').hidden) return; const later = ms => { knockT = setTimeout(renew, ms, early); };
  if (alone) { if (left() > 0) { later(left() + 500); return; } site.knock = () => { site.knock = null; say(); visit(true); }; say(); return; }
  const need = writing() ? 18e4 : touched ? 12e3 : 700, calm = () => !doc.hidden && !sending && (!touched || Date.now() - touched > need); if (!calm()) { later(1500); return; }
  if (!await reach()) { online = false; say(); later(8000); return; } if (!calm()) { later(1500); return; } leaving = true; await quiet; location.replace(door(true));
}
function visit(still) {
  if (!alone) { leaving = true; location.assign(door(still)); return; }
  const w = window.open('', 'my-space-door'); if (!w) { location.assign(door(still)); return; } w.location.href = door(still, true);
  const t = setInterval(async () => { const p = new Map(await readAll('kv').catch(() => [])).get('pass'); if (p && p.got > (pass?.got || 0)) { clearInterval(t); try { w.close(); } catch {} newKey(p); } else if (w.closed) { clearInterval(t); if (left() <= 0 && me) renew(); } }, 800);
}
/* Новый ключ пришёл из другого окна */
let missed = false;  /* помощник не смог показать фото, потому что ключ кончился: с новым ключом страница обновится и покажет */
function newKey(p) { if (p.got <= (pass?.got || 0)) return; pass = kv.pass = p; site.knock = null; err = ''; clearTimeout(knockT); if (!me || !$('#gate').hidden) begin(true); else if (missed && !writing() && !sending) { leaving = true; location.reload(); } else { say(); soon(50); } }
addEventListener('pageshow', e => { if (e.persisted) { leaving = false; if (me) soon(50); } });
for (const t of ['pointerdown', 'keydown', 'wheel', 'input']) addEventListener(t, () => { touched = Date.now(); }, { passive: true, capture: true });

/* ---------- Разговор с Диском ---------- */
class Fail extends Error { constructor(code, status = 0) { super(code); this.code = code; this.status = status; } }
async function g(path, o = {}, n = 0) {
  const { slow, bare, ...opt } = o; if (!bare && left() <= 0) throw new Fail('key', 401); const stop = new AbortController(), limit = slow ? 0 : setTimeout(() => stop.abort(), 20000); let r;
  try { r = await fetch(API + path, { ...opt, signal: stop.signal, headers: { ...opt.headers, ...(!bare && { authorization: 'Bearer ' + pass.token }) } }); } catch { throw new Fail('offline'); } finally { clearTimeout(limit); }
  if (r.ok || r.status === 308) return r;
  if (r.status === 401 && !bare) { const young = pass && Date.now() - pass.got < 12e4; pass = null; await setKv('pass', null); if (young) { gate('back'); throw new Fail('login', 401); } throw new Fail('key', 401); }
  let j = {}; try { j = (await r.json()).error || {}; } catch {} const why = j.errors?.[0]?.reason || j.status || ''; if (r.status === 404 || r.status === 410) throw new Fail('gone', r.status); if (why === 'storageQuotaExceeded') throw new Fail('full', 403);
  if (/accessNotConfigured|SERVICE_DISABLED/.test(JSON.stringify(j))) { gate('api'); throw new Fail('login', 403); } if (/insufficient/i.test(why)) { gate('drive'); throw new Fail('login', 403); }
  if (r.status === 429 || r.status >= 500 || /rateLimit/i.test(why)) { if (n < 4) { await wait(600 * 2 ** n + Math.random() * 500); return g(path, o, n + 1); } throw new Fail('busy', r.status); } throw new Fail(why || 'google', r.status);
}
const F = '/drive/v3/files', q = o => '?' + new URLSearchParams(o), esc = s => s.replace(/[\\']/g, '\\$&'), jget = async (p, o) => (await g(p, o)).json(), JS = { 'content-type': 'application/json' };
async function list(query, fields = 'id,name,md5Checksum,modifiedTime,createdTime,appProperties') { const l = []; let page; do { const r = await jget(F + q({ q: query, spaces: 'drive', pageSize: 1000, orderBy: 'modifiedTime', fields: `nextPageToken,files(${fields})`, ...(page && { pageToken: page }) })); l.push(...r.files); page = r.nextPageToken; } while (page); return l; }
async function folder(ms, name, parent) {
  const l = await list(`appProperties has { key='ms' and value='${ms}' } and mimeType='application/vnd.google-apps.folder' and trashed=false`); l.sort((a, b) => a.createdTime < b.createdTime ? -1 : 1); if (l[0]) return l[0].id;
  return (await jget(F + '?fields=id', { method: 'POST', headers: JS, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties: { ms }, ...(parent && { parents: [parent] }) }) })).id;
}
let making = null; const folders = () => kv.dirs ? Promise.resolve(kv.dirs) : making ||= (async () => { try { const root = await folder('root', 'My space'), [files, data] = await Promise.all([folder('files', 'Файлы', root), folder('data', 'Данные', root)]), prev = await folder('prev', 'Превью', data); await setKv('dirs', { root, files, data, prev }); return kv.dirs; } finally { making = null; } })();

/* ---------- Обмен ---------- */
const clean = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const nameFor = b => (b === 'main' ? 'Главная доска' : clean(docs.get('items/' + b)?.d?.t) || 'Без названия') + '.json';
const pack = b => { const o = {}; for (const [p, v] of docs) if (v.b === b && !(v.gone && Date.now() - v.u > YEAR)) o[p] = v.gone ? { u: v.u, gone: 1 } : { u: v.u, d: v.d }; const l = Object.keys(o).sort(); return `{"format":"my-space","v":1,"board":${JSON.stringify(b)},"docs":{\n${l.map(p => JSON.stringify(p) + ':' + JSON.stringify(o[p])).join(',\n')}\n}}\n`; };
/* Содержимое файла с Диска складывается с тем, что есть здесь: по каждой записи побеждает более новая */
function merge(b, f) {
  const ch = []; if (f?.format !== 'my-space' || !f.docs) return ch;
  for (const [p, r] of Object.entries(f.docs)) { const l = docs.get(p); last = Math.max(last, Math.min(r.u, Date.now() + 864e5)); if (!l || r.u > l.u) { docs.set(p, r.gone ? { u: r.u, b, gone: 1 } : { u: r.u, b: boardOf(p, r.d), d: r.d }); ch.push(p); } else if (l.u > r.u) dirty.add(l.b); }
  for (const [p, l] of docs) if (l.b === b && !(p in f.docs) && !(l.gone && Date.now() - l.u > YEAR / 2)) dirty.add(b); return ch;
}
const load = async id => { try { return await (await g(`${F}/${id}?alt=media`)).json(); } catch (e) { if (e instanceof SyntaxError) return null; throw e; } };
async function take(b, f, body) { const ch = merge(b, body === undefined ? await load(f.id) : body); shards.set(b, { id: f.id, md5: f.md5Checksum, name: f.name }); await keepDocs(ch); await setKv('shards', [...shards]); tell(ch); }
async function pull() {
  const from = kv.since ? ` and modifiedTime > '${new Date(Date.parse(kv.since) - 2e4).toISOString()}'` : '', l = await list(`appProperties has { key='ms' and value='board' } and trashed=false${from}`), need = []; let top = kv.since || '';
  for (const f of l) { if (f.modifiedTime > top) top = f.modifiedTime; const b = f.appProperties?.board, s = shards.get(b); if (b && !(s?.id === f.id && s.md5 === f.md5Checksum)) need.push([b, f]); }
  /* сначала главная доска, чтобы было что показать, остальные по несколько сразу */
  need.sort(([a], [b]) => (b === 'main') - (a === 'main')); const one = async ([b, f]) => { const s = shards.get(b); if (s && s.id !== f.id) await twin(b, f, s); else await take(b, f); };
  if (need.length) await one(need[0]); const rest = need.slice(1), seen = new Set(rest.map(x => x[0])); if (seen.size === rest.length) await Promise.all(Array.from({ length: 6 }, async () => { while (rest.length) await one(rest.shift()); })); else for (const x of rest) await one(x);
  if (top && top !== kv.since) await setKv('since', top);
}
/* Два устройства впервые сохранили одну доску одновременно: записи складываются в один файл, второй уходит в корзину Диска */
async function twin(b, f, s) { let old; try { old = await jget(`${F}/${s.id}?fields=id,name,md5Checksum,createdTime,trashed`); } catch (e) { if (e.code !== 'gone') throw e; } if (!old || old.trashed) { await take(b, f); return; } const ch = merge(b, await load(f.id)), [stay, extra] = old.createdTime < f.createdTime || (old.createdTime === f.createdTime && old.id < f.id) ? [old, f] : [f, old]; if (stay !== old) { ch.push(...merge(b, await load(old.id))); shards.set(b, { id: stay.id, md5: '', name: stay.name }); } dirty.add(b); await keepDocs(ch); tell(ch); await push(b); await g(`${F}/${extra.id}`, { method: 'PATCH', headers: JS, body: '{"trashed":true}' }).catch(() => {}); }
async function push(b, last1) {
  const s = shards.get(b), name = nameFor(b); if (s && !last1) { let cur = null; try { cur = await jget(`${F}/${s.id}?fields=id,name,md5Checksum,trashed`); } catch (e) { if (e.code !== 'gone') throw e; } if (!cur || cur.trashed) { shards.delete(b); return push(b); } if (cur.md5Checksum !== s.md5) { await take(b, cur); } }
  const parents = s ? null : [(await folders()).data]; dirty.delete(b); const body = pack(b), cut = 'ms' + Math.random().toString(36).slice(2), meta = { name, mimeType: 'application/json', ...(!s && { parents, appProperties: { ms: 'board', board: b } }) };
  try {
    const r = await jget(`/upload${F}${s ? '/' + s.id : ''}?uploadType=multipart&fields=id,name,md5Checksum,modifiedTime`, { method: s ? 'PATCH' : 'POST', keepalive: !!last1 && body.length < 30000, slow: body.length > 5e5, headers: { 'content-type': 'multipart/related; boundary=' + cut }, body: new Blob([`--${cut}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${cut}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n`, body, `\r\n--${cut}--`]) });
    shards.set(b, { id: r.id, md5: r.md5Checksum, name: r.name }); await setKv('shards', [...shards]); await keepDocs([]);
  } catch (e) { dirty.add(b); await keepDocs([]); throw e; }
}
/* Папку на Диске случайно выбросили в корзину: достаём её обратно, иначе через месяц Google сотрёт файлы */
async function rescue() { if (kv.dirs) await Promise.all(Object.values(kv.dirs).map(async id => { if ((await jget(`${F}/${id}?fields=trashed,explicitlyTrashed`)).explicitlyTrashed) await g(`${F}/${id}`, { method: 'PATCH', headers: JS, body: '{"trashed":false}' }); })); }
let busy = false, again = false, timer = 0, due = 0, synced = false, tries = 0;
async function cycle() {
  if (busy) { again = true; return; } if (!me || leaving) return; clearTimeout(timer); due = 0; if (left() <= 0) { say(); renew(); return; } if (left() < 3e5) renew(3e5); busy = true; say();
  try { if (!synced) await rescue(); await pull(); if (!kv.dirs) await folders(); for (const b of [...dirty]) await push(b); online = true; err = ''; tries = 0; if (!synced) { synced = true; for (const s of subs) s([...docs.keys()].slice(0, 1)); for (const f of waiting.splice(0)) f(); room(); } }
  catch (e) { if (e.code === 'gone') { await setKv('dirs', null); await setKv('since', null); shards.clear(); await setKv('shards', null); for (const v of docs.values()) dirty.add(v.b); } tries++; online = e.code !== 'offline'; err = e.code === 'full' ? 'Диск Google заполнен' : e.code === 'login' ? 'Войдите снова' : ['offline', 'key'].includes(e.code) || tries < 3 ? '' : 'Диск не отвечает'; if (!['offline', 'login', 'key', 'gone', 'busy', 'full'].includes(e.code)) console.error(e); }
  busy = false; say(); if (left() <= 0) { renew(); return; } if (again) { again = false; soon(150); } else soon(doc.hidden ? 0 : tries ? Math.min(30000, 1500 * 2 ** tries) : Date.now() - (touched || opened1) < 3e5 ? 4000 : 15000);
}
function soon(ms) { if (!ms) return; const t = Date.now() + ms; if (due && due <= t) return; clearTimeout(timer); due = t; timer = setTimeout(cycle, ms); }
/* Сколько места на Диске: видно в меню под названием */
const size = n => { const [v, u] = n >= 1024 ** 4 ? [n / 1024 ** 4, ' ТБ'] : [n / 1024 ** 3, ' ГБ']; return String(Math.round(v * 10) / 10).replace('.', ',') + u; };
async function room() { try { const s = (await jget('/drive/v3/about?fields=storageQuota(limit,usage)')).storageQuota; if (s?.limit) site.room = `На Диске занято ${size(+s.usage)} из ${size(+s.limit)}`; } catch {} }
const opened1 = Date.now();
addEventListener('online', () => { online = true; tries = 0; say(); soon(50); if (left() <= 0) renew(); }); addEventListener('offline', () => { online = false; say(); }); addEventListener('focus', () => soon(50));
/* Страницу убрали с экрана: то, что ещё не ушло на Диск, отправляется сразу. Вернулись после перерыва: самое время взять новый ключ */
doc.addEventListener('visibilitychange', () => {
  if (doc.hidden) { hiddenAt = Date.now(); if (me && dirty.size && !busy && left() > 0) for (const b of [...dirty].slice(0, 4)) push(b, true).then(say, () => {}); return; }
  if (Date.now() - hiddenAt > 3e4) touched = 0; if (me && left() < 9e5) renew(9e5); soon(50);
});

/* ---------- То, чем пользуется доска ---------- */
const snap = p => { const v = docs.get(p); return { id: p.slice(p.indexOf('/') + 1), exists: !!v && !v.gone, data: () => v?.d }; };
const db = {
  doc: p => ({ id: p.slice(p.indexOf('/') + 1), path: p, get: async () => { if (!snap(p).exists && !synced) await settled(8000); return snap(p); }, set: d => put(p, d), delete: () => put(p, null) }),
  collection: c => ({ onSnapshot(cb) {
    const mine = p => p.startsWith(c + '/'), fire = (l, first) => cb({ size: [...docs].filter(([p, v]) => mine(p) && !v.gone).length, metadata: { fromCache: !synced }, docChanges: () => l.filter(mine).filter(p => !first || !docs.get(p).gone).map(p => ({ type: docs.get(p).gone ? 'removed' : 'modified', doc: snap(p) })) });
    subs.add(l => fire(l)); fire([...docs.keys()], true); return () => {};
  } })
};
const waiting = []; const settled = ms => synced ? Promise.resolve() : Promise.race([new Promise(r => waiting.push(r)), wait(ms)]);
/* Большой файл уходит кусками. Если связь моргнула, продолжаем с последнего куска, а не с начала. Размер куска подстраивается под скорость */
async function upload(b, o = {}) {
  sending++;
  try {
    const dirs = await folders(), type = o.type || b.type || 'application/octet-stream', meta = { name: b.name || 'превью', mimeType: type, parents: [b.name ? dirs.files : dirs.prev], appProperties: { ms: b.name ? 'file' : 'prev' } };
    const start = await g(`/upload${F}?uploadType=resumable&fields=id`, { method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': type, 'x-upload-content-length': String(b.size) }, body: JSON.stringify(meta) }), loc = start.headers.get('location'); if (!loc?.startsWith(API + '/')) throw new Fail('google');
    const to = loc.slice(API.length), MB = 2 ** 20; let step = 2 * MB, at = 0, fails = 0;
    for (;;) {
      const end = Math.min(b.size, at + step), t0 = Date.now(); let r;
      try { r = await g(to, { method: 'PUT', slow: true, bare: true, headers: { 'content-range': b.size ? `bytes ${at}-${end - 1}/${b.size}` : 'bytes */0' }, body: b.slice(at, end) }); }
      catch (e) {
        if (['full', 'gone'].includes(e.code) || ++fails > 7) throw e; step = Math.max(MB, step / 2); await wait(Math.min(15000, 700 * 2 ** fails)); const s = await g(to, { method: 'PUT', bare: true, headers: { 'content-range': `bytes */${b.size}` } }).catch(() => null);
        if (s && s.status !== 308) { const v = await s.json(); if (v.id) return done(v.id, b, type); } const got = /bytes=0-(\d+)/.exec(s?.headers.get('range') || ''); if (got) at = +got[1] + 1; continue;
      }
      if (r.status === 308) { const got = /bytes=0-(\d+)/.exec(r.headers.get('range') || ''), dt = Date.now() - t0; at = got ? +got[1] + 1 : end; fails = 0; if (dt < 2500) step = Math.min(32 * MB, step * 2); else if (dt > 12000) step = Math.max(MB, step / 2); o.progress?.(at / b.size); continue; } return done((await r.json()).id, b, type);
    }
  } catch (e) { if (e.code === 'key') renew(); throw { code: ['offline', 'busy', 'key'].includes(e.code) ? 'store_unavailable' : e.code || 'google' }; } finally { sending--; }
}
/* Только что загруженное сразу кладётся в память устройства, чтобы не скачивать обратно */
async function done(id, b, type) { if (b.size < 12 * 2 ** 20 && 'caches' in window) try { await (await caches.open('blobs')).put(BLOB + id, new Response(b, { headers: { 'content-type': type, 'content-length': String(b.size) } })); } catch {} return { id }; }
const assets = { upload, delete: async id => { await g(`${F}/${id}`, { method: 'PATCH', headers: JS, body: '{"trashed":true}' }).catch(e => { if (e.code !== 'gone') throw e; }); window.caches?.open('blobs').then(c => c.delete(BLOB + id)).catch(() => {}); return { deleted: true }; } };
const save = (data, name) => { const u = URL.createObjectURL(data), a = doc.createElement('a'); a.href = u; a.download = name; doc.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4); };
const downloads = { save: async ({ filename, data }) => { save(data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' }), filename); return { status: 'saved' }; } };
/* Сам файл скачивается здесь, а очень большой через страницу Диска, чтобы не держать его в памяти */
site.download = async (id, name, bytes) => { if (bytes > 4e8) { const a = doc.createElement('a'); a.href = 'https://drive.google.com/uc' + q({ export: 'download', id, ...(me && { authuser: me.email }) }); a.target = '_blank'; a.rel = 'noopener noreferrer'; a.click(); return; } const r = await fetch(BLOB + id); if (!r.ok) throw 0; save(await r.blob(), name); };
site.folder = () => kv.dirs ? 'https://drive.google.com/drive/folders/' + kv.dirs.root : null;

/* ---------- Вход ---------- */
const SAY = {
  login: ['Это закрытое пространство', 'Войти может только владелец.', 'Войти через Google'], back: ['Войдите ещё раз', 'Google просит подтвердить, что это вы. Ваши карточки на месте.', 'Войти через Google'],
  setup: ['Сайт открывается', 'Осталось подключить вход через Google.', ''], again: ['Вход не закончился', 'Попробуйте ещё раз.', 'Войти через Google'], cancelled: ['Вы отменили вход', 'Без входа доска не откроется.', 'Войти через Google'],
  drive: ['Нужен доступ к Диску', 'На странице Google разрешите доступ к файлам этого приложения. Доска видит только то, что создала сама.', 'Попробовать ещё раз'],
  api: ['Осталось включить Диск', 'Нажмите кнопку, на странице Google нажмите Enable и вернитесь сюда через минуту.', 'Открыть страницу Google'],
  offline: ['Нет связи', 'На этом устройстве доску ещё не открывали, поэтому без интернета показать нечего.', 'Попробовать снова']
};
let open; const opened = new Promise(r => { open = r; });
function gate(kind) {
  const [h, t, b] = SAY[kind] || SAY.login, n = $('#gate'), a = n.querySelector('a'); n.querySelector('h1').textContent = h; n.querySelector('p').textContent = t; a.textContent = b; a.hidden = !b; n.hidden = false; doc.body.classList.add('gated'); doc.activeElement?.blur?.();
  if (kind === 'api') { a.href = 'https://console.cloud.google.com/apis/library/drive.googleapis.com?project=' + CLIENT.split('-')[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.onclick = () => { doc.addEventListener('visibilitychange', () => { if (!doc.hidden) location.reload(); }); }; return; }
  a.href = HOME; a.removeAttribute('target'); a.onclick = e => { e.preventDefault(); if (kind === 'offline') location.reload(); else visit(false); };
}
function pass1() { $('#gate').hidden = true; doc.body.classList.remove('gated'); open(); }
async function wipe() { docs.clear(); dirty.clear(); shards.clear(); for (const k of Object.keys(kv)) delete kv[k]; try { await tx(['docs', 'kv'], t => { t.objectStore('docs').clear(); t.objectStore('kv').clear(); }); await window.caches?.delete('blobs'); for (const k of Object.keys(localStorage)) if (k.startsWith('doska-')) localStorage.removeItem(k); sessionStorage.removeItem('back'); } catch {} navigator.serviceWorker?.controller?.postMessage('forget'); }
site.logout = async () => { if (dirty.size && left() > 0) await Promise.race([cycle(), wait(6000)]); if (dirty.size && !confirm('Последние изменения ещё не ушли на Диск и пропадут на этом устройстве. Выйти?')) return; leaving = true; me = null; pass = null; await wipe(); try { localStorage.setItem('my-space-out', '1'); } catch {} chan?.postMessage({ out: 1 }); location.replace(HOME); };
/* Ключ есть. asked: человек входил сам, а не страница тихо обновила ключ, поэтому проверяем, чей это Диск */
async function begin(asked) {
  let mail = kv.who; if (asked || !mail) { try { mail = (await jget('/drive/v3/about?fields=user(emailAddress)')).user.emailAddress; } catch (e) { if (e.code === 'login') return; if (!mail) { gate(e.code === 'offline' ? 'offline' : 'again'); return; } } }
  if (kv.who && mail !== kv.who) { const p = pass; await wipe(); await setKv('pass', p); await setKv('who', mail); location.reload(); return; }
  me = { email: mail }; if (kv.who !== mail) await setKv('who', mail); pass1(); say(); cycle(); navigator.storage?.persist?.().catch(() => {});
}
(async () => {
  const came = back(); try { if (localStorage.getItem('my-space-out')) for (const k of Object.keys(localStorage)) if (k.startsWith('doska-') || k === 'my-space-out') localStorage.removeItem(k); } catch {}  /* после выхода не остаётся ничего, даже места, где стояла доска */
  try { for (const [p, v] of await readAll('docs')) { docs.set(p, v); last = Math.max(last, v.u); } for (const [k, v] of await readAll('kv')) kv[k] = v; for (const b of kv.dirty || []) dirty.add(b); for (const [b, s] of kv.shards || []) shards.set(b, s); } catch {}
  if (!CLIENT) { gate('setup'); return; } if (came?.pass) { pass = came.pass; await setKv('pass', pass); chan?.postMessage({ pass }); if (came.pop) { window.close(); await wait(1500); } } else if (kv.pass?.exp > Date.now()) pass = kv.pass;
  if (came?.e) { gate(came.e); return; } if (left() > 0) { begin(came?.pass && !came.still); return; } if (!kv.who) { gate(navigator.onLine ? 'login' : 'offline'); return; }
  /* здесь уже входили: доска с этого устройства показывается сразу, за новым ключом страница сходит следом */
  me = { email: kv.who }; pass1(); say(); renew();
})();

/* ---------- Без связи и обновления ---------- */
/* Помощник sw.js держит доску на устройстве и отдаёт фото и видео с Диска, поэтому доска ждёт, пока он заработает */
const helper = (async () => {
  const s = navigator.serviceWorker; if (!s) return; const had = !!s.controller, ruled = new Promise(r => s.addEventListener('controllerchange', r, { once: true })); let once = false;
  s.addEventListener('controllerchange', () => { if (!had || once || leaving) return; once = true; const go = () => { if (!writing() && !sending) location.reload(); }; if (doc.hidden || !touched) go(); else doc.addEventListener('visibilitychange', () => { if (doc.hidden) go(); }); });
  s.addEventListener('message', e => { if (e.data === 'nokey') { missed = true; if (left() <= 0 && me) renew(); } });
  try { await s.register('sw.js'); if (s.controller) return; (await s.ready).active?.postMessage('claim'); if (!s.controller) await ruled; } catch {}
})();

/* Доска вернётся туда же, где её закрыли */
let was = null; try { was = JSON.parse(sessionStorage.getItem('back')); } catch {}
const hot = { data: was, snapshot: f => { const keep = () => { if (leaving && !me) return; const v = f(); try { sessionStorage.setItem('back', JSON.stringify(v)); } catch { try { delete v.steps; sessionStorage.setItem('back', JSON.stringify(v)); } catch {} } }; addEventListener('pagehide', keep); doc.addEventListener('visibilitychange', () => { if (doc.hidden) keep(); }); } };
window.claude = { site, hot, use: async n => { await opened; await Promise.race([helper, wait(5000)]); return { db, assets, downloads }[n] || null; } };
})();
