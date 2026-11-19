// Génère les fichiers de test de l'import (formats réels Netflix / Amazon / Disney+).
// Données inventées à partir de vrais titres (épisodes récupérés une fois sur TVMaze).
// Lancer : NODE_USE_ENV_PROXY=1 node tests/fixtures/import/generate.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const dir = path.dirname(new URL(import.meta.url).pathname);
const JSZip = require('../../../lib/jszip.min.js');
const write = (name, data) => fs.writeFileSync(path.join(dir, name), data);
const q = (v) => `"${String(v).replace(/"/g, '""')}"`;

// ---- séries et films (titres réels)
const SERIES = ['Breaking Bad', 'Stranger Things', 'Dark', 'The Crown', 'Squid Game', 'Wednesday', 'Lupin', 'Money Heist', 'Bridgerton', 'The Witcher',
  'Ozark', 'Narcos', 'Peaky Blinders', 'Black Mirror', 'The Queen\'s Gambit', 'Mindhunter', 'Sex Education', 'Arcane', 'The Umbrella Academy', 'Better Call Saul',
  'Elite', 'Emily in Paris', 'Cobra Kai', 'You', 'Russian Doll', 'The Last Kingdom', 'Glow', 'Atypical', 'The Haunting of Hill House', 'One Piece'];
const FILMS = ['Inception', 'The Irishman', 'Roma', 'Marriage Story', 'Glass Onion: A Knives Out Mystery', 'Mission: Impossible - Fallout', 'Don\'t Look Up', 'Red Notice',
  'Extraction', 'The Gray Man', 'Bird Box', 'Enola Holmes', 'The Power of the Dog', 'All Quiet on the Western Front', 'Pulp Fiction', 'Interstellar', 'The Dark Knight',
  'Parasite', 'Amélie', 'The Intouchables', 'Spider-Man: Into the Spider-Verse', 'Star Wars: The Last Jedi', 'Godzilla Minus One', 'Oppenheimer', 'Barbie', 'Dune',
  'Klaus', 'The Mitchells vs. the Machines', 'Leave the World Behind', 'Rebel Moon - Part One: A Child of Fire'];
