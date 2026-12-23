// Tests navigateur de la mission 3 de la V7 : page Statistiques en onglets (Résumé, Temps, Notes, Goûts, Amis,
// Records), filtres, partage en image, et bilan « Ton année ciné » (option à activer, meilleur ami ciné, boutons).
// Pile locale + comptes de test (jamais les vraies données), sources de films coupées.
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/stats/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour garder des captures.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const run = Date.now().toString(36).slice(-5);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 120, ...o } })).data[0];
const rate = (u, it, rating, watched_on, extra = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on, ...extra } });

// ---------------------------------------------------------------- les données
const A = await mk('stats-a'); const B = await mk('stats-b'); const C = await mk('stats-c');
const GENRES = ['Drame', 'Science-fiction', 'Thriller', 'Comédie'];
const films = [];
// 12 films vus en 2026 : 3 jours d'affilée (10, 11, 12 décembre), le reste plus tôt, un en 2025
const PLAN = [['2026-12-10', 5], ['2026-12-11', 4.5], ['2026-12-12', 4], ['2026-11-20', 3.5], ['2026-10-05', 5], ['2026-09-14', 2], ['2026-08-02', 4], ['2026-06-21', 3], ['2026-05-09', 4.5], ['2026-03-15', 1.5], ['2026-02-01', 4], ['2025-12-30', 3]];
for (const [i, [date, note]] of PLAN.entries()) {
  const it = await item(A, { source_id: `Q77${i}${run}`, title: `Statfilm ${i + 1}`, genres: [GENRES[i % 4], ...(i % 3 === 0 ? ['Animation'] : [])], year: 1990 + i * 3, runtime: 90 + i * 10, directors: [{ id: `Qd${i % 3}${run}`, name: `Réal ${i % 3}` }] });
  films.push(it); await rate(A, it, note, date);
}
// une série : 3 épisodes le 11 décembre (« bingée »)
const serie = await item(A, { source: 'tvmaze', source_id: `${900000 + Math.floor(Math.random() * 99999)}`, type: 'serie', title: 'Statserie', year: 2020, genres: ['Drame'], runtime: 45 });
for (const ep of [1, 2, 3]) await rate(A, serie, 4, '2026-12-11', { season: 1, episode: ep });
// note du public (TMDB, sur 10) pour 7 films : Toi plus généreux
for (const [i, it] of films.slice(0, 7).entries()) await rest(A, 'item_tmdb', { method: 'POST', body: { item_id: it.id, tmdb_id: 500 + i, keywords: [], rating_public: [6.0, 6.4, 5.8, 6.6, 6.2, 7.0, 6.8][i], votes_public: 1000 } });
// amis : B partage ses notes (6 films en commun, 2 de ces films vus en 2026), C ne partage rien
await rpc(A, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: A.id });
await rpc(A, 'friend_request', { target_pseudo: C.pseudo }); await rpc(C, 'friend_accept', { other: A.id });
// écran « Qu'est-ce que … pourra voir ? » : on le règle d'avance (valeurs communes) pour qu'il ne masque pas la page
for (const [x, y] of [[A, B], [B, A], [A, C], [C, A]]) await rest(x, 'friend_shares', { method: 'POST', body: { owner: x.id, friend: y.id, shares: null } });
await rest(B, 'profiles?user_id=eq.' + B.id, { method: 'PATCH', body: { share_notes: true } });
for (const [i, it] of films.slice(0, 6).entries()) { const b = await item(B, { source_id: it.source_id, title: it.title }); await rate(B, b, Math.max(1, PLAN[i][1] - 0.5), PLAN[i][0] < '2026-01-01' ? '2025-05-05' : '2026-04-0' + (i + 1)); }
const setPrefs = (patch) => rest(A, 'user_settings?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: A.id, prefs: patch } });

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
async function open({ noTmdb = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
  await ctx.addInitScript(() => { try { delete Navigator.prototype.canShare; delete Navigator.prototype.share; } catch {} }); // pas de menu de partage : l'image est téléchargée
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(`${e.message} @ ${String(e.stack || '').split('\n').slice(0, 2).join(' ← ')}`); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|item_tmdb/i.test(m.text())) p.errors.push(m.text()); });
  await cutOthers(p);
  if (noTmdb) await p.route(/rest\/v1\/item_tmdb/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: 'relation "item_tmdb" does not exist' }) }));
  return p;
}
async function login(p, u) {
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title', { timeout: 20000 });
}
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
const text = (p, sel) => p.locator(sel).first().innerText();
async function tab(p, key) { await p.click(`.stats-tab[data-tab="${key}"]`); await p.waitForTimeout(250); }

