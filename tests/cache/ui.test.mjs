// Tests navigateur de la copie des données sur l'appareil (ouverture instantanée, après la V6) :
// js/localdata.js (IndexedDB) + js/store.js (loadFromDevice, syncAll par différence) + js/app.js (ouverture).
// Pile locale + comptes de test, sources de films coupées (rien d'utile ici).
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env node tests/cache/ui.test.mjs
//   ONLY=3 pour un seul groupe.
import { user, rest, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';

const run = Date.now().toString(36).slice(-5);
const want = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(k));
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, ...o } })).data[0];
const rate = async (u, it, rating, extra = {}) => (await rest(u, 'ratings', { method: 'POST', prefer: 'return=representation', body: { item_id: it.id, rating, watched_on: '2026-11-01', ...extra } })).data[0];

/** Un compte avec 30 films notés (titres « Copie Film n° … »). */
async function seed(tag) {
  const u = await user(`cache${tag}-${run}@test.local`);
  const films = [];
  for (let i = 1; i <= 30; i += 1) {
    const it = await item(u, { source_id: `Q77${tag.charCodeAt(0)}${String(i).padStart(4, '0')}`, title: `Copie Film n° ${i}` });
    films.push({ it, r: await rate(u, it, 1 + (i % 5), { comment: i === 1 ? 'premier commentaire' : null }) });
  }
  return { u, films };
}
/** La copie gardée par le navigateur pour ce compte (ou null). */
const copyOf = (p, uid) => p.evaluate((id) => new Promise((resolve) => {
  const req = indexedDB.open('macinetheque', 1);
  req.onupgradeneeded = () => { req.result.createObjectStore('copies'); };
  req.onsuccess = () => {
    const tx = req.result.transaction('copies', 'readonly');
    const get = tx.objectStore('copies').get(id);
    get.onsuccess = () => { const c = get.result; resolve(c ? { format: c.format, items: c.data.items.length, ratings: c.data.ratings.length, savedAt: c.savedAt } : null); req.result.close(); };
    get.onerror = () => resolve(null);
  };
  req.onerror = () => resolve(null);
}), uid);
const waitCopy = async (p, uid, test = (c) => !!c, ms = 12000) => {
  const t0 = Date.now();
  for (;;) { const c = await copyOf(p, uid); if (test(c) || Date.now() - t0 > ms) return c; await p.waitForTimeout(250); }
};
const titles = (p) => p.locator('#view .card__title').allInnerTexts();
/** Supabase ralenti de `ms` (lecture des données) : prouve que l'affichage n'attend pas le réseau. */
async function slowSupabase(p, ms) {
  const log = [];
  await p.route(/localhost:54321\/rest\/v1\//, async (route) => {
    const t = Date.now();
    log.push({ url: route.request().url(), method: route.request().method(), t });
    await new Promise((r) => setTimeout(r, ms));
    const res = await route.fetch().catch(() => null);
    if (!res) return route.abort().catch(() => {});
    log.at(-1).done = Date.now();
    await route.fulfill({ response: res }).catch(() => {});
  });
  return log;
}

const b = await browser();

