// ============================================================================
//  Faux Wikidata pour les tests des idées bonus (V6) : AUCUN appel au vrai Wikidata.
//  Répond, dans le navigateur de test (Playwright), aux requêtes SPARQL du site :
//    fiches de films (getFilmsFacts), filmographies (getFilmography), suites et sagas (sagasOf),
//    prochains films de personnes (upcomingByPeople), films d'un pays / d'une décennie (filmsByFacet).
//  Toute autre requête reçoit une réponse vide. `counts` compte les requêtes par sorte.
// ============================================================================
const Q = (n) => `Q${8800000 + n}`;
export const PEOPLE = { villeneuve: { id: Q(1), name: 'Denis Villeneuve' }, bong: { id: Q(2), name: 'Bong Test' }, lea: { id: Q(3), name: 'Léa Test' } };
const film = (n, title, year, genre, country = 'États-Unis', extra = {}) => ({ qid: Q(n), title, year, genre, country, ...extra });

/** Les films du monde de test (les miens : 101-109 ; les autres : 200+). */
export const FILMS = [
  film(101, 'Dune Test', 2021, 'film de science-fiction', 'États-Unis', { directors: ['villeneuve'], actors: ['lea'], next: 201, saga: 'Dune Saga Test' }),
  film(102, 'Arrival Test', 2016, 'film de science-fiction', 'États-Unis', { directors: ['villeneuve'], actors: ['lea'] }),
  film(103, 'Sicario Test', 2015, 'thriller', 'États-Unis', { directors: ['villeneuve'] }),
  film(104, 'Parasite Test', 2019, 'film dramatique', 'Corée du Sud', { directors: ['bong'] }),
  film(105, 'Memories Test', 2003, 'film policier', 'Corée du Sud', { directors: ['bong'] }),
  film(106, 'Parrain Test', 1972, 'film dramatique', 'États-Unis', { next: 203 }),
  film(107, 'Taxi Test', 1976, 'film dramatique', 'États-Unis'),
  film(108, 'Navet Test', 2012, 'film comique', 'France'),
  film(109, 'Navet Deux Test', 2013, 'film comique', 'France'),
  // suites et sagas
  film(201, 'Dune Deux Test', 2024, 'film de science-fiction', 'États-Unis', { directors: ['villeneuve'], saga: 'Dune Saga Test' }),
  film(202, 'Dune Messie Test', 2026, 'film de science-fiction', 'États-Unis', { saga: 'Dune Saga Test' }),
  film(203, 'Parrain Deux Test', 1974, 'film dramatique', 'États-Unis'),
  // filmographies
  film(301, 'Prisoners Test', 2013, 'thriller', 'États-Unis', { directors: ['villeneuve'] }),
  film(302, 'Incendies Test', 2010, 'film dramatique', 'Canada', { directors: ['villeneuve'] }),
  film(303, 'Polytechnique Test', 2009, 'film dramatique', 'Canada', { directors: ['villeneuve'] }),
  film(304, 'Rama Test', 2028, 'film de science-fiction', 'États-Unis', { directors: ['villeneuve'], date: '2028-01-01' }), // pas encore sorti (année seule)
  film(311, 'Mother Test', 2009, 'film dramatique', 'Corée du Sud', { directors: ['bong'] }),
  film(321, 'Lady Bird Test', 2017, 'film comique', 'États-Unis', { actors: ['lea'] }),
  film(331, 'Mickey Test', 2027, 'film de science-fiction', 'Corée du Sud', { directors: ['bong'], date: '2027-03-15' }),
];
const byQid = new Map(FILMS.map((f) => [f.qid, f]));
export const QIDS = Object.fromEntries(FILMS.map((f) => [f.title, f.qid]));

const CORS = { 'access-control-allow-origin': '*' };
const uri = (qid) => `http://www.wikidata.org/entity/${qid}`;
const lit = (value) => ({ type: 'literal', value: String(value) });
const res = (qid) => ({ type: 'uri', value: uri(qid) });
const answer = (route, rows) => route.fulfill({ status: 200, headers: CORS, contentType: 'application/sparql-results+json', body: JSON.stringify({ head: { vars: [] }, results: { bindings: rows } }) });
const valuesOf = (query, variable) => {
  const m = query.match(new RegExp(`VALUES \\?${variable} \\{([^}]*)\\}`));
  return m ? [...m[1].matchAll(/wd:(Q\d+)/g)].map((x) => x[1]) : [];
};
const personOf = (key) => PEOPLE[key];

