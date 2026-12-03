// Le site doit rester utilisable tant que migration_v5_social.sql n'est pas collée.
// On simule une base sans la migration : les nouvelles tables, fonctions et
// colonnes répondent « n'existe pas » (comme le ferait le vrai Supabase).
import { user, rest, check, done } from './lib.mjs';
import { browser, open, login, badText, SITE } from './ui.lib.mjs';

const run = Date.now().toString(36).slice(-5);
const A = await user(`sansmig-${run}@test.local`);
await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: `sansmig_${run}` } });
const film = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `QS${run}`, type: 'film', title: 'Dune', year: 2021 } })).data[0];
await rest(A, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 4, watched_on: '2026-11-20' } });

const TABLES = ['friend_shares', 'follows', 'blocks', 'rate_limits', 'activity', 'activity_reactions', 'activity_comments', 'goals', 'challenges', 'challenge_members', 'notification_prefs', 'notifications', 'push_log',
  'site_settings', 'ad_status']; // + mission 3 (migration_v5_admin.sql)
const RPCS = ['my_pending_privacy', 'search_pseudos', 'friends_feed', 'activity_thread', 'my_challenges', 'series_progress', 'profile_view', 'friend_work', 'friends_loved', 'effective_shares', 'can_see', 'my_ads'];
const COLUMNS = ['share_progress', 'share_recent', 'share_goals', 'share_lists', 'share_activity', 'discoverable', 'allow_follow', 'fav_film', 'fav_serie'];
const missing = (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: 'Could not find the table in the schema cache' }) });

const b = await browser();
let blocked = 0;
for (const conf of [{ name: 'ordinateur' }, { name: 'iPhone clair', phone: true, light: true }]) {
  const p = await open(b, conf);
  await p.route('**/rest/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/rest/v1/', '');
    if (TABLES.includes(path) || RPCS.includes(path.replace('rpc/', ''))) { blocked++; return missing(route); }
    if (path === 'profiles' && COLUMNS.some((c) => url.search.includes(c) || (route.request().postData() || '').includes(c))) {
      blocked++;
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '42703', message: 'column does not exist' }) });
    }
    return route.continue();
  });
  await login(p, A);
  for (const hash of ['#/', '#/amis', '#/pour-toi', '#/stats', '#/compte', '#/reglages', `#/oeuvre/wikidata/QS${run}`]) {
    await p.goto(`${SITE}${hash}`);
    await p.waitForTimeout(1500);
    const bad = await badText(p);
    check(`${conf.name} ${hash} : s'affiche sans texte cassé`, (await p.locator('#view').innerText()).trim().length > 20 && !bad.length, bad.join(','));
  }
  check(`${conf.name} : aucune pub sans la migration`, !(await p.locator('.ad-slot').count()));
  check(`${conf.name} : pas de cloche ni d'écran de choix sans la migration`, !(await p.locator('.nbell:visible').count()) && !(await p.locator('.fullsheet').count()));
  check(`${conf.name} : aucun lien vers les écrans de la migration`, !(await p.locator('a[href="#/confidentialite"], a[href="#/objectifs"]').count()));
  check(`${conf.name} : aucune erreur JavaScript`, !p.errors.length, p.errors.join(' | '));
  await p.context().close();
}
check('la migration manquante a bien été simulée', blocked > 0, String(blocked));
await b.close();
done();
