// The league rulebook: searchable, with every lettered rule addressable (rule 10.e) so other pages can link straight to it.
import { esc } from './util.js';

let DATA = null, QUERY = '';
const load = async () => (DATA ||= await (await fetch('data/rules.json', { cache: 'no-cache' })).json());
const linkify = t => esc(t).replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

// <a> that opens the rulebook at a rule, from any page.
export function ruleLink(id, label) {
  const yr = (location.hash.match(/^#?(\d{4})/) || [])[1];
  return `<a class="rlink" data-rule="${id}" href="#${yr ? yr + '/' : ''}rules">${label || `rule ${id}`}</a>`;
}
document.addEventListener('click', e => { const a = e.target.closest?.('a[data-rule]'); if (a) sessionStorage.setItem('rule', a.dataset.rule); });

const mark = (html, toks) => toks.length ? html.replace(new RegExp(`(${toks.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![^<]*>)`, 'gi'), '<mark>$1</mark>') : html;

function body(d) {
  const toks = QUERY.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = s => toks.every(t => s.toLowerCase().includes(t));
  const out = [];
  for (const sec of d.sections) {
    const titleHit = toks.length && hit(`${sec.n}. ${sec.title}`);
    const lines = sec.lines.filter(l => !toks.length || titleHit || hit(`${l.id || ''} ${l.label || ''} ${l.t}`));
    if (toks.length && !titleHit && !lines.length) continue;
    out.push(`<section class="rsec" id="r-${sec.n}"><h3><span class="rn">${sec.roman || sec.n}</span> ${mark(linkify(sec.title), toks)}</h3>
      ${lines.map(l => `<p class="rl d${l.d}${l.bold ? ' rb' : ''}"${l.id ? ` id="r-${l.id}"` : ''}>${l.label ? `<a class="rid" href="#" data-copy="${l.id || ''}" title="${l.id ? `Rule ${l.id} (click to copy)` : ''}">${l.label}</a>` : ''}${mark(linkify(l.t), toks)}</p>`).join('')}</section>`);
  }
  return out.join('') || '<p class="tsub">No rule matches that.</p>';
}

export async function html() {
  const d = await load();
  return `<div class="rules">
    <aside class="rtoc"><h3>Rulebook</h3>${d.sections.map(s => `<a href="#" data-goto="r-${s.n}">${s.roman || s.n}. ${esc(s.title.replace(/\s*\[.*$/, ''))}</a>`).join('')}</aside>
    <div class="rmain">
      <h2>UHS Dynasty rules</h2>
      <p class="tsub">${esc(d.updated)} · rules change only with the commissioner and a majority of the league (rule 1).</p>
      <div class="rhead">${(d.header || []).map(h => `<span>${esc(h)}</span>`).join('')}<span>Members: ${(d.members || []).map(esc).join(', ')}</span></div>
      <input id="rq" class="rsearch" type="search" placeholder="Search the rules (try tanking, taxi, buy-in, 10.e)…" value="${esc(QUERY)}" autocomplete="off">
      <div id="rbody">${body(d)}</div>
      <p class="tsub rfoot">${esc((d.footer || []).filter(x => /final word|signing below|be bound/.test(x)).join(' '))}</p>
    </div></div>`;
}

const MOUNTED = new WeakSet();
export function mount(root) {
  const focus = sessionStorage.getItem('rule');
  if (focus) {
    sessionStorage.removeItem('rule');
    const el = root.querySelector(`[id="r-${focus}"]`);
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('rflash'); setTimeout(() => el.classList.remove('rflash'), 2500); }
  }
  if (MOUNTED.has(root)) return;
  MOUNTED.add(root);
  root.addEventListener('input', async e => {
    if (e.target.id !== 'rq') return;
    QUERY = e.target.value;
    root.querySelector('#rbody').innerHTML = body(await load());
  });
  root.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]');
    if (g) { e.preventDefault(); root.querySelector(`[id="${g.dataset.goto}"]`)?.scrollIntoView({ block: 'start' }); return; }
    const c = e.target.closest('[data-copy]');
    if (c) { e.preventDefault(); navigator.clipboard?.writeText(`Rule ${c.dataset.copy}`); c.classList.add('rflash'); setTimeout(() => c.classList.remove('rflash'), 800); }
  });
}