const cache = path.join(dir, '.episodes-cache.json');
let episodes = fs.existsSync(cache) ? JSON.parse(fs.readFileSync(cache, 'utf8')) : {};
for (const show of SERIES) {
  if (episodes[show]) continue;
  const r = await fetch(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(show)}&embed=episodes`);
  const data = await r.json();
  episodes[show] = (data._embedded?.episodes || []).filter((e) => e.number).map((e) => [e.season, e.number, e.name]);
  await new Promise((res) => setTimeout(res, 300));
}
fs.writeFileSync(cache, JSON.stringify(episodes));

// dates : une séquence de visionnages réaliste (un à quatre par soir)
let day = Date.UTC(2023, 0, 3);
const nextDay = () => { day += 86400000 * (Math.random() < 0.5 ? 1 : 2); return new Date(day); };
let seed = 7; const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
Math.random = rand;
const fr = (d) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
const us = (d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${String(d.getUTCFullYear()).slice(2)}`;

/** Liste de visionnages : [titre Netflix EN, date] — séries regardées dans l'ordre, films intercalés. */
function history(n) {
  const out = [];
  const pos = Object.fromEntries(SERIES.map((s) => [s, 0]));
  let i = 0;
  while (out.length < n) {
    const d = nextDay();
    for (let k = 0; k < 1 + Math.floor(rand() * 3) && out.length < n; k += 1) {
      if (rand() < 0.15) { out.push([FILMS[i % FILMS.length], d]); i += 1; continue; }
      const show = SERIES[Math.floor(rand() * SERIES.length)];
      const eps = episodes[show];
      if (!eps.length) continue;
      const [s, , name] = eps[pos[show] % eps.length];
      pos[show] += 1;
      out.push([`${show}: Season ${s}: ${name}`, d]);
    }
  }
  return out.reverse(); // Netflix : du plus récent au plus ancien
}

// ---- 1. Netflix rapide, anglais (dates m/j/aa)
const en = history(220);
write('netflix-en.csv', 'Title,Date\n' + en.map(([t, d]) => `${q(t)},${q(us(d))}`).join('\n') + '\n');

// ---- 2. Netflix rapide, français (jj/mm/aaaa, titres français « Saison », « Partie »…)
const FR = [
  ['Breaking Bad : Saison 1 : Chute libre', '14/03/2024'], ['Breaking Bad : Saison 1 : Le Choix', '13/03/2024'], ['Breaking Bad : Saison 1 : Pilote', '12/03/2024'],
  ['La casa de papel : Partie 1 : Épisode 2', '05/02/2024'], ['La casa de papel : Partie 1 : Épisode 1', '04/02/2024'],
  ['Le Jeu de la dame : Mini-série : Ouvertures', '28/01/2024'], ['Lupin : Partie 1 : Chapitre 1', '21/01/2024'],
  ['Stranger Things : Stranger Things 2 : Chapitre un : MADMAX', '15/01/2024'], ['Mercredi : Saison 1 : Mercredi a les crocs', '13/01/2024'],
  ['Squid Game : Saison 1 : Feu rouge, feu vert', '30/12/2023'], ['Intouchables', '25/12/2023'], ['Le Fabuleux Destin d\'Amélie Poulain', '24/12/2023'],
  ['Mission: Impossible - Fallout', '23/12/2023'], ['Glass Onion : Une histoire à couteaux tirés', '22/12/2023'], ['Arcane : Saison 1 : Bienvenue dans le terrier', '20/12/2023'],
  ['Dark : Saison 1 : Secrets', '18/12/2023'], ['Les Bridgerton : Saison 1 : Diamant de première eau', '16/12/2023'], ['Inception', '15/12/2023'],
];
write('netflix-fr.csv', 'Title,Date\n' + FR.map(([t, d]) => `${q(t)},${q(d)}`).join('\n') + '\n');

// ---- 3. dates ambiguës (aucun jour > 12)
write('netflix-dates-ambigues.csv', 'Title,Date\n"Inception","03/04/2024"\n"Dark: Season 1: Secrets","02/04/2024"\n"Roma","01/12/2023"\n');

// ---- 4. Netflix export complet : ViewingActivity.csv (UTC, plusieurs profils, bandes-annonces)
const va = ['Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country'];
const sessions = history(160).reverse();
sessions.forEach(([t, d], i) => {
  const profile = i % 3 === 0 ? 'Jorys' : 'Paulin';
  const start = new Date(d.getTime() + (20 + (i % 5)) * 3600000 + (i % 60) * 60000); // soirée ; certains après minuit UTC
  const iso = start.toISOString().replace('T', ' ').slice(0, 19);
  va.push([profile, iso, '00:42:10', '', t, '', 'Apple iPhone 13', '00:42:10', '00:42:10', 'FR (France)'].map(q).join(','));
  if (i % 7 === 0) va.push([profile, iso, '00:01:31', '', t.split(':')[0] + ' (Bande-annonce)', 'TRAILER', 'Apple iPhone 13', '00:01:31', '00:01:31', 'FR (France)'].map(q).join(','));
  if (i % 11 === 0) va.push([profile, iso, '00:00:48', 'Autoplayed: user action: None; ', t, '', 'Smart TV', '00:00:48', '00:00:48', 'FR (France)'].map(q).join(','));
  if (i % 13 === 0) { // même épisode repris le lendemain : on garde la dernière session
    const later = new Date(start.getTime() + 86400000).toISOString().replace('T', ' ').slice(0, 19);
    va.push([profile, later, '00:15:02', '', t, '', 'Chrome PC (Cadmium)', '00:57:12', '00:57:12', 'FR (France)'].map(q).join(','));
  }
});
// un visionnage à 23 h 30 UTC (= le lendemain à Paris)
va.push(['Paulin', '2024-03-01 23:30:00', '01:58:00', '', 'Roma', '', 'Smart TV', '01:58:00', '01:58:00', 'FR (France)'].map(q).join(','));
write('ViewingActivity.csv', va.join('\r\n') + '\r\n');
const zipN = new JSZip();
zipN.file('CONTENT_INTERACTION/ViewingActivity.csv', va.join('\r\n'));
zipN.file('CONTENT_INTERACTION/Ratings.csv', 'Profile Name,Title Name,Thumbs Value\nPaulin,Dark,2\n');
zipN.file('ACCOUNT/AccountDetails.csv', 'First Name,Email Address\nTest,test@example.com\n');
zipN.file('Cover sheet.pdf', '%PDF-1.4 (page de garde)');
write('netflix-export-complet.zip', await zipN.generateAsync({ type: 'nodebuffer' }));

// ---- 5. Amazon : export de données (plusieurs variantes de colonnes)
const amazonRows = [
  ['2024-02-10T20:01:11.000Z', 'The Boys', 'Episode', 'Season 1', 'Episode 1', 'The Name of the Game', '3600'],
  ['2024-02-10T21:05:00.000Z', 'The Boys', 'Episode', 'Season 1', 'Episode 2', 'Cherry', '3500'],
  ['2024-02-11T20:00:00.000Z', 'Reacher', 'Episode', 'Season 2', 'Episode 1', 'ATM', '2900'],
  ['2024-02-12T19:00:00.000Z', 'Oppenheimer', 'Movie', '', '', '', '10800'],
  ['2024-02-12T18:58:00.000Z', 'Oppenheimer', 'Trailer', '', '', '', '140'],
  ['2024-02-13T19:00:00.000Z', 'Fallout', 'Episode', 'Season 1', 'Episode 1', 'The End', '40'],
  ['2024-02-14T20:30:00.000Z', 'Le Seigneur des anneaux : Les Anneaux de pouvoir', 'Episode', 'Season 1', 'Episode 2', 'À la dérive', '3900'],
  ['2024-02-15T20:30:00.000Z', 'Saltburn', 'Movie', '', '', '', '7800'],
];
write('amazon-virgule.csv', 'Playback Start Datetime (UTC),Title,Video Type,Season,Episode,Episode Name,Seconds Viewed\n' + amazonRows.map((r) => r.map(q).join(',')).join('\n') + '\n');
write('amazon-pointvirgule.csv', '﻿' + 'Date de lecture;Titre;Type de contenu;Saison;Épisode;Nom de l\'épisode;Durée\r\n'
  + amazonRows.map((r) => [new Date(r[0]).toLocaleDateString('fr-FR'), r[1], r[2] === 'Movie' ? 'Film' : r[2] === 'Trailer' ? 'Bande-annonce' : 'Épisode', r[3].replace('Season', 'Saison'), r[4].replace('Episode', 'Épisode'), r[5], new Date(Number(r[6]) * 1000).toISOString().slice(11, 19)].map(q).join(';')).join('\r\n') + '\r\n');
write('amazon-colonnes-inconnues.csv', 'col1,col2,col3\n' + amazonRows.map((r) => [r[0].slice(0, 10), r[1], r[2]].map(q).join(',')).join('\n') + '\n');
const zipA = new JSZip();
zipA.file('Digital.PrimeVideo.Viewinghistory/Digital.PrimeVideo.Viewinghistory.csv', fs.readFileSync(path.join(dir, 'amazon-virgule.csv')));
zipA.file('Digital.PrimeVideo.Watchlist/Digital.PrimeVideo.Watchlist.csv', 'Added Date,Title,Type\n2024-01-01,Invincible,TV\n2024-01-02,Road House,Movie\n');
zipA.file('Digital.PrimeVideo.WatchEvent/Digital.PrimeVideo.WatchEvent.csv', 'Timestamp,ASIN,Event\n2024-01-01T10:00:00Z,B0X,PLAY\n');
zipA.file('Retail.OrderHistory.1/Retail.OrderHistory.1.csv', 'Order Date,Product Name\n2024-01-01,Livre\n');
write('amazon-donnees.zip', await zipA.generateAsync({ type: 'nodebuffer' }));

// ---- 6. texte copié depuis la page Historique de visionnage de Prime Video
write('prime-page-fr.txt', `Prime Video
Accueil
Films
Séries TV
Historique de visionnage
Les vidéos que vous regardez apparaîtront ici. Vous pouvez supprimer des éléments de votre historique.
13 novembre 2026
The Boys
Saison 4
Épisodes regardés
Épisode 3 : We'll Keep the Red Flag Flying Here
Épisode 4 : Wisdom of the Ages
Supprimer les épisodes de l'historique de visionnage
Oppenheimer
Supprimer le film de l'historique de visionnage
12 novembre 2026
Reacher - Saison 2
S2 É1 : ATM
mardi 3 novembre 2026
Le Seigneur des anneaux : Les Anneaux de pouvoir
Saison 1, épisode 2 : À la dérive
Conditions d'utilisation
© 1996-2026, Amazon.com, Inc. ou ses filiales
`);
write('prime-page-en.txt', `Watch history
Videos you watch will appear here.
November 13, 2026
The Boys
Season 4
Episodes watched
Episode 3: We'll Keep the Red Flag Flying Here
Remove episodes from watch history
Oppenheimer
Remove movie from watch history
November 12, 2026
Reacher - Season 2
Season 2, Episode 1: ATM
Terms and Privacy Notice
© 1996-2026, Amazon.com, Inc. or its affiliates
`);

// ---- 7. Disney+ (format non garanti : JSON, CSV, XLSX, PDF)
const disney = [['Andor', '2025-05-02', 'Series', 'S2:E1'], ['Coco', '2025-04-28', 'Movie', ''], ['The Mandalorian', '2025-04-20', 'Series', 'S1:E1'], ['Encanto', '2025-04-12', 'Movie', ''], ['Toy Story', '2025-04-01', 'Movie', '']];
write('disney.json', JSON.stringify({ request: { id: 'DPR-123', type: 'access' }, data: { profiles: [{ name: 'Principal', viewingActivity: disney.map(([title, date, type, ep]) => ({ contentTitle: title, viewedOn: date, contentType: type, episode: ep })) }] } }, null, 2));
write('disney.csv', 'Content Title,Date Watched,Content Type\n' + disney.map(([t, d, ty]) => [t, d, ty].map(q).join(',')).join('\n') + '\n');
// XLSX minimal (même contenu)
const strs = ['Titre', 'Date', 'Type', ...disney.flatMap(([t, , ty]) => [t, ty])];
const si = (s) => strs.indexOf(s);
const sheetRows = [`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`]
  .concat(disney.map(([t, d, ty], i) => { const n = i + 2; const serial = Math.round((Date.parse(d) - Date.UTC(1899, 11, 30)) / 86400000); return `<row r="${n}"><c r="A${n}" t="s"><v>${si(t)}</v></c><c r="B${n}" s="1"><v>${serial}</v></c><c r="C${n}" t="s"><v>${si(ty)}</v></c></row>`; }));
const zipX = new JSZip();
zipX.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
zipX.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
zipX.file('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Historique" sheetId="1" r:id="rId1"/></sheets></workbook>');
zipX.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
zipX.file('xl/styles.xml', '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>');
zipX.file('xl/sharedStrings.xml', `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strs.length}">${strs.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`);
zipX.file('xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows.join('')}</sheetData></worksheet>`);
write('disney.xlsx', await zipX.generateAsync({ type: 'nodebuffer' }));
// PDF minimal à une page (texte simple), comme un relevé de données
const lines = ['Disney+ - Copie de vos donnees personnelles', 'Historique de visionnage', 'Date        Titre', ...disney.map(([t, d]) => `${d.split('-').reverse().join('/')}  ${t}`)];
const content = `BT /F1 12 Tf 50 780 Td 16 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '')}) Tj T*`).join(' ')} ET`;
const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
let pdf = '%PDF-1.4\n'; const offsets = [];
objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = pdf.length;
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
write('disney.pdf', pdf);
const zipD = new JSZip(); zipD.file('Disney_DSAR/viewing_history.json', fs.readFileSync(path.join(dir, 'disney.json'))); zipD.file('Disney_DSAR/README.txt', 'Votre demande');
write('disney-donnees.zip', await zipD.generateAsync({ type: 'nodebuffer' }));

// ---- 8. cas pièges : « : » dans les titres de films, accents, guillemets, émojis, doublons
write('pieges.csv', 'Title,Date\n' + [
  ['Mission: Impossible - Fallout', '20/03/2024'], ['Spider-Man: Into the Spider-Verse', '19/03/2024'], ['Star Wars: The Last Jedi', '18/03/2024'],
  ['Glass Onion: A Knives Out Mystery', '17/03/2024'], ['Le Fabuleux Destin d\'Amélie Poulain', '16/03/2024'], ['Les "Intouchables"', '15/03/2024'],
  ['Squid Game 🦑: Season 1: Red Light, Green Light', '14/03/2024'], ['Breaking Bad: Season 1: Pilot', '13/03/2024'], ['Breaking Bad: Season 1: Pilot', '13/03/2024'],
  ['BREAKING BAD: season 1: pilot', '13/03/2024'], ['Arcane: League of Legends: Season 1: Welcome to the Playground', '12/03/2024'], ['Dune: Part Two', '11/03/2024'],
].map(([t, d]) => `${q(t)},${q(d)}`).join('\n') + '\n');

// ---- 9. gros fichier : 5 000 lignes
write('netflix-5000.csv', 'Title,Date\n' + history(5000).map(([t, d]) => `${q(t)},${q(fr(d))}`).join('\n') + '\n');
console.log('fichiers générés :', fs.readdirSync(dir).filter((f) => !f.startsWith('.')).join(', '));
