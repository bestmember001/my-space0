/* Свой цвет фона встаёт до первой картинки, чтобы страница не мигала обычным. Готовый набор цветов записала доска, см. keepSkin в 01b-color.js */
try {
  const css = JSON.parse(sessionStorage.getItem('doska-skin') ?? localStorage.getItem('doska-skin')), bg = /--paper:(#[0-9a-f]{6})/.exec(css)?.[1];
  if (bg) { document.documentElement.style.cssText = css; for (const m of document.querySelectorAll('meta[name=theme-color]')) { m.dataset.own = m.content; m.content = bg; } }
} catch {}
