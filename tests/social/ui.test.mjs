// Tests dans le navigateur : suggestions de pseudos, écran de choix à chaque nouvel ami,
// confidentialité, profil, vue détaillée, fil (réactions, commentaires), iPhone, mode clair.
import { user, rest, rpc, check, done } from './lib.mjs';
import { browser, open, login, badText, SITE } from './ui.lib.mjs';
import fs from 'node:fs';
const run = Date.now().toString(36).slice(-5);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const A = await mk('jorys'), B = await mk('romain'), C = await mk('lea');
// données d'A : un film noté et commenté, une série en cours (S01 vue, S02E01)
const film = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Dune', year: 2021, genres: ['Science-fiction'] } })).data[0];
const serie = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: '17861', type: 'serie', title: 'Dark', seasons_meta: { 1: [[1, 50], [2, 50], [3, 50]], 2: [[1, 50], [2, 50], [3, 50]] } } })).data[0];
await rest(A, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 5, comment: 'Chef-d’œuvre', watched_on: '2026-11-20' } });
for (const ep of [1, 2, 3]) await rest(A, 'ratings', { method: 'POST', body: { item_id: serie.id, season: 1, episode: ep, rating: 4, watched_on: `2026-11-2${ep}` } });
await rest(A, 'ratings', { method: 'POST', body: { item_id: serie.id, season: 2, episode: 1, watched_on: '2026-11-25' } });
// C est amie de B (pour « amis en commun »)
await rpc(B, 'friend_request', { target_pseudo: C.pseudo }); await rpc(C, 'friend_accept', { other: B.id });
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: C.id, shares: null } });
await rest(C, 'friend_shares', { method: 'POST', body: { owner: C.id, friend: B.id, shares: null } });

const b = await browser();
const shots = process.env.SHOTS_DIR || '/tmp/macinetheque-shots'; fs.mkdirSync(shots, { recursive: true });
// ---- C cherche « jor » : A proposé, sans email
const pc = await open(b);
await login(pc, C);
await pc.goto(`${SITE}#/amis`);
// (début du pseudo seulement ; assez long pour ne pas tomber sur les comptes des passages précédents : 10 propositions au plus)
await pc.fill('input[aria-label="Pseudo de ton ami"]', A.pseudo.slice(0, -1));
await pc.waitForSelector('.pseudo__row', { timeout: 8000 });
const sugg = await pc.locator('.pseudo__list').innerText();
check('suggestions de pseudos pendant la frappe', sugg.includes(A.pseudo), sugg);
check('jamais d’email dans les suggestions', !sugg.includes('@'));
// ---- A cherche « rom » : B proposé ; un tap envoie la demande
const pa = await open(b);
await login(pa, A);
await pa.goto(`${SITE}#/amis`);
await pa.fill('input[aria-label="Pseudo de ton ami"]', B.pseudo);
await pa.waitForSelector('.pseudo__row', { timeout: 8000 });
await pa.keyboard.press('ArrowDown');
await pa.keyboard.press('Enter');
await pa.waitForTimeout(800);
check('un tap envoie la demande', (await rest(B, 'notifications?kind=eq.friends')).data.some((n) => /veut devenir/.test(n.body)));
// ---- B accepte : écran plein écran « Qu'est-ce que … pourra voir ? »
const pb = await open(b, { phone: true });
await login(pb, B);
await pb.goto(`${SITE}#/amis`);
await pb.getByRole('button', { name: 'Accepter', exact: true }).click();
await pb.waitForSelector('.fullsheet.is-visible', { timeout: 8000 });
check('écran « Qu’est-ce que … pourra voir ? » après acceptation', (await pb.locator('.fullsheet__title').innerText()).includes(A.pseudo));
await pb.screenshot({ path: `${shots}/choix-ami-iphone.png` });
await pb.getByRole('button', { name: /Tout partager avec cette personne/ }).click();
await pb.waitForTimeout(600);
const bShares = (await rest(B, `friend_shares?friend=eq.${A.id}`)).data[0];
check('« Tout partager » en un tap', bShares && (bShares.shares === null ? false : Object.values(bShares.shares).every(Boolean)), JSON.stringify(bShares));
// ---- A : à l'ouverture, l'écran apparaît aussi (A n'a pas encore choisi) → « Choisir moi-même » → notes seulement
await pa.reload();
await pa.waitForSelector('.fullsheet.is-visible', { timeout: 10000 });
check('l’écran s’affiche aussi chez celui qui a demandé', (await pa.locator('.fullsheet__title').innerText()).includes(B.pseudo));
await pa.getByRole('button', { name: /Choisir moi-même/ }).click();
await pa.locator('.fullsheet label[for$="-notes"]').click();
await pa.locator('.fullsheet label[for$="-comments"]').click();
await pa.getByRole('button', { name: 'Confirmer' }).click();
await pa.waitForTimeout(600);
const aShares = (await rest(A, `friend_shares?friend=eq.${B.id}`)).data[0]?.shares;
check('« Choisir moi-même » : notes + commentaires seulement', aShares?.notes && aShares?.comments && !aShares.progress && !aShares.stats, JSON.stringify(aShares));

