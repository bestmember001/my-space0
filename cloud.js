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

/* docs: адрес записи -> { u время, b доска, d данные } или { u, b, gone: 1 }, если её удалили.
   У записи внутри секретной карточки есть e, это шифр. Только он уходит на Диск и в память устройства, а d живёт, пока открыт замок */
const docs = new Map(), dirty = new Set(), subs = new Set(), shards = new Map(); let last = 0;
const tick = () => last = Math.max(Date.now(), last + 1);
const boardOf = (path, d) => path.startsWith('bodies/') ? path.slice(7) : d?.p || 'main';
let quiet = Promise.resolve();
function keepDocs(paths) { const l = paths.map(p => [p, docs.get(p)]); return quiet = quiet.then(() => tx(['docs', 'kv'], t => { for (const [p, v] of l) v ? t.objectStore('docs').put(v.e ? { u: v.u, b: v.b, e: v.e } : v, p) : t.objectStore('docs').delete(p); t.objectStore('kv').put([...dirty], 'dirty'); })).catch(() => {}); }
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('my-space') : null;
async function put(path, data, secret) {
  const was = docs.get(path), b = data ? boardOf(path, data) : was?.b || boardOf(path, null), more = []; if (!data && (!was || was.gone)) return;
  const v = data ? { u: tick(), b, d: JSON.parse(JSON.stringify(data)) } : { u: tick(), b, gone: 1 }; if (data && (secret || veiled(b))) { if (!safe) throw { code: 'locked' }; v.e = await seal(path, v); }
  if (!data && was.d?.q) { for (const i of under(path.slice(6))) for (const [p, x] of docs) if (x.b === i && !x.gone) { docs.set(p, { u: tick(), b: i, gone: 1 }); dirty.add(i); more.push(p); } toss('sweep', path.slice(6)); } if (!data) { const l = filesOf(was.d).filter(id => laid.has(id) && [...docs.values()].some(x => filesOf(x.d).includes(laid.get(id)))); if (l.length) toss('drop', ...l); }  /* секретную карточку стёрли совсем: стирается и то, что внутри, даже если замок закрыт */
  docs.set(path, v); dirty.add(b); if (was && was.b !== b) dirty.add(was.b); if (stray(v)) mendSoon(); await keepDocs([path, ...more]); spread([path, ...more]); say(); soon(700);
}
/* Другим вкладкам этого браузера: секретное уходит только шифром */
const spread = paths => chan?.postMessage({ docs: paths.map(p => { const v = docs.get(p); return [p, v.e ? { u: v.u, b: v.b, e: v.e } : v]; }) });
/* Изменения с других устройств приходят доске так же, как свои */
function tell(paths) { if (paths.length) for (const s of subs) s(paths); }
if (chan) chan.onmessage = e => { if (e.data.out) { location.replace(HOME); return; } if (e.data.pass) { newKey(e.data.pass); return; } const ch = []; for (const [p, v] of e.data.docs || []) if (!docs.has(p) || docs.get(p).u < v.u) { docs.set(p, v); ch.push(p); } unveil(ch).then(() => tell(ch)); };

/* ---------- Что показать рядом с названием ---------- */
const site = { note: null, onnote: null, knock: null, limit: 5 * 2 ** 40, room: '', get email() { return me?.email || null; } }; let online = navigator.onLine, err = '';
function say() {
  const n = err ? { t: err, bad: true } : site.knock ? { t: 'Нажмите, чтобы обновить', bad: true } : !online ? { t: dirty.size ? 'Нет связи, сохранено здесь' : 'Нет связи', bad: false } : dirty.size ? { t: left() > 0 ? 'Сохраняю' : 'Сохранено здесь', bad: false } : null;
  if (!same(n, site.note)) { site.note = n; site.onnote?.(); }
}

/* ---------- Ключ к Диску ---------- */
/* Google выдаёт его на час. Новый берётся сам и без вопросов: страница на мгновение заходит к Google и возвращается на то же место.
   Делается это, только когда человек ничего не трогает, не пишет и ничего не загружается */
let pass = null, leaving = false, knockT = 0, sending = 0, touched = 0, used = 0, hiddenAt = 0;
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
  if (!await reach()) { online = false; say(); later(8000); return; } if (!calm()) { later(1500); return; } leaving = true; await hold(); await quiet; location.replace(door(true));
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
for (const t of ['pointerdown', 'keydown', 'wheel', 'input']) addEventListener(t, () => { touched = used = Date.now(); }, { passive: true, capture: true });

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

/* ---------- Секретные карточки ---------- */
/* Всё, что внутри секретной карточки, шифруется прямо в браузере: и записи, и файлы. На Диск и в память устройства попадает только шифр (AES-256-GCM).
   Ключ к нему случайный. Он тоже лежит на Диске, но завёрнут дважды: паролем и запасным кодом. Без одного из них его не достать никому.
   Снаружи видно название карточки, сколько внутри записей и когда они менялись. lock/<номер> это завёрнутый ключ */
