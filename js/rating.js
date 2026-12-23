// ============================================================================
//  Notes : règles de la note en un seul endroit (V7 : demi-étoiles).
//  Une note vaut 0,5 / 1 / 1,5 … / 5 (par pas de 0,5). Les anciennes notes
//  (1 à 5, entières) sont des notes valides : rien à convertir.
//  Plus tard (glisser le doigt sur les étoiles), seule `ratingFromFraction`
//  aura besoin de changer : tout le reste passe par ces fonctions.
// ============================================================================
import { formatNumber } from './utils.js';

export const RATING_STEP = 0.5;
export const RATING_MIN = 0.5;
export const RATING_MAX = 5;

/** Arrondit au demi-point le plus proche (4,3 → 4,5) et garde le résultat entre 0,5 et 5. null reste null. */
export function roundHalf(value) {
  const n = Number(value);
  if (value == null || !Number.isFinite(n)) return null;
  return Math.min(RATING_MAX, Math.max(RATING_MIN, Math.round(n * 2) / 2));
}

/** Note valide (0,5 à 5 par pas de 0,5) ou null. Ne corrige rien : 3,3 donne null. */
export function validRating(value) {
  const n = Number(value);
  if (value == null || value === '' || !Number.isFinite(n)) return null;
  return n >= RATING_MIN && n <= RATING_MAX && Number.isInteger(n * 2) ? n : null;
}

/** Texte français d'une note : 4 → « 4 », 3,5 → « 3,5 ». */
export function formatRating(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return formatNumber(n, Number.isInteger(n) ? 0 : 1);
}

/** Nombre d'étoiles pleines et présence d'une demi-étoile : 3,5 → { full: 3, half: true }. */
export function splitRating(value) {
  const n = roundHalf(value) ?? 0;
  const full = Math.floor(n);
  return { full, half: n - full >= 0.5 };
}

/**
 * Note correspondant à une position dans une étoile (0 = bord gauche, 1 = bord droit).
 *   n : numéro de l'étoile (1 à 5), halves : demi-étoiles autorisées ?
 * Pile au milieu = étoile entière. Le navigateur arrondit la position du doigt au pixel : sans la petite
 * marge (1 pixel sur une étoile de 44), le milieu donnait 3,5 ou 4 au hasard (iPhone SE).
 */
export function ratingFromFraction(n, fraction, halves = true) {
  return halves && fraction < 0.48 ? n - 0.5 : n;
}

// ---------------------------------------------------------------------------
//  Répartition des notes (statistiques, récap) : une barre par demi-étoile (10 barres).
//  Les anciens récaps déjà enregistrés ont 5 barres (une par étoile entière) : binValue les lit aussi.
// ---------------------------------------------------------------------------
export const DISTRIBUTION_BINS = 10;

/** Compte les notes de la liste : [nb de 0,5, nb de 1, nb de 1,5 … nb de 5]. */
export function distributionOf(list) {
  const bins = new Array(DISTRIBUTION_BINS).fill(0);
  for (const value of list) {
    const n = validRating(value);
    if (n != null) bins[Math.round(n * 2) - 1] += 1;
  }
  return bins;
}

/** Note représentée par la barre i d'une répartition de `length` barres (5 = ancien format). */
export const binValue = (i, length) => (length === DISTRIBUTION_BINS ? (i + 1) / 2 : i + 1);
