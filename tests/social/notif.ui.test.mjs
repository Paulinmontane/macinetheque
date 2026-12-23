// Tests navigateur (Playwright) des notifications V5 : réglages, écran explicatif, centre, cloche, sw.js.
import { sansGuide } from './sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { user, rest, rpc, check, done } from './lib.mjs';
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const SITE = process.env.SITE_URL || 'http://localhost:8080/';
const SHOTS = (process.env.SHOTS_DIR || '/tmp/macinetheque-shots') + '/'; fs.mkdirSync(SHOTS, { recursive: true });
const run = Date.now().toString(36);
const IGNORE = /Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket/i;

async function mkUser(name) {
  const u = await user(`${name}-${run}@test.local`);
  await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: `${name}${run}`.slice(0, 24) } });
  // notifications de démonstration : aujourd'hui, hier, il y a 5 jours (dont une lue)
  const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 5, 0, 0); return d.toISOString(); };
  const items = [
    ['friends', 'a1', 'Nouvelle demande d’ami', 'Léa veut devenir ton ami.', '#/amis', day(0, 10), null],
    ['series', 'tvmaze:1:S02E01', 'Nouvelle saison · Dark', 'S02E01 « Début » est sorti le 03/12/2026.', '#/oeuvre/tvmaze/1', day(0, 9), null],
    ['recaps', 'month:2026-11', 'Ton récap est prêt', 'Ton mois de novembre en images : touche pour le voir.', '#/recaps?ouvrir=month:2026-11', day(1, 18), null],
    ['goals', 'presque:x:2026-12', 'Objectif presque atteint', 'Plus que 3 jours : encore 2 films pour « Dix films » (8/10).', '#/objectifs', day(1, 8), null],
    ['releases', 'film:Q1', 'Sortie au cinéma', '« Dune » sort aujourd’hui.', '#/oeuvre/wikidata/Q1', day(5, 12), day(5, 13)],
  ];
  for (const [kind, ref, title, body, url, created, read] of items) {
    await rpc('service', 'notify', { uid: u.id, kind, ref, title, body, url });
    await rest('service', `notifications?user_id=eq.${u.id}&ref=eq.${encodeURIComponent(ref)}`, { method: 'PATCH', body: { created_at: created, read_at: read } });
  }
  return u;
}
const prefsOf = async (u) => (await rest('service', `notification_prefs?user_id=eq.${u.id}`)).data[0];