const keys = new Map(), te = new TextEncoder(), td = new TextDecoder(), sub = crypto.subtle, TURNS = 1e6, IDLE = +(conf.dataset.idle || 3e5); let safe = null, openedAt = 0;
const rnd = n => crypto.getRandomValues(new Uint8Array(n)), join = (...l) => { const o = new Uint8Array(l.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of l) { o.set(a, i); i += a.length; } return o; };
const b64 = a => { let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return btoa(s); }, un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const veiled = b => { for (let n = 0; b && b !== 'main' && n < 99; n++) { const v = docs.get('items/' + b); if (!v) return false; if (v.e || v.d?.q) return true; b = v.b; } return false; };
const hides = b => { for (let n = 0; b && b !== 'main' && n < 99; n++) { const v = docs.get('items/' + b); if (!v) return false; if (!v.d || v.d.q) return true; b = v.b; } return false; };
const under = id => { const l = [id], seen = new Set(l); for (let i = 0; i < l.length; i++) for (const [p, v] of docs) if (v.b === l[i] && p.startsWith('items/') && !seen.has(p.slice(6))) { seen.add(p.slice(6)); l.push(p.slice(6)); } return l; };
const filesOf = d => d ? [d.a?.id, d.a?.p, d.ci, ...(d.b || []).flatMap?.(x => [x?.a?.id, x?.a?.p]) || []].filter(Boolean) : [];
const locks = () => [...docs].filter(([p, v]) => p.startsWith('lock/') && v.d).map(([p, v]) => [p.slice(5), v.d]).sort((a, b) => a[1].made - b[1].made), locksFor = l => { const ids = new Set(l.filter(v => v.e).map(v => v.e.split('.')[0])); return ids.size ? Object.fromEntries(locks().filter(([k]) => ids.has(k))) : null; };
const tag = (path, u) => te.encode(path + '|' + u);
async function seal(path, v) { const { id, key } = safe, iv = rnd(12), t = JSON.stringify(v.d), c = await sub.encrypt({ name: 'AES-GCM', iv, additionalData: tag(path, v.u) }, key, te.encode(t.padEnd(Math.ceil(t.length / 128) * 128))); return id + '.' + b64(join(iv, new Uint8Array(c))); }
async function unseal(path, v) { const [k, t] = v.e.split('.'), key = keys.get(k); if (!key) return; const a = un64(t); try { return JSON.parse(td.decode(await sub.decrypt({ name: 'AES-GCM', iv: a.subarray(0, 12), additionalData: tag(path, v.u) }, key, a.subarray(12)))); } catch { console.error('запись не расшифровалась', path); } }
async function unveil(paths) { if (!keys.size) return; await Promise.all(paths.map(async p => { const v = docs.get(p); if (v?.e && !v.d) { const d = await unseal(p, v); if (d && keys.size && docs.get(p) === v) v.d = d; } })); }
/* Из пароля ключ получается миллионом повторов: перебирать пароли становится очень долго */
const derive = async (text, w) => sub.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(w.s), iterations: w.n }, await sub.importKey('raw', te.encode(text.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const wrap = async (raw, text) => { const w = { s: b64(rnd(16)), n: TURNS, i: b64(rnd(12)) }; w.c = b64(new Uint8Array(await sub.encrypt({ name: 'AES-GCM', iv: un64(w.i) }, await derive(text, w), raw))); return w; };
const unwrap = async (w, text) => { try { return new Uint8Array(await sub.decrypt({ name: 'AES-GCM', iv: un64(w.i) }, await derive(text, w), un64(w.c))); } catch { return null; } };
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', newCode = () => [...rnd(20)].map((x, i) => (i && i % 4 === 0 ? '-' : '') + ABC[x & 31]).join(''), codeOf = t => { const c = t.toUpperCase().replace(/[^A-Z0-9]/g, ''); return c.length === 20 && [...c].every(x => ABC.includes(x)) ? c : null; };
const rawKeys = async text => { const o = []; for (const [k, d] of locks()) { const c = codeOf(text), raw = (c && await unwrap(d.rc, c)) || await unwrap(d.pw, text); if (raw) o.push([k, raw]); } return o; };
const load1 = async (k, raw) => { keys.set(k, await sub.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])); pickSafe(); }, pickSafe = () => { const f = locks().find(([k]) => keys.has(k)); safe = f ? { id: f[0], key: keys.get(f[0]) } : null; };
const sealed = () => [...docs].filter(([, v]) => v.e).map(([p]) => p);
function shut() { if (!keys.size) return; keys.clear(); safe = null; for (const v of docs.values()) if (v.e) delete v.d; }
/* Правки, сделанные на этом устройстве, пока на другом карточку делали секретной: до открытия замка они никуда не уходят, а потом закрываются */
async function tidy() { if (!safe) return; const ch = []; for (const [p, v] of docs) if (v.d && !v.e && v.b !== 'main' && veiled(v.b)) { v.e = await seal(p, v); dirty.add(v.b); ch.push(p); } if (ch.length) { await keepDocs(ch); soon(50); } }
/* Всё секретное открыто: показать доске и доделать то, что не успели в прошлый раз */
async function unlocked() { openedAt = Date.now(); const l = sealed(); await unveil(l); await tidy(); tell(l); vault.onchange?.(); mend(); }
const vault = {
  onchange: null, onlock: null, busy: false, get state() { return keys.size ? 'open' : locks().length ? 'locked' : 'none'; }, veiled,
  /* Первый пароль. Возвращает запасной код, его видно один раз */
  async make(text) { const raw = rnd(32), k = [...rnd(4)].map(x => x.toString(16).padStart(2, '0')).join(''), code = newCode(), d = { made: Date.now(), pw: await wrap(raw, text), rc: await wrap(raw, codeOf(code)) }; await put('lock/' + k, d); await load1(k, raw); await unlocked(); return code; },
  async open(text) { const l = await rawKeys(text); if (!l.length) return false; for (const [k, raw] of l) await load1(k, raw); await unlocked(); return true; },
  async change(old, text) { const l = await rawKeys(old); if (!l.length) return false; for (const [k, raw] of l) await put('lock/' + k, { ...docs.get('lock/' + k).d, pw: await wrap(raw, text) }); return true; },
  async lock() { if (!keys.size) return; await vault.onlock?.(); owing(); const l = sealed(); shut(); tell(l); vault.onchange?.(); },
  /* Сделать карточку секретной или обычной вместе со всем, что внутри */
  async cover(id, on) {
    const me1 = 'items/' + id, ch = [me1], v0 = docs.get(me1), n0 = { u: tick(), b: v0.b, d: { ...v0.d } }; if (on) n0.d.q = 1; else delete n0.d.q; if (v0.e) n0.e = await seal(me1, n0); docs.set(me1, n0); dirty.add(v0.b);
    for (const b of under(id)) { const need = hides(b); for (const [p, v] of [...docs]) if (v.b === b && v.d && !v.gone && !!v.e !== need) { const n = { u: tick(), b, d: v.d }; if (need) { n.e = await seal(p, n); swap.add(b); } docs.set(p, n); ch.push(p); dirty.add(b); } }
    await setKv('swap', [...swap]); await keepDocs(ch); spread(ch); tell(ch); say(); soon(50); mend();
  },
  /* Для копии доски: секретное едет в ней шифром */
  pack: () => ({ locks: Object.fromEntries(locks()), docs: Object.fromEntries([...docs].filter(([, v]) => v.e).map(([p, v]) => [p, { u: v.u, b: v.b, e: v.e }])) }),
  fresh: c => Object.entries(c.docs || {}).filter(([p, v]) => !docs.has(p) || docs.get(p).u < v.u).length,
  async files(roots) { const o = {}; for (const r of roots) for (const f of await list(`appProperties has { key='s' and value='${esc(r)}' } and trashed=false`, 'id,name,modifiedTime,appProperties')) o[f.id] = { s: r, ms: f.appProperties.ms, body: await (await g(`${F}/${f.id}?alt=media`, { slow: true })).blob() }; return o; },
  async bring(c, files) { const ch = []; for (const [k, d] of Object.entries(c.locks || {})) if (!docs.has('lock/' + k)) await put('lock/' + k, d); for (const [p, v] of Object.entries(c.docs || {})) if (!docs.has(p) || docs.get(p).u < v.u) { docs.set(p, { u: v.u, b: v.b, e: v.e }); dirty.add(v.b); ch.push(p); } await keepDocs(ch); await unveil(ch); tell(ch);
    for (const [id, f] of Object.entries(files)) { let is = null; try { is = await jget(`${F}/${id}?fields=id,trashed`); } catch (e) { if (e.code !== 'gone') throw e; } if (is && !is.trashed) continue; const dirs = await folders(), r = await upload(f.body, { raw: { name: 'Секретный файл', mimeType: 'application/octet-stream', parents: [f.ms === 'prev' ? dirs.prev : dirs.files], appProperties: { ms: f.ms, s: f.s } } }); await put('alias/' + id, { to: r.id }); } say(); soon(50); return ch.length; }
};
site.vault = vault;
/* Файлы, которые лежат не так, как их карточка: внутри секретной шифруются, после снятия замка расшифровываются. Так же, если копию вставили через границу замка. Старый файл стирается с Диска совсем, если больше никому не нужен */
let unfinished = false, mendT = 0; const broken = new Set(), laid = new Map();  /* unfinished: связь пропала посреди дела, закончим, когда вернётся. broken: записи, чьего файла на Диске уже нет. laid: какой файл из какого сделали сейчас. Отменят вставку, и новый файл не нужен, если прежний цел: «Повторить» возьмёт его */
const stray = v => !!v.d && filesOf(v.d).some(id => id.startsWith('s.') !== !!v.e);
function mendSoon() { owing(); clearTimeout(mendT); mendT = setTimeout(() => vault.busy ? mendSoon() : mend(), 500); }
/* owe: открытые файлы, которые ждут шифра. Пока замок закрыт, видно только по этому списку, что они ещё нужны */
async function owing() { if (!keys.size) return; const l = [...new Set([...docs.values()].filter(v => v.e && v.d).flatMap(v => filesOf(v.d)).filter(id => !id.startsWith('s.')))]; if (!same(l, kv.owe || [])) await setKv('owe', l.length ? l : null); }
async function mend() {
  if (vault.busy || !keys.size) return; vault.busy = true; unfinished = false; const moved = new Map(); let n = 0;
  try {
    const wrong = [...docs].filter(([p, v]) => stray(v) && !broken.has(p)); vault.onwork?.(wrong.length); if (wrong.length) await owing();
    for (const [p] of wrong) try {
      if (!keys.size) { unfinished = true; break; } const v = docs.get(p); if (!v?.d) continue; const root = v.e ? rootOf(v.b) : null, m = new Map();
      for (const id of new Set(filesOf(v.d))) { if (id.startsWith('s.') === !!v.e) continue; if (!moved.has(id)) { const main = v.d.a?.id === id; let b; try { b = await far(id, main ? v.d.a.name || 'Файл' : ''); } catch (e) { const had = e.code === 'missing' && [...laid].find(([, o]) => o === id)?.[0]; if (!had) throw e; m.set(id, had); continue; } moved.set(id, (await upload(b, { type: (main && v.d.a.type) || b.type, secret: root })).id); laid.set(moved.get(id), id); } m.set(id, moved.get(id)); }
      const v1 = docs.get(p); if (!v1?.d) { if (!v1?.gone) unfinished = true; toss('drop', ...m.values()); continue; }  /* пока файл перекладывался, вставку отменили или замок закрыли */
      const at = id => m.get(id) || id, d = JSON.parse(JSON.stringify(v1.d)); if (d.a) { d.a.id = at(d.a.id); if (d.a.p) d.a.p = at(d.a.p); } if (d.ci) d.ci = at(d.ci); if (Array.isArray(d.b)) for (const x of d.b) if (x?.a) { x.a.id = at(x.a.id); if (x.a.p) x.a.p = at(x.a.p); }
      if (d.u) d.u = Date.now(); await put(p, d); tell([p]); vault.onwork?.(wrong.length - ++n);
    } catch (e) { if (e?.code !== 'missing') throw e; broken.add(p); n++; }
    if (wrong.length) await owing();
  } catch (e) { unfinished = true; if (!['offline', 'key', 'locked', 'store_unavailable'].includes(e?.code)) console.error('файлы секретной карточки', e?.code || e); } finally { vault.busy = false; vault.onwork?.(0); if (moved.size || kv.sweep || kv.drop) toss('drop', ...moved.keys()); }
}
/* Файл с Диска, который читается частями: целиком большое видео в память не поместится */
async function far(id, name) { const get = async (a, z) => { const r = await fetch(BLOB + id, { headers: { range: `bytes=${a}-${z - 1}` } }); if (!r.ok) throw new Fail(r.status === 404 ? 'missing' : r.status === 423 ? 'locked' : 'offline'); return r; }, r0 = await get(0, 1), size = +/\/(\d+)/.exec(r0.headers.get('content-range') || '')?.[1] || 0; let at = -1, part = null; const BIG = 8 * 2 ** 20;
  return { name, size, type: r0.headers.get('content-type') || '', async slice(a, z) { z = Math.min(z, size); const o = []; while (a < z) { const k = Math.floor(a / BIG); if (k !== at) { part = await (await get(k * BIG, Math.min(size, (k + 1) * BIG))).blob(); at = k; } const e = Math.min(z, (k + 1) * BIG); o.push(part.slice(a - k * BIG, e - k * BIG)); a = e; } return new Blob(o); } }; }
