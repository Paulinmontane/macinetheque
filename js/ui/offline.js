// ============================================================================
//  Bandeau « Hors ligne · Réessayer » (V7 mission 4).
//
//  Sans réseau, le site reste utilisable avec la copie des données gardée sur
//  l'appareil (js/localdata.js) : on parcourt sa collection et on note (les
//  notes attendent sur l'appareil, js/store.js, puis partent toutes seules au
//  retour du réseau). Ce petit bandeau sobre, sous l'en-tête, le dit :
//    « Hors ligne · 1 note en attente   [Réessayer] »
//  puis, au retour du réseau : « 1 note envoyée, tout est à jour. » (3 s).
// ============================================================================
import { h } from '../utils.js';
import { pendingCount, flushPending } from '../store.js';

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
let bar = null;
let label = null;
let button = null;
let doneTimer = 0;
let lastOffline = null; // la dernière vérification auprès de Supabase a échoué faute de réseau (null = pas encore vérifié)
let refresh = null; // actualisation du site (js/live.js), donnée au démarrage

/** Le bandeau (créé une fois ; replacé dans l'ossature à chaque reconnexion). */
export function offlineBar({ onRetry } = {}) {
  refresh = onRetry || refresh;
  if (!bar) {
    label = h('span', { class: 'offbar__text' });
    button = h('button', { class: 'offbar__btn', type: 'button', onClick: retry }, 'Réessayer');
    bar = h('div', { class: 'offbar', role: 'status', 'aria-live': 'polite', hidden: true }, label, button);
  }
  paint();
  return bar;
}

/** Le site sait-il qu'il est hors ligne ? (le navigateur le dit, ou Supabase n'a pas répondu) */
export const isOffline = () => (globalThis.navigator?.onLine === false) || lastOffline === true;

/** Une vérification auprès de Supabase a réussi (online) ou échoué faute de réseau.
 *  La première réussite (au démarrage) envoie aussi les notes restées en attente d'une visite précédente. */
export function reportNetwork(online) {
  if (lastOffline === !online) return;
  lastOffline = !online;
  if (online) sendPending(); else paint();
}

function paint(message = '') {
  if (!bar) return;
  const pending = pendingCount();
  const offline = isOffline();
  if (message) { label.textContent = message; button.hidden = true; bar.hidden = false; bar.classList.remove('is-off'); return; }
  if (!offline && !pending) { bar.hidden = true; return; }
  clearTimeout(doneTimer);
  bar.hidden = false;
  bar.classList.toggle('is-off', offline);
  label.textContent = offline
    ? `Hors ligne${pending ? ` · ${plural(pending, 'note en attente', 'notes en attente')}` : ''}`
    : `${plural(pending, 'note en attente d’envoi', 'notes en attente d’envoi')}`;
  button.hidden = false;
  button.textContent = offline ? 'Réessayer' : 'Envoyer';
}

/** Envoie les notes en attente, puis dit le résultat quelques secondes. */
async function sendPending() {
  const before = pendingCount();
  if (!before) { paint(); return; }
  const { sent, left } = await flushPending().catch(() => ({ sent: 0, left: before }));
  if (sent && !left) {
    paint(`${plural(sent, 'note envoyée', 'notes envoyées')}, tout est à jour.`);
    clearTimeout(doneTimer);
    doneTimer = setTimeout(() => paint(), 3000);
  } else paint();
}

async function retry() {
  const stillOff = () => { button.textContent = 'Toujours coupé'; setTimeout(() => paint(), 1800); };
  if (globalThis.navigator?.onLine === false) { stillOff(); return; }
  button.disabled = true;
  try {
    const result = refresh ? await refresh() : { ok: true };
    lastOffline = !result?.ok && (!!result?.offline || globalThis.navigator?.onLine === false);
    if (lastOffline) stillOff(); else await sendPending();
  } finally { button.disabled = false; }
}

// le navigateur prévient quand le réseau revient ou se coupe
globalThis.addEventListener?.('online', () => { lastOffline = false; sendPending().then(() => refresh?.()).catch(() => {}); });
globalThis.addEventListener?.('offline', () => paint());
globalThis.addEventListener?.('mc:pending', () => paint());