async function openPage(b, { phone, light, sw = false, oldIos = false }) {
  // iPhone 13 de Playwright = iOS 15 : on prend un iOS récent (18.1), sauf demande contraire
  const iphone = { ...devices['iPhone 13'], userAgent: oldIos ? devices['iPhone 13'].userAgent : devices['iPhone 13'].userAgent.replace(/OS 15_0/, 'OS 18_1') };
  const ctx = await b.newContext({ ...(phone ? iphone : { viewport: { width: 1280, height: 900 } }), colorScheme: light ? 'light' : 'dark', serviceWorkers: sw ? 'allow' : 'block' });
  if (light) await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'givre', accent: '#9ABAE6', mode: 'light' })); } catch {} });
  // navigateur « neuf » : rien encore demandé ; on compte les demandes d'autorisation (refusées ici)
  if (!sw) await ctx.addInitScript(() => {
    window.__asked = 0;
    if (!('Notification' in window)) return;
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => window.__perm || 'default' });
    Notification.requestPermission = async () => { window.__asked += 1; window.__perm = 'denied'; return 'denied'; };
  });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) page.errors.push(m.text()); });
  return page;
}
async function login(page, u) {
  await page.goto(SITE);
  await page.fill('#auth-email', u.email);
  await page.fill('#auth-password', 'motdepasse123');
  await page.click('button[type=submit]');
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.waitForSelector('.nbell', { state: 'attached', timeout: 10000 }); // la cloche de l'en-tête (js/app.js)
}
const bad = async (page, scope = 'body') => (await page.locator(scope).first().innerText()).match(/\b(null|undefined|NaN)\b|\[object /g) || [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const b = sansGuide(await chromium.launch());
for (const conf of [{ name: 'ordinateur', phone: false, light: false }, { name: 'iPhone 13', phone: true, light: false }, { name: 'iPhone 13 clair', phone: true, light: true }, { name: 'ordinateur clair', phone: false, light: true }]) {
  const tag = `[${conf.name}]`;
  const u = await mkUser(`nui${conf.phone ? 'p' : 'd'}${conf.light ? 'l' : ''}`);
  const page = await openPage(b, conf);
  await login(page, u);

  // ---- cloche
  await page.waitForFunction(() => document.querySelector('.nbell__count')?.textContent === '4', null, { timeout: 8000 }).catch(() => {});
  check(`${tag} cloche : 4 non lues`, await page.locator('.nbell__count').innerText() === '4' && await page.locator('.nbell').isVisible());

  // ---- réglages
  await page.goto(`${SITE}#/reglages/notifications`);
  await page.waitForSelector('.nset .nset__type');
  await page.waitForSelector('.nset__device:not(:empty)');
  const section = page.locator('.nset');
  check(`${tag} réglages : 11 types, Tout couper, heures calmes, résumé`, await page.locator('.nset__type').count() === 11 && await page.locator('.nset__alloff').count() === 1 && await page.locator('#notify-quiet-start').count() === 1 && await page.locator('#notify-hour').count() === 1);
  check(`${tag} réglages : aucun null/undefined affiché`, (await bad(page, '.nset')).length === 0);
  const deviceText = await page.locator('.nset__device').innerText();
  if (conf.phone) {
    check(`${tag} iPhone (Safari, pas installé) : explication écran d’accueil`, /écran d’accueil/.test(deviceText), deviceText);
    await page.locator('.nset__device button').click();
    await page.waitForSelector('.nexplain.is-visible');
    const t = await page.locator('.nexplain').innerText();
    check(`${tag} écran plein écran : étapes Partager → Sur l’écran d’accueil, iOS 16.4`, /Partager/.test(t) && /Sur l’écran d’accueil/.test(t) && /16\.4/.test(t));
    const box = await page.locator('.nexplain').boundingBox();
    const vp = page.viewportSize();
    check(`${tag} écran explicatif plein écran`, box.width >= vp.width - 1 && box.height >= vp.height - 1);
    await page.screenshot({ path: `${SHOTS}notif-explain-${conf.name.replace(/ /g, '-')}.png` });
    await page.locator('.nexplain .btn--primary').click();
    await page.waitForSelector('.nexplain', { state: 'detached' });
  } else {
    check(`${tag} ordinateur : « Activer sur cet appareil » proposé, rien demandé au lancement`, /pas encore/.test(deviceText) && await page.evaluate(() => window.__asked) === 0, deviceText);
  }
  // pas de débordement horizontal
  check(`${tag} pas de défilement horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  // changer le canal Amis → « Seulement dans l'appli » (V8 : toucher le nom ouvre les détails)
  const friends = page.locator('.nset__type[data-kind=friends]');
  await friends.locator('.nset__name').click();
  await friends.getByRole('button', { name: 'Seulement dans l’appli' }).click();
  await wait(1200);
  check(`${tag} canal « Seulement dans l’appli » enregistré`, (await prefsOf(u))?.types?.friends?.channel === 'app');
  await page.locator('.nset__type[data-kind=recaps] .nset__name').click();
  await page.locator('.nset__type[data-kind=recaps]').getByRole('button', { name: 'Résumé du jour' }).click();
  await wait(1200);
  check(`${tag} fréquence « Résumé du jour » enregistrée`, (await prefsOf(u))?.types?.recaps?.freq === 'daily');
  // couper un type
  await page.locator('.nset__type[data-kind=system] .switch').click();
  await wait(900);
  check(`${tag} type « Système » coupé`, (await prefsOf(u))?.types?.system?.on === false && await page.locator('.nset__type[data-kind=system].is-off').count() === 1);
  // heures calmes / résumé
  await page.selectOption('#notify-quiet-start', '23');
  await page.selectOption('#notify-hour', '19');
  await wait(1200);
  const p1 = await prefsOf(u);
  check(`${tag} heures calmes 23 h et résumé 19 h enregistrés`, p1?.quiet_start === 23 && p1?.digest_hour === 19, p1);
  // Tout couper
  await page.locator('.nset__alloff').click();
  await wait(900);
  check(`${tag} « Tout couper » enregistré`, (await prefsOf(u))?.all_off === true && await page.locator('.nset__types.is-muted').count() === 1);
  // réactiver les notifications (première activation de la visite) → écran explicatif (jamais la demande directe)
  await page.locator('.nset__alloff').click();
  await page.waitForSelector('.nexplain.is-visible', { timeout: 5000 }).catch(() => {});
  const ex = await page.locator('.nexplain').innerText().catch(() => '');
  check(`${tag} activer une notification → écran explicatif d’abord`, conf.phone ? /écran d’accueil/.test(ex) : /Recevoir des notifications/.test(ex) && /10 par jour/.test(ex), ex);
  if (!conf.phone) {
    await page.screenshot({ path: `${SHOTS}notif-explain-${conf.name.replace(/ /g, '-')}.png` });
    await page.getByRole('button', { name: 'Plus tard' }).click();
    await page.waitForSelector('.nexplain', { state: 'detached' });
    check(`${tag} « Plus tard » : aucune autorisation demandée`, await page.evaluate(() => window.__asked) === 0);
    // « Activer sur cet appareil » → écran → Continuer → demande du navigateur (refusée) → chemin pour réactiver
    await page.getByRole('button', { name: 'Activer sur cet appareil' }).click();
    await page.waitForSelector('.nexplain.is-visible');
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.waitForFunction(() => /refusées/.test(document.querySelector('.nexplain')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
    check(`${tag} refus : écran « Notifications refusées » avec le chemin pour réactiver`, await page.evaluate(() => window.__asked) === 1 && /cadenas/.test(await page.locator('.nexplain').innerText()));
    await page.locator('.nexplain .btn--primary').click();
    await page.waitForSelector('.nexplain', { state: 'detached' });
    check(`${tag} refus : la ligne de l’appareil explique comment réactiver`, /refusé/.test(await page.locator('.nset__device').innerText()));
  } else {
    await page.locator('.nexplain .btn--primary').click();
    await page.waitForSelector('.nexplain', { state: 'detached' });
  }
  // un autre type réactivé : l'écran n'est pas reproposé dans la même visite
  await page.locator('.nset__type[data-kind=system] .switch').click();
  await wait(1200);
  check(`${tag} écran explicatif proposé une seule fois par visite`, await page.locator('.nexplain').count() === 0 && (await prefsOf(u))?.types?.system?.on === true);
  // « Tester » sur un type « Seulement dans l'appli » → arrive dans le centre
  await friends.getByRole('button', { name: 'Tester' }).click();
  await page.waitForFunction(() => /centre de notifications/.test(document.querySelector('.nset .notify__status')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
  check(`${tag} « Tester » (Amis, dans l’appli) → centre de notifications`, /centre de notifications/.test(await page.locator('.nset .notify__status').innerText()), await page.locator('.nset .notify__status').innerText());
  await page.locator('.nset').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}notif-settings-${conf.name.replace(/ /g, '-')}.png`, fullPage: true });

  // ---- centre de notifications
  await page.goto(`${SITE}#/notifications`);
  await page.waitForTimeout(500);
  await page.waitForSelector('.nitem:not(.nitem--skeleton)');
  const dates = await page.locator('.ncenter__date').allInnerTexts();
  check(`${tag} centre : regroupé par jour (Aujourd’hui, Hier, autre jour)`, dates.length === 3 && /Aujourd/i.test(dates[0]) && /Hier/i.test(dates[1]), dates);
  check(`${tag} centre : 6 notifications (dont le test), 5 non lues`, await page.locator('.nitem').count() === 6 && await page.locator('.nitem.is-unread').count() === 5);
  check(`${tag} centre : aucun null/undefined affiché`, (await bad(page, '#view')).length === 0);
  await page.waitForFunction(() => document.querySelector('.nbell__count')?.textContent === '5', null, { timeout: 8000 }).catch(() => {});
  check(`${tag} cloche mise à jour après le test (5)`, await page.locator('.nbell__count').innerText() === '5');
  await page.screenshot({ path: `${SHOTS}notif-center-${conf.name.replace(/ /g, '-')}.png`, fullPage: true });
  // toucher la demande d'ami → lue + écran Amis
  await page.locator('.nitem', { hasText: 'Léa veut devenir' }).click();
  await page.waitForFunction(() => location.hash === '#/amis', null, { timeout: 5000 }).catch(() => {});
  check(`${tag} toucher → ouvre #/amis`, await page.evaluate(() => location.hash) === '#/amis');
  await wait(800);
  check(`${tag} toucher → marquée lue dans la base`, !!(await rest('service', `notifications?user_id=eq.${u.id}&ref=eq.a1`)).data[0]?.read_at);
  await page.waitForFunction(() => document.querySelector('.nbell__count')?.textContent === '4', null, { timeout: 8000 }).catch(() => {});
  check(`${tag} cloche : 4 après lecture`, await page.locator('.nbell__count').innerText() === '4');
  // « Tout marquer comme lu »
  await page.goto(`${SITE}#/notifications`);
  await page.waitForTimeout(400);
  await page.waitForSelector('.nitem:not(.nitem--skeleton)');
  await page.getByRole('button', { name: 'Tout marquer comme lu' }).click();
  await page.waitForFunction(() => !document.querySelector('.nitem.is-unread'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('.nbell__count')?.hidden, null, { timeout: 8000 }).catch(() => {});
  check(`${tag} « Tout marquer comme lu » : plus de non lues, cloche sans chiffre`, await page.locator('.nitem.is-unread').count() === 0 && await page.locator('.nbell__count').isHidden() && (await rest('service', `notifications?user_id=eq.${u.id}&read_at=is.null`)).data.length === 0);
  check(`${tag} aucune erreur console`, page.errors.length === 0, page.errors.join(' | '));
  await page.context().close();
}

// ---- iPhone avec iOS 15 : message « mets à jour »
{
  const u = await mkUser('nold');
  const page = await openPage(b, { phone: true, light: false, oldIos: true });
  await login(page, u);
  await page.goto(`${SITE}#/reglages/notifications`);
  await page.waitForSelector('.nset__device:not(:empty)');
  check('[iPhone iOS 15] message : il faut iOS 16.4 ou plus', /16\.4/.test(await page.locator('.nset__device').innerText()));
  await page.context().close();
}

// ---- sw.js : toucher une notification ouvre la bonne adresse dans la fenêtre déjà ouverte
{
  const u = await mkUser('nsw');
  const page = await openPage(b, { phone: false, light: false, sw: true });
  await login(page, u);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // la page est maintenant contrôlée par le service worker
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.evaluate(() => { window.__sansRechargement = true; });
  const sw = page.context().serviceWorkers()[0] || await page.context().waitForEvent('serviceworker');
  // page qui n'écoute pas les messages : navigate() suffit
  await sw.evaluate(() => openFromNotification('#/objectifs'));
  await page.waitForFunction(() => location.hash === '#/objectifs', null, { timeout: 5000 }).catch(() => {});
  check('[sw.js] sans écoute des messages : navigate() ouvre #/objectifs sans recharger', await page.evaluate(() => location.hash === '#/objectifs' && window.__sansRechargement === true));
  await page.evaluate(() => import('/js/views/notifications.js')); // l'écoute des messages (comme dans app.js)
  await sw.evaluate(() => openFromNotification('#/recaps?ouvrir=month:2026-11'));
  await page.waitForFunction(() => location.hash === '#/recaps?ouvrir=month:2026-11', null, { timeout: 5000 }).catch(() => {});
  check('[sw.js] fenêtre ouverte : bonne adresse, sans recharger la page', await page.evaluate(() => location.hash) === '#/recaps?ouvrir=month:2026-11' && await page.evaluate(() => window.__sansRechargement === true));
  // aucune fenêtre ouverte → nouvelle fenêtre à la bonne adresse
  const ctx = page.context();
  const blank = await ctx.newPage(); await blank.goto('about:blank');
  await page.close();
  // (hors d'un vrai toucher de notification, le navigateur refuse openWindow : on vérifie qu'on y arrive bien)
  const err = await sw.evaluate(() => openFromNotification('#/amis').then(() => 'ouvert', (e) => `${e.name}: ${e.message}`));
  check('[sw.js] aucune fenêtre du site ouverte : nouvelle fenêtre demandée (openWindow)', err === 'ouvert' || /window/i.test(err), err);
  await ctx.close();
}
await b.close();
done();
