// Tests de l'import de sauvegarde (js/backup.js + js/identity.js) : calculs purs, sans réseau.
//   node tests/unit/backup-import.test.mjs
// Cas : base vide, base déjà remplie, même fichier réimporté, doublons dans le fichier, remakes,
// règle de fusion (la plus récente / la mienne / celle du fichier), numérotation différente, lignes invalides.
globalThis.location = { origin: 'http://localhost', pathname: '/', hash: '' };
globalThis.window = { supabase: { createClient: () => ({}) } };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { normalizeBackup, planBackup, mergeNote } = await import('../../js/backup.js');
const { sameWork, makeIndex } = await import('../../js/identity.js');

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };

// ---- reconnaître la même œuvre
const dune21 = { type: 'film', source: 'wikidata', source_id: 'Q100', title: 'Dune', year: 2021 };
const dune84 = { type: 'film', source: 'wikidata', source_id: 'Q200', title: 'Dune', year: 1984 };
check('remakes : Dune 1984 ≠ Dune 2021', !sameWork(dune21, dune84));
check('même source et même numéro = même œuvre', sameWork(dune21, { ...dune21, title: 'Dune (2021)' }));
check('iTunes + Wikidata, même titre et même année = même œuvre', sameWork(dune21, { type: 'film', source: 'itunes', source_id: '555', title: 'Dune', year: 2021 }));
check('iTunes + Wikidata, même titre, années différentes = deux œuvres', !sameWork(dune84, { type: 'film', source: 'itunes', source_id: '555', title: 'Dune', year: 2021 }));
check('film iTunes avec identifiant Wikidata connu = même œuvre (titre différent)', sameWork({ type: 'film', source: 'itunes', source_id: '9', title: 'Dune : Première partie', year: 2021, wikidata_id: 'Q100' }, dune21));
check('un film et une série de même titre ne se confondent pas', !sameWork(dune21, { ...dune21, type: 'serie', source: 'tvmaze', source_id: '3' }));
check('deux identifiants Wikidata différents = deux œuvres même avec titre et année égaux', !sameWork(dune21, { ...dune21, source_id: 'Q999' }));
check('l’index trouve l’œuvre sans parcourir tout', makeIndex([dune84, dune21]).find({ type: 'film', source: 'itunes', source_id: '1', title: 'DUNE', year: 2021 }) === dune21);

// ---- le fichier
const note = (item_id, extra = {}) => ({ id: Math.floor(Math.random() * 1e6), item_id, season: null, episode: null, rating: 4, comment: null, watched_on: '2026-03-01', runtime: 120, created_at: '2026-03-01T10:00:00Z', updated_at: '2026-03-01T10:00:00Z', ...extra });
const file = () => normalizeBackup({
  format: 'macinetheque', version: 4, exporte_le: '2026-12-01T00:00:00Z',
  oeuvres: [
    { id: 1, ...dune21, genres: ['Science-fiction'] },
    { id: 2, type: 'film', source: 'itunes', source_id: '777', title: 'Heat', year: 1995 },
    { id: 3, type: 'serie', source: 'tvmaze', source_id: '82', title: 'Dark', year: 2017, numbering: null },
  ],
  notes: [
    note(1, { rating: 5, comment: 'Chef-d’œuvre' }),
    note(2, { rating: 4 }),
    note(3, { season: 1, episode: 1, rating: 5 }), note(3, { season: 1, episode: 2, rating: null, watched_on: '2026-03-02' }),
  ],
  a_voir: [{ item_id: 2, added_at: '2026-01-01T00:00:00Z' }],
  listes: [{ name: 'Favoris', items: [] }], badges: [{ badge: 'premier-film', earned_at: '2026-03-01' }],
});
const empty = () => ({ items: new Map(), ratings: [], watchlist: new Map(), badges: new Map(), listNames: new Set() });

let p = planBackup(file(), empty());
check('base vide : 3 œuvres nouvelles', p.works.fresh === 3 && p.works.known === 0);
check('base vide : 4 notes nouvelles, aucune différente', p.notes.total === 4 && p.notes.fresh === 4 && p.notes.different === 0);
check('base vide : Heat est noté dans le fichier, donc PAS ajouté à « à voir »', p.watch.fresh === 0 && p.watch.known === 1);

// ---- base déjà remplie : Dune noté sur le site (via iTunes, mêmes titre et année) avec une autre note, Dark partiel
const local = () => {
  const items = new Map([
    [10, { id: 10, type: 'film', source: 'itunes', source_id: '321', title: 'Dune', year: 2021, wikidata_id: null }],
    [11, { id: 11, type: 'serie', source: 'tvmaze', source_id: '82', title: 'Dark', year: 2017, numbering: null }],
  ]);
  const ratings = [
    { id: 1, item_id: 10, season: null, episode: null, rating: 3, comment: null, watched_on: '2026-02-01', updated_at: '2026-02-01T10:00:00Z' },
    { id: 2, item_id: 11, season: 1, episode: 1, rating: 5, comment: null, watched_on: '2026-03-01', updated_at: '2026-03-01T10:00:00Z' },
  ];
  return { items, ratings, watchlist: new Map(), badges: new Map([['premier-film', '2026-03-01']]), listNames: new Set(['Favoris']) };
};
p = planBackup(file(), local());
check('base remplie : Dune reconnu malgré une autre source (pas de doublon)', p.works.known === 2 && p.works.fresh === 1);
check('base remplie : 1 note identique (Dark S1E1), 1 différente (Dune), 2 nouvelles', p.notes.known === 1 && p.notes.different === 1 && p.notes.fresh === 2);
check('règle « plus récente » : le fichier est plus récent que ma note → fichier', p.notes.replaced === 1 && p.conflicts[0].take === 'file');
check('la différence indique la note ET le commentaire manquant comblé', p.conflicts[0].changes.some((c) => c.field === 'rating' && c.mine === 3 && c.theirs === 5));
p = planBackup(file(), local(), { strategy: 'mine' });
check('règle « garder la mienne » : rien n’est remplacé', p.notes.replaced === 0 && p.notes.kept === 1);
p = planBackup(file(), local(), { strategy: 'file' });
check('règle « prendre le fichier » : la note est remplacée', p.notes.replaced === 1);
check('liste et badge déjà présents', p.lists.fresh === 0 && p.badges.fresh === 0);