export async function installFakeWikidata(page, { counts = {}, mode = 'ok' } = {}) {
  await page.route(/^https:\/\/query\.wikidata\.org\//, async (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams.get('query') || (route.request().postData() || '');
    const count = (kind) => { counts[kind] = (counts[kind] || 0) + 1; counts.total = (counts.total || 0) + 1; };
    if (mode === 'panne') { count('panne'); return route.fulfill({ status: 500, headers: CORS, body: 'panne' }); }
    // ---- suites (P156 / P155)
    if (/VALUES \(\?prop \?rel\)/.test(query)) {
      count('suites');
      const rows = [];
      for (const src of valuesOf(query, 'src')) {
        const f = byQid.get(src);
        if (f?.next) rows.push({ src: res(src), film: res(Q(f.next)), rel: lit('suite') });
      }
      return answer(route, rows);
    }
    // ---- sagas (P179)
    if (/wdt:P179 \?saga/.test(query)) {
      count('sagas');
      const rows = [];
      for (const src of valuesOf(query, 'src')) {
        const f = byQid.get(src);
        if (!f?.saga) continue;
        for (const other of FILMS) if (other.saga === f.saga && other.qid !== src) rows.push({ src: res(src), film: res(other.qid), saga: res('Q8800900'), sagaLabel: lit(f.saga) });
      }
      return answer(route, rows);
    }
    // ---- prochains films de personnes
    if (/VALUES \?prop \{ wdt:P57 wdt:P161 \}/.test(query)) {
      count('avenir');
      const people = valuesOf(query, 'p');
      const rows = [];
      for (const f of FILMS.filter((x) => x.date)) {
        for (const [role, prop] of [['directors', 'P57'], ['actors', 'P161']]) {
          for (const key of f[role] || []) if (people.includes(personOf(key).id)) rows.push({ film: res(f.qid), p: res(personOf(key).id), prop: { type: 'uri', value: `http://www.wikidata.org/prop/direct/${prop}` }, date: lit(`${f.date}T00:00:00Z`) });
        }
      }
      return answer(route, rows);
    }
    // ---- filmographie d'une personne (deux requêtes : P161 acteur, P57 réalisateur)
    let m = query.match(/\?work wdt:(P161|P57) wd:(Q\d+)/);
    if (m) {
      count('filmographie');
      const role = m[1] === 'P57' ? 'directors' : 'actors';
      const key = Object.keys(PEOPLE).find((k) => PEOPLE[k].id === m[2]);
      return answer(route, FILMS.filter((f) => (f[role] || []).includes(key)).map((f) => ({ work: res(f.qid), workLabel: lit(f.title), d: lit(`${f.date || `${f.year}-06-01`}T00:00:00Z`) })));
    }
    // ---- fiches de films (getFilmsFacts) : deux requêtes (valeurs simples, puis genres / pays / réalisateurs)
    if (/SELECT \?film \?filmLabel \(MIN\(\?date\)/.test(query)) {
      count('fiches');
      return answer(route, valuesOf(query, 'film').map((q) => byQid.get(q)).filter(Boolean).map((f) => ({ film: res(f.qid), filmLabel: lit(f.title), d: lit(`${f.year}-06-01T00:00:00Z`), links: lit(40), duration: lit(120) })));
    }
    if (/VALUES \(\?prop \?p\)/.test(query)) {
      count('fiches');
      const rows = [];
      for (const f of valuesOf(query, 'film').map((q) => byQid.get(q)).filter(Boolean)) {
        rows.push({ film: res(f.qid), p: lit('g'), v: res('Q1'), vLabel: lit(f.genre) });
        rows.push({ film: res(f.qid), p: lit('c'), v: res('Q2'), vLabel: lit(f.country) });
        for (const key of f.directors || []) rows.push({ film: res(f.qid), p: lit('d'), v: res(personOf(key).id), vLabel: lit(personOf(key).name) });
      }
      return answer(route, rows);
    }
    // ---- fiche d'un film (ouverture de la fiche, « À voir » depuis Prochainement)
    if (/SELECT \?itemLabel \?itemDescription/.test(query)) {
      count('fiche');
      const f = byQid.get(valuesOf(query, 'item')[0]);
      return answer(route, f ? [{ itemLabel: lit(f.title), d: lit(`${f.date || `${f.year}-06-01`}T00:00:00Z`), countries: lit(f.country), genres: lit(f.genre), duration: lit(120) }] : []);
    }
    count('autre');
    return answer(route, []); // toute autre requête : rien (Prochainement, suggestions…)
  });
}
