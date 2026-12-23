// Tests navigateur de la V8, mission 1 : écran « Personnaliser » (Réglages > Apparence), couleurs
// (Noir et blanc, 8 Apple, « Ma couleur ») et icônes de l'écran d'accueil.
// Pile locale + comptes de test, sources de films coupées (jamais de vraies données).
//   iPhone (moteur de Safari) : PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/couleurs/ui.test.mjs
//   Android / ordinateur      : ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour des captures.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, check, done } from '../social/lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'dark';
const run = Date.now().toString(36).slice(-5);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: `${name}_${run}` } }); return u; };
const A = await mk('paulin');
await rest(A, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `QC${run}`, type: 'film', title: 'Dune', year: 2021, genres: [], directors: [], actors: [], countries: [] } });
const savedTheme = async () => (await rest(A, 'user_settings?select=theme')).data?.[0]?.theme || null;

const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const errors = [];
async function open({ stored = null, noSettings = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (stored) await ctx.addInitScript((t) => { try { if (!sessionStorage.getItem('seed')) { sessionStorage.setItem('seed', '1'); localStorage.setItem('macinetheque:theme', JSON.stringify(t)); } } catch {} }, stored);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver/i.test(m.text())) errors.push(m.text()); });
  await cutOthers(p);
  if (noSettings) await p.route(/rest\/v1\/user_settings/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: 'Could not find the table public.user_settings in the schema cache' }) }));
  return p;
}
async function login(p, u) {
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title, #view .empty', { timeout: 20000 });
}
const go = async (p, hash, selector) => { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForSelector(selector, { timeout: 15000 }); await p.waitForTimeout(450); };
const openScreen = async (p) => { await go(p, '#/reglages', '#view .rowlink[data-section="apparence"]'); await p.locator('#view .rowlink[data-section="apparence"]').click(); await p.waitForSelector('#view .perso'); await p.waitForTimeout(450); };
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const shot = async (p, name, full = true) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png`, fullPage: full }); };
const cssVar = (p, name) => p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim().toUpperCase(), name);
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('macinetheque:theme') || 'null'));
const links = (p) => p.evaluate(() => ({ touch: document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'), manifest: document.querySelector('link[rel="manifest"]').getAttribute('href'), favicons: [...document.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute('href')) }));
const press = (p, selector) => p.locator(selector).first().click();
const seg = (p, attr, value) => press(p, `#view .perso .segmented__btn[data-${attr}="${value}"]`);
const fetchOk = (p, url) => p.evaluate(async (u) => (await fetch(u)).status, url);
const isIOS = /iPhone|iPad/.test(DEVICE);
const isAndroid = /Galaxy|Pixel/.test(DEVICE);
const closeMessage = async (p) => { if (isIOS || isAndroid) { await p.waitForSelector('.perso-msg.is-visible'); await press(p, '.perso-msg button'); await p.waitForSelector('.perso-msg', { state: 'detached' }); } };

