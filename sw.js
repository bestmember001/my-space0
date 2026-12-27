/* Помощник доски. Держит её на устройстве, чтобы она открывалась сразу и без связи.
   Он же приносит фото, видео и документы: страница просит _blob/<номер>, а он берёт файл с Диска, потому что знает ключ */
const V = 'b25c90c67e13', API = 'https://www.googleapis.com', SHELL = 'shell-' + V, BASE = new URL('./', location).pathname, BLOB = BASE + '_blob/';
const LIST = ['', 'cloud.js?v=' + V, 'app.js?v=' + V, 'fonts/geologica-cyrillic.woff2', 'fonts/geologica-latin.woff2', 'manifest.webmanifest', 'icons/icon-192.png'].map(u => BASE + u);
addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(LIST.map(u => new Request(u, { cache: 'reload' })))).then(() => skipWaiting())); });
addEventListener('activate', e => { e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k); const b = await caches.open('blobs'), l = await b.keys(); for (const r of l.slice(0, Math.max(0, l.length - 800))) await b.delete(r); await clients.claim(); })()); });
addEventListener('message', e => { if (e.data === 'claim') e.waitUntil(clients.claim()); if (e.data === 'forget') { pass = null; about.clear(); } });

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
async function blob(e, r, id) {
  if (!/^[\w-]{8,200}$/.test(id)) return wrap('', 404); const c = await caches.open('blobs'), hit = await c.match(BLOB + id), range = r.headers.get('range');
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
