// Tests navigateur du chargement des pages à la demande (V6, mission 2). Pile locale + comptes de test seulement.
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/perf/navigation.test.mjs
// Vérifie : toutes les pages s'ouvrent sans erreur ; navigation rapide (seule la dernière page s'affiche) ;
// retour / avance du navigateur ; page qui ne se charge pas (réseau coupé) → message + « Réessayer » ;
// lien de liste publique ouvert sans être connecté ; position de défilement retrouvée (grille par paliers) ;
// aucune œuvre en double, aucun « null / undefined », aucun module chargé deux fois.
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';

const run = Date.now().toString(36).slice(-5);
const A = await user(`nav-${run}@test.local`);
await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: `nav_${run}` } });
// 150 films notés + 1 série, 1 liste partagée par lien
const rows = Array.from({ length: 150 }, (_, i) => ({ source: 'wikidata', source_id: `Q8${String(i).padStart(3, '0')}${run.replace(/\D/g, '') || '7'}`, type: 'film', title: `Film de nav ${String(i).padStart(3, '0')}`, year: 2000 + (i % 25), genres: ['Drame'], runtime: 100, credits_at: new Date().toISOString() }));
const items = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: rows })).data;
await rest(A, 'ratings', { method: 'POST', body: items.map((it, i) => ({ item_id: it.id, rating: 1 + (i % 5), watched_on: '2026-11-01' })) });
const list = (await rest(A, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: A.id, name: 'Ma liste de nav', visibility: 'link' } })).data[0];
await rest(A, 'list_items', { method: 'POST', body: [{ list_id: list.id, source: items[0].source, source_id: items[0].source_id, type: 'film', title: items[0].title, year: items[0].year }] });

// un ami B (pour inviter à la liste collaborative)
const B = await user(`navb-${run}@test.local`);
await rest(B, 'profiles', { method: 'POST', body: { user_id: B.id, pseudo: `navb_${run}` } });
await rpc(A, 'friend_request', { target_pseudo: `navb_${run}` }); await rpc(B, 'friend_accept', { other: A.id });
await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: B.id, shares: null } }); // choix déjà fait : pas d'écran « confidentialité »
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: A.id, shares: null } });

