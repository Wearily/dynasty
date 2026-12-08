// Small helpers shared by the build scripts.
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

export const norm = s => (s || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
export const REL = 'https://github.com/nflverse/nflverse-data/releases/download';
export const getRelease = async name => parseCsv(await (await fetch(`${REL}/${name}/${name}.csv`)).text());
export const n = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
export const inches = s => { const m = /^(\d+)-(\d+)$/.exec(s || ''); return m ? Number(m[1]) * 12 + Number(m[2]) : null; };
