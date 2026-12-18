// V7 mission 4 (sans navigateur ni réseau) : « Ce soir » (humeurs détectées, filtres, refus, entre potes),
// badges à niveaux (16), alertes de plateforme (nouvelles arrivées).   node tests/unit/mission4.test.mjs
globalThis.location = { origin: 'http://localhost', pathname: '/', hash: '' };
globalThis.window = { supabase: { createClient: () => ({}) } };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const T = await import('../../js/reco/tonight.js');
const B = await import('../../js/badges.js');
const { newArrivals, alertText } = await import('../../js/alerts.js');

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };

// ---------------------------------------------------------------- « Ce soir » : humeurs détectées
const day = (offset) => new Date(Date.parse('2026-12-17T12:00:00') - offset * 86400000).toISOString().slice(0, 10);
const items = new Map();
const ratings = [];
const film = (id, o, rating, ago) => { items.set(id, { id, source: 'wikidata', source_id: `Q${id}`, type: 'film', title: `Film ${id}`, genres: ['Drame'], year: 2010, runtime: 110, ...o }); ratings.push({ item_id: id, season: null, episode: null, rating, watched_on: day(ago) }); };
film(1, { genres: ['Thriller'] }, 4, 2); film(2, { genres: ['Horreur'] }, 3.5, 5); film(3, { genres: ['Thriller', 'Policier'] }, 4, 9);
film(4, { genres: ['Comédie'], title: 'Whiplash' }, 5, 1);
const thursdayLate = new Date('2026-12-17T22:30:00'); // jeudi, 22 h 30
const moods = T.detectMoods({ items, ratings, now: thursdayLate });
check('tard un soir de semaine → « Court ce soir » en premier', moods[0]?.key === 'court', moods.map((m) => m.key));
check('3 thrillers ou films d’horreur en 3 semaines → « Frissons » avec le nombre', moods.some((m) => m.key === 'frissons' && /3 thrillers/.test(m.reason)), moods.map((m) => m.reason));
check('dernier 5 sur 5 → « Comme Whiplash »', moods.some((m) => m.key === 'comme' && m.label === 'Comme Whiplash'));
check('au moins 3 humeurs proposées, toutes avec une raison', moods.length >= 3 && moods.every((m) => m.reason && m.label));
const severe = new Map(items); const harsh = [
  { item_id: 1, season: null, episode: null, rating: 1.5, watched_on: day(1) }, { item_id: 2, season: null, episode: null, rating: 2, watched_on: day(2) }, { item_id: 3, season: null, episode: null, rating: 2.5, watched_on: day(3) }];
const m2 = T.detectMoods({ items: severe, ratings: harsh, now: new Date('2026-12-19T15:00:00') });
check('3 dernières notes sévères → « Léger » (raison : notes sévères)', m2.some((m) => m.key === 'leger' && /sévères/.test(m.reason)), m2.map((m) => m.reason));
check('samedi après 17 h → « Grande soirée »', T.detectMoods({ items, ratings, now: new Date('2026-12-19T20:00:00') }).some((m) => m.key === 'long'));
check('aucun historique → 3 humeurs simples quand même', T.detectMoods({ items: new Map(), ratings: [], now: new Date('2026-12-16T15:00:00') }).length >= 3);

