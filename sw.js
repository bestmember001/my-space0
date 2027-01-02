/* Помощник доски. Держит её на устройстве, чтобы она открывалась сразу и без связи.
   Он же приносит фото, видео и документы: страница просит _blob/<номер>, а он берёт файл с Диска, потому что знает ключ */
const V = '2d579124c928', API = 'https://www.googleapis.com', SHELL = 'shell-' + V, BASE = new URL('./', location).pathname, BLOB = BASE + '_blob/';
const LIST = ['', 'early.js?v=' + V, 'cloud.js?v=' + V, 'app.js?v=' + V, 'fonts/geologica-cyrillic.woff2', 'fonts/geologica-latin.woff2', 'manifest.webmanifest', 'icons/icon-192.png'].map(u => BASE + u);
addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(LIST.map(u => new Request(u, { cache: 'reload' })))).then(() => skipWaiting())); });
addEventListener('activate', e => { e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k); const b = await caches.open('blobs'), l = await b.keys(); for (const r of l.slice(0, Math.max(0, l.length - 800))) await b.delete(r); await clients.claim(); })()); });
addEventListener('message', e => { if (e.data === 'claim') e.waitUntil(clients.claim()); if (e.data === 'forget') { pass = null; about.clear(); heads.clear(); } });

/* ---------- Файлы с Диска ---------- */
let pass = null; const about = new Map();
const readPass = () => new Promise((ok, no) => { const r = indexedDB.open('my-space', 1); r.onupgradeneeded = () => r.transaction.abort(); r.onerror = () => no(r.error); r.onsuccess = () => { const d = r.result, q = d.transaction('kv').objectStore('kv').get('pass'); q.onsuccess = () => { ok(q.result); d.close(); }; q.onerror = () => { no(q.error); d.close(); }; }; });
async function key(fresh) { if (fresh || !pass || pass.exp < Date.now() + 5e3) pass = await readPass().catch(() => null) || null; return pass && pass.exp > Date.now() ? pass.token : null; }
async function ask(path, headers = {}, signal) { for (const fresh of [false, true]) { const t = await key(fresh); if (!t) return null; const r = await fetch(API + path, { headers: { ...headers, authorization: 'Bearer ' + t }, signal }); if (r.status !== 401) return r; } return null; }
/* Вид и размер файла. Картинки, видео, звук, PDF и текст показываются как есть, остальное отдаётся просто как данные */
async function facts(id) { let f = about.get(id); if (!f) { const r = await ask(`/drive/v3/files/${id}?fields=size,mimeType`); if (!r?.ok) return null; f = await r.json(); about.set(id, f); } return f; }
const kind = t => /^(image|video|audio)\/|^application\/pdf|^text\/plain/.test(t || '') ? t : 'application/octet-stream';
const wrap = (body, status, type, more = {}) => new Response(body, { status, headers: { 'content-type': kind(type), 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", ...more } });
const span = (range, size) => { const m = /^bytes=(\d*)-(\d*)$/.exec(range); if (!m || (!m[1] && !m[2])) return null; const a = m[1] ? +m[1] : Math.max(0, size - m[2]), b = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1; return a <= b ? [a, b] : null; };
/* Файл из секретной карточки на Диске зашифрован. Открытый замок живёт только на странице: помощник каждый раз просит ключ у неё, себе не оставляет и расшифрованное на устройстве не хранит */
const CUT = 262144, HEAD = 1024, te = new TextEncoder(), td = new TextDecoder(), heads = new Map();
const askKeys = async e => { const w = await clients.get(e.clientId); return w && new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = m => ok(new Map(m.data)); setTimeout(ok, 3000, null); w.postMessage({ need: 'keys' }, [c.port2]); }); };
const alias = id => new Promise(ok => { const r = indexedDB.open('my-space', 1); r.onupgradeneeded = () => r.transaction.abort(); r.onerror = () => ok(null); r.onsuccess = () => { const d = r.result, q = d.transaction('docs').objectStore('docs').get('alias/' + id); q.onsuccess = () => { ok(q.result?.d?.to || null); d.close(); }; q.onerror = () => { ok(null); d.close(); }; }; });
async function secret(e, r, id, range) {
  const locks = await askKeys(e); if (!locks?.size) return wrap('', 423); let f = await facts(id); if (!f) { const to = await alias(id); if (to) { id = to; f = await facts(id); } } if (!f) return wrap('', 404);
  const total = +f.size, n = Math.ceil((total - HEAD) / (CUT + 16)), part = async (a, b) => { const q = await ask(`/drive/v3/files/${id}?alt=media`, { range: `bytes=${a}-${b}` }, r.signal); if (!q?.ok) throw new Error('нет ответа'); return new Uint8Array(await q.arrayBuffer()); };
  let h = heads.get(id); if (!h) { const b = await part(0, HEAD - 1); if (td.decode(b.subarray(0, 4)) !== 'MSE1') return wrap('', 422); h = { k: td.decode(b.subarray(4, 12)), nonce: b.slice(12, 20), meta: b.slice(24, 24 + new DataView(b.buffer).getUint32(20)) }; heads.set(id, h); }
  const key = locks.get(h.k); if (!key) return wrap('', 423); const dec = async (i, d) => { const iv = new Uint8Array(12); iv.set(h.nonce); new DataView(iv.buffer).setUint32(8, i); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: te.encode(`${i}/${n}`) }, key, d)); };
  const { t, s } = JSON.parse(td.decode(await dec(0xffffffff, h.meta))), at = range ? span(range, s) : [0, s - 1]; if (range && !at) return wrap('', 416); const [a, b] = at, last = Math.floor(b / CUT);
  const run = async i => { const j = Math.min(last, i + 7), c = await part(HEAD + i * (CUT + 16), Math.min(total, HEAD + (j + 1) * (CUT + 16)) - 1), o = []; for (let k = i; k <= j; k++) { const p = await dec(k, c.subarray((k - i) * (CUT + 16), (k - i + 1) * (CUT + 16))), from = k * CUT; o.push(p.subarray(Math.max(0, a - from), Math.min(p.length, b + 1 - from))); } return [o, j + 1]; };
  const more = { 'content-length': String(b - a + 1), 'cache-control': 'no-store', ...(range && { 'content-range': `bytes ${a}-${b}/${s}` }) }; let i = Math.floor(a / CUT);
  if (b - a < 6 * 2 ** 20) { const l = []; while (i <= last && s) { const [o, x] = await run(i); l.push(...o); i = x; } return wrap(new Blob(l), range ? 206 : 200, t, more); }
  return wrap(new ReadableStream({ async pull(c) { if (i > last) { c.close(); return; } try { const [o, x] = await run(i); for (const p of o) c.enqueue(p); i = x; } catch (x) { c.error(x); } } }), range ? 206 : 200, t, more);
}
async function blob(e, r, id) {
  if (!/^(s\.)?[\w-]{8,200}$/.test(id)) return wrap('', 404); if (id.startsWith('s.')) return secret(e, r, id.slice(2), r.headers.get('range')); const c = await caches.open('blobs'), hit = await c.match(BLOB + id), range = r.headers.get('range');
  if (hit) { if (!range) return hit; const b = await hit.blob(), s = span(range, b.size); return s ? wrap(b.slice(s[0], s[1] + 1), 206, hit.headers.get('content-type'), { 'content-range': `bytes ${s[0]}-${s[1]}/${b.size}`, 'content-length': String(s[1] - s[0] + 1) }) : wrap('', 416); }
  const path = `/drive/v3/files/${id}?alt=media`, none = async a => { if (!a) { const w = await clients.get(e.clientId); w?.postMessage('nokey'); return wrap('', 401); } return wrap('', a.status === 404 ? 404 : 502); };
  /* видео и звук браузер просит кусками: какой кусок просил, такой и получает */
  if (range) { const f = await facts(id), s = f && span(range, +f.size); if (!f) return none(null); if (!s) return wrap('', 416); const a = await ask(path, { range: `bytes=${s[0]}-${s[1]}` }, r.signal); if (!a?.ok) return none(a); return a.status === 206 ? wrap(a.body, 206, f.mimeType, { 'content-range': `bytes ${s[0]}-${s[1]}/${f.size}`, 'content-length': String(s[1] - s[0] + 1) }) : wrap(a.body, 200, f.mimeType, { 'content-length': String(f.size) }); }
  const a = await ask(path, {}, r.signal); if (!a?.ok) return none(a); const len = a.headers.get('content-length'), out = wrap(a.body, 200, a.headers.get('content-type'), len ? { 'content-length': len } : {}); if (len && +len < 12 * 2 ** 20) e.waitUntil(c.put(BLOB + id, out.clone()).catch(() => {})); return out;
}

addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(BASE)) return;
  if (u.pathname.startsWith(BLOB)) { e.respondWith(blob(e, r, decodeURIComponent(u.pathname.slice(BLOB.length))).catch(() => Response.error())); return; }
  /* сама доска сразу из памяти устройства. Новую версию браузер замечает по этому файлу и ставит её рядом, см. конец cloud.js */
  const page = r.mode === 'navigate', at = page ? BASE : u.pathname + u.search;
  e.respondWith((async () => { const c = await caches.open(SHELL), hit = await c.match(at); if (hit) return hit; const a = await fetch(r); if (a.ok && /^(pdf|fonts|icons)\//.test(u.pathname.slice(BASE.length))) e.waitUntil(c.put(at, a.clone())); return a; })());
});
