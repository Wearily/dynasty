import { state, loadAll, current, leagueFor, upcomingClass, loadMatchups, clearGradeCache, ownerOrder } from './data.js';
import * as model from './model.js';
import * as store from './store.js';
import * as trade from './trade.js';
import * as league from './league.js';
import * as rules from './rules.js';
import * as rankings from './rankings.js';
import * as team from './team.js';
import * as views from './views.js';
import { yy, esc, ui, setFaces, setCollege, collegeLogo } from './util.js';

const $ = id => document.getElementById(id);
const sheet = $('sheet'), tabsEl = $('tabs');
let tabs = [], active = null, season = null, editor = null, rendering = 0;

/* ---- seasons and tabs ---- */
// A season (say 2026-27) owns the standings for that year and the rookie class drafted after it ('27).
const seasons = () => state.leagues.map(l => l.season);
const defaultSeason = () => { const up = upcomingClass() - 1; return seasons().includes(up) ? up : current().season; };
const span = s => `${s}-${String(s + 1).slice(2)}`;

function buildTabs() {
  if (!seasons().includes(season)) season = defaultSeason();
  const y = season + 1, list = [];
  list.push({ id: 'data', label: `${yy(y)} Data Source`, render: () => views.dataSource(y) });
  if (leagueFor(y)?.draft && leagueFor(y).draft.status !== 'pre_draft') list.push({ id: 'results', label: `${yy(y)} Real Results`, render: () => views.board(y, 'results') });
  list.push({ id: 'order', label: `${yy(y)} Draft Order`, render: () => views.draftOrderView(y) });
  list.push({ id: 'pred', label: `${season}-${String(season + 1).slice(3)} Predictions`, render: () => views.predictionsView(season), tall: true });
  list.push({ id: 'team', label: 'My Team', panel: true, render: () => team.html(), mount: team.mount });
  list.push({ id: 'rank', label: 'Dynasty Rankings', panel: true, render: () => rankings.html(), mount: rankings.mount });
  list.push({ id: 'power', label: 'Power Rankings', panel: true, render: () => league.powerHtml(season), mount: league.mountPower });
  list.push({ id: 'odds', label: 'Standings & Odds', panel: true, render: () => league.oddsHtml(season) });
  list.push({ id: 'trade', label: 'Trade Calculator', panel: true, render: () => trade.html() });
  list.push({ id: 'rules', label: 'Rules', panel: true, render: () => rules.html(), mount: rules.mount });
  // Mock drafts sit at the right end, followed by a + that starts a new one.
  model.mockList(y).forEach(m => list.push({ id: m.idx ? `mock${m.idx + 1}` : 'mock', mock: m.idx, name: m.name, label: `${yy(y)} ${m.name}`, render: () => views.board(y, 'mock', m.idx) }));
  tabs = list;
  tabsEl.innerHTML = tabs.map(t => `<a href="#${season}/${t.id}" data-tab="${t.id}"${t.mock != null ? ` data-mock="${t.mock}"` : ''}>${esc(t.label)}</a>`).join('')
    + '<button type="button" class="plus" title="New mock draft" aria-label="New mock draft">+</button>';
  $('season').innerHTML = seasons().map(s => `<option value="${s}"${s === season ? ' selected' : ''}>${span(s)}</option>`).join('');
}

/* ---- rendering ---- */
const letters = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

