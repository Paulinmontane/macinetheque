// Relecture de décembre 2026, partie « social », dans un navigateur : objectif de l'année des Réglages, déconnexion
// et notifications, objectifs d'un ami, double appui, liste, défi, récap, « Mois tenu ».
//   KEYS_FILE=<dossier de la pile>/keys.env SITE_URL=http://localhost:8080/ node tests/revue/social.ui.test.mjs [webkit]
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { login, badText } from '../social/ui.lib.mjs';
import { sansGuide } from '../social/sans-guide.mjs';
import { cutOthers } from '../tmdb/fake.mjs';
const playwright = createRequire('/opt/node22/lib/node_modules/')('playwright');
const { devices } = playwright;

const J = (x) => JSON.stringify(x);
const run = Date.now().toString(36).slice(-6);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const TOUT = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const prefsOf = async (u) => (await rest(u, 'user_settings?select=prefs')).data[0]?.prefs || {};
const setPrefs = (u, prefs) => rest(u, 'user_settings', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: u.id, prefs } });
const goalsOf = async (u) => (await rest(u, 'goals?select=*&order=created_at')).data;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Attend que `read()` vérifie `test` (8 s au plus), et renvoie la dernière valeur lue. */
async function until(read, test) { let v; for (let i = 0; i < 40; i++) { v = await read(); if (test(v)) return v; await wait(200); } return v; }

const [A, B, C, D, E, X] = [await mk('ra'), await mk('rb'), await mk('rc'), await mk('rd'), await mk('re'), await mk('rx')];
await rpc(A, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: A.id });
for (const [a, b] of [[A, B], [B, A]]) await rest(a, 'friend_shares', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { owner: a.id, friend: b.id, shares: TOUT } });
const film = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', type: 'film', source_id: 'Q60834962', title: 'Dune', year: 2021 } })).data[0];
await rest(A, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 4, watched_on: today } });
await rest(B, 'activity', { method: 'POST', body: { user_id: B.id, kind: 'rated', source: 'wikidata', source_id: film.source_id, type: 'film', title: 'Dune', rating: 5 } });
// B n'a pas rouvert le site depuis l'année d'avant ; son objectif de temps est à jour
await rest(B, 'goals', { method: 'POST', body: { user_id: B.id, kind: 'films', period: 'year', target: 50, visible: true, progress: { period: '2020', done: 48, target: 50, streak: 3 } } });
await rest(B, 'goals', { method: 'POST', body: { user_id: B.id, kind: 'minutes', period: 'month', target: 600, visible: true, progress: { period: today.slice(0, 7), done: 450, target: 600, streak: 2 } } });
// anciens réglages remplis pour rien : C rien d'autre ; D a archivé son objectif ; E en a déjà un
await setPrefs(C, { goal: { films: 50 }, goalsMigrated: true });
await setPrefs(D, { goal: { films: 40 }, goalsMigrated: true });
await rest(D, 'goals', { method: 'POST', body: { user_id: D.id, kind: 'films', period: 'year', target: 40, title: 'Objectif de l’année', archived_at: '2026-06-01T10:00:00Z' } });
await setPrefs(E, { goal: { films: 60 }, goalsMigrated: true });
await rest(E, 'goals', { method: 'POST', body: { user_id: E.id, kind: 'films', period: 'year', target: 30, title: 'Trente' } });

const moteur = process.argv[2] || 'chromium';
const b = sansGuide(await playwright[moteur].launch());
/** Une page de téléphone connectée au compte `u`. `prepare` : fonction exécutée avant le site. */
async function ouvrir(u, prepare = null) {
  const ctx = await b.newContext({ ...devices['iPhone 15 Pro'], serviceWorkers: 'block' });
  if (prepare) await ctx.addInitScript(prepare);
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await cutOthers(p);
  await login(p, u);
  p.go = async (hash, sel) => { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForSelector(sel, { timeout: 12000 }); };
  return p;
}
const goalRow = (p) => p.locator('a, button').filter({ hasText: 'Objectif de l’année' }).first().innerText();

