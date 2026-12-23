// V8 mission 4 (sans navigateur) : dates de sortie, dates des soirées.
//   node tests/potes/unit.test.mjs
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
globalThis.location ||= { origin: 'http://x', pathname: '/', hash: '', hostname: 'localhost' };
globalThis.document ||= { addEventListener() {}, documentElement: { classList: { toggle() {}, add() {} }, style: {} }, hidden: false, createElement: () => ({ style: {}, classList: { add() {} } }), querySelector: () => null };
globalThis.supabase = { createClient: () => ({ auth: { onAuthStateChange() {} }, rpc: async () => ({ data: null }), from: () => ({}) }) };
const server = await import('../../supabase/functions/send-notifications/handler.js');

let ok = 0; let ko = 0;
const check = (name, cond, extra = '') => { if (cond) { ok += 1; console.log(`✅ ${name}`); } else { ko += 1; console.log(`❌ ${name} ${extra}`); } };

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