function decorate(table, tall) {
  // Column letters and row numbers, as in the sheet.
  const n = table.querySelectorAll('colgroup col').length;
  table.querySelector('colgroup').insertAdjacentHTML('afterbegin', '<col class="rhc" style="width:46px">');
  const rows = [...table.rows];
  rows.forEach((tr, i) => tr.insertAdjacentHTML('afterbegin', `<th class="rh">${i + 1}</th>`));
  table.tHead.insertAdjacentHTML('afterbegin', `<tr class="letters"><th class="rh"></th>${Array.from({ length: n }, (_, i) => `<th>${parseInt(table.querySelectorAll('colgroup col')[i + 1].style.width) < 20 ? '' : letters(i)}</th>`).join('')}</tr>`);
  const frozen = table.querySelectorAll('tr.frozen');
  if (frozen.length) frozen[frozen.length - 1].classList.add('lastfrozen');
  table.classList.toggle('tallhead', !!tall);
  for (const el of table.querySelectorAll('td.add')) el.dataset.ph = views.handlers.get(el.dataset.h)?.placeholder || '';
  pin(table);
}
// Frozen rows/columns: sticky offsets measured from the laid-out table.
function pin(table) {
  for (const el of table.querySelectorAll('[style*="top"], td.fc')) { el.style.top = ''; el.style.left = ''; }
  const narrow = matchMedia('(max-width: 1000px)').matches, rh = table.querySelector('th.rh')?.offsetWidth || 0;
  const tops = [], lefts = [];
  for (const tr of table.querySelectorAll('tr.frozen')) for (const cell of tr.cells) tops.push([cell, tr.offsetTop]);
  for (const cell of table.querySelectorAll('td.fc')) if (!narrow || cell.classList.contains('fcm')) lefts.push([cell, narrow ? rh : cell.offsetLeft]);
  for (const [cell, top] of tops) cell.style.top = `${top}px`;
  for (const [cell, left] of lefts) cell.style.left = `${left}px`;
}

async function render({ keepScroll = false } = {}) {
  const tab = tabs.find(t => t.id === active) || tabs[0];
  if (!tab) return;
  const token = ++rendering, pos = [sheet.scrollLeft, sheet.scrollTop];
  for (const a of tabsEl.children) a.toggleAttribute('aria-current', a.dataset.tab === tab.id);
  document.title = `${tab.label} – ${current().league.name}`;
  if (location.hash !== `#${season}/${tab.id}`) history.replaceState(null, '', `#${season}/${tab.id}`);
  try {
    views.resetHandlers();
    const html = await tab.render();
    if (token !== rendering) return;
    sheet.scrollTo(0, 0);
    sheet.innerHTML = html;
    sheet.classList.toggle('panel', !!tab.panel);
    if (tab.panel) (tab.mount || (tab.id === 'trade' ? trade.mount : () => {}))(sheet);
    else decorate(sheet.querySelector('table'), tab.tall);
    if (keepScroll) sheet.scrollTo(pos[0], pos[1]);
  } catch (e) {
    console.error(e);
    sheet.innerHTML = `<p class="msg err">Couldn't build this sheet: ${esc(e.message)}</p>`;
  }
}

