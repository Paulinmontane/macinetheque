// Lecture de tous les fichiers de test de l'import (sans navigateur ni réseau).
// Lancer : node tests/unit/import-formats.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as P from '../../js/import/parse.js';
const require = createRequire(import.meta.url);
const JSZip = require('../../lib/jszip.min.js');
const dir = new URL('../fixtures/import/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(path.join(dir, f));
const text = (f) => read(f).toString('utf8');
let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { c ? pass++ : fail++; console.log(`${c ? '✅' : '❌'} ${label}${extra !== '' ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`); };
const today = '2026-11-19';
const group = (r) => P.groupViewings(r.viewings, r.platform, today, { keep: r.keep });

// Netflix rapide EN
let r = P.readHistory(text('netflix-en.csv'), { fileName: 'NetflixViewingHistory.csv' });
let g = group(r);
ok(r.format === 'netflix' && r.viewings.length === 220 && !r.dateAmbiguous, 'Netflix EN : 220 lignes, dates m/j/aa détectées', r.viewings[0]);
ok(r.viewings.every((v) => /^20\d\d-\d\d-\d\d$/.test(v.date)), 'Netflix EN : toutes les dates lues');
ok(g.filter((w) => w.kind === 'serie').length > 15 && g.some((w) => w.title === 'Inception' && w.kind === 'film'), 'Netflix EN : séries et films séparés', `${g.length} œuvres`);
ok(!g.some((w) => w.kind === 'serie' && /Mission/.test(w.title)) && g.some((w) => w.title === 'Mission: Impossible - Fallout' && w.kind === 'film' && w.ambiguous), '« Mission: Impossible - Fallout » reste un film (à vérifier dans les sources)');
// Netflix rapide FR
r = P.readHistory(text('netflix-fr.csv')); g = group(r);
const bb = g.find((w) => w.title === 'Breaking Bad');
ok(bb.episodes.length === 3 && g.find((w) => w.title === 'Inception').date === '2023-12-15', 'Netflix FR : jj/mm/aaaa, Breaking Bad 3 épisodes, Inception le 15/12/2023');
ok(g.find((w) => w.title === 'La casa de papel').episodes.every((e) => e.season === 1) && g.find((w) => w.title === 'Le Jeu de la dame').episodes[0].season === 1 && g.find((w) => w.title === 'Stranger Things').episodes[0].season === 2, 'Netflix FR : « Partie 1 », « Mini-série », « Stranger Things 2 »');
// dates ambiguës
r = P.readHistory(text('netflix-dates-ambigues.csv'));
ok(r.dateAmbiguous === true, 'dates ambiguës (aucun jour > 12) : le site demandera l’ordre');
ok(P.readHistory(text('netflix-dates-ambigues.csv'), { dayFirst: false }).viewings[0].date === '2024-03-04' && P.readHistory(text('netflix-dates-ambigues.csv'), { dayFirst: true }).viewings[0].date === '2024-04-03', 'ordre choisi appliqué (US / France)');
// Netflix complet
r = P.readHistory(text('ViewingActivity.csv'));
ok(r.format === 'netflix-full' && r.profiles.sort().join(',') === 'Jorys,Paulin', 'ViewingActivity.csv : 2 profils proposés', r.profiles);
ok(r.skipped > 30 && !r.viewings.some((v) => /Bande-annonce/.test(v.title)), 'ViewingActivity.csv : bandes-annonces et lectures < 2 min exclues', `${r.skipped} lignes ignorées`);
ok(r.viewings.find((v) => v.title === 'Roma' && v.profile === 'Paulin' && v.date === '2024-03-02'), '23 h 30 UTC → le lendemain à Paris');
const paulin = P.onlyProfile(r, 'Paulin'); g = group(paulin);
const dup = paulin.viewings.filter((v) => v.title === paulin.viewings.find((x, i) => paulin.viewings.findIndex((y) => y.title === x.title) !== i)?.title);
ok(paulin.viewings.every((v) => v.profile === 'Paulin') && g.length > 5, 'profil Paulin seul', `${paulin.viewings.length} visionnages, ${g.length} œuvres`);
const twice = g.flatMap((w) => w.episodes).length === new Set(g.flatMap((w) => w.episodes.map((e) => `${w.key}|${e.season}|${e.title}`))).size;
ok(twice, 'sessions multiples d’un même épisode fusionnées (une seule fois)', dup.length ? `${dup.length} sessions` : '');
// ZIP Netflix
let zip = await JSZip.loadAsync(read('netflix-export-complet.zip'));
ok(!!zip.file('CONTENT_INTERACTION/ViewingActivity.csv'), 'ZIP Netflix : ViewingActivity.csv présent (lu tel quel dans le navigateur)');
// Amazon
for (const f of ['amazon-virgule.csv', 'amazon-pointvirgule.csv']) {
  r = P.readHistory(text(f), { fileName: f }); g = group(r);
  ok(r.platform === 'Prime Video' && r.skipped === 2 && g.find((w) => w.title === 'The Boys')?.episodes.length === 2 && g.find((w) => w.title === 'Oppenheimer')?.kind === 'film' && !g.some((w) => w.title === 'Fallout'),
    `${f} : colonnes reconnues, bande-annonce et lecture de 40 s ignorées`, g.map((w) => `${w.title}:${w.count}`).join(' '));
}
ok(P.readHistory(text('amazon-pointvirgule.csv')).viewings[0].date === '2024-02-10', 'Amazon « ; », BOM, fins de ligne Windows, dates françaises');
r = P.readHistory(text('amazon-colonnes-inconnues.csv'), { fileName: 'export.csv' });
ok(r.viewings.length >= 7 && r.viewings[0].title === 'The Boys' && r.viewings[0].date === '2024-02-10', 'colonnes sans nom utile : titre et date devinés par leur contenu', r.viewings[0]);
zip = await JSZip.loadAsync(read('amazon-donnees.zip'));
ok(Object.keys(zip.files).some((p) => /Digital\.PrimeVideo\.Viewinghistory\.csv$/.test(p)), 'ZIP Amazon : dossier Digital.PrimeVideo.Viewinghistory trouvé');
r = P.readHistory(await zip.file('Digital.PrimeVideo.Watchlist/Digital.PrimeVideo.Watchlist.csv').async('string'), { fileName: 'Digital.PrimeVideo.Watchlist.csv' });
ok(r.watchlist && r.viewings.length === 2, 'liste « à voir » Amazon reconnue (proposée pour « À voir »)');
// page Prime Video copiée
for (const f of ['prime-page-fr.txt', 'prime-page-en.txt']) {
  r = P.readHistory(text(f)); g = group(r);
  ok(r.format === 'prime' && g.find((w) => w.title === 'The Boys')?.episodes.some((e) => e.season === 4 && e.number === 3) && g.some((w) => w.title === 'Oppenheimer' && w.kind === 'film') && g.find((w) => w.title === 'Reacher')?.episodes[0]?.season === 2 && !g.some((w) => /Supprimer|Remove|Conditions|Terms|©|Accueil/.test(w.title)),
    `${f} : dates, séries, épisodes, films ; menus ignorés`, g.map((w) => w.title).join(' | '));
}
// Disney+
r = P.readHistory(JSON.parse(text('disney.json')), { fileName: 'disney.json' }); g = group(r);
ok(r.viewings.length === 5 && g.some((w) => w.title === 'Coco' && w.date === '2025-04-28'), 'Disney+ JSON : liste trouvée dans un JSON imbriqué', r.viewings[0]);
r = P.readHistory(text('disney.csv'), { fileName: 'disney.csv' });
ok(r.platform === 'Disney+' && r.viewings.length === 5, 'Disney+ CSV : colonnes « Content Title / Date Watched »');
const pdfLines = P.parseLooseLines('Historique de visionnage\nDate Titre\n02/05/2025  Andor\n28/04/2025 Coco\n');
ok(pdfLines.length === 2 && pdfLines[1].title === 'Coco' && pdfLines[1].date === '2025-04-28', 'texte de PDF : « date titre » sur chaque ligne', pdfLines);
// pièges
r = P.readHistory(text('pieges.csv')); g = group(r);
ok(g.find((w) => w.title === 'Breaking Bad').episodes.length === 1, 'lignes en double et majuscules différentes : 1 seul épisode');
ok(['Mission: Impossible - Fallout', 'Spider-Man: Into the Spider-Verse', 'Star Wars: The Last Jedi', 'Glass Onion: A Knives Out Mystery', 'Dune: Part Two'].every((t) => g.find((w) => w.title === t)?.kind === 'film'), 'films avec « : » gardés comme films');
ok(g.some((w) => w.title === 'Les "Intouchables"') && g.some((w) => w.title === 'Le Fabuleux Destin d\'Amélie Poulain') && g.some((w) => /Squid Game/.test(w.title) && w.kind === 'serie'), 'guillemets, accents, émojis');
ok(g.find((w) => w.title === 'Arcane: League of Legends')?.episodes.length === 1, '« Arcane: League of Legends: Season 1: … » → série « Arcane: League of Legends »');
// gros fichier
const t0 = Date.now(); r = P.readHistory(text('netflix-5000.csv')); g = group(r);
ok(r.viewings.length === 5000 && Date.now() - t0 < 2000, 'fichier de 5 000 lignes lu et regroupé rapidement', `${Date.now() - t0} ms, ${g.length} œuvres, ${g.reduce((t, w) => t + w.count, 0)} épisodes/films`);
// placement des épisodes par titre approximatif
const seasons = [{ number: 1, episodes: [{ number: 1, title: 'Pilot' }, { number: 2, title: "Cat's in the Bag..." }, { number: 3, title: "...And the Bag's in the River" }] }];
const as = P.assignEpisodes({ episodes: [{ season: 1, title: 'Cats in the bag', date: '2024-01-02' }, { season: 1, title: 'And the bags in the river', date: '2024-01-03' }], seasonsOnly: [] }, seasons);
ok(as.map((e) => `${e.episode}${e.guessed ? '?' : ''}`).join(',') === '2,3', 'épisodes reconnus par titre approximatif (ponctuation, apostrophes)', as);
console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
