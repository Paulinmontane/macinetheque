// ============================================================================
//  Récaps mensuels et annuels : quels récaps sont disponibles, leurs données
//  (calculées par js/moteur.js) et leur cache dans Supabase (table recaps).
// ============================================================================
import { todayISO } from '../utils.js';
import { state, saveRecap, markRecapSeen } from '../store.js';
import { recap as computeRecap } from '../moteur.js';
import { viewingsOf, availableRecaps, recapSignature, monthName, inPeriod, workKey } from '../stats/core.js';

/** La date du jour (heure de Paris). Les tests peuvent la fixer avec window.__MC_TODAY. */
export function recapToday() {
  return (typeof window !== 'undefined' && window.__MC_TODAY) || todayISO();
}

/** « d’octobre », « de mars » : élision devant une voyelle. */
export function ofMonth(monthKey) {
  const name = monthName(monthKey);
  return /^[aeiouyéèâàô]/i.test(name) ? `d’${name}` : `de ${name}`;
}

/** Titre d'un récap : « Ton mois d’octobre 2026 » / « Ton année ciné 2026 ». */
export function recapTitle(recap) {
  return recap.kind === 'year' ? `Ton année ciné ${recap.key}` : `Ton mois ${ofMonth(recap.key)} ${recap.key.slice(0, 4)}`;
}

/** Nom court : « Octobre 2026 » / « 2026 ». */
export function recapName(recap) {
  if (recap.kind === 'year') return recap.key;
  const name = monthName(recap.key);
  return `${name[0].toUpperCase()}${name.slice(1)} ${recap.key.slice(0, 4)}`;
}

/**
 * Un récap est « déjà vu » s'il a été ouvert. Exception : le récap d'une année
 * ouvert en décembre (version « en cours ») redevient nouveau le 1er janvier,
 * quand sa version définitive arrive.
 */
function isSeen(recap, row) {
  if (!row?.seen_at) return false;
  if (recap.kind !== 'year' || recap.provisional) return true;
  return new Date(row.seen_at) >= new Date(`${Number(recap.key) + 1}-01-01T00:00:00+01:00`);
}

/** « Ton année ciné » est une option (Réglages › Ton année ciné), désactivée tant qu'on ne l'a pas activée. */
export const yearRecapOn = () => state.prefs?.year_recap === true;

/**
 * Récaps disponibles aujourd'hui, du plus récent au plus ancien, avec leur état « déjà vu ».
 * Le bilan de l'année n'en fait partie que s'il est activé ; `withYear` le garde quand même (pour dire qu'il existe).
 */
export function listRecaps({ withYear = yearRecapOn() } = {}) {
  const data = viewingsOf(state.items, state.ratings, state.rev);
  return availableRecaps(data, recapToday())
    .filter((recap) => withYear || recap.kind !== 'year')
    .map((recap) => ({ ...recap, seen: isSeen(recap, state.recaps.get(`${recap.kind}:${recap.key}`)) }));
}

/**
 * Le récap à annoncer sur l'accueil, ou null : seulement les récaps qui
 * viennent de sortir (le mois dernier, l'année en cours en décembre, l'année
 * passée en janvier) et pas encore ouverts. Priorité : l'année terminée, puis
 * le mois, puis l'année « en cours ».
 */
export function pendingRecap() {
  if (!state.v3) return null;
  const today = recapToday();
  const [y, m] = today.split('-').map(Number);
  const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const fresh = listRecaps().filter((r) => !r.seen && (
    (r.kind === 'month' && r.key === lastMonth)
    || (r.kind === 'year' && r.provisional)
    || (r.kind === 'year' && m === 1 && r.key === String(y - 1))));
  const rank = (r) => (r.kind === 'year' && !r.provisional ? 0 : r.kind === 'month' ? 1 : 2);
  return fresh.sort((a, b) => rank(a) - rank(b))[0] || null;
}

/** Texte de la bannière : « Ton récap d’octobre est prêt ». */
export function bannerText(recap) {
  if (recap.kind === 'year') return recap.provisional ? `Ton récap ${recap.key} (en cours) est prêt` : `Ton récap de l’année ${recap.key} est prêt`;
  return `Ton récap ${ofMonth(recap.key)} est prêt`;
}

/**
 * Œuvres de la période dont les acteurs sont connus : quand il en arrive de nouveaux, l'écran « acteur du mois »
 * est à refaire. Seulement celles de la période : sinon un film ajouté aujourd'hui ferait recalculer tous les
 * récaps, même ceux d'il y a deux ans.
 */
function knownCasts(period, cast) {
  const works = new Set();
  for (const row of state.ratings) {
    // (une saison notée en bloc peut compter dans n'importe quelle période, comme dans recapSignature)
    if (!inPeriod(row.watched_on, period) && !(row.season != null && row.episode == null)) continue;
    const item = state.items.get(row.item_id);
    const work = item && workKey(item);
    if (work && cast.has(work)) works.add(work);
  }
  return works.size;
}

// Récaps déjà prêts pendant la visite (compte + période → { signature, data }) : rouvrir la page ne relit rien,
// et ils restent lisibles sans réseau.
const ready = new Map();

/**
 * Données d'un récap : relues de la base si les notes de la période n'ont pas
 * changé depuis le dernier calcul, sinon recalculées puis enregistrées.
 *   cast : distribution des œuvres (pour l'écran « acteur du mois »)
 *   fetchCached(clé) : les données gardées dans la base (js/store.js, readRecaps)
 */
export async function getRecap(recap, cast, { fetchCached }) {
  const period = { kind: recap.kind, key: recap.key };
  const key = `${recap.kind}:${recap.key}`;
  const mine = `${state.user?.id}:${key}`;
  const signature = `${recapSignature(state.ratings, state.items, period)}:${knownCasts(period, cast)}`;
  if (ready.get(mine)?.signature === signature) return { ...ready.get(mine).data, provisional: recap.provisional, fromCache: true };
  if (state.recaps.get(key)?.signature === signature) {
    const data = await fetchCached(key).catch(() => null);
    if (data?.minutes != null) {
      ready.set(mine, { signature, data });
      return { ...data, provisional: recap.provisional, fromCache: true };
    }
  }
  const result = await computeRecap(period, recapToday(), cast);
  if (!result) return null;
  ready.set(mine, { signature, data: result });
  await saveRecap(recap.kind, recap.key, signature, result).catch((error) => console.warn('[Récaps] cache non enregistré :', error.message));
  return { ...result, provisional: recap.provisional, fromCache: false };
}

export { markRecapSeen };
