// ============================================================================
//  Mémoire des pages (V8, mission 8) : ce que la base a déjà répondu pendant cette visite.
//  Une page déjà ouverte (Mes listes, une liste, Amis, le profil d'un ami…) se
//  réaffiche tout de suite, à la même place, sans « Chargement… » d'une fraction de
//  seconde ; la base est relue quand même, et la page ne se redessine que si quelque
//  chose a changé. Gardé dans la page ouverte seulement (rien sur l'appareil), et vidé
//  dès que le compte change.
// ============================================================================
import { state, isNetworkError } from './store.js';

const MAX = 40; // pages gardées au plus (les plus anciennes sont oubliées)
let owner = null;
let kept = new Map(); // nom → { value, text }

function mine() {
  const uid = state.user?.id || null;
  if (uid !== owner) { owner = uid; kept = new Map(); }
  return kept;
}
const textOf = (value) => JSON.stringify(value, (_, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));

/** Oublie les pages dont le nom commence ainsi (après une modification qui les rend fausses). */
export function forget(prefix = '') {
  for (const name of [...mine().keys()]) if (name.startsWith(prefix)) kept.delete(name);
}

/**
 * Montre ce qu'on savait déjà, lit la base, puis montre la réponse si elle est différente.
 *  read  : lit les données (promesse) ; paint(données) : dessine la page
 *  early : montrer d'abord ce qu'on savait (faux pour une actualisation : la page est déjà là)
 *  force : redessiner même si rien n'a changé (après une action : ses boutons étaient grisés)
 * Sans réseau, ce qu'on savait reste affiché ; un refus de la base (liste supprimée, accès retiré) remonte toujours.
 */
export async function showThenRefresh(name, read, paint, { early = true, force = false } = {}) {
  const before = mine().get(name);
  if (early && before) paint(before.value);
  let value;
  try { value = await read(); } catch (error) {
    if (before && !force && isNetworkError(error)) return;
    if (!isNetworkError(error)) kept.delete(name); // refusé ou supprimé entre-temps : on ne le montre plus
    throw error;
  }
  const text = textOf(value);
  mine().delete(name); // (remis en dernier : le plus récent)
  kept.set(name, { value, text });
  if (kept.size > MAX) kept.delete(kept.keys().next().value);
  if (force || !before || before.text !== text) paint(value);
}