const rootOf = b => { let r = b; for (let n = 0; b && b !== 'main' && n < 99; n++) { const v = docs.get('items/' + b); if (!v) break; if (v.d?.q) r = b; b = v.b; } return r; };
/* Уборка файлов, которые больше никому не нужны. drop это номера файлов, sweep это стёртые секретные карточки, их файлы помечены номером карточки. Тем же файлом может пользоваться копия в другой карточке, поэтому сначала
   смотрим во все записи. Пока замок закрыт, в секретные не заглянуть: тогда зашифрованные файлы ждут, когда его откроют.
   Убираем только сразу после сверки с Диском (см. cycle): копию могли сделать секунду назад на другом устройстве */
let sweepDue = false, sweeping = false; const unseen = () => [...docs.values()].some(v => v.e && !v.d);
async function toss(k, ...ids) { if (ids.length) await setKv(k, [...new Set([...(kv[k] || []), ...ids])]); sweepDue = true; soon(1500); }
async function sweep() {
  if (sweeping || vault.busy || !(kv.drop || kv.sweep) || !me || left() <= 0) return; sweeping = true; const used = new Set([...docs.values()].flatMap(v => filesOf(v.d)).map(bare)), owe = new Set(kv.owe || []), blind = unseen(), off = (k, l) => { const r = (kv[k] || []).filter(x => !l.includes(x)); return setKv(k, r.length ? r : null); };
  try {
    for (const id of [...(kv.drop || [])]) { const s = id.startsWith('s.'); if (s ? blind : owe.has(id)) continue; if (!used.has(bare(id))) { await g(`${F}/${bare(id)}`, { method: 'DELETE' }).catch(e => { if (e.code !== 'gone') throw e; }); window.caches?.open('blobs').then(c => c.delete(BLOB + id)).catch(() => {}); } await off('drop', [id]); }
    if (!blind) for (const id of [...(kv.sweep || [])]) { let some = false; for (const f of await list(`appProperties has { key='s' and value='${esc(id)}' } and trashed=false`, 'id')) if (used.has(f.id)) some = true; else await g(`${F}/${f.id}`, { method: 'PATCH', headers: JS, body: '{"trashed":true}' }).catch(e => { if (e.code !== 'gone') throw e; }); if (!some) await off('sweep', [id]); }
  } catch (e) { if (!['offline', 'key', 'login', 'busy'].includes(e?.code)) console.error('уборка файлов', e?.code || e); } finally { sweeping = false; }
}
/* Файл шифруется кусками по 256 КБ, чтобы видео можно было смотреть с любого места. В начале 1024 байта: чем закрыт, вид и размер */
const CUT = 262144, HEAD = 1024;
async function lockFile(b, type) {
  const { id, key } = safe, nonce = rnd(8), n = Math.ceil(b.size / CUT), iv = i => { const a = new Uint8Array(12); a.set(nonce); new DataView(a.buffer).setUint32(8, i); return a; }, enc = async (i, d) => new Uint8Array(await sub.encrypt({ name: 'AES-GCM', iv: iv(i), additionalData: te.encode(`${i}/${n}`) }, key, d));
  const meta = await enc(0xffffffff, te.encode(JSON.stringify({ t: type, s: b.size }))), head = new Uint8Array(HEAD); head.set(te.encode('MSE1' + id)); head.set(nonce, 12); new DataView(head.buffer).setUint32(20, meta.length); head.set(meta, 24);
  return { size: HEAD + b.size + n * 16, async slice(a, z) { const o = []; if (a < HEAD) o.push(head.subarray(a, Math.min(z, HEAD))); for (let i = Math.max(0, Math.floor((a - HEAD) / (CUT + 16))); i < n; i++) { const p = HEAD + i * (CUT + 16); if (p >= z) break; const c = await enc(i, await (await b.slice(i * CUT, (i + 1) * CUT)).arrayBuffer()); o.push(c.subarray(Math.max(0, a - p), Math.min(c.length, z - p))); } return new Blob(o); } };
}
/* Замок закрывается сам, когда долго никто ничего не трогает */
const relock = () => { if (!keys.size) return; const rest = Date.now() - Math.max(used, openedAt), playing = [...doc.querySelectorAll('video,audio')].some(v => !v.paused); if (sending || vault.busy || (playing && !doc.hidden)) { openedAt = Date.now(); return; } if (rest > IDLE) vault.lock(); }; setInterval(relock, Math.min(5000, IDLE / 4));
/* Страница на секунду уходит к Google за ключом к Диску. Чтобы замок за это время не закрылся, открытые ключи ждут в памяти устройства. Прочитать их оттуда нельзя, только пользоваться, и первая же загрузка страницы их стирает */
async function hold() { if (keys.size) await setKv('hold', { keys: [...keys], till: Date.now() + 45000, at: Math.max(used, openedAt) }); }
async function regain() { const h = kv.hold; if (!h) return; await setKv('hold', null); if (h.till < Date.now() || h.at + IDLE < Date.now()) return; for (const [k, key] of h.keys) keys.set(k, key); pickSafe(); openedAt = h.at; await unveil(sealed()); }