console.log('\n— 1. Écran « Personnaliser » : réglages d’origine');
const p = await open();
await login(p, A);
await go(p, '#/reglages', '#view .rowlink[data-section="apparence"]');
check('valeur à droite d’Apparence : « Noir et blanc · auto »', (await p.locator('#view .rowlink[data-section="apparence"] .rowlink__value').textContent()) === 'Noir et blanc · auto');
check('au départ, icône d’origine (caméra noir et blanc)', (await links(p)).touch === 'icons/theme/camera-sobre-180.png');
await openScreen(p);
check('adresse #/reglages/apparence', /#\/reglages\/apparence$/.test(p.url()), p.url());
check('en-tête Annuler · Personnaliser · OK', (await p.locator('#view .perso__head').innerText()).replace(/\s+/g, ' ') === 'Annuler Personnaliser OK');
for (const [what, selector] of [['aperçu en direct', '.perso__preview .mini'], ['Apparence (3 choix)', '.segmented__btn[data-mode="auto"]'], ['Couleur (3 types)', '.segmented__btn[data-kind="custom"]'], ['4 dessins', '.perso__design'], ['L’icône suit la couleur', '#perso-follow'], ['Enregistrer', '.perso__save']]) check(`présent : ${what}`, (await p.locator(`#view ${selector}`).count()) >= 1);
check('4 dessins exactement', (await p.locator('#view .perso__design svg').count()) === 4);
check('Noir et blanc choisi, Auto, caméra, « suit la couleur » activé',
  await p.locator('#view .segmented__btn[data-kind="sobre"]').getAttribute('aria-pressed') === 'true'
  && await p.locator('#view .segmented__btn[data-mode="auto"]').getAttribute('aria-pressed') === 'true'
  && await p.locator('#view .perso__design[data-design="camera"]').getAttribute('aria-checked') === 'true'
  && await p.locator('#view #perso-follow').isChecked());
check('pas de couleur Apple ni de curseurs tant qu’on ne les demande pas', !(await p.locator('#view .perso__apple').isVisible()) && !(await p.locator('#view .perso__custom').isVisible()));
if (isIOS) check('message iPhone dans l’écran', /retire le site de l’écran d’accueil/.test(await p.locator('#view .perso__note').textContent()));
check(`mode ${SCHEME} suivi (auto)`, (await p.evaluate(() => document.documentElement.dataset.mode)) === SCHEME);
check('pas de débordement horizontal', await noOverflow(p));
await shot(p, '01-personnaliser');

console.log('\n— 2. Essayer sans enregistrer, puis Annuler');
const before = await stored(p);
await seg(p, 'kind', 'apple');
check('8 couleurs Apple', (await p.locator('#view .perso__swatch').count()) === 8 && await p.locator('#view .perso__apple').isVisible());
await press(p, '#view .perso__swatch[data-preset="vert"]');
const green = SCHEME === 'dark' ? '#30D158' : null;
if (green) check('aperçu en direct : accent vert', (await cssVar(p, '--accent')) === green, await cssVar(p, '--accent'));
else check('aperçu en direct : accent verdi', await p.evaluate(() => { const [r, g, bl] = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().slice(1).match(/../g).map((x) => parseInt(x, 16)); return g > r && g > bl; }));
check('rien d’enregistré pendant l’essai', JSON.stringify(await stored(p)) === JSON.stringify(before) && (await p.evaluate(() => window.MCTheme.get().preset)) === 'sobre');
check('les icônes de la page ne bougent pas pendant l’essai', (await links(p)).touch === 'icons/theme/camera-sobre-180.png');
await shot(p, '02-apple-vert');
await press(p, '#view .perso__head .perso__link');
await p.waitForSelector('#view .settings--home');
check('« Annuler » : retour aux Réglages, couleur d’avant', (await cssVar(p, '--accent')) === (SCHEME === 'dark' ? '#F4F4F5' : '#111113'));
await openScreen(p);
await seg(p, 'kind', 'apple');
await press(p, '#view .perso__swatch[data-preset="rose"]');
await press(p, '.nav__link[href="#/"]:visible');
await p.waitForSelector('#view .card__title, #view .empty');
check('quitter par un autre onglet sans enregistrer : couleur d’avant', (await p.evaluate(() => window.MCTheme.get().preset)) === 'sobre' && ['#F4F4F5', '#111113'].includes(await cssVar(p, '--accent')));

console.log('\n— 3. Contrastes des 8 couleurs (boutons, liens) dans ce mode');
await openScreen(p);
await seg(p, 'kind', 'apple');
for (const id of ['bleu', 'violet', 'rose', 'rouge', 'orange', 'jaune', 'vert', 'graphite']) {
  await press(p, `#view .perso__swatch[data-preset="${id}"]`);
  const r = await p.evaluate(() => { const v = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(); const c = window.MCTheme.contrast; return { ink: c(v('--accent-ink'), v('--accent')), text: c(v('--accent-text'), v('--bg')), accent: c(v('--accent'), v('--bg')), bg: v('--bg') }; });
  check(`${id} : bouton ${r.ink.toFixed(1)}, lien ${r.text.toFixed(1)}, étoiles ${r.accent.toFixed(1)}`, r.ink >= 4.5 && r.text >= 4.5 && r.accent >= 3);
}

console.log('\n— 4. Enregistrer (OK) : couleur, base, icônes, message');
await press(p, '#view .perso__swatch[data-preset="bleu"]');
await press(p, '#view .perso__head .perso__link--ok');
await closeMessage(p);
await p.waitForSelector('#view .settings--home');
await p.waitForTimeout(600);
check('enregistré sur l’appareil', (await stored(p)).preset === 'bleu');
check('enregistré dans le compte (base)', (await savedTheme())?.preset === 'bleu', JSON.stringify(await savedTheme()));
check('« Bleu · auto » à droite d’Apparence', (await p.locator('#view .rowlink[data-section="apparence"] .rowlink__value').textContent()) === 'Bleu · auto');
let l = await links(p);
check('icône iPhone bleue', l.touch === 'icons/theme/camera-bleu-180.png', l.touch);
check('manifeste Android bleu', l.manifest === 'manifests/camera-bleu.webmanifest', l.manifest);
check('un seul favicon, bleu', l.favicons.length === 1 && l.favicons[0] === 'icons/theme/camera-bleu-192.png', JSON.stringify(l.favicons));
for (const url of [l.touch, l.manifest, 'manifests/../icons/theme/camera-bleu-maskable-512.png']) check(`fichier servi : ${url}`, (await fetchOk(p, url)) === 200);

console.log('\n— 5. Dessin « Clap » et « suit la couleur » coupé');
await openScreen(p);
await press(p, '#view .perso__design[data-design="clap"]');
check('les 4 dessins suivent la couleur (bleu)', await p.evaluate(() => [...document.querySelectorAll('#view .perso__design svg path[stroke]')].every((n) => n.getAttribute('stroke') !== '#F4F4F5')));
await press(p, '#view .perso__follow');
check('« suit la couleur » coupé : dessins blancs', await p.evaluate(() => [...document.querySelectorAll('#view .perso__design svg path[stroke]')].every((n) => n.getAttribute('stroke') === '#F4F4F5')));
await press(p, '#view .perso__save');
await closeMessage(p);
await p.waitForSelector('#view .settings--home');
l = await links(p);
check('icône : clap noir et blanc (le site reste bleu)', l.touch === 'icons/theme/clap-sobre-180.png' && (await p.evaluate(() => window.MCTheme.get().preset)) === 'bleu', l.touch);

console.log('\n— 6. « Ma couleur » : curseurs, code, icône dessinée sur place');
await openScreen(p);
await press(p, '#view .perso__follow');
await seg(p, 'kind', 'custom');
check('curseurs, roue et code visibles', await p.locator('#view #perso-hue').isVisible() && await p.locator('#view #perso-lit').isVisible() && await p.locator('#view #perso-wheel').isVisible() && await p.locator('#view #perso-hex').isVisible());
const a1 = await cssVar(p, '--accent');
await p.locator('#view #perso-hue').evaluate((n) => { n.value = 200; n.dispatchEvent(new Event('input', { bubbles: true })); });
await p.waitForFunction((from) => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toUpperCase() !== from, a1, { timeout: 4000 }).catch(() => {});
const a2 = await cssVar(p, '--accent');
check(`curseur de teinte : la couleur change (${a1} → ${a2})`, a1 !== a2);
await p.locator('#view #perso-lit').evaluate((n) => { n.value = 30; n.dispatchEvent(new Event('input', { bubbles: true })); });
await p.waitForTimeout(150);
const r = await p.evaluate(() => { const v = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(); const c = window.MCTheme.contrast; return { text: c(v('--accent-text'), v('--bg')), ink: c(v('--accent-ink'), v('--accent')) }; });
check(`couleur très foncée : ajustée et lisible (lien ${r.text.toFixed(1)}, bouton ${r.ink.toFixed(1)})`, r.text >= 4.5 && r.ink >= 4.5);
check('les curseurs restent où on les a posés', (await p.locator('#view #perso-lit').inputValue()) === '30' && (await p.locator('#view #perso-hue').inputValue()) === '200');
await p.locator('#view #perso-hex').fill('#22CCAA');
await p.waitForTimeout(150);
check('code saisi appliqué', (await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toUpperCase())) !== a2);
await p.locator('#view #perso-hex').blur();
await shot(p, '03-ma-couleur');
await press(p, '#view .perso__save');
await closeMessage(p);
await p.waitForSelector('#view .settings--home');
await p.waitForTimeout(600);
check('enregistré : couleur libre #22CCAA', (await savedTheme())?.accent === '#22CCAA' && (await savedTheme())?.preset === 'custom', JSON.stringify(await savedTheme()));
l = await links(p);
check('icône iPhone dessinée sur place (PNG)', l.touch.startsWith('data:image/png;base64,'), l.touch.slice(0, 40));
const px = await p.evaluate(async (url) => { const img = new Image(); img.src = url; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, img.width, img.height).data; let colored = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 150 && d[i] < 90) colored += 1; return { w: img.width, h: img.height, corner: [d[0], d[1], d[2]].join(','), colored }; }, l.touch);
check(`image 180 × 180, fond sombre, dessin dans la couleur (${px.colored} points)`, px.w === 180 && px.h === 180 && px.corner === '10,10,11' && px.colored > 800, JSON.stringify(px));
check('Android : manifeste de la couleur la plus proche', /^manifests\/clap-(vert|bleu)\.webmanifest$/.test(l.manifest), l.manifest);

