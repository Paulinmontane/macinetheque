// V8 mission 4 (sans navigateur) : souvenir des récaps, stats « avec qui, où », dates de sortie, dates des soirées.
//   node tests/potes/unit.test.mjs
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
globalThis.location ||= { origin: 'http://x', pathname: '/', hash: '', hostname: 'localhost' };
globalThis.document ||= { addEventListener() {}, documentElement: { classList: { toggle() {}, add() {} }, style: {} }, hidden: false, createElement: () => ({ style: {}, classList: { add() {} } }), querySelector: () => null };
globalThis.supabase = { createClient: () => ({ auth: { onAuthStateChange() {} }, rpc: async () => ({ data: null }), from: () => ({}) }) };
const { memoryOf, companionStats } = await import('../../js/stats/core.js');
const server = await import('../../supabase/functions/send-notifications/handler.js');

let ok = 0; let ko = 0;
const check = (name, cond, extra = '') => { if (cond) { ok += 1; console.log(`✅ ${name}`); } else { ko += 1; console.log(`❌ ${name} ${extra}`); } };

console.log('— « Tu te souviens ? »');
const items = new Map([1, 2, 3, 4].map((id) => [id, { id, title: `Film ${id}`, type: id === 4 ? 'serie' : 'film', poster_url: `https://x/${id}.jpg` }]));
const note = (item_id, rating, watched_on, extra = {}) => ({ item_id, rating, watched_on, season: null, episode: null, ...extra });
const month = { kind: 'month', key: '2026-12' };
let m = memoryOf([note(1, 4, '2025-12-14'), note(2, 5, '2025-12-02'), note(3, 5, '2025-11-30')], items, month);
check('la mieux notée du même mois, un an avant', m.id === 2 && m.years === 1 && m.date === '2025-12-02' && m.poster === 'https://x/2.jpg', JSON.stringify(m));
check('à note égale : la plus récente du mois', memoryOf([note(1, 5, '2025-12-14'), note(2, 5, '2025-12-02')], items, month).id === 1);
check('rien l’an dernier : deux ans avant', memoryOf([note(1, 4, '2024-12-14')], items, month).years === 2);
check('l’an dernier passe avant une meilleure note plus ancienne', memoryOf([note(1, 3, '2025-12-14'), note(2, 5, '2024-12-14')], items, month).id === 1);
check('pas de souvenir : rien', memoryOf([], items, month) === null && memoryOf([note(1, 5, '2026-12-01')], items, month) === null && memoryOf([note(1, 5, '2020-12-01')], items, month) === null);
check('jamais une œuvre mal notée, une saison, une date inconnue ou une œuvre retirée', memoryOf([note(1, 2.5, '2025-12-14'), note(4, 5, '2025-12-14', { season: 1 }), note(2, 5, null), note(99, 5, '2025-12-14')], items, month) === null);
m = memoryOf([note(1, 4, '2025-03-14'), note(2, 5, '2024-12-02')], items, { kind: 'year', key: '2026' });
check('récap de l’année : l’année d’avant entière', m.id === 1 && m.years === 1);
check('jour, semaine, depuis toujours : jamais', memoryOf([note(1, 5, '2025-12-14')], items, { kind: 'all', key: '' }) === null);

console.log('— stats « avec qui, où »');
check('rien de rempli : rien', JSON.stringify(companionStats([note(1, 5, '2026-01-01')], items, '2026-12-20')) === '{"top":null,"cinema":null}');
let s = companionStats([
  note(1, 5, '2026-01-01', { seen_with: ['Léo', 'Inès'], seen_where: 'Cinéma' }), note(2, 4, '2026-02-01', { seen_with: ['léo'], seen_where: 'Netflix' }),
  note(3, 4, '2025-02-01', { seen_where: 'Cinéma' }), note(4, 4, '2026-02-01', { seen_where: 'Maison', season: 2, seen_with: ['Inès'] }),
], items, '2026-12-20');
check('« Vu le plus avec » : Léo, 2 films (majuscules ignorées)', s.top.name === 'Léo' && s.top.count === 2 && s.top.films, JSON.stringify(s));
check('« Au cinéma » : seulement cette année', s.cinema.count === 1 && s.cinema.films);
s = companionStats([note(4, 4, '2026-02-01', { seen_with: ['Léo'] })], items, '2026-12-20');
check('une série : « œuvre », pas « film »', s.top.films === false && s.cinema === null);