// ---- B ouvre le profil d'A : notes visibles, séries en cours non
await pb.goto(`${SITE}#/profil/${A.id}`);
await pb.waitForSelector('#view .profile__head', { timeout: 8000 });
let txt = await pb.locator('#view').innerText();
check('profil d’ami : dernières notes visibles', txt.includes('Dernières notes') && txt.includes('Dune'));
check('profil d’ami : séries en cours masquées (non partagées)', !txt.includes('En cours'));
check('profil d’ami : rappel de ce qu’il voit de moi', /voit de toi/.test(txt));
await pb.evaluate(() => window.scrollTo(0, 300));
// (le clic fait d'abord apparaître la carte à l'écran, ce qui peut faire défiler : la position à retrouver
//  est celle du moment où l'on quitte le profil, notée juste avant le clic)
const dune = pb.locator('#view .profile__section .card__link', { hasText: 'Dune' }).first();
await dune.scrollIntoViewIfNeeded();
await pb.waitForTimeout(300);
const y0 = await pb.evaluate(() => window.scrollY);
await dune.click();
await pb.waitForSelector('#view .friendwork__compare', { timeout: 8000 });
txt = await pb.locator('#view').innerText();
check('vue détaillée : note de l’ami et son commentaire', txt.includes('5/5') && txt.includes('Chef-d’œuvre'));
check('vue détaillée : ma colonne « Pas encore vu » + boutons', txt.includes('Pas encore vu') && txt.includes('Ajouter à ma liste à voir') && /noter/.test(txt));
await pb.screenshot({ path: `${shots}/oeuvre-ami-iphone.png`, fullPage: true });
await pb.locator('#view .back').click();
await pb.waitForSelector('#view .profile__head', { timeout: 8000 });
await pb.waitForTimeout(300);
const y1 = await pb.evaluate(() => window.scrollY);
check('retour : même position sur le profil', Math.abs(y1 - y0) < 40, `${y0} → ${y1}`);
// adresse directe d'une œuvre non partagée (séries en cours) : rien
await pb.goto(`${SITE}#/profil/${A.id}/oeuvre/tvmaze/17861`);
await pb.waitForTimeout(1500);
txt = await pb.locator('#view').innerText();
check('adresse directe : épisodes notés visibles (notes partagées), épisode vu non noté masqué (en cours non partagé)', txt.includes('S01E01') && !txt.includes('S02E01'));

// ---- A ouvre son profil (V7 : onglet Profil de « Moi ») : ce que ses amis voient + badge ; séries en cours dans l'aperçu
await pa.goto(`${SITE}#/profil`);
await pa.waitForSelector('#view .me--home', { timeout: 8000 });
check('mon profil : badge Privé / Partagé visible', (await pa.locator('#view [data-testid=privacy-badge]').count()) === 1);
await pa.goto(`${SITE}#/profil/partage`); // V7 : rangé comme sur l'iPhone, une page par réglage
await pa.waitForSelector('#profil-partage', { timeout: 8000 });
txt = await pa.locator('#view').innerText();
check('mon profil : partie « Ce que tes amis voient »', txt.includes('Ce que tes amis voient'));
await pa.goto(`${SITE}#/profil?apercu=tous`);
await pa.waitForSelector('#view .profile__preview', { timeout: 8000 });
await pa.goto(`${SITE}#/profil/${A.id}`);
await pa.waitForSelector('#view .me--home', { timeout: 8000 });
check('mon propre profil par son adresse → onglet Profil', (await pa.locator('#view .subnav--two [aria-current="page"]').textContent()) === 'Profil');
// ---- page Confidentialité : « Tout partager », puis aperçu comme un ami
await pa.goto(`${SITE}#/confidentialite`);
await pa.waitForSelector('#view .privacy__preset');
check('9 interrupteurs', (await pa.locator('#view .privacy__list .privacy__row').count()) === 9);
await pa.getByRole('button', { name: 'Recommandé', exact: true }).click();
await pa.waitForTimeout(500);
const prof = (await rest(A, `profiles?user_id=eq.${A.id}`)).data[0];
check('« Recommandé » = tes stats (tes favoris se voient déjà), pas tes notes ni tes commentaires (V8)', prof.share_stats && !prof.share_notes && !prof.share_recent && !prof.share_comments);
await pa.goto(`${SITE}#/profil/ami-par-ami`); // V7 : « Ami par ami » a sa propre page
await pa.waitForSelector('#view .privacy__friends');
check('exception de Romain affichée', (await pa.locator('#view .privacy__friends').innerText()).includes('Exception'));
await pa.goto(`${SITE}#/confidentialite`);
await pa.waitForSelector('#view [data-testid=preview]');
await pa.click('#view [data-testid=preview]');
await pa.waitForSelector('#view .profile__preview');
txt = await pa.locator('#view').innerText();
check('aperçu « comme un ami » fidèle (Chiffres clés visibles, pas les notes)', txt.includes('Chiffres clés') && !txt.includes('Terminés'), txt.slice(0, 600));
await pa.screenshot({ path: `${shots}/apercu-ordi.png`, fullPage: true });

