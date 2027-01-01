// Relecture de décembre 2026, « notes et avis » : rien ne se perd entre deux appareils, deux onglets ou hors ligne.
// Contre la pile Supabase LOCALE de test, dans un vrai navigateur.
//   KEYS_FILE=<dossier de la pile>/keys.env node tests/revue/donnees.test.mjs   (ONLY=1,2… pour une partie, ENGINE=webkit DEVICE="iPhone 17 Pro" SCHEME=light)
import { account, addItem, addNote, notes, toWatch, rest, pw, device, tab, second, login, go, inStore, save, shown, waiting, bar, onWrite, reply, same, check, done, parts, casaItem, CASA, NETFLIX, tvmaze } from './donnees.lib.mjs';

const brief = (rows) => rows.map((r) => [r.season, r.episode, r.rating, r.comment]);
const ONLINE_LATER = 2500;

await parts([
  ['1', 'Appareil pas à jour : « Retirer » n’efface pas les notes données ailleurs', async (b) => {
    const u = await account('a'); const film = await addItem(u, { source_id: 'Q700001', title: 'Film Deux Appareils' }); const serie = await addItem(u, casaItem()); const seul = await addItem(u, { source_id: 'Q700003', title: 'Film Seul' });
    for (const it of [film, serie, seul]) await toWatch(u, it);
    const ctx = await device(b); const p = await tab(ctx); await login(p, u); await go(p, '#/a-voir');
    await addNote(u, film, 5, { comment: 'vu sur le téléphone' }); await rest(u, `watchlist?item_id=eq.${film.id}`, { method: 'DELETE' });
    await addNote(u, serie, 4, { season: 1, episode: 1, comment: 'super début' });
    for (const t of ['Film Deux Appareils', 'Casa Test', 'Film Seul']) { await p.locator('.card', { hasText: t }).getByRole('button', { name: 'Retirer' }).first().click(); await p.waitForTimeout(600); }
    same('le film garde sa note et son avis', brief(await notes(u, film.id)), [[null, null, 5, 'vu sur le téléphone']]);
    same('la série garde son épisode noté', brief(await notes(u, serie.id)), [[1, 1, 4, 'super début']]);
    same('la note donnée ailleurs apparaît ici aussi', (await shown(p, film.id))?.rating, 5);
    same('une œuvre qui ne sert plus à rien est bien retirée', (await rest(u, `items?select=id&id=eq.${seul.id}`)).data, []);
    same('plus rien dans « À voir »', (await rest(u, 'watchlist?select=item_id')).data, []);
    await ctx.close();
  }],
  ['2', 'Seul ce qui change est envoyé : l’avis et la date écrits ailleurs restent', async (b) => {
    const u = await account('b'); const f = await addItem(u, { source_id: 'Q700010', title: 'Film Avis' }); await addNote(u, f, 3); const neuf = await addItem(u, { source_id: 'Q700011', title: 'Film Neuf' }); await toWatch(u, neuf); const efface = await addItem(u, { source_id: 'Q700012', title: 'Film Effacé' }); await addNote(u, efface, 2, { comment: 'avant' });
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await rest(u, `ratings?item_id=eq.${f.id}`, { method: 'PATCH', body: { comment: 'Long avis du téléphone', watched_on: '2026-12-20' } });
    await addNote(u, neuf, null, { comment: 'déjà commenté ailleurs', watched_on: '2026-11-11' });
    await rest(u, `ratings?item_id=eq.${efface.id}`, { method: 'DELETE' });
    await save(p, f.id, {}, { rating: 4 }); await save(p, neuf.id, {}, { rating: 5 }); await save(p, efface.id, {}, { rating: 4.5 });
    const row = (await notes(u, f.id))[0]; same('note changée ici, avis et date du téléphone gardés', [row.rating, row.comment, row.watched_on], [4, 'Long avis du téléphone', '2026-12-20']);
    const other = (await notes(u, neuf.id))[0]; same('première note ici, déjà commentée ailleurs : tout est réuni', [other.rating, other.comment, other.watched_on], [5, 'déjà commenté ailleurs', '2026-11-11']);
    same('note effacée ailleurs puis retouchée ici : remise entière', brief(await notes(u, efface.id)), [[null, null, 4.5, 'avant']]);
    same('« vu » sans rien d’autre ne change pas une note', [await save(p, f.id, {}, {}), (await notes(u, f.id))[0].comment], [{ offline: false, rating: 4 }, 'Long avis du téléphone']);
    const futur = await inStore(p, '(st, a) => st.saveRating(st.state.items.get(a), {}, { watched_on: "2099-01-01" }).then(() => "acceptée", (e) => e.message)', f.id);
    check(/futur/.test(futur), 'une date dans le futur est toujours refusée');
    await ctx.close();
  }],
  ['3', 'Synchronisation : un changement venu d’ailleurs n’est jamais caché par le mien', async (b) => {
    const u = await account('c'); const x = await addItem(u, { source_id: 'Q9101', title: 'Film X' }); const y = await addItem(u, { source_id: 'Q9102', title: 'Film Y' }); await addNote(u, x, 2); await addNote(u, y, 2); const s = await addItem(u, casaItem());
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await rest(u, `ratings?item_id=eq.${x.id}`, { method: 'PATCH', body: { rating: 5, comment: 'corrigé ailleurs' } }); await rest(u, `items?id=eq.${s.id}`, { method: 'PATCH', body: { status: 'abandoned' } });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await save(p, y.id, {}, { rating: 4 }); await inStore(p, '(st, a) => st.updateItem(a, { refreshed_at: new Date().toISOString() })', y.id);
    const asked = []; p.on('request', (r) => { if (/\/rest\/v1\//.test(r.url())) asked.push(new URL(r.url()).pathname.split('/').pop()); });
    same('la vérification voit du nouveau', await inStore(p, '(st) => st.syncAll()'), true);
    same('la note changée ailleurs est à l’écran', (await shown(p, x.id))?.rating, 5);
    same('la série abandonnée ailleurs aussi', await inStore(p, '(st, a) => st.state.items.get(a)?.status', s.id), 'abandoned');
    asked.length = 0; same('plus rien de nouveau ensuite', [await inStore(p, '(st) => st.syncAll()'), asked], [false, ['my_data_version']]);
    asked.length = 0; await save(p, y.id, {}, { rating: 3 }); asked.length = 0;
    same('après mes seules écritures : rien à redessiner, peu de demandes', [await inStore(p, '(st) => st.syncAll()'), asked.length <= 4], [false, true]);
    await rest(u, `ratings?item_id=eq.${x.id}`, { method: 'DELETE' }); await inStore(p, '(st) => st.syncAll()'); same('une note effacée ailleurs disparaît', await shown(p, x.id), null);
    await addNote(u, x, 1); await p.waitForTimeout(2000); await p.reload(); await p.waitForSelector('.topbar'); await p.waitForTimeout(2000);
    same('après réouverture : la copie de l’appareil est remise à jour', [(await shown(p, x.id))?.rating, await inStore(p, '(st) => st.state.fromDevice')], [1, false]);
    await ctx.close();
  }],
  ['4', 'Note donnée pendant une actualisation lente', async (b) => {
    const u = await account('d'); const f = await addItem(u, { source_id: 'Q7500', title: 'Film D' }); await toWatch(u, f);
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await p.route(/\/rest\/v1\/(items|ratings|watchlist)\?select/, async (r) => { const res = await r.fetch(); await new Promise((x) => setTimeout(x, 900)); await r.fulfill({ response: res }).catch(() => {}); });
    await p.evaluate(async () => { const st = await import('/js/store.js'); window.__sync = st.syncAll({ force: true }); }); await p.waitForTimeout(250);
    await save(p, f.id, {}, { rating: 5 }); await p.evaluate(() => window.__sync);
    same('elle est toujours à l’écran à la fin', (await shown(p, f.id))?.rating, 5);
    await save(p, f.id, {}, { comment: 'Mon avis juste après' });
    same('l’avis écrit ensuite ne l’efface pas', brief(await notes(u, f.id)), [[null, null, 5, 'Mon avis juste après']]);
    await ctx.close();
  }],
  ['5', 'Hors ligne : une panne passagère ne jette jamais une note', async (b) => {
    for (const [nom, status, body] of [['503', 503, { message: 'upstream connect error' }], ['401 (session à renouveler)', 401, { code: 'PGRST301', message: 'JWT expired' }], ['500 (trop long)', 500, { code: '57014', message: 'canceling statement due to statement timeout' }]]) {
      const u = await account('e'); const f = await addItem(u, { source_id: `Q71${status}`, title: 'Film A' }); await addNote(u, f, 2); const g = await addItem(u, { source_id: `Q72${status}`, title: 'Film B' }); await addNote(u, g, 2);
      const ctx = await device(b); const p = await tab(ctx); await login(p, u);
      await ctx.setOffline(true); await p.waitForTimeout(150); await save(p, f.id, {}, { rating: 5, comment: 'écrit dans le métro' }); await save(p, g.id, {}, { rating: 4 });
      await onWrite(p, (route, n) => (n < 1 ? reply(route, status, body) : false));
      await ctx.setOffline(false); await p.waitForTimeout(ONLINE_LATER);
      const left = await waiting(p); const text = await bar(p);
      const first = (await notes(u, f.id))[0];
      check(first.rating === 5 || (left.length === 1 && !/à jour/.test(text) && (await shown(p, f.id))?.rating === 5), `${nom} : la note est envoyée ou attend encore (« ${text} »), jamais jetée`);
      await inStore(p, '(st) => st.flushPending()');
      same(`${nom} : au deuxième essai, tout est enregistré`, [...brief(await notes(u, f.id)), ...brief(await notes(u, g.id)), await waiting(p)], [[null, null, 5, 'écrit dans le métro'], [null, null, 4, null], []]);
      await ctx.close();
    }
  }],
  ['6', 'Hors ligne : un vrai refus est dit, et n’empêche pas les autres notes de partir', async (b) => {
    const u = await account('f'); const f = await addItem(u, { source_id: 'Q7310', title: 'Film A' }); await addNote(u, f, 2); const g = await addItem(u, { source_id: 'Q7311', title: 'Film B' }); await addNote(u, g, 2);
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await ctx.setOffline(true); await p.waitForTimeout(150); await save(p, f.id, {}, { rating: 5 }); await save(p, g.id, {}, { rating: 4 });
    await onWrite(p, (route, n) => (n < 1 ? reply(route, 400, { code: '23514', message: 'valeur interdite' }) : false));
    await ctx.setOffline(false); await p.waitForTimeout(1500);
    check(/refusée/.test(await bar(p)), `le bandeau le dit (« ${await bar(p)} »)`);
    same('la note d’avant revient, l’autre est partie', [(await shown(p, f.id))?.rating, (await notes(u, g.id))[0].rating, await waiting(p)], [2, 4, []]);
    await ctx.close();
  }],
  ['7', 'Deux onglets : aucune note en attente n’est jetée', async (b) => {
    const u = await account('g'); await addItem(u, { source_id: 'Q7300', title: 'Vieux film' }); const ctx = await device(b); const A = await tab(ctx); await login(A, u);
    const f = await addItem(u, { source_id: 'Q7301', title: 'Film récent' }); await addNote(u, f, 2); const B = await second(ctx);
    same('le premier onglet ne connaît pas le film, le second si', [await inStore(A, '(st, a) => st.state.items.has(a)', f.id), await inStore(B, '(st, a) => st.state.items.has(a)', f.id)], [false, true]);
    await ctx.setOffline(true); await B.waitForTimeout(150); await save(B, f.id, {}, { rating: 5, comment: 'note hors ligne' }); await ctx.setOffline(false);
    await Promise.all([A, B].map((x) => inStore(x, '(st) => st.flushPending()'))); await B.waitForTimeout(800);
    same('la note est enregistrée, la file est vide', [brief(await notes(u, f.id)), await waiting(B)], [[[null, null, 5, 'note hors ligne']], []]);
    // pendant que A envoie, B en met une autre en attente
    const g = await addItem(u, { source_id: 'Q7302', title: 'F2' }); await addNote(u, g, 2); for (const x of [A, B]) await inStore(x, '(st) => st.syncAll()');
    for (const x of [A, B]) await onWrite(x, (route) => { route.abort(); });
    await save(A, f.id, {}, { rating: 1 }); await A.unroute(/\/rest\/v1\/ratings\b/); await A.unrouteAll().catch(() => {});
    await A.route(/\/rest\/v1\/ratings\b/, async (r) => { await new Promise((x) => setTimeout(x, 900)); await r.fallback(); });
    const sending = inStore(A, '(st) => st.flushPending()'); await A.waitForTimeout(250); await save(B, g.id, {}, { rating: 4.5, comment: 'écrit dans B' }); await sending;
    same('la note ajoutée par l’autre onglet pendant l’envoi attend toujours', (await waiting(B)).map((e) => e.patch), [{ rating: 4.5, comment: 'écrit dans B' }]);
    await ctx.close();
  }],
  ['8', 'Œuvre déjà enregistrée ailleurs : sa fiche n’est pas écrasée', async (b) => {
    const u = await account('h'); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    const it = await addItem(u, casaItem({ custom_episodes: [{ season: 1, number: 8, title: 'Bonus' }], status: 'abandoned', summary_fr: 'Résumé traduit' })); await addNote(u, it, 4, { season: 1, episode: 5 });
    await go(p, `#/oeuvre/tvmaze/${CASA}`, 1600); await p.locator('.item__actions button', { hasText: /à voir/i }).first().click(); await p.waitForTimeout(1000);
    const row = (await rest(u, `items?select=numbering,custom_episodes,status,summary_fr&id=eq.${it.id}`)).data[0];
    same('numérotation, épisode ajouté, « abandonnée » et résumé gardés', [row.numbering, row.custom_episodes?.length, row.status, row.summary_fr], ['original', 1, 'abandoned', 'Résumé traduit']);
    same('elle est dans « À voir », avec ses notes connues ici', [(await rest(u, 'watchlist?select=item_id')).data.length, (await shown(p, it.id, 1, 5))?.rating], [1, 4]);
    await ctx.close();
  }],
  ['9', 'Œuvre effacée ailleurs : la note donnée ici n’est pas perdue', async (b) => {
    const u = await account('i'); const f = await addItem(u, { source_id: 'Q7801', title: 'Film I' }); await toWatch(u, f); const g = await addItem(u, { source_id: 'Q7802', title: 'Film J' }); await toWatch(u, g);
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await rest(u, `items?id=in.(${f.id},${g.id})`, { method: 'DELETE' });
    await save(p, f.id, {}, { rating: 4 });
    await ctx.setOffline(true); await p.waitForTimeout(150); await save(p, g.id, {}, { rating: 3, comment: 'hors ligne' }); await ctx.setOffline(false); await p.waitForTimeout(ONLINE_LATER);
    const rows = (await rest(u, 'ratings?select=rating,comment,items(title)&order=rating')).data;
    same('les deux films sont réenregistrés avec leur note', rows.map((r) => [r.items.title, r.rating, r.comment]), [['Film J', 3, 'hors ligne'], ['Film I', 4, null]]);
    await ctx.close();
  }],
  ['10', 'Téléphone plein et hors ligne : la note est gardée, ou on le dit', async (b) => {
    const u = await account('j'); const f = await addItem(u, { source_id: 'Q7600', title: 'Film E' }); await addNote(u, f, 2); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    const fill = (prefix) => p.evaluate((start) => { let s = 'x'.repeat(200000); let i = 0; for (;;) { try { localStorage.setItem(`${start}${i++}`, s); } catch { if (s.length < 20) break; s = s.slice(0, s.length / 2); } } }, prefix);
    await fill('macinetheque:memoire:plein'); await ctx.setOffline(true); await p.waitForTimeout(150); await save(p, f.id, {}, { rating: 5 });
    same('les copies jetables laissent la place à la note', (await waiting(p)).map((e) => e.patch.rating), [5]);
    await p.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('attente')).forEach((k) => localStorage.removeItem(k))); await inStore(p, '(st) => { st.state.ratings = st.state.ratings.map((r) => r.base || r); }');
    await fill('autre-chose:plein');
    const answer = await inStore(p, '(st, a) => st.saveRating(st.state.items.get(a), {}, { rating: 1 }).then(() => "gardée", (e) => e.message)', f.id);
    check(/Plus de place/.test(answer), `vraiment plus de place : message clair (« ${answer} »)`); same('et l’écran ne fait pas croire que c’est gardé', (await shown(p, f.id))?.rating, 2);
    await ctx.close();
  }],
  ['11', 'Une note en attente complétée en ligne garde tout', async (b) => {
    const u = await account('k'); const f = await addItem(u, { source_id: 'Q8600', title: 'Film C' }); await addNote(u, f, 3); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await ctx.setOffline(true); await p.waitForTimeout(150); await onWrite(p, (route) => { route.abort(); }); await save(p, f.id, {}, { seen_with: ['Léa'], seen_where: 'Cinéma', comment: 'avis' }); await ctx.setOffline(false); await p.waitForTimeout(700);
    await p.unroute(/./).catch(() => {}); await p.unrouteAll({ behavior: 'ignoreErrors' }); await save(p, f.id, {}, { rating: 5 });
    const r = (await notes(u, f.id))[0]; same('avec qui, où, avis et étoiles', [r.rating, r.comment, r.seen_with, r.seen_where, await waiting(p)], [5, 'avis', ['Léa'], 'Cinéma', []]);
    await ctx.close();
  }],
  ['12', 'Réseau mauvais sans vraie coupure : la note part toute seule à la prochaine vérification', async (b) => {
    const u = await account('l'); const f = await addItem(u, { source_id: 'Q7400', title: 'Film C' }); await addNote(u, f, 2); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    let cut = true; await p.route(/localhost:54321/, (r) => (cut ? r.abort('failed') : r.fallback()));
    same('elle attend sur l’appareil', await save(p, f.id, {}, { rating: 5 }), { offline: true, rating: 5 }); cut = false;
    await inStore(p, '(st) => { st.state.syncedAt = Date.now() - 60000; }'); await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await p.waitForTimeout(2000);
    same('elle est partie sans rien toucher', [(await notes(u, f.id))[0].rating, await waiting(p)], [5, []]);
    await ctx.close();
  }],
  ['13', 'Changer de numérotation avec une note en attente', async (b) => {
    const u = await account('m'); const s = await addItem(u, casaItem()); await addNote(u, s, 3, { season: 1, episode: 1, seen_with: ['Léa'] }); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    let cut = true; await onWrite(p, (route) => (cut ? route.abort() || true : false)); await save(p, s.id, { season: 1, episode: 5 }, { rating: 5, comment: 'épisode 5 d’origine' }); cut = false;
    await go(p, `#/oeuvre/tvmaze/${CASA}`, 1600); await p.locator('.numbering__options button').nth(1).click(); await p.waitForTimeout(1600); await inStore(p, '(st) => st.flushPending()');
    same('chaque note est à sa nouvelle place, une seule fois', brief(await notes(u, s.id)), [[1, 1, 3, null], [2, 2, 5, 'épisode 5 d’origine']]);
    await ctx.close();
  }],
  ['14', 'Fiche restée ouverte : la quitter ou noter n’efface pas l’avis écrit ailleurs', async (b) => {
    const u = await account('n'); const f = await addItem(u, { source_id: 'Q8701', title: 'Film Ouvert' }); await addNote(u, f, 3); const g = await addItem(u, { source_id: 'Q8702', title: 'Film Ouvert 2' }); await addNote(u, g, 3);
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    for (const [it, act] of [[f, () => go(p, '#/stats', 900)], [g, async () => { await p.locator('#ma-note .star').nth(3).click(); await p.waitForTimeout(900); }]]) {
      await go(p, `#/oeuvre/wikidata/${it.source_id}`, 1500);
      await rest(u, `ratings?item_id=eq.${it.id}`, { method: 'PATCH', body: { comment: 'Long avis du téléphone', seen_with: ['Léa'] } });
      await inStore(p, '(st) => st.syncAll()'); await p.waitForTimeout(200); await act();
      const r = (await notes(u, it.id))[0]; same(it === f ? 'quitter la fiche : avis et « avec qui » gardés' : 'mettre une étoile : avis et « avec qui » gardés', [r.comment, r.seen_with], ['Long avis du téléphone', ['Léa']]);
    }
    same('la note est bien changée', (await notes(u, g.id))[0].rating, 4);
    await go(p, '#/oeuvre/wikidata/Q8702', 1500); await p.fill('#ma-note textarea', 'Nouvel avis tapé ici'); await p.locator('#ma-note textarea').blur(); await p.waitForTimeout(900);
    same('un avis tapé ici est toujours enregistré', (await notes(u, g.id))[0].comment, 'Nouvel avis tapé ici');
    await p.locator('.undo button, .undobar button, .confirm button, button', { hasText: /^Annuler$/ }).first().click().catch(() => {}); await p.waitForTimeout(900);
    same('« Annuler » remet l’avis d’avant, et seulement lui', [(await notes(u, g.id))[0].comment, (await notes(u, g.id))[0].rating, await p.inputValue('#ma-note textarea')], ['Long avis du téléphone', 4, 'Long avis du téléphone']);
    await p.fill('#ma-note textarea', ''); await p.locator('#ma-note textarea').blur(); await p.waitForTimeout(900); same('un avis effacé ici est bien effacé', (await notes(u, g.id))[0].comment, null);
    await ctx.close();
  }],
  ['15', 'Avis tapé pendant que la fiche se charge', async (b) => {
    const u = await account('o'); const s = await addItem(u, casaItem()); await addNote(u, s, 3); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    tvmaze.delay = 1200; await go(p, `#/oeuvre/tvmaze/${CASA}`, 300); await p.click('#ma-note textarea'); await p.keyboard.type('Je commence à écrire', { delay: 10 }); await p.waitForTimeout(4200);
    same('le texte est toujours là, le curseur aussi', await p.evaluate(() => [document.querySelector('#ma-note textarea').value, document.activeElement === document.querySelector('#ma-note textarea')]), ['Je commence à écrire', true]);
    await p.keyboard.type(' mon avis'); await p.locator('#ma-note textarea').blur(); tvmaze.delay = 0; await p.waitForTimeout(1500);
    same('il est enregistré, et la fiche complète s’affiche ensuite', [(await notes(u, s.id))[0].comment, await p.inputValue('#ma-note textarea'), await p.locator('.season').count() > 0], ['Je commence à écrire mon avis', 'Je commence à écrire mon avis', true]);
    await ctx.close();
  }],
  ['16', 'Listes Netflix en panne : rien n’est renuméroté', async (b) => {
    const u = await account('p'); const s = await addItem(u, casaItem({ numbering: 'alt:17', seasons_meta: NETFLIX, refreshed_at: '2026-01-01T00:00:00Z' })); for (const e of [1, 2, 3]) await addNote(u, s, 3, { season: 1, episode: e }); await addNote(u, s, 5, { season: 2, episode: 1, comment: 'avis P2E1' });
    const ctx = await device(b); const p = await tab(ctx); tvmaze.alt = 'panne'; await login(p, u); await p.waitForTimeout(2500); await go(p, `#/oeuvre/tvmaze/${CASA}`, 1800);
    same('la série reste en numérotation Netflix', (await rest(u, `items?select=numbering,seasons_meta&id=eq.${s.id}`)).data[0], { numbering: 'alt:17', seasons_meta: NETFLIX });
    await go(p, '#/', 1500); const card = await p.evaluate(() => document.querySelector('.resume-card')?.innerText.replace(/\s+/g, ' ') || ''); check(/S02E02|S2E2/i.test(card), `« À reprendre » propose le bon épisode (« ${card.slice(0, 60)} »)`);
    tvmaze.alt = 'ok'; await ctx.close();
  }],
  ['17', 'Changer de numérotation : rien n’est effacé en silence', async (b) => {
    const u = await account('q'); const s = await addItem(u, casaItem({ custom_episodes: [{ season: 1, number: 8, title: 'Bonus' }] })); await addNote(u, s, 3, { season: 1, episode: 1 }); await addNote(u, s, 4, { season: 1, episode: 7, comment: 'avis E7' }); await addNote(u, s, 5, { season: 1, episode: 8, comment: 'avis E8' });
    const ctx = await device(b); const p = await ctx.newPage().then(async (x) => { await x.close(); return tab(ctx); }); await login(p, u); await go(p, `#/oeuvre/tvmaze/${CASA}`, 1600);
    await addNote(u, s, 2, { season: 1, episode: 4, comment: 'noté ailleurs entre-temps' });
    const asked = []; p.on('dialog', (d) => asked.push(d.message())); const pick = async (i) => { await p.locator('.numbering__options button').nth(i).click(); await p.waitForTimeout(1600); };
    await pick(1); same('vers Netflix : tout est gardé, la note donnée ailleurs comprise', brief(await notes(u, s.id)), [[1, 1, 3, null], [1, 7, 4, 'avis E7'], [1, 8, 5, 'avis E8'], [2, 1, 2, 'noté ailleurs entre-temps']]);
    check(/S1E7, S1E8/.test(asked[0] || ''), 'la question nomme les épisodes sans équivalent');
    await pick(0); same('retour à l’origine : tout est à sa place', brief(await notes(u, s.id)), [[1, 1, 3, null], [1, 4, 2, 'noté ailleurs entre-temps'], [1, 7, 4, 'avis E7'], [1, 8, 5, 'avis E8']]);
    await ctx.close();
  }],
  ['18', 'Numérotation changée sur un autre appareil : la fiche et « À reprendre » suivent', async (b) => {
    const u = await account('r'); const s = await addItem(u, casaItem()); for (const e of [1, 2, 3]) await addNote(u, s, 3, { season: 1, episode: e }); const ctx = await device(b); const p = await tab(ctx); await login(p, u); await go(p, `#/oeuvre/tvmaze/${CASA}`, 1500); await go(p, '#/', 1200);
    await rest(u, `items?id=eq.${s.id}`, { method: 'PATCH', body: { numbering: 'alt:17', seasons_meta: NETFLIX } }); await inStore(p, '(st) => st.syncAll()'); await go(p, `#/oeuvre/tvmaze/${CASA}`, 1500);
    same('la fiche montre Netflix', await p.evaluate(() => [...document.querySelectorAll('.numbering__options button')].findIndex((x) => x.getAttribute('aria-pressed') === 'true')), 1);
    await go(p, '#/', 1500); const card = await p.evaluate(() => document.querySelector('.resume-card')?.innerText.replace(/\s+/g, ' ') || ''); check(/S02E01/.test(card), `« À reprendre » aussi (« ${card.slice(0, 60)} »)`);
    await ctx.close();
  }],
  ['19', 'Fenêtre « noter vite » : ce qui est déjà noté reste', async (b) => {
    const u = await account('s'); const f = await addItem(u, { source_id: 'Q9301', title: 'Film Appui Long' }); await addNote(u, f, 3, { comment: 'Mon avis de 2024', watched_on: '2024-03-02', seen_with: ['Léa'], seen_where: 'Cinéma' }); const s = await addItem(u, casaItem()); await addNote(u, s, 2, { season: 1, episode: 1, comment: 'avis pilote', watched_on: '2024-02-02' });
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    const open = async (src, id) => { await p.evaluate(async ([a, c]) => { const m = await import('/js/ui/quickrate.js'); const st = await import('/js/store.js'); m.openQuickRate({ ...st.findItem(a, c) }); }, [src, id]); await p.waitForTimeout(900); };
    await open('wikidata', 'Q9301'); same('la fenêtre montre l’avis', await p.inputValue('.modal textarea'), 'Mon avis de 2024'); await p.locator('.modal .star').nth(4).click(); await p.locator('.modal .btn--primary').click(); await p.waitForTimeout(900);
    const r = (await notes(u, f.id))[0]; same('seules les étoiles changent', [r.rating, r.comment, r.watched_on, r.seen_with, r.seen_where], [5, 'Mon avis de 2024', '2024-03-02', ['Léa'], 'Cinéma']);
    await p.evaluate(async () => { const m = await import('/js/ui/quickrate.js'); m.openQuickRate({ source: 'itunes', source_id: '555', type: 'film', title: 'Film Appui Long', year: 2010, genres: [], countries: [] }); }); await p.waitForTimeout(500); await p.locator('.modal .star').nth(3).click(); await p.locator('.modal .btn--primary').click(); await p.waitForTimeout(900);
    same('le même film venu d’iTunes : pas de doublon', [(await rest(u, 'items?select=id&type=eq.film')).data.length, (await notes(u, f.id))[0].rating], [1, 4]);
    await open('tvmaze', String(CASA)); await p.click('[data-level=episode]'); await p.waitForTimeout(200); await p.locator('.modal .star').nth(3).click(); await p.locator('.modal .btn--primary').click(); await p.waitForTimeout(900);
    const e = (await notes(u, s.id))[0]; same('pareil pour un épisode', [e.rating, e.comment, e.watched_on], [4, 'avis pilote', '2024-02-02']);
    await ctx.close();
  }],
  ['20', 'Fenêtre « noter vite » sur une série nouvelle : ses numéros sont retenus avec elle', async (b) => {
    const u = await account('t'); const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await p.evaluate(async (id) => { const m = await import('/js/ui/quickrate.js'); m.openQuickRate({ source: 'tvmaze', source_id: String(id), type: 'serie', title: 'Casa Test', year: 2017, genres: [], countries: [] }); }, CASA); await p.waitForTimeout(1300);
    await p.click('[data-level=episode]'); await p.selectOption('.modal select[aria-label=Saison]', '2'); await p.locator('.modal .star').nth(4).click(); await p.locator('.modal .btn--primary').click(); await p.waitForTimeout(1200);
    const item = (await rest(u, 'items?select=id,numbering,seasons_meta')).data[0]; same('numérotation Netflix enregistrée avec S2E1', [item.numbering, item.seasons_meta, brief(await notes(u))], ['alt:17', NETFLIX, [[2, 1, 5, null]]]);
    await ctx.close();
  }],
  ['21', 'Import Netflix : panne ou saison inconnue, aucun épisode perdu en silence', async (b) => {
    const match = { source: 'tvmaze', source_id: String(CASA), type: 'serie', title: 'Casa Test', year: 2017, genres: [], countries: [] };
    const job = (episodes) => ({ platform: 'Netflix', ignored: 0, works: [{ key: 'serie:casa test', title: 'Casa Test', kind: 'serie', date: '2026-11-02', episodes, seasonsOnly: [], match }], done: [], failed: [], films: 0, episodes: 0, series: 0, dated: 0, guessed: 0, already: 0 });
    const line = (season, n) => ({ season, number: n, title: `Épisode ${n}`, date: `2026-11-0${n + (season - 1) * 3}` });
    const resume = async (p, u, episodes, ms) => { await p.evaluate(([uid, x]) => localStorage.setItem(`macinetheque:import-job:${uid}`, JSON.stringify(x)), [u.id, job(episodes)]); await go(p, '#/', 200); await go(p, '#/importer', 700); await p.getByRole('button', { name: /Reprendre l’import/ }).click(); await p.waitForSelector('.import__done', { timeout: 25000 }); await p.waitForTimeout(ms); return p.evaluate(() => document.querySelector('.import__done').innerText.replace(/\s+/g, ' ')); };
    let u = await account('v'); let ctx = await device(b); let p = await tab(ctx); await login(p, u); let hits = 0;
    await p.route(new RegExp(`api\\.tvmaze\\.com/shows/${CASA}\\?`), (r) => (hits++ < 1 ? r.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*' }, body: '{}' }) : r.fallback()));
    await resume(p, u, [1, 2, 3].map((n) => line(1, n)), 300); same('« trop de demandes » une fois : on réessaie, 3 épisodes datés', (await notes(u)).map((r) => [r.season, r.episode]), [[1, 1], [1, 2], [1, 3]]); await ctx.close();
    u = await account('w'); ctx = await device(b); p = await tab(ctx); await login(p, u); tvmaze.show = 500; await p.evaluate(async (m) => { const c = await import('/js/catalog.js'); c.remember(m); }, match);
    const text = await resume(p, u, [1, 2].map((n) => line(1, n)), 300); tvmaze.show = 'ok'; same('vraie panne : rien d’inventé', await notes(u), []); check(/Pas pu importer : Casa Test/.test(text), 'et la série est nommée à la fin'); await ctx.close();
    u = await account('x'); const s = await addItem(u, casaItem()); await addNote(u, s, 4, { season: 1, episode: 1 }); ctx = await device(b); p = await tab(ctx); await login(p, u);
    const done3 = await resume(p, u, [...[1, 2, 3].map((n) => line(1, n)), ...[1, 2, 3].map((n) => line(2, n)), { season: 9, number: 1, title: 'Inconnu', date: '2026-11-09' }], 300);
    same('saison 2 de Netflix placée dans ma numérotation d’origine', (await notes(u, s.id)).map((r) => r.episode), [1, 2, 3, 4, 5, 6]); check(/saison 9/.test(done3), 'une saison introuvable est signalée'); await ctx.close();
  }],
  ['22', 'Fiche ouverte d’un jour à l’autre : « Aujourd’hui » est bien aujourd’hui', async (b) => {
    const u = await account('y'); const f = await addItem(u, { source_id: 'Q9201', title: 'Film Minuit' }); await toWatch(u, f); const ctx = await device(b); const p = await tab(ctx);
    await p.clock.install({ time: new Date() }); await p.clock.resume(); await login(p, u); await go(p, '#/oeuvre/wikidata/Q9201', 1500);
    const next = new Date(Date.now() + 2 * 86400000); await p.clock.setSystemTime(next); await p.waitForTimeout(300); // (la base, elle, refuserait cette date : on regarde ce que le site envoie)
    let sent = null; await onWrite(p, (route) => { sent = route.request().postDataJSON(); return false; });
    await p.locator('#ma-note .star').nth(3).click(); await p.waitForTimeout(900);
    same('date envoyée', sent?.watched_on, new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(next));
    await ctx.close();
  }],
  ['23', 'Sauvegarde : listes, série « à voir », date d’ajout, silence chez les amis', async (b) => {
    const u = await account('z'); const s = await addItem(u, { ...casaItem(), numbering: null, seasons_meta: null }); await toWatch(u, s); const f = await addItem(u, { source_id: 'Q9501', title: 'Film Ancien' }); await addNote(u, f, 2, { watched_on: '2024-01-01' });
    await rest(u, 'lists', { method: 'POST', body: { user_id: u.id, name: 'Ma liste' } });
    const ctx = await device(b); const p = await tab(ctx); await login(p, u);
    await p.route(/\/rest\/v1\/lists\b/, (r) => reply(r, 503, { message: 'panne' })); const answer = await p.evaluate(async () => { const m = await import('/js/backup.js'); return m.buildExport().then((x) => `fichier avec ${x.listes.length} liste`, (e) => `refusé : ${e.message}`); }); check(/refusé/.test(answer), `listes illisibles : pas de fausse sauvegarde complète (${answer})`); await p.unroute(/\/rest\/v1\/lists\b/);
    const file = { format: 'macinetheque', version: 4, exporte_le: '2026-06-01T00:00:00Z', listes: [], badges: [], reglages: {}, oeuvres: [{ id: 1, ...casaItem({ numbering: 'alt:17', seasons_meta: NETFLIX }), genres: [], countries: [] }, { id: 2, source: 'wikidata', source_id: 'Q9501', type: 'film', title: 'Film Ancien', year: 2010, genres: [], countries: [] }, { id: 3, source: 'wikidata', source_id: 'Q9502', type: 'film', title: 'Film À Voir', year: 2011, genres: [], countries: [] }],
      notes: [{ item_id: 1, season: 2, episode: 1, rating: 5, comment: 'P2E1', watched_on: '2024-02-02' }, { item_id: 2, season: null, episode: null, rating: 4, comment: 'mieux', watched_on: '2024-01-01', updated_at: '2030-01-01T00:00:00Z' }], a_voir: [{ item_id: 3, added_at: '2025-03-03T10:00:00+00:00' }] };
    const before = (await rest(u, 'activity?select=kind')).data?.length ?? 0;
    const bilan = await p.evaluate(async (x) => { const m = await import('/js/backup.js'); return m.applyBackup(x, () => {}, { strategy: 'file' }); }, file); await p.waitForTimeout(800);
    same('les notes d’épisodes arrivent avec la numérotation du fichier', [bilan.skippedNumbering, brief(await notes(u, s.id)), (await rest(u, `items?select=numbering&id=eq.${s.id}`)).data[0].numbering], [0, [[2, 1, 5, 'P2E1']], 'alt:17']);
    same('la date d’ajout à « À voir » est gardée', (await rest(u, 'watchlist?select=added_at&order=added_at&limit=1')).data[0].added_at.slice(0, 10), '2025-03-03');
    same('rien n’est publié chez les amis', ((await rest(u, 'activity?select=kind')).data?.length ?? 0) - before, 0);
    await ctx.close();
  }],
  ['24', 'Prochainement : aucune série oubliée au-delà de 60', async (b) => {
    const u = await account('aa'); const rows = Array.from({ length: 64 }, (_, i) => ({ type: 'serie', source: 'tvmaze', source_id: String(500000 + i), title: `Série ${i}`, user_id: u.id })); const made = (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: rows })).data; await rest(u, 'watchlist', { method: 'POST', body: made.map((x) => ({ item_id: x.id, user_id: u.id })) });
    const ctx = await device(b); const p = await tab(ctx); const asked = new Set(); await p.route(/api\.tvmaze\.com\/shows\/5000\d\d/, (r) => { const id = /shows\/(\d+)/.exec(r.request().url())[1]; asked.add(id); return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ id: Number(id), name: `Série ${id}`, genres: [], _embedded: {} }) }); });
    await login(p, u); await go(p, '#/prochainement', 3500); const first = asked.size; await go(p, '#/', 300); await go(p, '#/prochainement', 2000);
    same('60 demandes au plus la première fois, puis le reste', [first, asked.size], [60, 64]);
    await ctx.close();
  }],
  ['25', 'Classement : seules les œuvres vraiment comparées sont classées', async (b) => {
    const u = await account('ab'); for (let i = 0; i < 12; i += 1) await addNote(u, await addItem(u, { source_id: `Q96${10 + i}`, title: `Film ${String(i).padStart(2, '0')}` }), 4);
    const ctx = await device(b); const p = await tab(ctx); await login(p, u); await go(p, '#/classement', 900);
    await p.evaluate(async () => { const r = await import('/js/views/ranking.js'); const st = await import('/js/store.js'); const quiz = r.refineQuiz(st.collection()[0]); document.body.append(quiz); quiz.id = 'quiz'; });
    for (let i = 0; i < 3; i += 1) { await p.locator('#quiz .refine__choice').first().click(); await p.waitForTimeout(250); } await p.waitForTimeout(700);
    same('1 placée + 3 montrées', Object.values((await rest(u, 'user_settings?select=prefs')).data[0].prefs.classement || {}).map((l) => l.length), [4]);
    await ctx.close();
  }],
  ['26', '« Annuler » après « Retirer » de À voir garde la date d’ajout', async (b) => {
    const u = await account('ac'); const f = await addItem(u, { source_id: 'Q9801', title: 'Film Vieux' }); await rest(u, 'watchlist', { method: 'POST', body: { item_id: f.id, added_at: '2025-03-03T10:00:00Z' } }); const ctx = await device(b); const p = await tab(ctx); await login(p, u); await go(p, '#/a-voir');
    await p.locator('.card', { hasText: 'Film Vieux' }).getByRole('button', { name: 'Retirer' }).first().click(); await p.waitForTimeout(500); await p.getByRole('button', { name: 'Annuler' }).first().click(); await p.waitForTimeout(900);
    same('date d’ajout', (await rest(u, 'watchlist?select=added_at')).data[0]?.added_at.slice(0, 10), '2025-03-03');
    await ctx.close();
  }],
]);
done();