try {
  // ------------------------------------------------------------------ Réglages › Objectif de l'année
  let p = await ouvrir(A);
  await p.go('#/reglages/objectif', '#goal-films');
  await p.fill('#goal-films', '50'); await p.getByRole('button', { name: 'Enregistrer' }).click();
  let g = await until(() => goalsOf(A), (l) => l.length === 1);
  check('Réglages : l’objectif de l’année est un vrai objectif', g.length === 1 && g[0].kind === 'films' && g[0].period === 'year' && g[0].target === 50 && !(await prefsOf(A)).goal, J(g));
  await p.fill('#goal-films', '60'); await p.getByRole('button', { name: 'Enregistrer' }).click();
  g = await until(() => goalsOf(A), (l) => l[0]?.target === 60);
  check('… modifié sans en créer un deuxième', g.length === 1 && g[0].target === 60, J(g));
  g = await until(() => goalsOf(A), (l) => l[0]?.progress?.target === 60);
  check('… et sa progression suit', g[0].progress?.done === 1 && g[0].progress?.target === 60, J(g[0].progress));
  await p.go('#/', '.goals-card');
  check('accueil : la barre annoncée par le texte s’affiche', /1 \/ 60 films/.test(await p.locator('.goals-card').first().innerText()), await p.locator('.goals-card').first().innerText());
  await p.go('#/reglages', '.view'); await wait(400);
  check('liste des Réglages : « 60 films »', /60 films/.test(await goalRow(p)), await goalRow(p));
  await p.go('#/reglages/objectif', '#goal-films');
  await p.getByRole('button', { name: 'Retirer l’objectif' }).click();
  g = await until(() => goalsOf(A), (l) => !!l[0]?.archived_at);
  check('« Retirer » l’archive', g.length === 1 && !!g[0].archived_at && await p.inputValue('#goal-films') === '', J(g));

  // ------------------------------------------------------------------ double appui (réseau lent)
  await p.route(/rest\/v1\/(activity_comments|lists)(\?|$)/, async (r) => { if (r.request().method() === 'POST') await wait(600); await r.continue(); });
  await p.go('#/amis', '.feed__row');
  await p.locator('.feed__row .feed__toggle').first().click();
  await p.fill('.feed__row input', 'Trop bien');
  await p.locator('.feed__row button[type=submit]').first().dblclick();
  await p.waitForSelector('.feed__comments li'); await wait(900);
  check('commentaire : un double appui n’en envoie qu’un', (await rest(A, `activity_comments?select=id&user_id=eq.${A.id}`)).data.length === 1 && await p.locator('.feed__comments li').count() === 1);
  check('… et on peut en écrire un autre', await p.locator('.feed__row button[type=submit]').first().isEnabled() && await p.locator('.feed__row input').first().isEnabled());
  await p.go(`#/oeuvre/wikidata/${film.source_id}`, '.list-add');
  await p.locator('.list-add').first().click();
  await p.fill('.picker form input', 'Films de Noël');
  await p.locator('.picker form button').dblclick();
  await p.waitForSelector('.picker', { state: 'detached' }); await wait(600);
  const lists = (await rest(A, 'lists?select=id,name')).data;
  check('nouvelle liste : un double appui n’en crée qu’une, avec le film dedans', lists.length === 1 && (await rest(A, `list_items?select=id&list_id=eq.${lists[0].id}`)).data.length === 1, J(lists));
  // la création échoue (réseau) : le bouton se rallume
  await p.route(/rest\/v1\/lists(\?|$)/, (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  await p.locator('.list-add').first().click();
  await p.fill('.picker form input', 'Autre');
  await p.locator('.picker form button').click(); await wait(500);
  check('… en cas d’échec, « Créer » se rallume', await p.locator('.picker form button').isEnabled());
  await p.keyboard.press('Escape'); await p.unroute(/rest\/v1\/lists(\?|$)/);

  // ------------------------------------------------------------------ « Retirer » d'une liste
  await rest(A, 'list_items', { method: 'POST', body: { list_id: lists[0].id, position: 9, source: 'wikidata', source_id: 'Q1', type: 'film', title: 'Heat' } });
  await p.go(`#/liste/${lists[0].id}`, '.lrow');
  const sub = () => p.locator('.page-head .page-sub').last().innerText();
  const avant = await until(sub, (t) => /^2 œuvres/.test(t));
  await p.locator('.lrow__remove').first().click(); await p.waitForFunction(() => document.querySelectorAll('.lrow').length === 1);
  const apres = await sub();
  await p.locator('.lrow__remove').first().click(); await p.waitForFunction(() => !document.querySelector('.lrow'));
  check('liste : le nombre d’œuvres suit « Retirer »', avant === '2 œuvres · privée' && apres === '1 œuvre · privée' && await sub() === '0 œuvre · privée' && await p.locator('.lrows__empty').isVisible(), J([avant, apres, await sub()]));

  // ------------------------------------------------------------------ objectifs d'un ami
  await p.go(`#/profil/${B.id}`, '.progress-row--goal');
  const rows = (await p.locator('.progress-row--goal').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  check('objectif d’une période finie : 0, sans « d’affilée »', rows.some((t) => t === '50 films cette année 0 / 50'), J(rows));
  check('objectif de temps en heures', rows.some((t) => t === '10 h ce mois-ci 7,5 h / 10 h · 2 d’affilée'), J(rows));
  check('aucun texte interdit, aucune erreur', !(await badText(p)).length && !p.errors.length, J([await badText(p), p.errors]));

  // ------------------------------------------------------------------ défi refusé : pas de défi vide
  const defi = await p.evaluate(async (x) => {
    const m = await import('/js/goals.js');
    const essai = (friends) => m.createChallenge({ title: 'Défi janvier', kind: 'films', starts_on: '2027-01-01', ends_on: '2027-01-31', friends }).then((l) => l.length, (e) => e.message);
    return [await essai([x]), await essai([])];
  }, X.id);
  const defis = (await rest(A, 'challenges?select=id')).data.length;
  check('défi : un ami refusé n’en laisse pas un vide, réessayer en fait un seul', typeof defi[0] === 'string' && defi[1] === 1 && defis === 1, J([defi, defis]));
  await p.context().close();

  // ------------------------------------------------------------------ ancien réglage, repris une fois
  p = await ouvrir(C);
  g = await until(() => goalsOf(C), (l) => l.length > 0);
  check('réglage rempli pour rien : repris', g.length === 1 && g[0].target === 50, J(g));
  await until(() => prefsOf(C), (x) => !x.goal);
  await p.go('#/objectifs', '.goal-items'); await rest(C, `goals?user_id=eq.${C.id}`, { method: 'DELETE' });
  await p.reload(); await p.waitForSelector('.topbar'); await wait(2500);
  check('… une seule fois : supprimé ensuite, il ne revient pas', !(await goalsOf(C)).length && !(await prefsOf(C)).goal, J(await prefsOf(C)));
  await p.context().close();
  for (const [u, nom, n] of [[D, 'objectif archivé exprès : pas refait', 40], [E, 'objectif déjà là : pas de double', 30]]) {
    p = await ouvrir(u); await until(() => prefsOf(u), (x) => !x.goal); await wait(800);
    g = await goalsOf(u);
    check(nom, g.length === 1 && g[0].target === n && !!g[0].archived_at === (u === D) && !(await prefsOf(u)).goal, J([g, await prefsOf(u)]));
    if (u === E) { await p.go('#/reglages', '.view'); await wait(400); check('Réglages montre l’objectif créé dans la page Objectifs', /30 films/.test(await goalRow(p)), await goalRow(p)); }
    await p.context().close();
  }

  // ------------------------------------------------------------------ « Se déconnecter » et notifications
  // faux abonnement de l'appareil, gardé dans la page (partagé par les comptes qui s'y connectent)
  const faux = (() => {
    const KEY = 'test:abonnement';
    const sub = { get endpoint() { return localStorage.getItem(KEY); }, unsubscribe: async () => { localStorage.removeItem(KEY); return true; } };
    const registration = { pushManager: { getSubscription: async () => (localStorage.getItem(KEY) ? sub : null) }, addEventListener() {}, update: async () => {}, waiting: null, installing: null, active: null };
    window.Notification = window.Notification || class {};
    window.PushManager = window.PushManager || class {};
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' });
    Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { get ready() { return localStorage.getItem('test:sw-muet') ? new Promise(() => {}) : Promise.resolve(registration); }, register: async () => registration, getRegistration: async () => registration, getRegistrations: async () => [registration], addEventListener() {}, controller: null } });
  });
  const abonne = async (page, u) => {
    const endpoint = `https://push.social.test/${u.pseudo}`;
    await page.evaluate((x) => localStorage.setItem('test:abonnement', x), endpoint);
    await rest(u, 'push_subscriptions', { method: 'POST', body: { endpoint, user_id: u.id, p256dh: 'x', auth: 'x' } });
    return endpoint;
  };
  const lignes = async (u) => (await rest('service', `push_subscriptions?select=endpoint&user_id=eq.${u.id}`)).data.length;
  const appareil = async (page) => { await page.go('#/reglages/notifications', '.nset__device:not(:empty)'); await wait(700); return page.locator('.nset__device').innerText(); };
  const quitter = async (page) => { await page.go('#/reglages/compte', '.account__email'); const t = Date.now(); await page.getByRole('button', { name: 'Se déconnecter' }).click(); await page.waitForSelector('#auth-email', { timeout: 15000 }); return Date.now() - t; };
  const connecter = async (page, u) => { await page.fill('#auth-email', u.email); await page.fill('#auth-password', 'motdepasse123'); await page.click('button[type=submit]'); await page.waitForSelector('.topbar', { timeout: 20000 }); };

  p = await ouvrir(A, faux);
  await abonne(p, A);
  check('appareil abonné à mon compte : « reçoit tes notifications »', /reçoit tes notifications/.test(await appareil(p)), await appareil(p));
  // session terminée sans le bouton : l'abonnement ne bouge pas, et un autre compte ne le prend pas pour le sien
  await p.evaluate(async () => { const { sb } = await import('/js/supabase.js'); await sb.auth.signOut({ scope: 'local' }); });
  await p.waitForSelector('#auth-email');
  check('session finie toute seule : l’appareil reste abonné', await lignes(A) === 1 && await p.evaluate(() => !!localStorage.getItem('test:abonnement')));
  await connecter(p, B);
  check('un autre compte sur le même appareil : « ne reçoit pas encore tes notifications »', /ne reçoit pas encore/.test(await appareil(p)), await appareil(p));
  await quitter(p); await connecter(p, A);
  await rest(A, `push_subscriptions?user_id=eq.${A.id}`, { method: 'DELETE' }); await abonne(p, A);
  const vite = await quitter(p);
  const reste = [await until(() => lignes(A), (n) => n === 0), await until(() => p.evaluate(() => localStorage.getItem('test:abonnement')), (x) => !x), vite];
  check('« Se déconnecter » : plus d’abonnement, ni dans la base ni sur l’appareil', reste[0] === 0 && !reste[1] && vite < 3000, J(reste));
  // base muette pour l'abonnement : la déconnexion n'attend pas plus de 3 s
  await connecter(p, A); await abonne(p, A);
  await p.route(/rest\/v1\/push_subscriptions/, () => {});
  const lent = await quitter(p);
  check('… même si la base ne répond pas, en 3 s au plus', lent < 4500 && !(await until(() => p.evaluate(() => localStorage.getItem('test:abonnement')), (x) => !x)), lent);
  await p.unroute(/rest\/v1\/push_subscriptions/);
  await connecter(p, B); await p.evaluate(() => localStorage.setItem('test:sw-muet', '1')); await p.reload(); await p.waitForSelector('.topbar');
  const muet = await quitter(p);
  check('… et sans service worker non plus', muet < 4500, muet);
  await p.context().close();
} finally { await b.close(); }
done();
