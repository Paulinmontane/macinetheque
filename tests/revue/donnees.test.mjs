// Relecture de décembre 2026, « notes et avis » : rien ne se perd entre deux appareils, deux onglets ou hors ligne.
// Contre la pile Supabase LOCALE de test, dans un vrai navigateur.
//   KEYS_FILE=<dossier de la pile>/keys.env node tests/revue/donnees.test.mjs   (ONLY=1,2… pour une partie, ENGINE=webkit)
import { account, addItem, addNote, notes, toWatch, rest, pw, device, tab, second, login, go, inStore, save, shown, waiting, bar, onWrite, reply, same, check, done, parts, casaItem, CASA } from './donnees.lib.mjs';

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
]);
done();