// ---- ma note plus récente que le fichier : je la garde par défaut
const newer = local(); newer.ratings[0].updated_at = '2026-11-01T10:00:00Z';
p = planBackup(file(), newer);
check('ma note plus récente que le fichier → je garde la mienne', p.notes.different === 1 && p.notes.replaced === 0 && p.notes.kept === 1);

// ---- rien ne se perd : un champ vide est comblé, jamais effacé
const m = mergeNote({ rating: 4, comment: 'à moi', watched_on: null, updated_at: '2026-05-01' }, { rating: 4, comment: null, watched_on: '2026-04-01', updated_at: '2026-04-01' }, 'recent');
check('fusion : mon commentaire reste, la date manquante est comblée', m.merged.comment === 'à moi' && m.merged.watched_on === '2026-04-01' && m.conflicts.length === 0 && m.fills[0] === 'watched_on');
check('fusion : un commentaire absent du fichier n’efface pas le mien', mergeNote({ rating: 4, comment: 'garde', updated_at: '2026-01-01' }, { rating: 2, comment: null, updated_at: '2026-06-01' }, 'recent').merged.comment === 'garde');

// ---- réimporter deux fois le même fichier : après le premier import, tout est « déjà présent »
const after = { items: new Map(), ratings: [], watchlist: new Map(), badges: new Map([['premier-film', '2026-03-01']]), listNames: new Set(['Favoris']) };
const f1 = file();
let nextId = 100;
for (const o of f1.oeuvres) after.items.set(nextId, { ...o, id: nextId++ });
const idOf = (o) => [...after.items.values()].find((x) => x.source === o.source && x.source_id === o.source_id).id;
for (const n of f1.notes) after.ratings.push({ ...n, id: nextId++, item_id: idOf(f1.oeuvres.find((o) => o.id === n.item_id)) });
const again = planBackup(file(), after);
check('même fichier réimporté : plus rien de nouveau ni de différent', again.works.fresh === 0 && again.notes.fresh === 0 && again.notes.different === 0 && again.notes.known === 4);
check('… et le plan ne contient aucune écriture', again.plan.every((w) => w.rows.length === 0));

// ---- doublons dans le fichier
const dirty = normalizeBackup({
  format: 'macinetheque', version: 4,
  oeuvres: [{ id: 1, ...dune21 }, { id: 2, type: 'film', source: 'itunes', source_id: '321', title: 'Dune', year: 2021 }, { id: 3, ...dune21 }, { id: 4, ...dune84 }],
  notes: [note(1, { rating: 4, updated_at: '2026-01-01T00:00:00Z' }), note(2, { rating: 5, comment: 'revu', updated_at: '2026-06-01T00:00:00Z' }), note(3, { rating: 2, updated_at: '2026-02-01T00:00:00Z' }), note(4, { rating: 3 }),
    note(1, { rating: 9 }), note(1, { rating: 3, season: 2, episode: null, watched_on: 'pas une date' }), note(1, { rating: 3, season: null, episode: 4 })],
  a_voir: [{ item_id: 1 }, { item_id: 2 }, { item_id: 3 }],
  listes: [{ name: 'L', items: [{ source: 'a', source_id: '1' }] }, { name: 'L', items: [{ source: 'a', source_id: '2' }] }],
});
check('doublons du fichier : 4 œuvres → 2 (Dune 2021 une fois, Dune 1984 à part)', dirty.oeuvres.length === 2 && dirty.dupes.works === 2);
check('doublons : 3 notes de la même œuvre → 1 seule (la plus récente, commentaire gardé)', dirty.notes.filter((n) => n.item_id === 1 && n.season === null && n.episode === null).length === 1
  && dirty.notes.find((n) => n.item_id === 1 && n.season === null && n.episode === null).rating === 5);
check('doublons : « à voir » compté une fois, listes de même nom fusionnées', dirty.a_voir.length === 1 && dirty.listes.length === 1 && dirty.listes[0].items.length === 2);
check('lignes invalides écartées (note 9, épisode sans saison) ; date invalide corrigée', dirty.dupes.invalid === 2 && dirty.notes.some((n) => n.season === 2 && n.watched_on === null));

// ---- numérotation différente : on ne mélange pas les numéros d'épisodes
const other = local(); other.items.get(11).numbering = 'alt:17';
p = planBackup(file(), other);
check('série numérotée autrement : ses notes d’épisodes sont mises de côté, pas mélangées', p.notes.skippedNumbering === 2);

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
