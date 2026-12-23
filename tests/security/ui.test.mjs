// ============================================================================
//  Audit de sécurité (décembre 2026) — dans un vrai navigateur, pile LOCALE :
//   1. textes piégés (HTML, script) écrits par un « ami » malveillant : ils
//      doivent s'afficher comme du texte, partout, sans jamais s'exécuter ;
//   2. règle de sécurité du navigateur (Content-Security-Policy) : aucun
//      blocage sur les écrans du site (ordinateur, iPhone, clair et sombre) ;
//   3. site affiché dans la page d'un autre site (piège au clic) : refusé.
//  Lancer : KEYS_FILE=<pile>/keys.env node tests/security/ui.test.mjs
// ============================================================================
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';

const run = Date.now().toString(36).slice(-5);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const XSS = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
const M = await mk('mechant'), V = await mk('victime');
await rpc(M, 'friend_request', { target_pseudo: V.pseudo }); await rpc(V, 'friend_accept', { other: M.id });
const all = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
await rest(M, 'friend_shares', { method: 'POST', body: { owner: M.id, friend: V.id, shares: all } });
await rest(V, 'friend_shares', { method: 'POST', body: { owner: V.id, friend: M.id, shares: all } });
// le méchant remplit tout ce que la victime peut voir avec du code
const item = (await rest(M, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `QX${run}`, type: 'film', title: `Film ${XSS}`, year: 2024, poster_url: 'javascript:window.__xss=1' } })).data[0];
await rest(M, 'ratings', { method: 'POST', body: { item_id: item.id, rating: 5, comment: `Avis ${XSS}`, watched_on: '2026-11-20' } });
const list = (await rest(M, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: M.id, name: `Liste ${XSS}`.slice(0, 80), description: `Description ${XSS}`, visibility: 'link' } })).data[0];
await rest(M, 'list_items', { method: 'POST', body: { list_id: list.id, source: 'wikidata', source_id: `QX${run}`, type: 'film', title: `Élément ${XSS}` } });
await rest(M, 'goals', { method: 'POST', body: { kind: 'films', period: 'year', target: 5, title: `But ${XSS}`.slice(0, 80) } });
const act = (await rest(M, 'activity?select=id', { method: 'POST', prefer: 'return=representation', body: { kind: 'rated', source: 'wikidata', source_id: `QX${run}`, type: 'film', title: `Activité ${XSS}`, rating: 5, detail: XSS } })).data[0];
await rest(M, 'activity_comments', { method: 'POST', body: { activity_id: act.id, body: `Commentaire ${XSS}` } });
const chal = (await rest(M, 'challenges', { method: 'POST', prefer: 'return=representation', body: { owner: M.id, title: `Défi ${XSS}`.slice(0, 80), kind: 'films', starts_on: '2026-12-01', ends_on: '2026-12-31' } })).data[0];
await rest(M, 'challenge_members', { method: 'POST', body: [{ challenge_id: chal.id, user_id: M.id, status: 'joined' }, { challenge_id: chal.id, user_id: V.id, status: 'invited' }] });

const b = await browser();
const SCREENS = ['#/', '#/a-voir', '#/pour-toi', '#/amis', `#/profil/${M.id}`, `#/profil/${M.id}/oeuvre/wikidata/QX${run}`, '#/notifications', '#/objectifs',
  '#/stats', '#/recaps', '#/listes', '#/prochainement', '#/reglages', '#/confidentialite', '#/compte', '#/badges', '#/importer', '#/recherche'];
for (const conf of [{ name: 'ordinateur' }, { name: 'iPhone clair', phone: true, light: true }]) {
  const tag = `[${conf.name}]`;
  const page = await open(b, conf);
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await login(page, V);
  const seen = [];
  for (const screen of SCREENS) {
    await page.evaluate((s) => { location.hash = s; }, screen);
    await page.waitForTimeout(1800);
    seen.push(...(await page.evaluate(() => window.__csp || [])));
    // (les 2 blocs de données JSON de index.html — listes de fichiers à précharger — ne sont jamais exécutés : on ne les compte pas)
    const injected = await page.evaluate(() => document.querySelectorAll('img[src="x"], script:not([src]):not([type="application/json"])').length);
    if (injected) check(`${tag} ${screen} : aucune balise injectée`, false, `${injected} balise(s)`);
  }
  check(`${tag} textes piégés jamais exécutés (18 écrans)`, await page.evaluate(() => window.__xss) === undefined && dialogs.length === 0, dialogs.join(' | '));
  await page.evaluate((s) => { location.hash = s; }, `#/profil/${M.id}`);
  await page.waitForTimeout(1500);
  const txt = await page.evaluate(() => document.body.innerText);
  check(`${tag} le code piégé s’affiche comme du texte sur le profil de l’ami`, /<img src=x onerror=/.test(txt), txt.slice(0, 200));
  check(`${tag} aucune violation de la règle de sécurité (CSP)`, seen.length === 0, [...new Set(seen)].join(' | '));
  check(`${tag} aucun « null » / « undefined » affiché`, (await badText(page)).length === 0, (await badText(page)).join(','));
  check(`${tag} aucune erreur JavaScript`, page.errors.length === 0, page.errors.join(' | ').slice(0, 300));

  // lien public de la liste, sans connexion
  const anon = await open(b, conf);
  await anon.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  await anon.goto(`${SITE}#/l/${list.share_token}`);
  await anon.waitForTimeout(2500);
  const anonTxt = await anon.evaluate(() => document.body.innerText);
  // V7 mission 4 : plus de lien public (public_list ne renvoie rien) → « Lien plus valide », et toujours rien d'exécuté
  check(`${tag} ancien lien public : « plus valide », titre piégé jamais affiché ni exécuté`, !/Liste <img/.test(anonTxt) && await anon.evaluate(() => window.__xss) === undefined && await anon.evaluate(() => document.querySelectorAll('img[src="x"]').length) === 0, anonTxt.slice(0, 200));
  check(`${tag} lien public : aucune violation CSP ni erreur`, (await anon.evaluate(() => window.__csp)).length === 0 && anon.errors.length === 0, `${await anon.evaluate(() => window.__csp.join(' | '))} ${anon.errors.join(' | ')}`);
  await anon.context().close();

  // page d'administration (compte normal : accès refusé, mais aucune violation)
  const adm = await open(b, conf);
  await adm.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  await adm.goto(`${SITE}admin.html`);
  await adm.waitForSelector('#admin-email', { timeout: 15000 }).catch(() => {});
  check(`${tag} admin.html s’affiche (script déplacé dans un fichier)`, await adm.locator('#admin-email').count() === 1);
  check(`${tag} admin.html : aucune violation CSP ni erreur`, (await adm.evaluate(() => window.__csp)).length === 0 && adm.errors.length === 0, `${await adm.evaluate(() => window.__csp.join(' | '))} ${adm.errors.join(' | ')}`);
  await adm.context().close();
  await page.context().close();
}

// site affiché dans la page d'un autre site (piège au clic)
const trap = await open(b, {});
await trap.setContent(`<h1>Gagne un cadeau</h1><iframe id="f" src="${SITE}" width="800" height="600"></iframe>`);
await trap.waitForTimeout(3000);
const frame = trap.frames().find((f) => f.url().startsWith(SITE));
const inFrame = frame ? await frame.evaluate(() => document.body.innerText) : '';
check('dans la page d’un autre site, MaCinéthèque refuse de s’afficher', /pas dans une autre page/.test(inFrame) && !(await frame.locator('#auth-email').count()), inFrame.slice(0, 120));
await b.close();
done();