function route() {
  const [, yr, id] = /^#?(?:(\d{4})\/)?(.*)$/.exec(location.hash);
  const wanted = seasons().includes(Number(yr)) ? Number(yr) : season ?? defaultSeason();
  const changed = wanted !== season;
  season = wanted;
  if (changed || !tabs.length) buildTabs();
  const next = tabs.some(t => t.id === id) ? id : tabs.some(t => t.id === active) ? active : tabs[0].id;
  const same = next === active && !changed;
  active = next;
  closeEditor(false);
  render({ keepScroll: same });
  tabsEl.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
tabsEl.addEventListener('click', e => {
  if (!e.target.closest('.plus')) return;
  const i = model.addMock(season + 1);
  buildTabs();
  location.hash = `${season}/${i ? `mock${i + 1}` : 'mock'}`;
});
// Like Google Sheets: right-click a mock tab (or double-click it) to rename or delete it.
function renameTab(a) {
  const idx = Number(a.dataset.mock), t = tabs.find(x => x.mock === idx);
  const input = document.createElement('input');
  input.className = 'tabedit'; input.value = t.name; input.style.width = Math.max(a.offsetWidth - 20, 90) + 'px';
  a.textContent = ''; a.append(input); input.focus(); input.select();
  let done = false;
  const finish = ok => { if (done) return; done = true; if (ok) model.renameMock(season + 1, idx, input.value); buildTabs(); render({ keepScroll: true }); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', e => e.preventDefault());
}
function deleteTab(a) {
  const idx = Number(a.dataset.mock), t = tabs.find(x => x.mock === idx);
  if (!confirm(`Delete "${t.name}"? Its picks will be lost.`)) return;
  if (!model.deleteMock(season + 1, idx)) return;
  const wasActive = active === t.id;
  buildTabs();
  if (wasActive) location.hash = `${season}/${tabs.find(x => x.mock != null)?.id || 'data'}`; else render({ keepScroll: true });
}
tabsEl.addEventListener('contextmenu', e => {
  const a = e.target.closest('a[data-mock]');
  if (!a) return;
  e.preventDefault();
  closeMenu();
  const only = model.mockList(season + 1).length < 2;
  const items = [{ label: 'Rename', pick: () => renameTab(a) }, { label: only ? 'Delete (keep at least one mock)' : 'Delete', pick: () => { if (!only) deleteTab(a); } }];
  menuEl = document.createElement('div');
  menuEl.id = 'dropdown';
  menuEl.innerHTML = items.map((it, i) => `<div class="opt" data-i="${i}">${esc(it.label)}</div>`).join('');
  document.body.append(menuEl);
  menuEl.style.left = Math.min(e.clientX, innerWidth - menuEl.offsetWidth - 4) + 'px';
  menuEl.style.top = Math.max(4, e.clientY - menuEl.offsetHeight) + 'px';
  menuEl.addEventListener('click', ev => { const o = ev.target.closest('.opt'); if (!o) return; closeMenu(); setTimeout(items[Number(o.dataset.i)].pick, 0); });
});
tabsEl.addEventListener('dblclick', e => { const a = e.target.closest('a[data-mock]'); if (a) { e.preventDefault(); renameTab(a); } });
// Only one top-bar dropdown open at a time; click elsewhere closes it.
const menus = [...document.querySelectorAll('#bar details.menu')];
for (const d of menus) d.addEventListener('toggle', () => { if (d.open) for (const o of menus) if (o !== d) o.open = false; });
document.addEventListener('mousedown', e => { for (const d of menus) if (d.open && !d.contains(e.target)) d.open = false; });
$('faces').checked = ui.faces;
$('faces').addEventListener('change', e => { setFaces(e.target.checked); render({ keepScroll: true }); });
// "My team": picks the fantasy team whose roster drives the optional positional-need score.
function fillTeams() {
  const sel = $('team'), keep = model.myTeam();
  sel.innerHTML = '<option value="">— none —</option>' + ownerOrder(current()).map(o => `<option value="${o.rosterId}">${esc(o.name)}</option>`).join('');
  sel.value = keep && ownerOrder(current()).some(o => o.rosterId === keep) ? String(keep) : '';
}
$('team').addEventListener('change', e => { model.setMyTeam(e.target.value ? Number(e.target.value) : null); render({ keepScroll: true }); });
$('college').checked = ui.college;
$('college').addEventListener('change', e => { setCollege(e.target.checked); render({ keepScroll: true }); });
// A headshot that 404s on one ESPN path is retried on the other (pro / college); then it is dropped.
sheet.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !(img.classList.contains('face') || img.classList.contains('tph'))) return;
  const order = (img.dataset.order || '').split(','), step = Number(img.dataset.step) + 1;
  if (step < order.length) { img.dataset.step = step; img.src = `https://a.espncdn.com/i/headshots/${order[step]}/players/full/${img.dataset.id}.png`; }
  else img.style.visibility = 'hidden';
}, true);
$('season').addEventListener('change', e => { location.hash = `${e.target.value}/${active}`; });