const b = await browser();
for (const conf of [{ name: 'ordinateur', phone: false, light: false }, { name: 'iPhone 13 clair', phone: true, light: true }]) {
  const tag = `[${conf.name}]`;
  const page = await open(b, conf);
  const scripts = new Map(); // module → nombre de téléchargements
  page.on('requestfinished', (r) => { if (/\/js\/.*\.js(\?|$)/.test(r.url())) scripts.set(r.url(), (scripts.get(r.url()) || 0) + 1); });
  await login(page, A);
  await page.waitForSelector('.card', { timeout: 20000 });

  // ---- 0. une page qui ne se charge pas (réseau coupé pour ce fichier), puis « Réessayer »
  let blocked = true;
  await page.route('**/js/views/import.js*', (r) => (blocked ? r.abort('failed') : r.continue()));
  await page.evaluate(() => { location.hash = '#/importer'; });
  await page.waitForTimeout(1200);
  const failText = await page.locator('#view').innerText();
  check(`${tag} page qui ne charge pas : message clair + bouton « Réessayer »`, /n’a pas pu se charger/.test(failText) && /Réessayer/.test(failText), JSON.stringify(failText.slice(0, 100)));
  blocked = false;
  // « Réessayer » recharge tout le site (Safari garde en mémoire un fichier de page qui a échoué) : on attend le rechargement
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Réessayer' }).click()]);
  await page.waitForFunction(() => /mport/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
  const okText = await page.locator('#view').innerText();
  check(`${tag} « Réessayer » → la page s'affiche (même adresse, après rechargement)`, !/n’a pas pu se charger/.test(okText) && /mport/.test(okText) && page.url().includes('#/importer'), JSON.stringify(okText.slice(0, 80)));
  await page.unroute('**/js/views/import.js*');
  scripts.clear(); // (le rechargement voulu retélécharge tout : on compte les doublons à partir d'ici)

  // ---- 1. toutes les pages
  const ROUTES = [
    ['#/', 'Ma collection'], ['#/a-voir', 'À voir'], ['#/pour-toi', 'Pour toi'], ['#/amis-ont-aime', 'amis'], ['#/refus', 'refus'], ['#/prochainement', 'Prochainement'],
    ['#/stats', 'Statistiques'], ['#/recaps', 'Récaps'], ['#/amis', 'Amis'], ['#/confidentialite', 'amis voient'], ['#/objectifs', 'Objectifs'], ['#/notifications', 'otifications'],
    ['#/listes', 'listes'], [`#/liste/${list.id}`, 'Ma liste de nav'], ['#/badges', 'adges'], ['#/compte', 'ompte'], ['#/reglages', 'églages'], ['#/importer', 'mport'],
    [`#/oeuvre/${items[3].source}/${items[3].source_id}`, 'Film de nav 003'], ['#/recherche/matrix', 'matrix'], [`#/profil/${A.id}`, `nav_${run}`],
  ];
  for (const [hash, expected] of ROUTES) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForFunction(() => { const v = document.querySelector('#view'); return v && v.children.length > 0 && !v.querySelector('.spinner'); }, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(250);
    const text = await page.locator('#view').innerText().catch(() => '');
    check(`${tag} page ${hash.replace(/[0-9a-f-]{36}/, '…').slice(0, 40)} s'affiche`, text.length > 15 && text.toLowerCase().includes(expected.toLowerCase()) && !/Chargement…|n’a pas pu se charger/.test(text), JSON.stringify(text.slice(0, 80)));
  }
  check(`${tag} aucun « null / undefined / NaN » sur les pages`, (await badText(page)).length === 0, JSON.stringify(await badText(page)));

  // la page d'une liste : œuvres + partage. (V7 mission 4 : l'ancien panneau « Liste collaborative » avec « Inviter »
  // a laissé la place au bouton « Partager avec des amis », testé dans tests/mission4 ; l'ancien parcours n'est
  // rejoué que si le panneau est encore là.)
  await page.evaluate((h) => { location.hash = h; }, `#/liste/${list.id}`);
  await page.waitForFunction(() => /Film de nav 000/.test(document.querySelector('#view')?.innerText || '') && /Partage/.test(document.querySelector('#view')?.innerText || '') && !/Chargement de tes amis/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  const listText = await page.locator('#view').innerText();
  const oldPanel = /Liste collaborative/.test(listText);
  check(`${tag} page d'une liste : œuvre et partage affichés`, /Film de nav 000/.test(listText) && /Partage/.test(listText) && !/Chargement de tes amis/.test(listText), JSON.stringify(listText.slice(-160)));
  if (conf.name === 'ordinateur' && oldPanel) { // inviter un ami → il devient membre (la liste est rechargée, la liste d'amis déjà demandée sert encore)
    check(`${tag} liste : l'ami à inviter est proposé`, await page.locator('select[aria-label="Inviter un ami"] option', { hasText: `navb_${run}` }).count() === 1);
    await page.getByRole('button', { name: 'Inviter' }).click();
    await page.waitForFunction((p) => document.querySelector('.people')?.innerText.includes(p), `navb_${run}`, { timeout: 10000 }).catch(() => {});
    check(`${tag} liste : ami invité → il apparaît parmi les membres`, (await page.locator('.people').innerText().catch(() => '')).includes(`navb_${run}`));
    check(`${tag} liste : plus personne à inviter`, /Tous tes amis participent déjà/.test(await page.locator('#view').innerText()));
  }

  // ---- 2. navigation rapide : seule la dernière page demandée reste affichée
  await page.evaluate(() => { location.hash = '#/stats'; });
  await page.evaluate(() => { location.hash = '#/reglages'; });
  await page.evaluate(() => { location.hash = '#/a-voir'; });
  await page.waitForTimeout(1500);
  const rapid = await page.evaluate(() => ({ h2: [...document.querySelectorAll('#view h1, #view h2')].map((e) => e.textContent).join('|'), active: document.querySelector('.nav__link.is-active')?.getAttribute('href'), n: document.querySelectorAll('#view').length }));
  check(`${tag} navigation rapide : on termine bien sur « À voir »`, /voir/i.test(rapid.h2) && !/Statistiques|églages/.test(rapid.h2) && rapid.n === 1, JSON.stringify(rapid));
  check(`${tag} le menu met en avant « Pour toi » (dont « À voir » fait partie)`, /pour-toi/.test(rapid.active || ''), rapid.active);

  // ---- 3. retour / avance
  await page.evaluate(() => { location.hash = '#/stats'; });
  await page.waitForSelector('.stats-body, .empty', { timeout: 15000 });
  await page.evaluate(() => { location.hash = '#/compte'; });
  await page.waitForTimeout(500);
  await page.goBack(); await page.waitForTimeout(500);
  check(`${tag} retour du navigateur → Statistiques`, /stats/.test(page.url()) && (await page.locator('#view').innerText()).includes('Statistiques'));
  await page.goForward(); await page.waitForTimeout(500);
  check(`${tag} avance du navigateur → Compte`, /compte/.test(page.url()) && /ompte/.test(await page.locator('#view').innerText()));

  // ---- 4. position de défilement retrouvée (grille affichée par paliers)
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForSelector('.card', { timeout: 15000 });
  await page.waitForTimeout(500);
  const before = await page.evaluate(async () => { for (let y = 0; y <= 4000; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 2600); await new Promise((r) => setTimeout(r, 400)); return { y: Math.round(window.scrollY), cards: document.querySelectorAll('.card').length }; });
  await page.evaluate(() => { location.hash = '#/reglages'; });
  await page.waitForTimeout(800);
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => ({ y: Math.round(window.scrollY), cards: document.querySelectorAll('.card').length }));
  check(`${tag} retour sur la collection : même position (${before.y} → ${after.y} px)`, Math.abs(after.y - before.y) < 250, JSON.stringify({ before, after }));
  const dupes = await page.evaluate(() => { const hrefs = [...document.querySelectorAll('.card')].map((c) => c.getAttribute('href') || c.querySelector('a')?.getAttribute('href')); return hrefs.length - new Set(hrefs).size; });
  check(`${tag} aucune œuvre affichée en double`, dupes === 0, String(dupes));

  // ---- 6. aucun module téléchargé deux fois, aucune erreur JavaScript
  const twice = [...scripts].filter(([, n]) => n > 1).map(([u]) => u.split('/js/')[1]);
  check(`${tag} aucun fichier JavaScript téléchargé deux fois`, twice.length === 0, JSON.stringify(twice));
  const errs = page.errors.filter((e) => !/wikipedia|wikimedia/i.test(e)); // (sources externes injoignables depuis le bac à sable de test)
  check(`${tag} aucune erreur JavaScript`, errs.length === 0, JSON.stringify(errs.slice(0, 3)));
  await page.context().close();
}

// ---- 7. lien de liste publique, sans être connecté
{
  const page = await open(b, { phone: false });
  await page.goto(`${SITE}#/l/${list.share_token}`);
  // (V7 mission 4 : les listes ne se partagent plus par lien ; un ancien lien affiche « Lien plus valide »)
  await page.waitForFunction(() => /Ma liste de nav|Lien plus valide/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  const text = await page.evaluate(() => document.body.innerText);
  check('ancien lien de liste ouvert sans connexion : message clair (ou liste visible)', /Lien plus valide/.test(text) || (/Ma liste de nav/.test(text) && /Film de nav 000/.test(text)), JSON.stringify(text.slice(0, 120)));
  check('liste publique : pas de formulaire de connexion par-dessus', (await page.locator('#auth-email').count()) === 0);
  check('liste publique : aucune erreur JavaScript', page.errors.length === 0, JSON.stringify(page.errors.slice(0, 3)));
  // faux jeton → message, pas de plantage
  await page.goto(`${SITE}#/l/00000000-0000-0000-0000-000000000000`);
  await page.reload();
  await page.waitForTimeout(2000);
  check('liste publique inconnue : pas de plantage', page.errors.length === 0, JSON.stringify(page.errors.slice(0, 3)));
  await page.context().close();
}
await b.close();
done();