/* ---------- Обмен ---------- */
const clean = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const nameFor = b => (b === 'main' ? 'Главная доска' : veiled(b) ? 'Секретная карточка' : clean(docs.get('items/' + b)?.d?.t) || 'Без названия') + '.json';
const pack = b => { const o = {}, shy = veiled(b); for (const [p, v] of docs) if (v.b === b && !(v.gone && Date.now() - v.u > YEAR) && !(shy && !v.e && !v.gone)) o[p] = v.gone ? { u: v.u, gone: 1 } : v.e ? { u: v.u, e: v.e } : { u: v.u, d: v.d }; const l = Object.keys(o).sort(), k = locksFor(Object.values(o)); return `{"format":"my-space","v":1,"board":${JSON.stringify(b)}${k ? ',"locks":' + JSON.stringify(k) : ''},"docs":{\n${l.map(p => JSON.stringify(p) + ':' + JSON.stringify(o[p])).join(',\n')}\n}}\n`; };
/* Содержимое файла с Диска складывается с тем, что есть здесь: по каждой записи побеждает более новая */
function merge(b, f) {
  const ch = []; if (f?.format !== 'my-space' || !f.docs) return ch; for (const [k, d] of Object.entries(f.locks || {})) if (!docs.has('lock/' + k)) { docs.set('lock/' + k, { u: 1, b: 'main', d }); ch.push('lock/' + k); dirty.add('main'); }
  for (const [p, r] of Object.entries(f.docs)) { const l = docs.get(p); last = Math.max(last, Math.min(r.u, Date.now() + 864e5)); if (!l || r.u > l.u) { for (const id of filesOf(l?.d)) if (r.e && !id.startsWith('s.')) window.caches?.open('blobs').then(c => c.delete(BLOB + id)).catch(() => {}); docs.set(p, r.gone ? { u: r.u, b, gone: 1 } : r.e ? { u: r.u, b, e: r.e } : { u: r.u, b: boardOf(p, r.d), d: r.d }); ch.push(p); } else if (l.u > r.u) dirty.add(l.b); }
  for (const [p, l] of docs) if (l.b === b && !(p in f.docs) && !(l.gone && Date.now() - l.u > YEAR / 2)) dirty.add(b); return ch;
}
const load = async id => { try { return await (await g(`${F}/${id}?alt=media`)).json(); } catch (e) { if (e instanceof SyntaxError) return null; throw e; } };
async function take(b, f, body) { const ch = merge(b, body === undefined ? await load(f.id) : body); shards.set(b, { id: f.id, md5: f.md5Checksum, name: f.name }); await keepDocs(ch); await setKv('shards', [...shards]); await unveil(ch); await tidy(); tell(ch); }
async function pull() {
  const from = kv.since ? ` and modifiedTime > '${new Date(Date.parse(kv.since) - 2e4).toISOString()}'` : '', l = await list(`appProperties has { key='ms' and value='board' } and trashed=false${from}`), need = []; let top = kv.since || '';
  for (const f of l) { if (f.modifiedTime > top) top = f.modifiedTime; const b = f.appProperties?.board, s = shards.get(b); if (b && !(s?.id === f.id && s.md5 === f.md5Checksum)) need.push([b, f]); }
  /* сначала главная доска, чтобы было что показать, остальные по несколько сразу */
  need.sort(([a], [b]) => (b === 'main') - (a === 'main')); const one = async ([b, f]) => { const s = shards.get(b); if (s && s.id !== f.id) await twin(b, f, s); else await take(b, f); };
  if (need.length) await one(need[0]); const rest = need.slice(1), seen = new Set(rest.map(x => x[0])); if (seen.size === rest.length) await Promise.all(Array.from({ length: 6 }, async () => { while (rest.length) await one(rest.shift()); })); else for (const x of rest) await one(x);
  if (top && top !== kv.since) await setKv('since', top);
}
/* Два устройства впервые сохранили одну доску одновременно: записи складываются в один файл, второй уходит в корзину Диска */
async function twin(b, f, s) { let old; try { old = await jget(`${F}/${s.id}?fields=id,name,md5Checksum,createdTime,trashed`); } catch (e) { if (e.code !== 'gone') throw e; } if (!old || old.trashed) { await take(b, f); return; } const ch = merge(b, await load(f.id)), [stay, extra] = old.createdTime < f.createdTime || (old.createdTime === f.createdTime && old.id < f.id) ? [old, f] : [f, old]; if (stay !== old) { ch.push(...merge(b, await load(old.id))); shards.set(b, { id: stay.id, md5: '', name: stay.name }); } dirty.add(b); await keepDocs(ch); await unveil(ch); tell(ch); await push(b); await g(`${F}/${extra.id}`, { method: 'PATCH', headers: JS, body: '{"trashed":true}' }).catch(() => {}); }
const swap = new Set();
async function push(b, last1) {
  const s = shards.get(b), name = nameFor(b); if (s && !last1) { let cur = null; try { cur = await jget(`${F}/${s.id}?fields=id,name,md5Checksum,trashed`); } catch (e) { if (e.code !== 'gone') throw e; } if (!cur || cur.trashed) { shards.delete(b); return push(b); } if (cur.md5Checksum !== s.md5) { await take(b, cur); } }
  const old = s && swap.has(b) ? s : null; if (old) return push2(b, null, name, last1, old); return push2(b, s, name, last1);
}
async function push2(b, s, name, last1, old) {
  const parents = s ? null : [(await folders()).data]; dirty.delete(b); const body = pack(b), cut = 'ms' + Math.random().toString(36).slice(2), meta = { name, mimeType: 'application/json', ...(!s && { parents, appProperties: { ms: 'board', board: b } }) };
  try {
    const r = await jget(`/upload${F}${s ? '/' + s.id : ''}?uploadType=multipart&fields=id,name,md5Checksum,modifiedTime`, { method: s ? 'PATCH' : 'POST', keepalive: !!last1 && body.length < 30000, slow: body.length > 5e5, headers: { 'content-type': 'multipart/related; boundary=' + cut }, body: new Blob([`--${cut}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${cut}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n`, body, `\r\n--${cut}--`]) });
    shards.set(b, { id: r.id, md5: r.md5Checksum, name: r.name }); await setKv('shards', [...shards]); await keepDocs([]); if (old) { await g(`${F}/${old.id}`, { method: 'DELETE' }).catch(e => { if (e.code !== 'gone') throw e; }); swap.delete(b); await setKv('swap', [...swap]); }
  } catch (e) { dirty.add(b); await keepDocs([]); throw e; }
}
/* Папку на Диске случайно выбросили в корзину: достаём её обратно, иначе через месяц Google сотрёт файлы */
async function rescue() { if (kv.dirs) await Promise.all(Object.values(kv.dirs).map(async id => { if ((await jget(`${F}/${id}?fields=trashed,explicitlyTrashed`)).explicitlyTrashed) await g(`${F}/${id}`, { method: 'PATCH', headers: JS, body: '{"trashed":false}' }); })); }
let busy = false, again = false, timer = 0, due = 0, synced = false, tries = 0;
async function cycle() {
  clearTimeout(timer); due = 0;  /* сбрасываем до проверки: иначе срок, который прошёл во время отправки, не дал бы назначить следующую, и сохранение на Диск остановилось бы */
  if (busy) { again = true; return; } if (!me || leaving) return; if (left() <= 0) { say(); renew(); return; } if (left() < 3e5) renew(3e5); busy = true; say();
  try { if (!synced) await rescue(); await pull(); if (!kv.dirs) await folders(); for (const b of [...dirty]) await push(b); online = true; err = ''; tries = 0; if (unfinished) mend(); if ((sweepDue || kv.drop) && !dirty.size) { sweepDue = false; sweep(); } if (!synced) { synced = true; if (kv.sweep) toss('sweep'); for (const s of subs) s([...docs.keys()].slice(0, 1)); for (const f of waiting.splice(0)) f(); room(); } }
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
  relock(); if (Date.now() - hiddenAt > 3e4) touched = 0; if (me && left() < 9e5) renew(9e5); soon(50);
});