// =================================================================== 1. ordinateur : copie, ouverture instantanée, différences
if (want(1)) {
  console.log('\n— 1. Ordinateur : copie gardée, ouverture instantanée, modifications sur un autre appareil');
  const { u, films } = await seed('a');
  const p = await open(b);
  p.on('crash', () => console.log('   (la page a planté)'));
  await cutOthers(p);
  await login(p, u);
  await p.waitForSelector('#view .card__title');
  const copy = await waitCopy(p, u.id, (c) => c?.ratings === 30);
  check('après la connexion, une copie des données est gardée sur l’appareil (30 notes, 30 œuvres)', copy?.ratings === 30 && copy?.items === 30 && copy?.format === 1, JSON.stringify(copy));

  // rechargement avec Supabase ralenti de 3 s : la collection doit être là tout de suite
  const log = await slowSupabase(p, 3000);
  const t0 = Date.now();
  await p.reload();
  await p.waitForSelector('#view .card__title', { timeout: 2500 }).catch(() => {});
  const shownAfter = Date.now() - t0;
  check('rechargement : la collection s’affiche sans attendre Supabase (ralenti de 3 s)', shownAfter < 2500 && (await titles(p)).length >= 12, `${shownAfter} ms`);
  check('rechargement : rien n’est demandé en double tant que la vérification n’est pas finie (aucune lecture complète des notes)', !log.some((r) => /\/ratings\?select=\*&order=id/.test(r.url) && !/updated_at/.test(r.url)), log.map((r) => r.url.replace(/^.*rest\/v1\//, '')).join(' | '));
  await p.waitForTimeout(3800);
  check('vérification terminée : plus aucune requête en attente, pas de texte « null/undefined »', !(await badText(p)).length);
  await p.unroute(/localhost:54321\/rest\/v1\//);

  // « autre appareil » : une note ajoutée, une modifiée, une supprimée, une œuvre à voir ajoutée
  const fresh = await item(u, { source_id: `Q77a9999`, title: 'Copie Nouveau Film' });
  await rate(u, fresh, 5);
  await rest(u, `ratings?id=eq.${films[1].r.id}`, { method: 'PATCH', body: { rating: 1, comment: 'changé ailleurs' } });
  await rest(u, `ratings?id=eq.${films[2].r.id}`, { method: 'DELETE' });
  await rest(u, `items?id=eq.${films[2].it.id}`, { method: 'DELETE' });
  const reqs = [];
  p.on('request', (r) => { if (/localhost:54321\/rest\/v1\//.test(r.url())) reqs.push(r.url().replace(/^.*rest\/v1\//, '')); });
  await p.reload();
  await p.waitForFunction(() => [...document.querySelectorAll('#view .card__title')].some((el) => el.textContent === 'Copie Nouveau Film'), null, { timeout: 8000 }).catch(() => {});
  const after = await titles(p);
  check('autre appareil : la note ajoutée apparaît après la vérification', after.includes('Copie Nouveau Film'), JSON.stringify(after.slice(0, 5)));
  check('autre appareil : l’œuvre supprimée disparaît', !after.includes('Copie Film n° 3'), JSON.stringify(after));
  check('seules les différences sont téléchargées (pas de relecture complète des notes ni des œuvres)', reqs.some((x) => /updated_at=gte/.test(x)) && !reqs.some((x) => /^ratings\?select=\*&order=id/.test(x)) && !reqs.some((x) => /^items\?select=\*&order=id/.test(x)), reqs.join(' | '));
  const mod = await p.evaluate(async (id) => { const s = await import('./js/store.js'); return s.state.ratings.find((r) => r.id === id); }, films[1].r.id);
  check('autre appareil : la note modifiée est à jour (1★, « changé ailleurs »)', mod?.rating === 1 && mod?.comment === 'changé ailleurs', JSON.stringify(mod));
  const same = await p.evaluate(async () => { const s = await import('./js/store.js'); const l = s.localVersion(); return l; });
  const server = (await rest(u, 'rpc/my_data_version', { method: 'POST', body: {} })).data;
  check('après la vérification, les données en mémoire sont exactement celles de la base (même empreinte)', ['items', 'ratings', 'watchlist'].every((t) => same[t][0] === server[t][0]) && same.ratings[2] === server.ratings[2], JSON.stringify({ same, server }));
  const copy2 = await waitCopy(p, u.id, (c) => c?.ratings === 30 && c?.items === 30);
  check('la copie de l’appareil est mise à jour (30 notes : +1 −1)', copy2?.ratings === 30 && copy2?.items === 30, JSON.stringify(copy2));

  // fiche d'une œuvre ouverte directement (lien, rechargement) : dessinée avec la copie, puis redessinée si la
  // note a changé ailleurs (avant la correction, la fiche gardait l'ancienne note jusqu'au changement de page)
  const fiche = films[4];
  await rest(u, `ratings?id=eq.${fiche.r.id}`, { method: 'PATCH', body: { rating: 2 } });
  await p.goto(`${SITE}#/oeuvre/wikidata/${fiche.it.source_id}`);
  await p.reload();
  let starsOn = -1;
  for (let i = 0; i < 40 && starsOn !== 2; i += 1) {
    await p.waitForTimeout(250);
    starsOn = await p.locator('.stars--input').first().locator('.star.is-on').count().catch(() => -1);
  }
  check('fiche ouverte directement : la note changée sur l’autre appareil s’affiche (2★)', starsOn === 2, `${starsOn} étoiles (avant : ${fiche.r.rating})`);
  await p.goto(`${SITE}#/`); await p.waitForTimeout(500);

  // retour sur l'onglet après un changement ailleurs (sans recharger)
  await rest(u, `ratings?id=eq.${films[3].r.id}`, { method: 'PATCH', body: { rating: 5, comment: 'retour onglet' } });
  await p.waitForTimeout(15500);
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  const ratingOf = (id) => p.evaluate(async (rid) => { const s = await import('./js/store.js'); return s.state.ratings.find((r) => r.id === rid); }, id);
  let back = null;
  for (let i = 0; i < 24 && back?.comment !== 'retour onglet'; i += 1) { await p.waitForTimeout(250); back = await ratingOf(films[3].r.id); }
  check('retour sur l’onglet (plus de 15 s après) : le changement fait sur l’autre appareil arrive tout seul', back?.comment === 'retour onglet', JSON.stringify(back));

  // pendant la vérification, une écriture attend la fin (jamais d'écriture d'après des données anciennes)
  const log2 = await slowSupabase(p, 1500);
  await p.reload();
  await p.waitForSelector('#view .card__title');
  await p.evaluate(async (id) => { const s = await import('./js/store.js'); const it = s.state.items.get(id); await s.saveRating(it, null, { comment: 'écrit pendant la vérification' }); }, films[4].it.id);
  const versionDone = log2.find((r) => /rpc\/my_data_version/.test(r.url))?.done || 0;
  const write = log2.find((r) => /\/ratings\?/.test(r.url) && ['POST', 'PATCH'].includes(r.method));
  check('une modification faite pendant la vérification part APRÈS elle', !!write && write.t >= versionDone, JSON.stringify({ write: write?.t, versionDone }));
  await p.unroute(/localhost:54321\/rest\/v1\//);

  // Supabase injoignable : on garde la copie, on le dit
  await p.route(/localhost:54321\/rest\/v1\//, (route) => route.abort());
  await p.reload();
  await p.waitForSelector('#view .card__title', { timeout: 5000 }).catch(() => {});
  // (la bibliothèque Supabase réessaie plusieurs fois avant d'abandonner : le message arrive après quelques secondes)
  await p.waitForSelector('.toast', { timeout: 25000 }).catch(() => {});
  const toast = await p.locator('.toast').allInnerTexts().catch(() => []);
  check('Supabase injoignable : la collection reste affichée depuis la copie, avec un message', (await titles(p)).length >= 12 && toast.some((t) => /dernière visite|impossible/.test(t)), JSON.stringify(toast));
  await p.unroute(/localhost:54321\/rest\/v1\//);

  p.errors.length = 0; // (les requêtes coupées exprès ci-dessus ont laissé des erreurs attendues)
  // copie abîmée ou d'un ancien format : ignorée, lecture en ligne normale
  await p.evaluate((id) => new Promise((resolve) => { const r = indexedDB.open('macinetheque', 1); r.onsuccess = () => { const tx = r.result.transaction('copies', 'readwrite'); tx.objectStore('copies').put({ format: 0, user: id, data: { items: 'abîmé' } }, id); tx.oncomplete = () => { r.result.close(); resolve(); }; }; }), u.id);
  await p.reload();
  await p.waitForSelector('#view .card__title', { timeout: 10000 });
  check('copie d’un ancien format : ignorée, la collection se charge en ligne', (await titles(p)).length >= 12 && !p.errors.length, p.errors.join('|'));

  check('aucune erreur JavaScript', !p.errors.length, p.errors.join('|'));
  await p.context().close();

  // déconnexion : la copie est effacée (nouvelle fenêtre, même compte)
  const q = await open(b);
  await cutOthers(q);
  await login(q, u);
  await q.waitForSelector('#view .card__title');
  await waitCopy(q, u.id, (c) => c?.format === 1);
  await q.evaluate(() => { location.hash = '#/compte'; }); // V7 : le compte est dans « Moi » → Réglages
  await q.waitForSelector('#reglages-compte');
  await q.locator('button', { hasText: /Se déconnecter/ }).first().click();
  await q.waitForSelector('#auth-email', { timeout: 10000 });
  await q.waitForTimeout(800);
  check('bouton « Se déconnecter » : la copie des données est effacée de l’appareil', (await copyOf(q, u.id)) === null);

  // un autre compte sur le même appareil ne voit jamais les données du premier
  const other = await seed('b');
  await login(q, other.u);
  await q.waitForSelector('#view .card__title');
  check('autre compte sur le même navigateur : seulement ses propres œuvres', (await titles(q)).every((t) => t.startsWith('Copie Film')) && !(await titles(q)).includes('Copie Nouveau Film'));
  check('aucune erreur JavaScript (déconnexion, autre compte)', !q.errors.length, q.errors.join('|'));
  await q.context().close();
}

// =================================================================== 2. iPhone, mode clair
if (want(2)) {
  console.log('\n— 2. iPhone (mode clair) : ouverture instantanée aussi sur téléphone');
  const { u } = await seed('c');
  const p = await open(b, { phone: true, light: true });
  await cutOthers(p);
  await login(p, u);
  await p.waitForSelector('#view .card__title');
  await waitCopy(p, u.id, (c) => c?.ratings === 30);
  const log = await slowSupabase(p, 3000);
  const t0 = Date.now();
  await p.reload();
  await p.waitForSelector('#view .card__title', { timeout: 2500 }).catch(() => {});
  check('iPhone : la collection s’affiche sans attendre Supabase (ralenti de 3 s)', Date.now() - t0 < 2500 && (await titles(p)).length >= 6, `${Date.now() - t0} ms`);
  await p.waitForTimeout(3500);
  check('iPhone : aucun débordement, pas de texte « null/undefined », aucune erreur', (await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1 && !(await badText(p)).length && !p.errors.length, p.errors.join('|'));
  void log;
  await p.context().close();
}

// =================================================================== 3. très gros compte (V8 mission 7)
if (want(3)) {
  console.log('\n— 3. Très gros compte : la base ne renvoie que 1 000 lignes à la fois, rien ne doit manquer');
  const u = await user(`cached-${run}@test.local`);
  const post = async (table, rows) => { for (let i = 0; i < rows.length; i += 500) { const r = await rest(u, table, { method: 'POST', body: rows.slice(i, i + 500) }); if (r.status >= 300) throw new Error(`${table} : ${JSON.stringify(r.data)}`); } };
  const show = await item(u, { source: 'tvmaze', source_id: `8${run.length}7001`, type: 'serie', title: 'Feuilleton sans fin' });
  await post('ratings', Array.from({ length: 1100 }, (_, i) => ({ item_id: show.id, season: 1 + Math.floor(i / 100), episode: 1 + (i % 100), rating: 3, watched_on: '2026-01-01' })));
  await post('dismissed_suggestions', Array.from({ length: 1050 }, (_, i) => ({ source: 'wikidata', source_id: `Q88${i}`, type: 'film', title: `Refus ${i}` })));
  const listId = crypto.randomUUID();
  await rest(u, 'lists', { method: 'POST', body: { id: listId, user_id: u.id, name: 'Énorme liste' } });
  await post('list_items', Array.from({ length: 1020 }, (_, i) => ({ list_id: listId, source: 'wikidata', source_id: `Q99${i}`, type: 'film', title: `Liste ${i}`, position: i + 1, poster_url: i > 2 ? `https://affiches.example/${i}.jpg` : null })));
  const p = await open(b, { phone: true });
  await cutOthers(p);
  await login(p, u);
  await p.waitForSelector('#view .card__title');
  const got = await p.evaluate(async ([id, list]) => {
    const { state, changeNumbering } = await import('./js/store.js');
    const { buildExport } = await import('./js/backup.js');
    const { fetchList, fetchLists } = await import('./js/lists.js');
    const out = { refus: state.dismissed.size, notes: state.ratings.length };
    out.liste = (await fetchList(list)).items.length;
    const [card] = await fetchLists();
    out.apercu = [card.count, card.covers.map((c) => c.match(/\d+/)[0]).join()];
    out.export = (await buildExport()).listes[0].items.length;
    const serie = state.items.get(id);
    const rows = state.ratings.map(({ season, episode, rating, comment, watched_on, runtime }) => ({ season, episode, rating, comment, watched_on, runtime }));
    await changeNumbering(serie, 'alt:1', [{ number: 1, episodes: [{ number: 1, runtime: 20 }] }], rows).catch((e) => { out.erreur = e.message; });
    out.apres = state.ratings.length;
    return out;
  }, [show.id, listId]);
  check('1 050 idées écartées : toutes connues (les plus récentes aussi)', got.refus === 1050, JSON.stringify(got));
  check('liste de 1 020 œuvres : complète à l’écran et dans l’export', got.liste === 1020 && got.export === 1020, JSON.stringify(got));
  check('page Mes listes : le bon nombre, et seulement les 4 premières affiches', JSON.stringify(got.apercu) === JSON.stringify([1020, '3,4,5,6']), JSON.stringify(got));
  check('série de 1 100 épisodes : changer de numérotation les garde tous à l’écran', got.notes === 1100 && got.apres === 1100, JSON.stringify(got));
  check('aucune erreur JavaScript (gros compte)', !p.errors.length, p.errors.join('|'));
  await p.context().close();
}

await b.close();
done();