// ---- fil : A publie une activité, B la voit, réagit et commente
await rest(A, `friend_shares?owner=eq.${A.id}&friend=eq.${B.id}`, { method: 'PATCH', body: { shares: { notes: true, comments: true, activity: true } } });
await rest(A, 'activity', { method: 'POST', body: { user_id: A.id, kind: 'finished', source: 'tvmaze', source_id: '17861', type: 'serie', title: 'Dark' } });
await pb.goto(`${SITE}#/amis`);
await pb.waitForSelector('#view .feed__row', { timeout: 8000 });
check('fil : « a terminé Dark »', (await pb.locator('#view .feed').innerText()).includes('a terminé Dark'));
await pb.locator('#view .feed__react').first().click();
await pb.waitForTimeout(500);
check('réaction enregistrée', (await rest(B, 'activity_reactions')).data.length === 1);
await pb.locator('#view .feed__toggle').first().click();
await pb.fill('.feed__thread input', 'Trop bien la fin !');
await pb.locator('#view .feed__thread button[type=submit]').click();
await pb.waitForTimeout(800);
check('commentaire publié et affiché', (await pb.locator('#view .feed__comments').innerText()).includes('Trop bien la fin'));
await pb.screenshot({ path: `${shots}/fil-iphone.png`, fullPage: true });

// ---- fil : une note corrigée se corrige chez l'ami (même ligne, réaction gardée), une note retirée disparaît
const noter = (rating) => pa.evaluate(async ([id, r]) => { const s = await import('/js/store.js'); await s.saveRating(s.state.items.get(id), {}, { rating: r }); }, [film.id, rating]);
const mesNotes = async () => { await pa.waitForTimeout(700); return (await rest('service', `activity?user_id=eq.${A.id}&kind=eq.rated&select=id,rating,title`)).data; };
await noter(2);
const [premiere] = await mesNotes();
await rest(B, 'activity_reactions', { method: 'POST', body: { activity_id: premiere?.id, user_id: B.id, emoji: 'coeur' } });
await noter(4.5);
const corrigees = await mesNotes();
check('fil : note corrigée de 2 à 4,5 → la même ligne, avec la nouvelle note', premiere?.rating === 2 && corrigees.length === 1 && corrigees[0].id === premiere.id && corrigees[0].rating === 4.5, JSON.stringify({ premiere, corrigees }));
await rest(A, `activity?id=eq.${premiere.id}`, { method: 'PATCH', body: { title: 'Autre titre' } });
await rest(B, `activity?id=eq.${premiere.id}`, { method: 'PATCH', body: { rating: 1 } });
const intacte = (await mesNotes())[0];
check('fil : je ne corrige que la note, et personne ne corrige à ma place', intacte.title === 'Dune' && intacte.rating === 4.5, JSON.stringify(intacte));
await noter(null);
check('fil : note retirée → la ligne disparaît', (await mesNotes()).length === 0);

// ---- mode clair + iPhone : pages principales sans erreur ni « null »
const pl = await open(b, { phone: true, light: true });
await login(pl, A);
for (const hash of ['#/profil', '#/confidentialite', '#/amis', `#/profil/${B.id}`]) {
  await pl.goto(`${SITE}${hash}`);
  await pl.waitForTimeout(1500);
  const bad = await badText(pl);
  const overflow = await pl.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(`clair iPhone ${hash} : pas de texte cassé ni de défilement horizontal`, !bad.length && !overflow, `${bad.join(',')} overflow=${overflow}`);
}
await pl.goto(`${SITE}#/confidentialite`); await pl.waitForTimeout(1200);
await pl.screenshot({ path: `${shots}/confidentialite-clair-iphone.png`, fullPage: true });
for (const [name, p] of [['C', pc], ['A', pa], ['B', pb], ['clair', pl]]) check(`aucune erreur JavaScript (${name})`, !p.errors.length, p.errors.join(' | '));
await b.close();
done();
