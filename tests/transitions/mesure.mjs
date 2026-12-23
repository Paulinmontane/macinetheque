// ============================================================================
//  Banc des transitions (V8, mission 8) : un robot ouvre chaque page, touche chaque bouton, et la sonde
//  (sonde.js) regarde image par image si quelque chose saute, clignote, est coupé net ou reste affiché.
//  Pile locale et compte de test seulement (jamais les vraies données).
//    KEYS_FILE=/tmp/stack/keys.env PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit SHARD=0/3 node tests/transitions/mesure.mjs
//  Variables : ENGINE (webkit | chromium), DEVICE (« iPhone 17 Pro » ; vide = ordinateur), SCHEME (light | dark),
//    SHARD (part i/n des pages), PAGE (pages séparées par des virgules), PER (boutons de même sorte par page),
//    ONLY (seulement les boutons dont le nom ou la classe correspond), MODE (complet | leger : effets allégés), SITE (adresse du site), OUT (fichier JSON du détail).
// ============================================================================
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { user, rest, rpc } from '../social/lib.mjs';
import { installFake, cutOthers, WORLD } from '../tmdb/fake.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const { ENGINE = 'chromium', SCHEME = 'light', SHARD = '0/1', MODE = 'complet', SITE = 'http://localhost:8080/', OUT = '' } = process.env;
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const PER = Number(process.env.PER || 2);
const LATENCY = Number(process.env.LATENCY || 200); // la base répond en 200 ms (réseau de téléphone)
const POSTERS = new URL('../fixtures/posters/', import.meta.url);
const run = Math.random().toString(36).slice(2, 8);
const qid = (id) => `Q${9100000 + id}`;
const QIDS = Object.fromEntries([...WORLD.movies, ...WORLD.series].map((m) => [m.id, qid(m.id)]));
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const art = (i) => `https://affiches.test/p${(i % 8) + 1}.svg`;