console.log('— sorties au cinéma en France');
const rd = (list, iso = 'FR') => ({ results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-01-01T00:00:00.000Z' }] }, { iso_3166_1: iso, release_dates: list }] });
const d = (type, day) => ({ type, release_date: `${day}T00:00:00.000Z` });
const day = server.frenchCinemaDay;
check('sortie nationale (3), pas l’avant-première (1) ni la vidéo (4)', day(rd([d(1, '2026-11-01'), d(4, '2026-10-01'), d(3, '2026-12-23')])) === '2026-12-23');
check('sinon la sortie limitée (2)', day(rd([d(2, '2026-12-16')])) === '2026-12-16');
check('jamais la date américaine', day(rd([d(3, '2026-12-23')], 'BE')) === null && day({}) === null && day(null) === null);
check('la même règle dans le site et dans la fonction d’envoi', (await (async () => { try { const t = await import('../../js/api/tmdb.js'); return [rd([d(1, '2026-11-01'), d(3, '2026-12-23')]), rd([d(2, '2026-12-16')]), {}].every((x) => t.frenchCinemaDay(x) === day(x)); } catch (e) { console.log(e.message); return false; } })()));
check('« depuis mars », « depuis mars 2025 », rien si ajouté ce mois-ci', server.sinceMonth('2026-03-02', '2026-12-23') === ' depuis mars' && server.sinceMonth('2025-03-02', '2026-12-23') === ' depuis mars 2025' && server.sinceMonth('2026-12-02', '2026-12-23') === '');

console.log('— textes du bandeau et des soirées');
try {
  const { cinemaText } = await import('../../js/cinema.js');
  check('« Sorti mercredi, dans ta liste depuis mars »', cinemaText('2026-12-16', '2026-03-02', '2026-12-20') === 'Sorti mercredi, dans ta liste depuis mars', cinemaText('2026-12-16', '2026-03-02', '2026-12-20'));
  check('aujourd’hui, hier, plus d’une semaine', cinemaText('2026-12-20', '2026-12-02', '2026-12-20') === 'Sorti aujourd’hui, dans ta liste' && /^Sorti hier/.test(cinemaText('2026-12-19', null, '2026-12-20')) && cinemaText('2026-12-01', '2025-03-02', '2026-12-20') === 'Sorti le 1er décembre, dans ta liste depuis mars 2025', cinemaText('2026-12-01', '2025-03-02', '2026-12-20'));
  const { nightTimes, whenText, names } = await import('../../js/potes.js');
  const at = (...a) => new Date(2026, 11, ...a); // déc. 2026 : le 23 est un mercredi
  const labels = (now) => nightTimes(now).map((t) => t.label).join(' | ');
  check('mercredi 15 h : ce soir, demain, samedi', labels(at(23, 15, 0)) === 'Ce soir 20 h 30 | Demain 20 h 30 | Samedi 20 h 30', labels(at(23, 15, 0)));
  check('20 h 10 : ce soir 21 h', labels(at(23, 20, 10)).startsWith('Ce soir 21 h |'), labels(at(23, 20, 10)));
  check('23 h 40 : plus de « ce soir »', labels(at(23, 23, 40)).startsWith('Demain 20 h 30'), labels(at(23, 23, 40)));
  check('samedi et vendredi : pas de doublon', labels(at(26, 15, 0)) === 'Ce soir 20 h 30 | Demain 20 h 30' && labels(at(25, 15, 0)) === 'Ce soir 20 h 30 | Demain 20 h 30');
  check('plus d’une semaine : avec la date', whenText(new Date(2027, 0, 9, 20, 30), at(23, 15, 0)) === 'Samedi 9 janvier 20 h 30', whenText(new Date(2027, 0, 9, 20, 30), at(23, 15, 0)));
  check('« Léo, Inès et Sami »', names(['Léo', 'Inès', 'Sami']) === 'Léo, Inès et Sami' && names(['Léo']) === 'Léo');
} catch (error) { check('modules du site chargés sans navigateur', false, error.stack); }
console.log(`\n${ok} réussis, ${ko} échoués`);
process.exit(ko ? 1 : 0);
