// ============================================================================
//  Thèmes (mots-clés TMDB) : à quel point une œuvre ressemble à mes goûts.
//  Pondération TF-IDF : un thème RARE (« time travel ») compte plus qu'un thème
//  présent partout ; la ressemblance est un cosinus, qui tient compte du nombre
//  de thèmes de l'œuvre (3 thèmes aimés sur 4 > 3 sur 30). Calculs purs.
// ============================================================================
import { NOISE } from '../reco/themes.js';

/**
 * Rareté de chaque thème : `docs` = une liste de thèmes par œuvre (ma collection + les candidats).
 * idf(thème) = ln((N + 1) / (n + 1)) + 1 : 1 pour un thème présent partout, plus pour un thème rare.
 * Un thème inconnu du corpus compte comme le plus rare (`fallback`).
 */
export function makeIdf(docs) {
  const count = new Map();
  let total = 0;
  for (const doc of docs) {
    if (!doc?.length) continue;
    total += 1;
    for (const keyword of new Set(doc)) count.set(keyword, (count.get(keyword) || 0) + 1);
  }
  const map = new Map();
  for (const [keyword, n] of count) map.set(keyword, Math.log((total + 1) / (n + 1)) + 1);
  return { map, total, fallback: Math.log(total + 1) + 1 };
}
const idfOf = (idf, keyword) => idf.map.get(keyword) ?? idf.fallback;

/** Norme du vecteur de goûts (poids × rareté) et thème le plus aimé, gardés sur le profil tant que la rareté ne change pas. */
function profileNorm(themes, idf) {
  if (themes._norm?.idf === idf) return themes._norm;
  let scale = 0.05;
  for (const facet of themes.values()) if (facet.w > scale) scale = facet.w; // le thème le plus aimé = 1
  let sum = 0;
  for (const [keyword, facet] of themes) sum += ((facet.w / scale) * idfOf(idf, keyword)) ** 2;
  themes._norm = { idf, scale, value: Math.sqrt(sum) };
  return themes._norm;
}

/**
 * Ressemblance entre une œuvre (ses thèmes) et mes goûts : de −1 (tout ce qu'elle a, je le fuis)
 * à +1 (tout ce qu'elle a, je l'adore). `best` = le thème aimé qui pèse le plus (sert à expliquer).
 * Renvoie { cos: 0, best: null } si l'œuvre n'a pas de thème connu ou si je n'ai pas de goût de thème.
 */
export function themeMatch(keywords, themes, idf) {
  const list = [...new Set(keywords || [])].filter((keyword) => !NOISE.has(keyword));
  if (!list.length || !themes?.size) return { cos: 0, best: null };
  const { value: pnorm, scale } = profileNorm(themes, idf);
  if (!pnorm) return { cos: 0, best: null };
  let dot = 0;
  let cnorm = 0;
  let best = null;
  for (const keyword of list) {
    const rare = idfOf(idf, keyword);
    cnorm += rare * rare;
    const facet = themes.get(keyword);
    if (!facet) continue;
    const mine = (facet.w / scale) * rare;
    dot += mine * rare;
    if (facet.w > 0 && facet.liked && (!best || mine > best.mine)) best = { keyword, facet, mine };
  }
  const cos = dot / (pnorm * Math.sqrt(cnorm));
  return { cos: Math.max(-1, Math.min(1, cos)), best };
}

/** Les thèmes que j'aime le plus (poids × rareté), pour chercher des œuvres de ces thèmes. */
export function topThemes(themes, idf, count = 3, minWork = 2) {
  return [...themes.entries()]
    .filter(([, facet]) => facet.w > 0 && facet.n >= minWork)
    .map(([keyword, facet]) => ({ keyword, score: facet.w * idfOf(idf, keyword) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((entry) => entry.keyword);
}