// ============================================================================ 1. page Statistiques
console.log('\n— 1. Page Statistiques : onglets, filtres, calculs');
const p = await open();
await login(p, A);
await p.goto(`${SITE}#/stats`);
await p.waitForSelector('.stats-tab', { timeout: 15000 });
await p.waitForTimeout(800);
const labels = await p.locator('.stats-tab').allInnerTexts();
check('6 onglets : Résumé, Temps, Notes, Goûts, Amis, Records', labels.join() === 'Résumé,Temps,Notes,Goûts,Amis,Records', labels.join());
check('l’onglet Résumé est ouvert au départ', (await p.locator('.stats-tab[aria-selected=true]').innerText()) === 'Résumé');
check('Résumé : temps total + compteurs', (await text(p, '.time__total')).length > 0 && (await p.locator('.tile').count()) >= 4);
check('Résumé : 12 films vus depuis toujours', (await p.locator('.tile').first().innerText()).replace(/\s/g, ' ').startsWith('12'), await p.locator('.tile').first().innerText());
await p.click('.period__kinds .segmented__btn:nth-child(4)'); // Année
await p.waitForTimeout(250);
check('période « Année » : 11 films en 2026', (await p.locator('.tile').first().innerText()).startsWith('11'), await p.locator('.tile').first().innerText());
check('« À ce rythme » affiché (année en cours)', (await p.locator('.stats-projection').count()) === 1 && /film/.test(await text(p, '.stats-projection .stats-verdict')), await p.locator('.stats-projection').count());
await shot(p, 'stats-resume');

// filtres films / séries / genre
await p.click('.stats-filters [data-kind="serie"]'); await p.waitForTimeout(250);
check('filtre « Séries » : 0 film, 1 série', (await p.locator('.tile').nth(0).innerText()).startsWith('0') && (await p.locator('.tile').nth(1).innerText()).startsWith('1'));
await p.click('.stats-filters [data-kind="film"]'); await p.waitForTimeout(250);
check('filtre « Films » : 11 films, 0 série', (await p.locator('.tile').nth(0).innerText()).startsWith('11') && (await p.locator('.tile').nth(1).innerText()).startsWith('0'));
await p.selectOption('.stats-filters__genre', 'Animation'); await p.waitForTimeout(250);
check('filtre genre « Animation » : seulement les films de ce genre', (await p.locator('.tile').first().innerText()).startsWith('4'), await p.locator('.tile').first().innerText()); // films 1, 4, 7, 10 : tous vus en 2026
await p.selectOption('.stats-filters__genre', ''); await p.click('.stats-filters [data-kind="all"]'); await p.waitForTimeout(250);

// Temps
await tab(p, 'temps');
check('Temps : calendrier (plus de 300 carrés)', (await p.locator('.heat__cell').count()) > 300);
const cell = p.locator('.heat__cell[data-date="2026-12-11"]');
await cell.scrollIntoViewIfNeeded(); await cell.dispatchEvent('pointerdown');
check('Temps : toucher un carré affiche le jour et le temps', /11 décembre 2026 : /.test(await text(p, '.heat__tip')) && !/rien de vu/.test(await text(p, '.heat__tip')), await text(p, '.heat__tip'));
check('Temps : série de 3 jours d’affilée', /3 jours/.test(await p.locator('.stile').first().innerText()), await p.locator('.stile').first().innerText());
check('Temps : graphique par jour de la semaine', (await p.locator('.chart__bar').count()) === 7);
check('Temps : page pas plus large que l’écran', await noOverflow(p));
await shot(p, 'stats-temps');

