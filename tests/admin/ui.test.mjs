// V5 mission 3 dans le navigateur : bandeau de notation intelligent, pubs,
// administration (recherche, sans pub, interrupteur global, bannissement).
// Pile locale + site local (SITE_URL), puis :
//   KEYS_FILE=<pile>/keys.env node tests/admin/ui.test.mjs
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
const run = Date.now().toString(36).slice(-5);
const shots = process.env.SHOTS_DIR || '/tmp/macinetheque-shots'; fs.mkdirSync(shots, { recursive: true });
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const ADM = await mk('patron'), U = await mk('ugo'), V = await mk('vera');
execSync(`PGPASSWORD=postgres psql -h 127.0.0.1 -U postgres -qc "insert into public.admins (user_id, permanent) values ('${ADM.id}', true) on conflict do nothing"`);
await rpc(ADM, 'admin_set_site_ads', { ads_enabled: true, close_friends_free: true });

// Dark (TVMaze 17861) : 10 + 8 + 8 épisodes. U a vu S01E01 et S01E02.
const META = { 1: [[1, 52], [2, 45], [3, 46], [4, 48], [5, 46], [6, 51], [7, 52], [8, 50], [9, 55], [10, 57]], 2: [[1, 54], [2, 55], [3, 56], [4, 61], [5, 56], [6, 55], [7, 58], [8, 58]], 3: [[1, 62], [2, 60], [3, 57], [4, 64], [5, 64], [6, 59], [7, 69], [8, 73]] };
const dark = (await rest(U, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: '17861', type: 'serie', title: 'Dark', numbering: 'original', seasons_meta: META } })).data[0];
for (const ep of [1, 2]) await rest(U, 'ratings', { method: 'POST', body: { item_id: dark.id, season: 1, episode: ep, rating: 4, watched_on: '2026-11-2' + ep } });