// ---------------------------------------------------------------- « Ce soir » : propositions
const w = (i, o = {}) => ({ candidate: { source: 'wikidata', source_id: `W${i}`, type: 'film', title: `Idée ${i}`, genres: ['Drame'], year: 2015, runtime: 100, ...o }, rank: i, fromList: false, reason: '' });
const pool = [w(0, { genres: ['Comédie'], runtime: 95 }), w(1, { genres: ['Thriller'], runtime: 140 }), w(2, { type: 'serie', genres: ['Thriller'], runtime: 45 }), w(3, { genres: ['Drame'], year: 1957, runtime: 96 }), w(4, { genres: ['Horreur'], runtime: 0 })];
const keys = (r) => r.list.map((p) => p.candidate.source_id);
check('sans filtre : tout, dans l’ordre de mes goûts', keys(T.tonightPicks(pool)).join() === 'W0,W1,W2,W3,W4');
check('« Films » : pas de série', !keys(T.tonightPicks(pool, { filters: { kind: 'film' } })).includes('W2'));
check('« Moins de 100 min » : films courts + séries (un épisode), durée inconnue écartée', keys(T.tonightPicks(pool, { filters: { short: true } })).join() === 'W0,W2,W3');
check('Durée max 2 h : W1 (2 h 20) écarté', !keys(T.tonightPicks(pool, { filters: { maxMinutes: 120 } })).includes('W1'));
check('Années « avant 1980 » : seulement W3', keys(T.tonightPicks(pool, { filters: { years: 'avant-1980' } })).join() === 'W3');
check('Genres (plusieurs) : Thriller + Horreur', keys(T.tonightPicks(pool, { filters: { genres: ['Thriller', 'Horreur'] } })).join() === 'W1,W2,W4');
const frissons = { key: 'frissons', label: 'Frissons', test: T.MOOD_DEFS.frissons.test };
check('humeur « Frissons » appliquée : seulement thrillers et horreur', keys(T.tonightPicks(pool, { mood: frissons })).every((k) => ['W1', 'W2', 'W4'].includes(k)));
const providers = new Map([['wikidata:W0', [8]], ['wikidata:W1', [119]], ['wikidata:W2', [8, 337]]]);
const plat = T.tonightPicks(pool, { filters: { platforms: [8] }, providers });
check('plateforme Netflix (8) : W0, W2 ; les œuvres pas encore vérifiées sont « en attente »', keys(plat).join() === 'W0,W2' && plat.waiting === 2, [keys(plat), plat.waiting]);
const refusals = T.refusalWeights([{ key: 'wikidata:W0', genres: ['Comédie'], at: Date.now() - 86400000 }, { key: 'wikidata:W9', genres: ['Thriller'], at: Date.now() - 20 * 86400000 }]);
const afterNo = T.tonightPicks(pool, { refusals });
check('« Pas ce soir » : W0 disparaît (2 semaines)', !keys(afterNo).includes('W0'));
const scoreOf = (r, k) => r.list.find((p) => p.candidate.source_id === k).score;
check('… et ses genres (Thriller refusé il y a 20 jours) comptent moins : W1 perd 0,15', Math.abs(scoreOf(T.tonightPicks(pool), 'W1') - scoreOf(afterNo, 'W1') - 0.15) < 1e-9);
check('un vieux refus (> 30 jours) ne compte plus', T.refusalWeights([{ key: 'k', genres: ['Drame'], at: Date.now() - 40 * 86400000 }]).genres.size === 0);
const listed = [...Array.from({ length: 9 }, (_, i) => w(i)), { ...w(1), candidate: { ...w(1).candidate, source_id: 'L1' }, fromList: true }];
check('ma liste « À voir » passe un peu devant (même rang : devant)', keys(T.tonightPicks(listed))[0] === 'L1', keys(T.tonightPicks(listed)));
const group = { matches: new Map([['wikidata:W0', 20], ['wikidata:W3', 95]]), seen: new Set(['wikidata:W1']), seenKnown: true };
const potes = T.tonightPicks(pool, { group });
check('entre potes : déjà vu par un ami → écarté ; meilleur accord → devant', !keys(potes).includes('W1') && keys(potes)[0] === 'W3', keys(potes));
check('raison entre potes : « Personne parmi toi et Léa et Tom… Goûts croisés … 95 % »',
  /Personne parmi toi et Léa et Tom ne l’a vu\. Goûts croisés avec Léa et Tom : 95 %/.test(T.whyText(potes.list[0], { group, names: ['Léa', 'Tom'] })), T.whyText(potes.list[0], { group, names: ['Léa', 'Tom'] }));
check('raison seul : « Dans ta liste « À voir ». Pour « Frissons ». »', T.whyText({ fromList: true }, { mood: frissons }) === 'Dans ta liste « À voir ». Pour « Frissons ».');
check('Surprends-moi : une des 15 meilleures', ['W0', 'W1', 'W2', 'W3', 'W4'].includes(T.surprise(T.tonightPicks(pool).list, 0.99).candidate.source_id));
check('durée : « 1 h 52 », « 45 min par épisode »', T.durationText({ type: 'film', runtime: 112 }) === '1 h 52' && T.durationText({ type: 'serie', runtime: 45 }) === '45 min par épisode');

