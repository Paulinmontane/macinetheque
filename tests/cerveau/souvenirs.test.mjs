// V8 mission 4 (sans navigateur) : souvenir des récaps et stats « avec qui, où ».
//   node tests/cerveau/souvenirs.test.mjs
import { memoryOf, companionStats } from '../../js/cerveau/stats.js';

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

console.log(`\n${ok} réussis, ${ko} échoués`);
process.exit(ko ? 1 : 0);