const b = await browser();
const hintText = async (p) => ((await p.locator('.rate-hint:not([hidden])').count()) ? (await p.locator('.rate-hint').innerText()) : '');
const openDark = async (p) => { await p.goto(`${SITE}#/oeuvre/tvmaze/17861`); await p.waitForSelector('.seasons .season, .seasons details, .seasons h3', { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(800); };

// ================================================================ bandeau de notation
const pu = await open(b, { phone: true });
await login(pu, U);
await openDark(pu);
let t = await hintText(pu);
check('bandeau : « Tu as vu S01E03 ? » après S01E02', /Tu as vu S01E03/.test(t), t);
await pu.locator('.rate-hint__date summary').click();
check('bandeau : date pré-remplie à aujourd’hui', (await pu.locator('.rate-hint .chipbtn[aria-pressed=true]').innerText().catch(() => '')).includes('Aujourd'));
await pu.screenshot({ path: `${shots}/bandeau-episode-iphone.png` });
await pu.locator('.rate-hint .star').nth(3).click(); // 4 étoiles, un seul appui
await pu.waitForTimeout(1500);
const s1e3 = (await rest(U, `ratings?item_id=eq.${dark.id}&season=eq.1&episode=eq.3`)).data[0];
check('un appui : S01E03 enregistré avec 4★ et la date du jour', s1e3?.rating === 4 && !!s1e3?.watched_on, JSON.stringify(s1e3));
t = await hintText(pu);
check('le bandeau passe à S01E04', /Tu as vu S01E04/.test(t), t);
await pu.locator('.rate-hint').getByRole('button', { name: 'Vu, sans note' }).click();
await pu.waitForTimeout(1500);
check('« Vu, sans note » : S01E04 vu sans note', (await rest(U, `ratings?item_id=eq.${dark.id}&season=eq.1&episode=eq.4`)).data[0]?.rating === null);
// toute la saison 1 vue
for (const ep of [5, 6, 7, 8, 9, 10]) await rest(U, 'ratings', { method: 'POST', body: { item_id: dark.id, season: 1, episode: ep, watched_on: '2026-11-30' } });
await pu.reload(); await openDark(pu);
t = await hintText(pu);
check('saison finie sans note → « Noter la saison 1 ? »', /Noter la saison 1/.test(t), t);
await pu.locator('.rate-hint .star').nth(4).click();
await pu.waitForTimeout(1500);
check('note de saison enregistrée (5★)', (await rest(U, `ratings?item_id=eq.${dark.id}&season=eq.1&episode=is.null`)).data[0]?.rating === 5);
t = await hintText(pu);
check('puis « Tu as vu S02E01 ? »', /Tu as vu S02E01/.test(t), t);
// « À reprendre » sur l'accueil : même calcul
await pu.goto(`${SITE}#/`); await pu.waitForSelector('.resume-card', { timeout: 15000 }).catch(() => {});
await pu.waitForTimeout(1500);
check('À reprendre (accueil) propose aussi S02E01', /S02E01/.test(await pu.locator('.resume').innerText().catch(() => '')));
// saisons 2 et 3 notées → série entière vue sans note globale
for (const season of [2, 3]) await rest(U, 'ratings', { method: 'POST', body: { item_id: dark.id, season, rating: 4, watched_on: '2026-12-01' } });
await openDark(pu); await pu.reload(); await openDark(pu);
t = await hintText(pu);
check('série vue sans note globale → « Noter Dark ? »', /Noter Dark/.test(t), t);
await pu.screenshot({ path: `${shots}/bandeau-serie-iphone.png` });
await pu.getByRole('button', { name: 'Plus tard' }).click();
check('« Plus tard » : le bandeau disparaît', (await hintText(pu)) === '');
await pu.reload(); await openDark(pu);
check('… et revient à la visite suivante', /Noter Dark/.test(await hintText(pu)));
await pu.getByRole('button', { name: 'Ne plus proposer pour cette série' }).click();
await pu.waitForTimeout(1200);
await pu.reload(); await openDark(pu);
check('« Ne plus proposer » : plus jamais (même après rechargement)', (await hintText(pu)) === '');
const prefs = (await rest(U, 'user_settings')).data?.[0]?.prefs;
check('« Ne plus proposer » enregistré dans les réglages du compte', prefs?.noRateHint?.includes('tvmaze:17861'), JSON.stringify(prefs));
check('le bandeau ne bloque rien : la note de la série reste modifiable', (await pu.locator('#ma-note .star').count()) === 5);

// ================================================================ pubs
await pu.goto(`${SITE}#/`); await pu.waitForTimeout(1500);
check('pubs : visibles par défaut sur l’accueil', (await pu.locator('.ad-slot[data-place=accueil]').count()) === 1);
const box = await pu.locator('.ad-slot').boundingBox();
check('emplacement à hauteur fixe (112 px)', Math.round(box?.height) === 112, JSON.stringify(box));
await pu.screenshot({ path: `${shots}/pub-accueil-iphone.png`, fullPage: true });
await pu.goto(`${SITE}#/pour-toi`); await pu.waitForTimeout(1500);
check('pubs : visibles dans « Pour toi »', (await pu.locator('.ad-slot[data-place=pour-toi]').count()) === 1);
await openDark(pu);
check('jamais de pub sur une fiche (notation)', (await pu.locator('.ad-slot').count()) === 0);
await pu.goto(`${SITE}#/recaps`); await pu.waitForTimeout(800);
check('jamais de pub dans les récaps', (await pu.locator('.ad-slot').count()) === 0);
check('pas de bannière cookies avec les pubs « maison »', (await pu.locator('.consent').count()) === 0);
check('aucun texte « null/undefined » (iPhone)', (await badText(pu)).length === 0);

// ================================================================ admin
const pa = await open(b);
pa.on('dialog', (d) => d.accept()); // confirmations natives (débannir)
await login(pa, ADM);
await pa.goto(`${SITE}#/`); await pa.waitForTimeout(1200);
check('admin : jamais de pub', (await pa.locator('.ad-slot').count()) === 0);
await pa.goto(`${SITE}#/admin`);
await pa.waitForSelector('.admin__tabs');
await pa.getByRole('tab', { name: /Utilisateurs/ }).click();
await pa.fill('input[aria-label="Chercher un utilisateur"]', 'u');
let rows = await pa.locator('.admin__table tbody').innerText();
check('recherche dès 1 caractère', rows.includes(U.pseudo));
await pa.fill('input[aria-label="Chercher un utilisateur"]', `ugo_${run}`);
rows = await pa.locator('.admin__table tbody').innerText();
check('recherche instantanée : seul le bon compte', rows.includes(U.pseudo) && !rows.includes(V.pseudo));
await pa.fill('input[aria-label="Chercher un utilisateur"]', '');
await pa.getByRole('button', { name: 'Avec pub' }).click();
check('filtre « Avec pub » : U oui, l’admin non', (await pa.locator('.admin__table tbody').innerText()).includes(U.pseudo) && !(await pa.locator('.admin__table tbody').innerText()).includes(ADM.pseudo));
await pa.getByRole('button', { name: 'Tous' }).click();
await pa.fill('input[aria-label="Chercher un utilisateur"]', U.pseudo);
await pa.locator('.admin__row').first().click();
await pa.waitForSelector('.admin__sheet');
check('fiche : « Publicités : oui »', (await pa.locator('.admin__sheet').innerText()).includes('Publicités : oui'));
await pa.locator('label[for=admin-ad_free]').click();
await pa.waitForTimeout(1200);
check('interrupteur « Sans pub » → enregistré par la base', (await rpc(U, 'my_ads')).data?.show === false);
await pu.goto(`${SITE}#/`); await pu.reload(); await pu.waitForSelector('.topbar'); await pu.waitForTimeout(1500);
check('U ne voit plus de pub après rechargement', (await pu.locator('.ad-slot').count()) === 0);
await pa.screenshot({ path: `${shots}/admin-fiche.png`, fullPage: true });
await pa.locator('label[for=admin-ad_free]').click(); await pa.waitForTimeout(1000);
// onglet Pubs : interrupteur global
await pa.getByRole('button', { name: /Tous les utilisateurs/ }).click();
await pa.getByRole('tab', { name: 'Pubs' }).click();
await pa.locator('label[for=site-ads_enabled]').click(); await pa.waitForTimeout(1200);
check('interrupteur global coupé → plus de pub pour U', (await rpc(U, 'my_ads')).data?.show === false);
await pa.screenshot({ path: `${shots}/admin-pubs.png`, fullPage: true });
await pa.locator('label[for=site-ads_enabled]').click(); await pa.waitForTimeout(1200);
check('rallumé → U a de nouveau des pubs', (await rpc(U, 'my_ads')).data?.show === true);

// ================================================================ bannissement
const pv = await open(b, { phone: true, light: true });
await login(pv, V);
await pa.getByRole('tab', { name: /Utilisateurs/ }).click();
await pa.fill('input[aria-label="Chercher un utilisateur"]', V.pseudo);
await pa.locator('.admin__row').first().click();
await pa.getByRole('button', { name: 'Bannir…' }).click();
check('1re confirmation : formulaire avec motif', await pa.locator('.admin__ban').isVisible());
await pa.fill('.admin__ban-reason', 'Insultes');
await pa.getByRole('button', { name: 'Oui, bannir' }).click();
await pa.waitForTimeout(1500);
check('fiche : « banni » + motif', /Insultes/.test(await pa.locator('.admin__sheet').innerText()));
// V était connectée : à la prochaine actualisation, elle est déconnectée
await pv.reload();
await pv.waitForSelector('.auth', { timeout: 15000 }).catch(() => {});
await pv.waitForTimeout(800);
let vt = await pv.locator('body').innerText();
check('V (déjà connectée) est déconnectée avec « Ton compte a été suspendu »', vt.includes('Ton compte a été suspendu'), vt.slice(0, 200));
await pv.fill('#auth-email', V.email); await pv.fill('#auth-password', 'motdepasse123'); await pv.click('button[type=submit]');
await pv.waitForTimeout(1500);
vt = await pv.locator('body').innerText();
check('nouvelle connexion refusée : « Ton compte a été suspendu »', vt.includes('Ton compte a été suspendu') && !(await pv.locator('.topbar').count()), vt.slice(0, 200));
await pv.screenshot({ path: `${shots}/suspendu-iphone-clair.png` });
await pa.getByRole('button', { name: 'Débannir' }).click();
await pa.waitForTimeout(1500);
await login(pv, V);
check('débannie : V se reconnecte', (await pv.locator('.topbar').count()) === 1);
// V a des refus « compte_suspendu » attendus (requêtes en cours au moment du bannissement)
const errs = [...pu.errors, ...pa.errors, ...pv.errors.filter((e) => !/compte_suspendu/.test(e))];
check('aucune erreur JavaScript', errs.length === 0, JSON.stringify(errs).slice(0, 400));
await b.close();
done();