// ---------------------------------------------------------------- comptes de test
const mk = async (n) => { const u = await user(`${n}-${run}@test.local`); u.pseudo = `${n}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const add = async (u, o, i = 0) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: ['Agnès Varda'], actors: ['Jean Gabin'], countries: ['France'], year: 2010, runtime: 110, poster_url: art(i), credits_at: new Date().toISOString(), ...o } })).data[0];
const rate = (u, it, rating, watched_on = day(3), more = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on, ...more } });
const [A, B, C] = await Promise.all([mk('trans'), mk('ami'), mk('demande')]);
await rpc(A, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: A.id });
await rpc(C, 'friend_request', { target_pseudo: A.pseudo });
const shares = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
for (const [x, y] of [[A, B], [B, A]]) await rest(x, 'friend_shares', { method: 'POST', body: { owner: x.id, friend: y.id, shares } });
const G = ['Drame', 'Comédie', 'Science-fiction', 'Action', 'Thriller'];
let film0;
for (const [i, m] of WORLD.movies.slice(0, 18).entries()) {
  const it = await add(A, { source_id: qid(m.id), title: m.title, year: Number(m.release_date.slice(0, 4)), genres: [G[i % 5]] }, i); film0 ||= it;
  await rate(A, it, [4, 4, 4.5, 3, 5, 2][i % 6], day(1 + i * 13), i % 3 ? {} : { comment: 'Un commentaire' });
  if (i < 6) await rate(B, await add(B, { source_id: qid(m.id), title: m.title, year: 2001, genres: [G[i % 5]] }, i), 5, day(2));
}
for (let i = 0; i < 9; i += 1) await rate(A, await add(A, { source_id: `Q77${i}${parseInt(run, 36) % 9999}`, title: `Film ex æquo ${i}`, genres: [G[i % 5]] }, i), 4, day(30 + i));
const serie = await add(A, { source: 'tvmaze', source_id: '169', type: 'serie', title: 'Breaking Test', runtime: 47, status: null, seasons_meta: { 1: [[1, 58], [2, 48], [3, 48]], 2: [[1, 47], [2, 47]] } }, 3);
await rate(A, serie, 4.5, day(5)); for (const e of [1, 2, 3]) await rate(A, serie, e === 2 ? null : 4, day(6 + e), { season: 1, episode: e }); await rate(A, serie, 3, day(6), { season: 1 });
for (let i = 0; i < 7; i += 1) { const it = await add(A, { source_id: `Q66${i}${parseInt(run, 36) % 9999}`, title: `Envie ${i}`, year: 2026 }, i); await rest(A, 'watchlist', { method: 'POST', body: { item_id: it.id } }); }
const listId = crypto.randomUUID(); await rest(A, 'lists', { method: 'POST', body: { id: listId, user_id: A.id, name: 'Films de Noël' } });
for (const i of [0, 1, 2]) await rest(A, 'list_items', { method: 'POST', body: { list_id: listId, source: 'wikidata', source_id: qid(WORLD.movies[i].id), type: 'film', title: WORLD.movies[i].title, poster_url: art(i), position: i + 1 } });
await rest(A, 'goals', { method: 'POST', body: { user_id: A.id, kind: 'films', period: 'year', target: 50, title: '50 films' } });
await rest(A, 'user_settings?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: A.id, prefs: { goal: { films: 40 }, providers: [{ id: 8, name: 'Netflix', logo: null }] } } });
await rpc(B, 'recommend_work', { p_friend: A.id, p_work: { source: 'wikidata', source_id: qid(205), type: 'film', title: 'Ocean Test', year: 2001 }, p_message: 'Regarde ça' }).catch(() => {});

// ---------------------------------------------------------------- pages à parcourir
const ALL = ['#/', '#/pour-toi', '#/ce-soir', '#/explorer', '#/amis-ont-aime', '#/a-voir', '#/prochainement', '#/gouts', '#/refus', '#/amis', '#/stats', '#/recaps', '#/reglages', '#/reglages/apparence', '#/reglages/notifications', '#/reglages/appli', '#/reglages/abonnements', '#/reglages/objectif', '#/reglages/statistiques', '#/reglages/actualisation', '#/reglages/compte', '#/reglages/donnees', '#/reglages/apropos', '#/profil', '#/profil/favoris', '#/profil/partage', '#/profil/ami-par-ami', '#/profil/visibilite', '#/profil/fin-annee', '#/profil/bloques', '#/aide', '#/aide/nouveautes', '#/aide/astuces', '#/listes', '#/badges', '#/objectifs', '#/classement', '#/importer', '#/notifications', '#/mentions-legales', '#/recherche/inception',
  `#/liste/${listId}`, `#/profil/${B.id}`, `#/profil/${B.id}/oeuvre/wikidata/${film0.source_id}`, `#/oeuvre/wikidata/${film0.source_id}`, '#/oeuvre/tvmaze/169', `#/oeuvre/wikidata/${qid(205)}`];
const [si, sn] = SHARD.split('/').map(Number);
const PAGES = process.env.PAGE ? process.env.PAGE.split(',').map((p) => ({ film: `#/oeuvre/wikidata/${film0.source_id}`, serie: '#/oeuvre/tvmaze/169', neuf: `#/oeuvre/wikidata/${qid(205)}`, liste: `#/liste/${listId}`, ami: `#/profil/${B.id}`, chez: ALL.find((x) => /^#\/profil\/.*\/oeuvre\//.test(x)) }[p] || p)) : ALL.filter((_, i) => i % sn === si);

// ---------------------------------------------------------------- navigateur
const b = await (ENGINE === 'webkit' ? webkit : chromium).launch();
const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
await ctx.addInitScript(([mode, motion]) => { try { localStorage.setItem('macinetheque:sans-guide', '1'); localStorage.setItem('macinetheque:mouvement', motion); localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode, v: 7 })); } catch { /* rien */ } }, [SCHEME, MODE]);
await ctx.addInitScript({ path: new URL('../fluidite/sonde.js', import.meta.url).pathname });
await ctx.addInitScript({ path: new URL('./sonde.js', import.meta.url).pathname });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => { if (!/ResizeObserver|access control checks/.test(e.message)) errors.push(e.message); });
p.on('dialog', (d) => d.dismiss().catch(() => {}));
await cutOthers(p); await installFake(p, { qids: QIDS });
await p.route(/^https:\/\/affiches\.test\//, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'max-age=3600' }, body: fs.readFileSync(new URL(new URL(r.request().url()).pathname.slice(1), POSTERS)) }));
if (LATENCY) await p.route(/localhost:54321\/rest\/v1\//, async (r) => { await new Promise((ok) => setTimeout(ok, LATENCY)); await r.continue().catch(() => {}); });
await p.goto(SITE);
await p.fill('#auth-email', A.email); await p.fill('#auth-password', 'motdepasse123'); await p.click('button[type=submit]');
await p.waitForSelector('.topbar', { timeout: 20000 });
await p.waitForTimeout(1800);

// (deux pages d'avance dans l'historique : « Retour » puis retour en arrière ne sort jamais du site)
for (const h of ['#/aide', '#/reglages', '#/']) { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(350); }

// ---------------------------------------------------------------- le parcours
const found = new Map(); const detail = [];
const note = (kind, text, where) => { const k = `${kind} | ${text}`; if (!found.has(k)) found.set(k, []); found.get(k).push(where); };
function judge(r, f, where) {
  detail.push({ where, r, f });
  if (!r) return;
  for (const j of r.jumps) note('SAUT', `${j.who.replace(/#\d+$/, '')} (${j.max} px, ${j.n} repères, à ${Math.round(j.t / 50) * 50} ms${j.scroll ? `, défilement ${j.scroll}` : ''})`, where);
  if (r.blinks.length) { const w = r.blinks.sort((x, y) => x.low - y.low)[0]; note('CLIGNOTE', `${r.blinks.length} repères, dont ${w.k} (opacité ${w.low}, ${w.t} ms)`, where); }
  for (const c of r.cuts) note('COUPÉ NET', c, where);
  for (const c of r.pops) note('APPARAÎT D’UN COUP', c, where);
  if (r.empty) note('PAGE VIDE', `${r.empty} ms`, where);
  if (r.loading && r.loading < 300) note('ÉCLAIR DE CHARGEMENT', `${r.loading} ms`, where);
  if (r.left.length) note('RESTE', r.left.join(', '), where);
  if (r.redrawn) note('BOUTON REDESSINÉ', 'le bouton touché est remplacé (sa transition ne se joue pas)', where);
  if (r.first != null && r.first > 100) note('RÉPONSE LENTE', `${Math.round(r.first / 50) * 50} ms`, where);
  if (r.first == null) note('AUCUN EFFET', '', where);
  for (const a of f?.anims || []) if (!a.color && !a.gpu) note('PAS SUR LA PUCE', `${a.target} ${a.name || a.kind} : ${a.why}`, where);
  if (!r.moved && f?.shift > 0.02) note('SAUT DE MISE EN PAGE', `${f.shift} (${(f.shifted || []).slice(0, 3).join(', ')})`, where);
}
const WAIT = Number(process.env.WAIT || 900);
async function press(el, where) {
  await el.evaluate((e) => { e.scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await p.waitForTimeout(120);
  await el.evaluate((e) => { window.__trans.start(e); window.__fluid.start('x'); });
  let ok = true;
  await (DEVICE ? el.tap({ timeout: 900 }) : el.click({ timeout: 900 })).catch(() => { ok = false; });
  await p.waitForTimeout(WAIT);
  const [r, f] = await p.evaluate(() => [window.__trans.stop(), window.__fluid.stop()]).catch(() => [null, null]);
  if (ok) judge(r, f, where);
  return { ok, r };
}
async function act(fn, where, wait = WAIT) {
  await p.evaluate(() => { window.__trans.start(null); window.__fluid.start('x'); });
  await fn().catch(() => {});
  await p.waitForTimeout(wait);
  const [r, f] = await p.evaluate(() => [window.__trans.stop(), window.__fluid.stop()]).catch(() => [null, null]);
  if (r && r.first == null) r.first = 0;
  judge(r, f, where);
}
const SKIP = /déconnecter|supprimer mon compte|supprimer définitivement|tout effacer|administration|bloquer|continuer avec|recharger|exporter|télécharger|copie/i;
const OPEN = '.modal, .fullsheet, .story, .confirm, .ctx, .visit, .nexplain, .badge-pop, .celebrate, .goal-pop';
const info = (el) => el.evaluate((e) => ({ t: (e.getAttribute('aria-label') || e.innerText || e.name || '').trim().replace(/\s+/g, ' ').slice(0, 34), c: `${e.tagName.toLowerCase()}.${String(e.className).split(' ').filter((c) => !/^is-/.test(c)).slice(0, 3).join('.')}`, d: e.disabled, v: !!e.getClientRects().length, on: e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-current') === 'page' })).catch(() => null);
const t0 = Date.now(); const MAX = Number(process.env.MAX || 280000); let n = 0;
const late = () => Date.now() - t0 > MAX;
for (const hash of PAGES) {
  if (late()) { console.log('temps écoulé avant', hash); break; }
  await p.evaluate((x) => { location.hash = x; }, hash);
  await p.waitForTimeout(1500);
  const kinds = new Map(); const done = new Set(); let i = 0;
  while (!late()) {
    const list = await p.$$('#view button, #view a[href], #view summary, #view input[type=checkbox], #view input[type=radio], #view [role=tab], #view [role=switch]');
    if (i >= list.length || i > 160) break;
    const el = list[i]; i += 1;
    const about = await info(el);
    if (!about || about.d || !about.v || about.on || SKIP.test(about.t)) continue;
    if (process.env.ONLY && !new RegExp(process.env.ONLY).test(`${about.t} ${about.c}`)) continue;
    const id = `${about.c}|${about.t}`; if (done.has(id)) continue; done.add(id);
    const same = kinds.get(about.c) || 0; if (same >= PER) continue; kinds.set(about.c, same + 1);
    const where = `${hash} → [${about.t}] ${about.c}`;
    const { ok, r } = await press(el, where); n += 1;
    if (process.env.VERBOSE) console.log(where, ok);
    if (ok && r?.moved) { await act(() => p.evaluate(() => { setTimeout(() => history.back(), 0); }), `${where} ← retour`); if ((await p.evaluate(() => location.hash)) !== hash) { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForTimeout(900); } continue; }
    // bouton à deux états (filtre, interrupteur) : on le remet comme avant, et on regarde aussi ce trajet-là
    if (ok && /^(button\.chip|input|button\.switch|button\.toggle)/.test(about.c) && !(await p.locator(OPEN).count()) && await el.evaluate((e) => e.isConnected).catch(() => false)) await press(el, `${where} ↺`);
    // fenêtre ouverte : ses boutons, puis sa fermeture
    for (let g = 0; g < 3 && await p.locator(OPEN).count(); g += 1) {
      const win = await p.locator(OPEN).last().evaluate((e) => String(e.className).split(' ').slice(0, 2).join('.')).catch(() => '?');
      if (g === 0) {
        const inner = await p.$$('.modal button, .fullsheet button, .visit button, .nexplain button'); const kin = new Map();
        for (const x of inner.slice(0, 24)) {
          const w = await info(x); if (!w || w.d || !w.v || w.on || SKIP.test(w.t) || /supprimer|envoyer|recommander à|inviter|fermer|annuler|plus tard/i.test(w.t)) continue;
          const c = kin.get(w.c) || 0; if (c >= 2) continue; kin.set(w.c, c + 1);
          await press(x, `${where} ⇒ fenêtre ⇒ [${w.t}] ${w.c}`); n += 1;
          if (!(await p.locator(OPEN).count()) || late()) break;
        }
      }
      if (!(await p.locator(OPEN).count())) break;
      const shut = await p.$('.modal button[aria-label="Fermer"], .fullsheet button[aria-label="Fermer"]');
      await act(() => (shut && g === 0 ? (DEVICE ? shut.tap({ timeout: 700 }) : shut.click({ timeout: 700 })).catch(() => {}) : p.keyboard.press('Escape')), `${where} ⇒ fermeture ${win}`, 700);
    }
    if (await p.locator(OPEN).count()) { note('FENÊTRE QUI NE SE FERME PAS', '', where); await p.reload(); await p.waitForTimeout(2500); }
    if ((await p.evaluate(() => location.hash)) !== hash) { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForTimeout(900); }
  }
}
for (const e of new Set(errors)) note('ERREUR JS', e.slice(0, 200), '');
console.log(`\n== ${ENGINE} ${DEVICE || 'ordinateur'} ${SCHEME} ${MODE} ${SHARD} : ${PAGES.length} pages, ${n} appuis, ${Math.round((Date.now() - t0) / 1000)} s`);
for (const [k, w] of [...found].sort((x, y) => (x[0] < y[0] ? -1 : 1))) console.log(`- ${k} ×${w.length}\n     ${w.slice(0, 3).join('\n     ')}`);
if (OUT) fs.writeFileSync(OUT, JSON.stringify(detail));
await b.close();
process.exit(0);