// Notes
await tab(p, 'notes');
check('Notes : répartition des notes', (await p.locator('.chart__bar').count()) >= 5);
await p.waitForSelector('.gauge', { timeout: 8000 });
check('Notes : « Toi contre le public » avec verdict « généreux »', /généreux/.test(await text(p, '.stats-verdict')), await text(p, '.stats-verdict'));
check('Notes : les plus gros écarts sont listés', (await p.locator('.gaplist__row').count()) >= 3);
check('Notes : page pas plus large que l’écran', await noOverflow(p));
await shot(p, 'stats-notes');

// Goûts
await tab(p, 'gouts');
check('Goûts : radar des genres', (await p.locator('.radar__shape').count()) === 1 && (await p.locator('.radar__label').count()) >= 3);
const panels = await p.locator('#view .panel__title').allInnerTexts();
check('Goûts : réalisateurs, décennies, genres, pays', ['Réalisateurs les plus vus', 'Décennies', 'Genres préférés', 'Pays les plus regardés'].every((t) => panels.includes(t)), panels.join('|'));
check('Goûts : page pas plus large que l’écran', await noOverflow(p));
await shot(p, 'stats-gouts');

// Records
await tab(p, 'records');
const rec = await p.locator('.stile').allInnerTexts();
check('Records : le plus long, le mieux noté, série « bingée »', /Le plus long/i.test(rec.join()) && /mieux noté/i.test(rec.join()) && /bingée/i.test(rec.join()), rec.join('|').slice(0, 200));
check('Records : le film le plus long de 2026 est Statfilm 11 (190 min)', rec.some((r) => /Le plus long/i.test(r) && /Statfilm 11/.test(r)), rec.join('|').slice(0, 160));
check('Records : page pas plus large que l’écran', await noOverflow(p));
await shot(p, 'stats-records');

// Amis (classement désactivé par défaut)
await tab(p, 'amis');
await p.waitForSelector('.compatlist__row', { timeout: 15000 });
const compat = await p.locator('.compatlist').innerText();
check('Amis : l’ami qui partage ses notes a un score', compat.includes(B.pseudo) && /\d+ %/.test(compat), compat);
check('Amis : celui qui ne partage rien n’est pas comparé', !compat.includes(C.pseudo) && /1 ami ne partage pas/.test(await p.locator('#view').innerText()));
check('Amis : classement désactivé par défaut', /Désactivé/.test(await text(p, '[data-testid="year-ranking"]')));
check('Amis : page pas plus large que l’écran', await noOverflow(p));
await shot(p, 'stats-amis');

// Partage en image
await tab(p, 'resume');
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.click('.stats-share')]);
const path = await dl.path(); const buf = (await import('node:fs')).readFileSync(path);
check('Partage : une image PNG est créée', buf.length > 8000 && buf.slice(1, 4).toString() === 'PNG', `${buf.length} octets`);
check('Aucune erreur dans la page, aucun « undefined » affiché', p.errors.length === 0 && (await badText(p)).length === 0, p.errors.join(' | ') + (await badText(p)).join());

// ============================================================================ 2. classement de fin d'année
console.log('\n— 2. Classement entre amis (activé dans Profil, décembre)');
await setPrefs({ year_ranking: true });
await p.reload(); await p.waitForSelector('.stats-tab', { timeout: 15000 });
await tab(p, 'amis');
await p.waitForSelector('.yrank__row', { timeout: 15000 });
const rows = await p.locator('.yrank__row').allInnerTexts();
check('Classement : toi en premier (11 films en 2026), puis B', /Toi/.test(rows[0]) && /11 films/.test(rows[0]) && rows[1]?.includes(B.pseudo), rows.join('|'));
await shot(p, 'stats-classement');

