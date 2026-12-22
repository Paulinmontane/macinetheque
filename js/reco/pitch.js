// ============================================================================
//  V8 mission 3 : petites règles, sans réseau ni écran (testées avec node).
//    - le résumé qui donne envie : les 2 premières phrases ;
//    - la bande-annonce à montrer : en français, sinon en version originale ;
//    - la note d'un ami qui mérite d'être citée dans « Pourquoi pour toi ».
// ============================================================================

// après ces abréviations, le point ne finit pas la phrase
const ABBREVIATIONS = new Set(['m', 'mm', 'mme', 'mlle', 'dr', 'st', 'ste', 'mr', 'mrs', 'ms', 'jr', 'sr', 'prof', 'sgt', 'cpt', 'lt', 'col', 'gen', 'cf', 'vs']);

/** Découpe un texte en phrases (sans couper après « M. », une initiale comme « J. », ou un point suivi d'une minuscule). */
export function sentences(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const out = [];
  let start = 0;
  const end = /[.!?…]+(?:\s*[»”"])?(?=\s|$)/g;
  let match;
  while ((match = end.exec(clean))) {
    const stop = match.index + match[0].length;
    const rest = clean.slice(stop).trimStart();
    if (rest && !/^[\p{Lu}\p{N}«"“(—–-]/u.test(rest)) continue;
    if (match[0] === '.') {
      const word = /(\p{L}+)$/u.exec(clean.slice(start, match.index))?.[1];
      if (word && (ABBREVIATIONS.has(word.toLowerCase()) || (word.length === 1 && /\p{Lu}/u.test(word)))) continue;
    }
    out.push(clean.slice(start, stop).trim());
    start = stop;
  }
  const tail = clean.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/** Les 2 premières phrases (une seule, ou un texte coupé proprement, si elles sont trop longues). */
export function twoSentences(text, max = 320) {
  const list = sentences(text);
  let out = list.slice(0, 2).join(' ');
  if (out.length > max && list.length > 1) out = list[0];
  if (out.length > max) out = `${out.slice(0, out.lastIndexOf(' ', max) > 0 ? out.lastIndexOf(' ', max) : max).replace(/[,;:]$/, '')}…`;
  return out;
}

/**
 * La bande-annonce à proposer parmi les vidéos TMDB : { key, french } ou null.
 * Seulement YouTube, seulement « Trailer » ou « Teaser » ; en français d'abord, sinon en langue originale,
 * puis en anglais ; une bande-annonce avant un teaser, l'officielle avant les autres, la plus ancienne
 * d'abord (pour une série : celle de la 1re saison, sans révéler la suite).
 */
export function pickTrailer(videos, originalLanguage = null) {
  const usable = (videos || []).filter((video) => video && video.site === 'YouTube' && /^[\w-]{6,20}$/.test(video.key || '') && (video.type === 'Trailer' || video.type === 'Teaser'));
  const language = (video) => (video.iso_639_1 === 'fr' ? 3 : video.iso_639_1 === originalLanguage ? 2 : video.iso_639_1 === 'en' ? 1 : 0);
  usable.sort((a, b) => language(b) - language(a)
    || Number(b.type === 'Trailer') - Number(a.type === 'Trailer')
    || Number(!!b.official) - Number(!!a.official)
    || String(a.published_at || '').localeCompare(String(b.published_at || '')));
  const best = usable[0];
  return best ? { key: best.key, french: best.iso_639_1 === 'fr' } : null;
}

/** L'ami qui a le mieux noté cette œuvre, seulement s'il l'a vraiment aimée (4 étoiles ou plus) : { pseudo, rating } ou null. */
export function bestFriendNote(rows) {
  const liked = (rows || []).filter((row) => row && row.pseudo && Number(row.rating) >= 4);
  liked.sort((a, b) => Number(b.rating) - Number(a.rating));
  return liked[0] || null;
}
