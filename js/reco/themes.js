// ============================================================================
//  Thèmes des œuvres (mots-clés TMDB) : nettoyage et noms français.
//  Les mots-clés servent en anglais (« time travel », « heist »…) ; seuls ceux
//  qu'on affiche sont traduits. La ressemblance entre une œuvre et mes goûts est
//  calculée par js/moteur.js.
// ============================================================================

/** Mots-clés de TMDB qui ne décrivent pas l'histoire (génériques, techniques) : ignorés dans les calculs. */
export const NOISE = new Set([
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