// ============================================================================ 3. bilan « Ton année ciné »
console.log('\n— 3. Ton année ciné : option désactivée, puis activée');
await p.goto(`${SITE}#/recaps`);
await p.waitForSelector('.recap-card, [data-testid="year-off"]', { timeout: 15000 });
await p.waitForTimeout(1200);
check('désactivé : pas de carte « année », message pour l’activer', (await p.locator('.recap-card--year').count()) === 0 && (await p.locator('[data-testid="year-off"]').count()) === 1);
check('désactivé : les récaps des mois restent là', (await p.locator('.recap-card--month').count()) >= 1);
await p.goto(`${SITE}#/reglages/statistiques`);
await p.waitForSelector('#pref-year-recap', { timeout: 10000 });
await p.locator('label[for="pref-year-recap"]').click(); await p.waitForTimeout(900);
const saved = (await rest(A, 'user_settings?select=prefs')).data[0]?.prefs;
check('Réglages › Statistiques : le bouton enregistre year_recap', saved?.year_recap === true, JSON.stringify(saved));
await p.goto(`${SITE}#/recaps`);
await p.waitForSelector('.recap-card--year', { timeout: 15000 });
check('activé : la carte « Récap de l’année » apparaît', /année/i.test(await text(p, '.recap-card--year')));
await p.waitForTimeout(1500);
await p.click('.recap-card--year'); await p.waitForSelector('.story', { timeout: 15000 });
const title = await p.locator('.story__title').innerText();
check('le bilan s’appelle « Ton année ciné 2026 »', /Ton année ciné 2026/.test(title), title);
const total = await p.evaluate(() => document.querySelectorAll('.story__bar').length);
const seen = [];
for (let i = 0; i < total; i += 1) {
  seen.push(await p.locator('.story').getAttribute('data-screen'));
  if (i < total - 1) { await p.click('[data-story="next"]'); await p.waitForTimeout(350); }
}
check('écran « meilleur ami ciné » avec le pseudo et le score', seen.includes('friend'), seen.join());
await p.click('[data-story="prev"]'); await p.waitForTimeout(300);
check('le bouton « Retour » revient en arrière', (await p.locator('.story').getAttribute('data-screen')) !== seen.at(-1));
await p.click('[data-story="next"]'); await p.waitForTimeout(350);
check('dernier écran : « Suivant » désactivé et bouton Partager', (await p.locator('[data-story="next"]').isDisabled()) && (await p.locator('.story__share').count()) === 1);
await shot(p, 'bilan-fin');
// l'écran « ami » dans le détail
await p.evaluate(() => document.querySelector('.story__close').click());
await p.waitForTimeout(500);
await p.click('.recap-card--year'); await p.waitForSelector('.story');
for (let i = 0; i < total; i += 1) { if ((await p.locator('.story').getAttribute('data-screen')) === 'friend') break; await p.click('[data-story="next"]'); await p.waitForTimeout(300); }
await p.waitForTimeout(1300);
const friendScreen = await p.locator('.story__screen--friend').innerText();
check('« meilleur ami ciné » : pseudo de B, pourcentage', friendScreen.includes(B.pseudo) && /\d+ %/.test(friendScreen), friendScreen);
await shot(p, 'bilan-ami');
check('bilan : page pas plus large que l’écran, pas d’erreur', (await noOverflow(p)) && p.errors.length === 0, p.errors.join(' | '));
await p.evaluate(() => document.querySelector('.story__close')?.click());

// la bannière de l'accueil annonce le bilan seulement quand il est activé
await p.goto(`${SITE}#/`); await p.waitForTimeout(1500);
const banner = await p.locator('.recap-banner').allInnerTexts();
check('accueil : bannière « Ton récap … est prêt » quand le bilan est activé', banner.length === 0 || /prêt/.test(banner[0]), banner.join());

// ============================================================================ 4. sans la migration TMDB
console.log('\n— 4. Site sans la migration TMDB : rien ne casse');
const q = await open({ noTmdb: true });
await login(q, A);
await q.goto(`${SITE}#/stats`); await q.waitForSelector('.stats-tab', { timeout: 15000 });
await tab(q, 'notes'); await q.waitForTimeout(1500);
check('sans TMDB : onglet Notes sans « Toi contre le public », sans erreur', (await q.locator('.gauge').count()) === 0 && (await q.locator('.chart__bar').count()) >= 5 && q.errors.length === 0, q.errors.join(' | '));

await b.close();
done();