console.log('\n— 7. Rechargement : tout reste');
await p.reload();
await p.waitForSelector('.topbar', { timeout: 20000 });
await p.waitForTimeout(800);
check('couleur et dessin gardés', (await stored(p)).accent === '#22CCAA' && (await stored(p)).icon === 'clap');
check('icône dessinée dès l’ouverture de la page', (await links(p)).touch.startsWith('data:image/png'));

console.log('\n— 8. Actualisation pendant un essai : l’essai reste');
await go(p, '#/reglages/apparence', '#view .perso');
await seg(p, 'kind', 'apple');
await press(p, '#view .perso__swatch[data-preset="orange"]');
await rest(A, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `QR${run}`, type: 'film', title: 'Arrival', year: 2016, genres: [], directors: [], actors: [], countries: [] } });
const marker = await p.evaluate(() => { document.querySelector('#view .perso').dataset.before = '1'; return true; });
const refresh = p.locator('.topbar__refresh');
if (await refresh.isVisible()) await refresh.click(); else await p.evaluate(async () => { const m = await import('./js/live.js'); await m.refreshNow({ source: 'button' }); });
await p.waitForTimeout(2500);
check('l’essai orange est toujours là', marker && (await p.locator('#view .perso__swatch[data-preset="orange"]').getAttribute('aria-checked')) === 'true' && (await p.evaluate(() => window.MCTheme.get().preset)) === 'custom', `redessinée : ${(await p.locator('#view .perso[data-before]').count()) === 0}`);
await press(p, '#view .perso__head .perso__link');
await p.waitForSelector('#view .settings--home');