/* ---------- То, чем пользуется доска ---------- */
const snap = p => { const v = docs.get(p); return { id: p.slice(p.indexOf('/') + 1), exists: !!v && !v.gone && !!v.d, data: () => v?.d }; };
const db = {
  doc: p => ({ id: p.slice(p.indexOf('/') + 1), path: p, get: async () => { if (!snap(p).exists && !synced) await settled(8000); return snap(p); }, set: (d, o) => put(p, d, o?.secret), delete: () => put(p, null) }),
  collection: c => ({ onSnapshot(cb) {
    const mine = p => p.startsWith(c + '/'), fire = (l, first) => cb({ size: [...docs].filter(([p, v]) => mine(p) && v.d).length, metadata: { fromCache: !synced }, docChanges: () => l.filter(mine).filter(p => !first || docs.get(p).d).map(p => ({ type: docs.get(p).d ? 'modified' : 'removed', doc: snap(p) })) });
    subs.add(l => fire(l)); fire([...docs.keys()], true); return () => {};
  } })
};
const waiting = []; const settled = ms => synced ? Promise.resolve() : Promise.race([new Promise(r => waiting.push(r)), wait(ms)]);
/* Большой файл уходит кусками. Если связь моргнула, продолжаем с последнего куска, а не с начала. Размер куска подстраивается под скорость */
async function upload(b, o = {}) {
  sending++;
  try {
    const dirs = await folders(), type = o.type || b.type || 'application/octet-stream', named = b.name; if (o.secret) b = await lockFile(b, type);
    const meta = o.raw ? o.raw : o.secret ? { name: 'Секретный файл', mimeType: 'application/octet-stream', parents: [named ? dirs.files : dirs.prev], appProperties: { ms: named ? 'file' : 'prev', s: o.secret } } : { name: named || 'превью', mimeType: type, parents: [named ? dirs.files : dirs.prev], appProperties: { ms: named ? 'file' : 'prev' } };
    const start = await g(`/upload${F}?uploadType=resumable&fields=id`, { method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': meta.mimeType, 'x-upload-content-length': String(b.size) }, body: JSON.stringify(meta) }), loc = start.headers.get('location'); if (!loc?.startsWith(API + '/')) throw new Fail('google');
    const to = loc.slice(API.length), MB = 2 ** 20; let step = 2 * MB, at = 0, fails = 0;
    for (;;) {
      const end = Math.min(b.size, at + step), t0 = Date.now(); let r;
      try { r = await g(to, { method: 'PUT', slow: true, bare: true, headers: { 'content-range': b.size ? `bytes ${at}-${end - 1}/${b.size}` : 'bytes */0' }, body: await b.slice(at, end) }); }
      catch (e) {
        if (['full', 'gone'].includes(e.code) || ++fails > 7) throw e; step = Math.max(MB, step / 2); await wait(Math.min(15000, 700 * 2 ** fails)); const s = await g(to, { method: 'PUT', bare: true, headers: { 'content-range': `bytes */${b.size}` } }).catch(() => null);
        if (s && s.status !== 308) { const v = await s.json(); if (v.id) return o.raw ? { id: v.id } : o.secret ? { id: 's.' + v.id } : done(v.id, b, type); } const got = /bytes=0-(\d+)/.exec(s?.headers.get('range') || ''); if (got) at = +got[1] + 1; continue;
      }
      if (r.status === 308) { const got = /bytes=0-(\d+)/.exec(r.headers.get('range') || ''), dt = Date.now() - t0; at = got ? +got[1] + 1 : end; fails = 0; if (dt < 2500) step = Math.min(32 * MB, step * 2); else if (dt > 12000) step = Math.max(MB, step / 2); o.progress?.(at / b.size); continue; } const v = await r.json(); return o.raw ? { id: v.id } : o.secret ? { id: 's.' + v.id } : done(v.id, b, type);
    }
  } catch (e) { if (e.code === 'key') renew(); throw { code: ['offline', 'busy', 'key'].includes(e.code) ? 'store_unavailable' : e.code || 'google' }; } finally { sending--; }
}
/* Только что загруженное сразу кладётся в память устройства, чтобы не скачивать обратно */
async function done(id, b, type) { if (b instanceof Blob && b.size < 12 * 2 ** 20 && 'caches' in window) try { await (await caches.open('blobs')).put(BLOB + id, new Response(b, { headers: { 'content-type': type, 'content-length': String(b.size) } })); } catch {} return { id }; }
/* Номер файла на Диске. После переноса копии у зашифрованных файлов номера новые, старый и новый связывает запись alias */
const bare = id => { id = id.replace(/^s\./, ''); return docs.get('alias/' + id)?.d?.to || id; };
const assets = { upload, delete: async id => { if (id.startsWith('s.') ? unseen() : kv.owe?.includes(id)) { await toss('drop', id); return { deleted: false }; } const k = id; id = bare(id); await g(`${F}/${id}`, { method: 'PATCH', headers: JS, body: '{"trashed":true}' }).catch(e => { if (e.code !== 'gone') throw e; }); window.caches?.open('blobs').then(c => c.delete(BLOB + k)).catch(() => {}); return { deleted: true }; } };
const save = (data, name) => { const u = URL.createObjectURL(data), a = doc.createElement('a'); a.href = u; a.download = name; doc.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4); };
const downloads = { save: async ({ filename, data }) => { save(data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' }), filename); return { status: 'saved' }; } };
/* Сам файл скачивается здесь, а очень большой через страницу Диска, чтобы не держать его в памяти */
site.download = async (id, name, bytes) => { if (bytes > 4e8 && !id.startsWith('s.')) { const a = doc.createElement('a'); a.href = 'https://drive.google.com/uc' + q({ export: 'download', id, ...(me && { authuser: me.email }) }); a.target = '_blank'; a.rel = 'noopener noreferrer'; a.click(); return; } const r = await fetch(BLOB + id); if (!r.ok) throw 0; save(await r.blob(), name); };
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
async function wipe() { shut(); docs.clear(); dirty.clear(); shards.clear(); swap.clear(); for (const k of Object.keys(kv)) delete kv[k]; try { await tx(['docs', 'kv'], t => { t.objectStore('docs').clear(); t.objectStore('kv').clear(); }); await window.caches?.delete('blobs'); for (const k of Object.keys(localStorage)) if (k.startsWith('doska-')) localStorage.removeItem(k); for (const k of ['back', 'doska-skin']) sessionStorage.removeItem(k); } catch {} navigator.serviceWorker?.controller?.postMessage('forget'); }
site.logout = async () => { if (dirty.size && left() > 0) await Promise.race([cycle(), wait(6000)]); if (dirty.size && !confirm('Последние изменения ещё не ушли на Диск и пропадут на этом устройстве. Выйти?')) return; leaving = true; me = null; pass = null; await wipe(); try { localStorage.setItem('my-space-out', '1'); } catch {} chan?.postMessage({ out: 1 }); location.replace(HOME); };
/* Ключ есть. asked: человек входил сам, а не страница тихо обновила ключ, поэтому проверяем, чей это Диск */
async function begin(asked) {
  let mail = kv.who; if (asked || !mail) { try { mail = (await jget('/drive/v3/about?fields=user(emailAddress)')).user.emailAddress; } catch (e) { if (e.code === 'login') return; if (!mail) { gate(e.code === 'offline' ? 'offline' : 'again'); return; } } }
  if (kv.who && mail !== kv.who) { const p = pass; await wipe(); await setKv('pass', p); await setKv('who', mail); location.reload(); return; }
  me = { email: mail }; if (kv.who !== mail) await setKv('who', mail); pass1(); say(); cycle(); navigator.storage?.persist?.().catch(() => {});
}
(async () => {
  const came = back(); try { if (localStorage.getItem('my-space-out')) sessionStorage.removeItem('doska-skin'); if (localStorage.getItem('my-space-out')) for (const k of Object.keys(localStorage)) if (k.startsWith('doska-') || k === 'my-space-out') localStorage.removeItem(k); } catch {}  /* после выхода не остаётся ничего, даже места, где стояла доска */
  try { for (const [p, v] of await readAll('docs')) { docs.set(p, v); last = Math.max(last, v.u); } for (const [k, v] of await readAll('kv')) kv[k] = v; for (const b of kv.dirty || []) dirty.add(b); for (const [b, s] of kv.shards || []) shards.set(b, s); for (const b of kv.swap || []) swap.add(b); await regain(); } catch {}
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
  s.addEventListener('message', e => { if (e.data?.need === 'keys') { e.ports[0].postMessage([...keys]); return; } if (e.data === 'nokey') { missed = true; if (left() <= 0 && me) renew(); } });
  try { await s.register('sw.js'); if (s.controller) return; (await s.ready).active?.postMessage('claim'); if (!s.controller) await ruled; } catch {}
})();

/* Доска вернётся туда же, где её закрыли */
let was = null; try { was = JSON.parse(sessionStorage.getItem('back')); } catch {}
const hot = { data: was, snapshot: f => { const keep = () => { if (leaving && !me) return; const v = f(); try { sessionStorage.setItem('back', JSON.stringify(v)); } catch { try { delete v.steps; sessionStorage.setItem('back', JSON.stringify(v)); } catch {} } }; addEventListener('pagehide', keep); doc.addEventListener('visibilitychange', () => { if (doc.hidden) keep(); }); } };
window.claude = { site, hot, use: async n => { await opened; await Promise.race([helper, wait(5000)]); return { db, assets, downloads }[n] || null; } };
})();
