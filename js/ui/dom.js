// Small helpers for building the menus and HUD out of plain DOM elements.
import { sfx } from '../audio.js';

/** h('div.card.big', {onclick, title}, child, 'text', [more…]) */
export function h(spec, attrs, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  const add = (c) => { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}

/** A button that clicks with a sound. */
export function btn(spec, label, onclick, attrs = {}) {
  return h(`button.${spec}`, { type: 'button', ...attrs, onclick: (e) => { if (e.currentTarget.disabled) return; sfx(attrs.sound || 'ui_tap'); onclick(e); } }, label);
}

export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };
/** Append children the way h() does: nested lists are flattened, null and false are skipped. */
export function put(el, ...kids) {
  const add = (c) => { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}
export const $ = (id) => document.getElementById(id);

let toastTimer = 0;
export function toast(text, kind = '') {
  const box = $('toast');
  box.textContent = text; box.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ''; }, 2200);
}

/** A sheet over the screen. Returns {el, close}. */
export function modal(content, opt = {}) {
  const layer = $('overlay');
  const close = () => { wrap.remove(); opt.onClose?.(); };
  const wrap = h('div.modal', { onclick: (e) => { if (e.target === wrap && opt.dismiss !== false) { sfx('ui_back'); close(); } } }, h(`div.sheet${opt.cls ? `.${opt.cls}` : ''}`, content));
  layer.append(wrap);
  sfx('ui_open');
  return { el: wrap, close };
}

/** Ask yes or no with a built-in dialog (the page cannot use confirm()). */
export function confirmBox(title, text, yes = 'Yes', no = 'Cancel') {
  return new Promise((resolve) => {
    const m = modal([h('h3', title), h('p.dim', text), h('div.row', btn('btn.ghost', no, () => { m.close(); resolve(false); }), btn('btn.primary', yes, () => { m.close(); resolve(true); }))], { dismiss: false, cls: 'small' });
  });
}