// ---------------------------------------------------------------- badges : 16, à niveaux
check('16 badges, identifiants valides pour la base (a-z, 0-9, tirets)', B.BADGES.length === 16 && B.BADGES.every((b) => /^[a-z0-9-]{2,38}$/.test(b.id)));
const bItems = new Map(); const bRatings = [];
for (let i = 0; i < 55; i += 1) {
  bItems.set(i, { id: i, type: 'film', title: `F${i}`, genres: [`G${i % 9}`, ...(i % 11 === 0 ? ['Documentaire'] : [])], countries: [`P${i % 16}`], year: i < 6 ? 1970 : 2005, runtime: 120 });
  bRatings.push({ item_id: i, season: null, episode: null, rating: i % 5 === 0 ? 1.5 : i % 3 === 0 ? 5 : 3.5, watched_on: `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, comment: i < 12 ? 'Super' : null });
}
const all = B.computeBadges(bItems, bRatings, { friends: 4, sharedLists: null, goals: [], today: '2026-12-18' });
const get = (id) => all.find((b) => b.id === id);
check('Collectionneur : 55 films → niveau I et II (10, 50), date du 50e film', get('collectionneur').level === 2 && get('collectionneur').dates[1] === '2026-02-22', [get('collectionneur').level, get('collectionneur').dates]);
check('Marathonien : 110 h → niveaux I (24 h) et II (100 h)', get('marathonien').level === 2 && get('marathonien').value === 110);
check('Exigeant : 11 notes de 2 ou moins → niveau I', get('exigeant').level === 1 && get('exigeant').value === 11);
check('Critique : 12 commentaires → niveau I (10)', get('critique').level === 1);
check('Éclectique : 10 genres différents (9 + Documentaire) → II (8)', get('eclectique').value === 10 && get('eclectique').level === 2, [get('eclectique').value]);
check('Globe-trotter : 16 pays → II (15)', get('globe-trotter').level === 2);
check('Classiques : 6 films d’avant 1980 → I (5)', get('classiques').level === 1);
check('Documentaires : 5 → I', get('documentaires').value === 5 && get('documentaires').level === 1);
check('Sociable : 4 amis → II ; Conseiller inconnu → rien', get('sociable').level === 2 && get('conseiller').level === 0);
check('Régulier : 28 jours d’affilée en janvier → I (7)', get('regulier').level === 1 && get('regulier').value >= 28, [get('regulier').value]);
const keysEarned = B.earnedLevels(all).map((b) => b.key);
check('niveaux enregistrés « collectionneur-1 », « collectionneur-2 »', keysEarned.includes('collectionneur-1') && keysEarned.includes('collectionneur-2') && !keysEarned.includes('collectionneur-3'));
check('badgeFromKey : « Collectionneur II » ; ancien badge « film-10 » → ignoré', B.badgeFromKey('collectionneur-2').name === 'Collectionneur II' && B.badgeFromKey('film-10') === null && B.badgeFromKey('premiere-note-1').name === 'Première note');
check('badges de l’année 2026 pour le récap', B.badgesOfYear(bItems, bRatings, 2026).length > 5);
const goal = { id: 'g', kind: 'films', period: 'month', target: 20, created_at: '2026-01-01' };
check('Mois tenu : objectif mensuel de 20 films atteint en janvier (28) puis manqué → niveau I', B.computeBadges(bItems, bRatings, { goals: [goal], today: '2026-12-18' }).find((b) => b.id === 'mois-tenu').level === 1);

// ---------------------------------------------------------------- alertes de plateforme
const work = { source: 'wikidata', source_id: 'Q1', title: 'Dune : deuxième partie' };
const first = newArrivals(null, [{ key: 'wikidata:Q1', item: work, providers: [{ id: 8, name: 'Netflix' }] }]);
check('tout premier passage : on apprend, aucune alerte', first.arrivals.length === 0 && first.seen['wikidata:Q1'][0] === 8);
const next = newArrivals({ 'wikidata:Q1': [] }, [{ key: 'wikidata:Q1', item: work, providers: [{ id: 8, name: 'Netflix' }] }]);
check('le lendemain : arrivée sur Netflix → une alerte', next.arrivals.length === 1 && next.arrivals[0].provider.name === 'Netflix');
check('œuvre ajoutée à « À voir » depuis : apprise d’abord, pas d’alerte', newArrivals({}, [{ key: 'wikidata:Q1', item: work, providers: [{ id: 8, name: 'Netflix' }] }]).arrivals.length === 0);
check('texte : « Vient d’arriver sur Netflix. Il est dans ta liste « À voir ». »', alertText(next.arrivals[0]).body === 'Vient d’arriver sur Netflix. Il est dans ta liste « À voir ».');

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
