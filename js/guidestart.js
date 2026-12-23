// ============================================================================
//  Démarrage du tuto (V8, mission 5), une fois les données vérifiées :
//    1. visite obligatoire pas encore vue en entier (tous les comptes) → la visite ;
//    2. sinon, une mise à jour pas encore montrée → « Quoi de neuf » ;
//    3. dans tous les cas, l'écoute des astuces.
//  (chargé à la demande par js/app.js : il ne retarde pas l'ouverture du site)
// ============================================================================
import { state } from './store.js';
import { refreshGuide, readGuide, updateGuide, listenUse } from './guide.js';
import { startTips } from './tips.js';
import { visitWanted, openVisit } from './views/welcome.js';
import { newsWanted, markNewsSeen, showNews } from './views/help.js';
import { busy } from './live.js';

/** Les tests automatiques des autres pages coupent le tuto (localStorage), comme on coupe le son. */
const muted = () => { try { return localStorage.getItem('macinetheque:sans-guide') === '1'; } catch { return false; } };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Rien d'autre à l'écran (choix de confidentialité, récap, fenêtre…) ? Attend au plus `tries` × 500 ms. */
async function quiet(tries, { typing = true } = {}) {
  for (let i = 0; i < tries; i += 1) {
    if (!document.querySelector('.fullsheet, .modal, .story, .nexplain, .badge-pop, .celebrate, .launch') && !(typing && busy())) return true;
    await wait(500);
  }
  return false;
}

export async function startGuide() {
  if (muted()) return;
  const uid = state.user?.id;
  const same = () => state.user?.id === uid;
  await refreshGuide(); // un autre appareil a pu faire la visite
  if (!same()) return;
  const isNew = !readGuide().start;
  if (isNew) updateGuide((g) => { g.start = new Date().toISOString(); });
  listenUse();
  startTips();
  if (visitWanted()) {
    const fresh = !state.ratings.length && !state.watchlist.size; // compte tout neuf : tout est nouveau, pas de « Quoi de neuf »
    if (!(await quiet(120, { typing: false })) || !same()) return;
    if (fresh) markNewsSeen();
    await openVisit({ required: true });
    return; // « Quoi de neuf » attend la prochaine ouverture
  }
  if (newsWanted()) {
    await wait(1200);
    if (await quiet(20) && same()) showNews();
  }
}
