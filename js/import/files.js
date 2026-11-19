// ============================================================================
//  Import d'historique — lecture des fichiers déposés, entièrement dans le
//  navigateur (rien n'est envoyé nulle part) : CSV, TXT, JSON, XLSX, PDF et
//  ZIP (décompressé ici, avec la bibliothèque JSZip copiée dans lib/).
// ============================================================================

/** Charge JSZip (copie locale du site) la première fois qu'on en a besoin. */
async function jszip() {
  if (globalThis.JSZip) return globalThis.JSZip;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'lib/jszip.min.js';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Impossible de lire le fichier ZIP pour le moment.'));
    document.head.append(script);
  });
  return globalThis.JSZip;
}

/** Texte d'un fichier : UTF-8 (avec ou sans BOM), sinon Windows-1252 (Excel français). */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Première feuille d'un classeur Excel (.xlsx) → tableau de lignes. */
export async function readXlsx(buffer) {
  const zip = await (await jszip()).loadAsync(buffer);
  const xml = async (path) => (zip.file(path) ? new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml') : null);
  const shared = await xml('xl/sharedStrings.xml');
  const strings = shared ? [...shared.getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join('')) : [];
  const sheetPath = Object.keys(zip.files).filter((p) => /^xl\/worksheets\/sheet\d*\.xml$/.test(p)).sort()[0];
  const sheet = await xml(sheetPath);
  if (!sheet) throw new Error('Ce classeur Excel est vide.');
  const colIndex = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const excelDate = (n) => new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  const rows = [];
  for (const row of sheet.getElementsByTagName('row')) {
    const out = [];
    for (const cell of row.getElementsByTagName('c')) {
      const type = cell.getAttribute('t');
      const style = cell.getAttribute('s');
      const v = cell.getElementsByTagName('v')[0]?.textContent ?? cell.getElementsByTagName('t')[0]?.textContent ?? '';
      let value = type === 's' ? strings[Number(v)] ?? '' : v;
      // nombre de jours depuis 1900 dans une cellule « date » (style ≠ 0, valeur plausible)
      if (!type && style && style !== '0' && /^\d{5}(\.\d+)?$/.test(v) && Number(v) > 30000 && Number(v) < 60000) value = excelDate(Number(v));
      out[colIndex(cell.getAttribute('r') || 'A')] = value;
    }
    rows.push(Array.from(out, (v) => v ?? ''));
  }
  return rows;
}

/** Texte d'un PDF (pdf.js, copie locale, chargé seulement si besoin), ligne par ligne. */
export async function readPdf(buffer) {
  const pdfjs = await import('../../lib/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  const lines = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    // regroupe les morceaux de texte par ligne (même hauteur sur la page)
    const byLine = new Map();
    for (const item of content.items) {
      const y = Math.round(item.transform[5]);
      if (!byLine.has(y)) byLine.set(y, []);
      byLine.get(y).push(item);
    }
    for (const y of [...byLine.keys()].sort((a, b) => b - a)) {
      lines.push(byLine.get(y).sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim());
    }
  }
  return lines.join('\n');
}

const KIND = (name) => {
  const n = name.toLowerCase();
  if (n.endsWith('.zip')) return 'zip';
  if (n.endsWith('.xlsx')) return 'xlsx';
  if (n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.json')) return 'json';
  return 'text';
};

/** Score d'un fichier trouvé dans un ZIP : le plus probable est l'historique de visionnage. */
function zipScore(path) {
  const p = path.toLowerCase();
  if (/(^|\/)__macosx\//.test(p) || /(^|\/)\./.test(p)) return -1;
  if (/content_interaction\/viewingactivity\.csv$/.test(p)) return 100;
  if (/netflixviewinghistory\.csv$/.test(p)) return 95;
  if (/primevideo\.view(ing)?history/.test(p) && /\.csv$/.test(p)) return 90;
  if (/viewing.?history|watch.?history|historique/.test(p) && /\.(csv|json|xlsx)$/.test(p)) return 70;
  if (/primevideo\.watchlist/.test(p) && /\.csv$/.test(p)) return 20;
  if (/disney/.test(p) && /\.(csv|json|xlsx|pdf)$/.test(p)) return 50;
  if (/\.(csv|json|xlsx|pdf)$/.test(p)) return 10;
  return -1;
}

/**
 * Lit un fichier déposé. Renvoie [{ name, kind, content }] :
 *   content = texte (CSV, TXT, PDF), lignes (XLSX) ou objet (JSON)
 * Un ZIP est ouvert et ses fichiers utiles sont rangés du plus probable au moins probable
 * (avec, s'il y en a une, la liste « à voir » Amazon en plus).
 */
export async function readFile(file) {
  const name = file.name || 'fichier';
  const buffer = await file.arrayBuffer();
  const kind = KIND(name);
  if (kind === 'zip') {
    const zip = await (await jszip()).loadAsync(buffer);
    const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir && zipScore(p) >= 0).sort((a, b) => zipScore(b) - zipScore(a));
    if (!paths.length) throw new Error('Ce ZIP ne contient aucun fichier d’historique (CSV, JSON, XLSX ou PDF).');
    const out = [];
    for (const path of paths.slice(0, 6)) {
      try {
        const data = await zip.files[path].async('arraybuffer');
        out.push(...await readFile({ name: path, arrayBuffer: async () => data }));
      } catch (error) {
        console.warn('[Import] fichier ignoré dans le ZIP :', path, error.message); // page de garde abîmée, etc.
      }
    }
    if (!out.length) throw new Error('Aucun fichier de ce ZIP n’a pu être lu.');
    return out;
  }
  if (kind === 'xlsx') return [{ name, kind, content: await readXlsx(buffer) }];
  if (kind === 'pdf') return [{ name, kind, content: await readPdf(buffer) }];
  const text = decodeText(buffer);
  if (kind === 'json') {
    try { return [{ name, kind, content: JSON.parse(text) }]; } catch { throw new Error('Ce fichier JSON est abîmé et ne peut pas être lu.'); }
  }
  return [{ name, kind: 'text', content: text }];
}