/* ---- cell editing ---- */
function closeEditor(commit, then) {
  if (!editor) return;
  const { el, handler, list } = editor;
  editor = null;
  const text = el.value;
  el.remove(); list?.remove();
  if (!commit || text === String(handler.value ?? '')) return;
  const res = handler.commit(text);
  if (res === false || res === null) return;
  if (Array.isArray(res)) { store.set(res.slice(0, -1), res[res.length - 1]); model.invalidate(); }
  render({ keepScroll: true }).then(then);
}
function openEditor(cell) {
  const handler = views.handlers.get(cell.dataset.h);
  if (!handler) return;
  const rect = cell.getBoundingClientRect();
  const el = document.createElement(handler.area ? 'textarea' : 'input');
  el.id = 'editor';
  el.setAttribute('autocomplete', 'off'); el.setAttribute('autocorrect', 'off'); el.setAttribute('autocapitalize', 'off'); el.spellcheck = false;
  el.name = `cell-${Math.random().toString(36).slice(2)}`; // no remembered-entry suggestions from the browser
  el.value = handler.value ?? '';
  if (handler.placeholder) el.placeholder = handler.placeholder;
  const w = Math.max(rect.width + 1, handler.area ? 200 : 64), h = handler.area ? Math.min(Math.max(rect.height, 120), innerHeight - rect.top - 60) : rect.height + 1;
  Object.assign(el.style, { left: `${Math.min(rect.left - 1, innerWidth - w - 4)}px`, top: `${rect.top - 1}px`, width: `${w}px`, height: `${h}px` });
  let list = null, matches = [], hi = -1;
  const accept = () => { if (hi >= 0 && matches[hi]) { el.value = matches[hi].v; return true; } return false; };
  if (handler.list) {
    // Autocomplete: words in the typed text must each start a word of the suggestion; whole-name prefixes first.
    list = document.createElement('div');
    list.id = 'suggest';
    Object.assign(list.style, { left: `${rect.left - 1}px`, top: `${rect.bottom + 1}px`, minWidth: `${w}px` });
    document.body.append(list);
    const draw = () => {
      const q = el.value.trim().toLowerCase();
      const toks = q.split(/\s+/).filter(Boolean);
      // Suggestions are plain names or {label, pos, college}; the object form also shows the school logo and position.
      matches = !q ? [] : handler.list
        .map(v => (typeof v === 'string' ? { v, l: v.toLowerCase() } : { v: v.label, l: v.label.toLowerCase(), item: v }))
        .filter(x => x.l !== q && toks.every(t => x.l.split(/[\s.'-]+/).some(wd => wd.startsWith(t))))
        .sort(handler.ordered ? () => 0 : (x, y) => (y.l.startsWith(q) - x.l.startsWith(q)) || x.l.localeCompare(y.l))   // ordered: keep the board's own sort order
        .slice(0, 8);
      hi = matches.length ? 0 : -1;
      paint();
    };
    const paint = () => {
      list.style.display = matches.length ? 'block' : 'none';
      list.innerHTML = matches.map((m, i) => {
        const it = m.item, logo = it && collegeLogo(it.college, state.colleges?.teams);
        const extra = it ? `${logo ? `<img class="sl" alt="" src="${logo}">` : '<span class="sl"></span>'}` : '';
        return `<div class="opt${i === hi ? ' on' : ''}" data-i="${i}">${extra}<span class="sn">${esc(m.v)}</span>${it?.pos ? `<span class="sp">${esc(it.pos)}</span>` : ''}</div>`;
      }).join('');
      // Near the bottom of the window the list opens upward instead of running off the screen.
      list.style.top = `${rect.bottom + 1}px`;
      if (matches.length && rect.bottom + 1 + list.offsetHeight > innerHeight) list.style.top = `${Math.max(4, rect.top - list.offsetHeight - 1)}px`;
    };
    el.addEventListener('input', draw);
    list.addEventListener('mousedown', e => {
      const o = e.target.closest('.opt');
      if (!o) return;
      e.preventDefault();
      hi = Number(o.dataset.i); accept(); editor?.down ? editor.down() : closeEditor(true);
    });
    list.style.display = 'none';
    el.addEventListener('keydown', e => {
      if (!matches.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopImmediatePropagation();
        hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length; paint();
      } else if (e.key === 'Enter' || e.key === 'Tab') accept();
    });
  }
  document.body.append(el);
  editor = { el, handler, list };
  el.focus(); el.select?.();
  const index = [...sheet.querySelectorAll('td.edit')].indexOf(cell);
  // After Enter or a picked suggestion, the editor moves to the cell below so entries can be typed straight down a column.
  const { rowIndex, cellIndex } = { rowIndex: cell.parentElement.rowIndex, cellIndex: cell.cellIndex };
  const goDown = () => { const next = sheet.querySelector('table')?.rows[rowIndex + 1]?.cells[cellIndex]; if (next?.classList.contains('edit')) openEditor(next); };
  const finish = () => { const unchanged = el.value === String(handler.value ?? ''); closeEditor(true, goDown); if (unchanged) goDown(); };
  editor.down = finish;
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeEditor(false);
    else if (e.key === 'Enter' && (!handler.area || e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const step = e.shiftKey ? -1 : 1;
      const go = () => { const next = sheet.querySelectorAll('td.edit')[index + step]; if (next) openEditor(next); };
      const unchanged = el.value === String(handler.value ?? '');
      closeEditor(true, go);
      if (unchanged) go();
    }
  });
  el.addEventListener('blur', () => setTimeout(() => { if (editor?.el === el) closeEditor(true); }, 0));
}
let menuEl = null;
function closeMenu() { menuEl?.remove(); menuEl = null; }
function openMenu(cell, items) {
  closeMenu();
  menuEl = document.createElement('div');
  menuEl.id = 'dropdown';
  menuEl.innerHTML = items.map((it, i) => `<div class="opt${it.on ? ' on' : ''}" data-i="${i}">${esc(it.label)}</div>`).join('');
  const r = cell.getBoundingClientRect();
  document.body.append(menuEl);
  menuEl.style.minWidth = r.width + 'px';
  menuEl.style.left = Math.min(r.left, innerWidth - menuEl.offsetWidth - 4) + 'px';
  menuEl.style.top = Math.min(r.bottom, Math.max(4, innerHeight - menuEl.offsetHeight - 4)) + 'px';
  menuEl.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  menuEl.addEventListener('click', e => {
    const o = e.target.closest('.opt');
    if (!o) return;
    items[Number(o.dataset.i)].pick(); closeMenu(); model.invalidate(); render({ keepScroll: true });
  });
}
document.addEventListener('mousedown', e => { if (menuEl && !e.target.closest('#dropdown') && !e.target.closest('[data-h]')) closeMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
sheet.addEventListener('click', e => {
  const hit = e.target.closest('[data-h]');
  if (!hit || !sheet.contains(hit)) return;
  const handler = views.handlers.get(hit.dataset.h);
  if (!handler) return;
  if (handler.menu) { openMenu(hit, handler.menu); return; }
  if (handler.click) { handler.click(); model.invalidate(); render({ keepScroll: true }); }
  else openEditor(hit);
});
sheet.addEventListener('scroll', () => closeEditor(true), { passive: true });

/* ---- top bar ---- */
function status(text) { $('status').textContent = text; }
function describe() {
  const lg = current(), n = state.nfl;
  const when = state.loadedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const phase = lg.league.status === 'in_season' ? `Week ${n.display_week || n.week}` : lg.league.status.replace(/_/g, ' ');
  $('title').textContent = lg.league.name;
  status(`${phase} · Sleeper data as of ${when}`);
}
async function refresh(force) {
  $('refresh').disabled = true;
  try {
    await loadAll({ force });
    if (force) clearGradeCache();
    model.invalidate();
    const lg = active === 'pred' ? leagueFor(season) : null;
    if (lg) await loadMatchups(lg, true);
    buildTabs(); describe(); fillTeams();
    if (!editor) await render({ keepScroll: true });
  } catch (e) {
    console.error(e);
    status(`Couldn't reach Sleeper (${e.message}). Showing the last data loaded.`);
  } finally { $('refresh').disabled = false; }
}
$('refresh').addEventListener('click', () => refresh(true));
$('export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([store.exportJson()], { type: 'application/json' }));
  a.download = `dynasty-edits-${new Date().toISOString().slice(0, 10)}.json`;
  a.click(); URL.revokeObjectURL(a.href);
});
$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try { store.importJson(await file.text()); model.invalidate(); buildTabs(); render(); $('menu').open = false; }
  catch (err) { alert(`That file couldn't be imported: ${err.message}`); }
  e.target.value = '';
});
$('reset').addEventListener('click', () => {
  if (!store.hasEdits() || !confirm('Discard every cell you have edited in this browser? This cannot be undone.')) return;
  store.reset(); model.invalidate(); render({ keepScroll: true }); $('menu').open = false;
});
document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('menu').open = false; });

/* ---- boot ---- */
addEventListener('hashchange', route);
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const t = sheet.querySelector('table'); if (t) { const p = [sheet.scrollLeft, sheet.scrollTop]; sheet.scrollTo(0, 0); pin(t); sheet.scrollTo(p[0], p[1]); } }, 150); });

try {
  await loadAll();
  trade.takeShared();
  fillTeams(); describe(); route();
  // Keep up with Sleeper: every 5 minutes, or every 30 seconds while a rookie draft is live.
  const live = () => current().draft?.status === 'drafting';
  (function tick() { setTimeout(async () => { if (!document.hidden && !editor) await refresh(false); tick(); }, live() ? 30e3 : 300e3); })();
} catch (e) {
  console.error(e);
  sheet.innerHTML = `<p class="msg err">Couldn't load the league from Sleeper: ${esc(e.message)}. Check your connection and reload.</p>`;
}
