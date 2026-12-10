// ============================================================================
//  Thèmes des œuvres (mots-clés TMDB) : calculs purs, sans réseau.
//
//  Un « thème » est un mot-clé TMDB en anglais (« time travel », « heist »…). Le profil
//  de goûts donne un poids à chaque thème (voir js/reco/profile.js) ; ici on mesure à
//  quel point une œuvre candidate ressemble à ce profil, avec une pondération TF-IDF :
//    - un thème RARE (« time travel », présent dans peu d'œuvres) compte plus
//      qu'un thème banal (« based on novel or book », présent partout) ;
//    - la ressemblance est un cosinus : elle tient compte du nombre de thèmes de l'œuvre
//      (une œuvre qui a 3 thèmes aimés sur 4 ressemble plus que 3 sur 30).
//  Les mots-clés servent au calcul en anglais ; seuls ceux qu'on affiche sont traduits.
// ============================================================================

/** Mots-clés de TMDB qui ne décrivent pas l'histoire (génériques, techniques) : ignorés dans les calculs. */
const NOISE = new Set([
  'duringcreditsstinger', 'aftercreditsstinger', 'woman director', 'independent film', 'sequel', 'remake', 'reboot',
  'based on comic', 'based on comic book', 'based on young adult novel', 'film adaptation', 'live action remake', 'anime',
  'based on novel or book', 'based on novel', 'based on short story', 'based on play or musical', 'based on video game', 'based on tv series', 'based on manga',
  'black and white', 'silent film', 'short film', 'stand-up comedy', 'documentary', 'concert film', 'imax', '3d',
  'new york city', 'los angeles, california', 'london, england', 'paris, france', 'usa', 'u.s.', 'united states of america',
]);

/** Mots-clés utiles d'une liste (minuscules, sans doublons, sans les génériques), 40 au plus. */
export function cleanKeywords(list) {
  const out = [];
  for (const raw of list || []) {
    const keyword = String(raw || '').trim().toLowerCase();
    if (keyword && !NOISE.has(keyword) && !out.includes(keyword)) out.push(keyword);
    if (out.length >= 40) break;
  }
  return out;
}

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

/** Norme du vecteur de goûts (poids × rareté), gardée sur le profil tant que la rareté ne change pas. */
function profileNorm(themes, idf, scale) {
  if (themes._norm?.idf === idf) return themes._norm.value;
  let sum = 0;
  for (const [keyword, facet] of themes) sum += ((facet.w / scale) * idfOf(idf, keyword)) ** 2;
  themes._norm = { idf, value: Math.sqrt(sum) };
  return themes._norm.value;
}

/**
 * Ressemblance entre une œuvre (ses thèmes) et mes goûts : de −1 (tout ce qu'elle a, je le fuis)
 * à +1 (tout ce qu'elle a, je l'adore). `best` = le thème aimé qui pèse le plus (sert à expliquer).
 * Renvoie { cos: 0, best: null } si l'œuvre n'a pas de thème connu ou si je n'ai pas de goût de thème.
 */
export function themeMatch(keywords, themes, idf) {
  const list = [...new Set(keywords || [])].filter((keyword) => !NOISE.has(keyword));
  if (!list.length || !themes?.size) return { cos: 0, best: null };
  let scale = 0.05;
  for (const facet of themes.values()) if (facet.w > scale) scale = facet.w; // le thème le plus aimé = 1
  const pnorm = profileNorm(themes, idf, scale);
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

// ---------------------------------------------------------------------------
//  Noms français des thèmes les plus courants (le reste est traduit à la demande, voir foryou.js)
// ---------------------------------------------------------------------------
const FRENCH = {
  'based on novel or book': 'adapté d’un livre', 'based on true story': 'histoire vraie', 'biography': 'biographie',
  'murder': 'meurtre', 'revenge': 'vengeance', 'friendship': 'amitié', 'love': 'amour', 'family': 'famille',
  'dystopia': 'dystopie', 'time travel': 'voyage dans le temps', 'space': 'espace', 'alien': 'extraterrestres',
  'robot': 'robots', 'artificial intelligence (a.i.)': 'intelligence artificielle', 'post-apocalyptic future': 'après l’apocalypse',
  'superhero': 'super-héros', 'serial killer': 'tueur en série', 'heist': 'braquage', 'prison': 'prison',
  'world war ii': 'Seconde Guerre mondiale', 'world war i': 'Première Guerre mondiale', 'vietnam war': 'guerre du Vietnam',
  'cold war': 'guerre froide', 'spy': 'espionnage', 'detective': 'détective', 'police': 'police', 'gangster': 'gangsters',
  'mafia': 'mafia', 'drug': 'drogue', 'drug dealer': 'trafic de drogue', 'coming of age': 'passage à l’âge adulte',
  'high school': 'lycée', 'teenager': 'adolescence', 'road trip': 'road trip', 'survival': 'survie', 'island': 'île',
  'dream': 'rêves', 'psychopath': 'psychopathe', 'paranormal phenomena': 'paranormal', 'ghost': 'fantômes',
  'haunted house': 'maison hantée', 'vampire': 'vampires', 'zombie': 'zombies', 'monster': 'monstres', 'magic': 'magie',
  'wizard': 'sorciers', 'dragon': 'dragons', 'martial arts': 'arts martiaux', 'samurai': 'samouraïs', 'based on manga': 'adapté d’un manga',
  'small town': 'petite ville', 'loneliness': 'solitude', 'death': 'mort', 'grief': 'deuil', 'father son relationship': 'père et fils',
  'mother daughter relationship': 'mère et fille', 'sibling relationship': 'frères et sœurs', 'marriage': 'mariage', 'infidelity': 'infidélité',
  'female protagonist': 'héroïne', 'based on video game': 'adapté d’un jeu vidéo', 'courtroom': 'procès', 'lawyer': 'avocats',
  'hospital': 'hôpital', 'doctor': 'médecins', 'teacher': 'enseignants', 'journalist': 'journalisme', 'politics': 'politique',
  'corruption': 'corruption', 'conspiracy': 'complot', 'kidnapping': 'enlèvement', 'hostage': 'prise d’otages', 'escape': 'évasion',
  'virus': 'épidémie', 'disaster': 'catastrophe', 'shipwreck': 'naufrage', 'based on memoir or autobiography': 'adapté de mémoires',
  'cult': 'secte', 'religion': 'religion', 'mental illness': 'maladie mentale', 'addiction': 'addiction', 'musician': 'musique',
  'dancing': 'danse', 'sports': 'sport', 'boxing': 'boxe', 'football (soccer)': 'football', 'chess': 'échecs', 'cooking': 'cuisine',
  'road movie': 'road movie', 'lgbt': 'LGBT', 'immigration': 'immigration', 'racism': 'racisme', 'poverty': 'pauvreté',
  'class differences': 'classes sociales', 'artificial intelligence': 'intelligence artificielle', 'parallel world': 'mondes parallèles',
  'multiverse': 'multivers', 'secret identity': 'identité secrète', 'amnesia': 'amnésie', 'twist ending': 'fin surprenante',
  'nonlinear timeline': 'récit non linéaire', 'whodunit': 'enquête', 'locked room': 'huis clos', 'psychological thriller': 'thriller psychologique',
};

/** Nom français d'un thème s'il est connu (sinon null : on le traduit à la demande ou on garde l'anglais). */
export const themeLabel = (keyword) => FRENCH[String(keyword || '').toLowerCase()] || null;