console.log('\n— 9. Ancien thème de couleur → « Ma couleur »');
await rest(A, 'user_settings?user_id=eq.' + A.id, { method: 'PATCH', body: { theme: { preset: 'givre', accent: '#9ABAE6', mode: 'auto', v: 7 } } });
const q = await open({ stored: { preset: 'givre', accent: '#9ABAE6', mode: 'auto', v: 7 } });
await login(q, A);
await openScreen(q);
check('« Ma couleur » choisie avec la couleur d’avant', (await q.locator('#view .segmented__btn[data-kind="custom"]').getAttribute('aria-pressed')) === 'true' && (await q.locator('#view #perso-hex').inputValue()) === '#9ABAE6');

console.log('\n— 10. Sans la table des réglages (migration absente)');
const n = await open({ noSettings: true });
await login(n, A);
await openScreen(n);
check('avertissement « gardé sur cet appareil seulement »', /cet appareil seulement/.test(await n.locator('#view .banner').textContent()));
await seg(n, 'kind', 'apple');
await press(n, '#view .perso__swatch[data-preset="violet"]');
await press(n, '#view .perso__save');
await closeMessage(n);
await n.waitForSelector('#view .settings--home');
check('choix gardé sur l’appareil', (await stored(n)).preset === 'violet');

console.log('\n— 11. Propreté');
check('aucun « null », « undefined », « NaN » affiché', (await badText(n)).length === 0 && (await badText(p)).length === 0);
check('pas de débordement horizontal', await noOverflow(p));
check('aucune erreur dans la console', errors.length === 0, errors.slice(0, 5).join(' | '));
await b.close();
done();
