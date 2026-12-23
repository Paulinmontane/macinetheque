// ============================================================================
//  Les questions que les pages posent au « moteur » : mes goûts, le classement
//  des suggestions, les statistiques, les récaps.
//
//  Deux façons d'y répondre, avec exactement les mêmes calculs :
//    - dans le navigateur (js/cerveau/, chargé à la demande) ;
//    - sur le serveur privé (js/serveur.js), quand MOTEUR_SERVEUR est à true.
//  Les pages ne voient pas la différence : elles reçoivent une « réponse »
//      { valeur, frais }
//    valeur : ce qu'on sait déjà (undefined si rien) — affichable tout de suite ;
//    frais  : null si `valeur` est à jour, sinon la promesse de la valeur à jour.
//  `montrer(réponse, …)` s'occupe de l'affichage sans saut, `attendre(réponse)` donne
//  la valeur à jour (ou, si le serveur est en panne, la dernière connue).
// ============================================================================
import { state, collection, localVersion, subscribe, writesDone } from './store.js';
import { surServeur, demander } from './serveur.js';
import { chargerCerveau } from './cerveau-ici.js';
import { isExcluded } from './reco/exclusions.js';
import { todayISO } from './utils.js';

const prete = (valeur) => ({ valeur, frais: null });

// ---------------------------------------------------------------------------
//  Dans le navigateur : le cerveau est chargé une fois, puis répond aussitôt
// ---------------------------------------------------------------------------
let cerveau = null;
let chargement = null;
/** Prépare le moteur (à appeler en ouvrant une page qui s'en sert : elle s'affiche alors sans attente). */
export function chauffer() {
  if (surServeur || cerveau) return Promise.resolve();
  chargement ??= chargerCerveau().then((module) => { cerveau = module; }).finally(() => { chargement = null; });
  return chargement;
}
const donnees = (cast = new Map()) => ({
  items: state.items, ratings: state.ratings, watchlist: [...state.watchlist.keys()], dismissed: [...state.dismissed.values()],
  tmdbRows: state.tmdbRows, muted: state.prefs?.tasteMuted || null, cast, rev: state.rev,
});
/** Répond dans le navigateur : tout de suite si le cerveau est chargé, sinon dès qu'il l'est. */
const ici = (calcul) => (cerveau ? prete(calcul(cerveau)) : { valeur: undefined, frais: chauffer().then(() => calcul(cerveau)) });

// ---------------------------------------------------------------------------
//  Sur le serveur : dernières réponses gardées (mémoire + appareil)
// ---------------------------------------------------------------------------
const GARDEES = 14; // réponses gardées sur l'appareil (les plus récentes)
let memoire = new Map(); // question → { version, valeur }
let proprietaire = null; // compte à qui appartient cette mémoire
const enCours = new Map(); // question + version → promesse (jamais deux fois la même demande)
const coin = () => `macinetheque:moteur:${state.user?.id || ''}`;

function relireAppareil() {
  if (proprietaire === (state.user?.id || '')) return;
  proprietaire = state.user?.id || '';
  memoire = new Map();
  enCours.clear();
  try { memoire = new Map(JSON.parse(localStorage.getItem(coin()) || '[]')); } catch { /* copie illisible : on repart de zéro */ }
}
function garder(question, entree) {
  memoire.delete(question);
  memoire.set(question, entree);
  while (memoire.size > GARDEES) memoire.delete(memoire.keys().next().value);
  try { localStorage.setItem(coin(), JSON.stringify([...memoire])); } catch { /* stockage plein : gardé en mémoire seulement */ }
}

/** Résumé de tout ce qui change une réponse : si elle est pareille, la réponse gardée est encore bonne. */
function version() {
  const refus = [...state.dismissed.values()].reduce((max, row) => (String(row.created_at || '') > max ? String(row.created_at) : max), '');
  return JSON.stringify([localVersion(), state.dismissed.size, refus, themesConnus(), state.prefs?.tasteMuted || null]);
}
/** Nombre d'œuvres dont les thèmes sont connus. Pas encore relus à cette visite : le nombre de la dernière fois. */
function themesConnus() {
  const coinThemes = `${coin()}:themes`;
  try {
    if (state.tmdb == null) return Number(localStorage.getItem(coinThemes)) || 0;
    if (localStorage.getItem(coinThemes) !== String(state.tmdbRows.size)) localStorage.setItem(coinThemes, String(state.tmdbRows.size));
  } catch { /* stockage indisponible */ }
  return state.tmdbRows.size;
}

/** Pose une question au serveur, en gardant la réponse. `corps` : ce qu'on envoie (ou une fonction qui le prépare). */
function labas(quoi, question, corps, extra = '') {
  relireAppareil();
  const v = version() + extra;
  const connue = memoire.get(question);
  if (connue?.version === v) return prete(connue.valeur);
  const cle = `${question}#${v}`;
  if (!enCours.has(cle)) {
    const uid = proprietaire;
    enCours.set(cle, writesDone() // (le serveur lit la base : mes dernières modifications doivent y être)
      .then(() => demander(quoi, typeof corps === 'function' ? corps() : corps))
      .then((valeur) => { if (proprietaire === uid) garder(question, { version: v, valeur }); return valeur; })
      .finally(() => enCours.delete(cle)));
  }
  return { valeur: connue?.valeur, frais: enCours.get(cle) };
}

// ---------------------------------------------------------------------------
//  Afficher une réponse
// ---------------------------------------------------------------------------
const PATIENCE = 350; // ms pendant lesquelles on préfère attendre la valeur à jour plutôt que montrer l'ancienne

/**
 * Affiche une réponse sans saut :
 *   - à jour → `afficher(valeur)` tout de suite ;
 *   - sinon on attend un court instant ; passé ce délai, la dernière valeur connue est montrée ; la valeur
 *     à jour la remplace en arrivant (`remplacer: false` : elle servira seulement au prochain affichage).
 *   attente() : rien à montrer pour le moment      echec(erreur) : rien n'est venu et rien n'est connu
 */
export function montrer({ valeur, frais }, { afficher, attente = () => {}, echec = () => {}, remplacer = true }) {
  if (!frais) { afficher(valeur); return; }
  let montree = false;
  const minuteur = setTimeout(() => { if (valeur !== undefined) { montree = true; afficher(valeur); } else attente(); }, valeur === undefined ? 0 : PATIENCE);
  frais.then((fraiche) => { clearTimeout(minuteur); if (!montree || (remplacer && JSON.stringify(fraiche) !== JSON.stringify(valeur))) afficher(fraiche); },
    (error) => { clearTimeout(minuteur); if (valeur === undefined) echec(error); else if (!montree) afficher(valeur); });
}

/** La valeur à jour d'une réponse ; si le serveur est en panne, la dernière connue ; sinon l'erreur. */
export async function attendre({ valeur, frais }) {
  if (!frais) return valeur;
  try { return await frais; } catch (error) { if (valeur !== undefined) return valeur; throw error; }
}

// ---------------------------------------------------------------------------
//  Les questions
// ---------------------------------------------------------------------------
/** Mes goûts : { rated, mean, center, graines, poids, carte, personnes } (voir js/cerveau/index.js). */
export function gouts({ tmdb = false } = {}) {
  return surServeur ? labas('gouts', `gouts:${tmdb}`, { tmdb }) : ici((c) => c.gouts(donnees(), { tmdb }));
}

/** Note des œuvres une par une : promesse de [{ score, value, reason, reasonKey }]. */
export async function noter(candidats) {
  if (surServeur) { await writesDone(); return demander('noter', { candidats: candidats.map(alleger) }); }
  return attendre(ici((c) => c.noter(donnees(), candidats)));
}

// champs d'une suggestion utiles au classement (ni affiche, ni résumé)
const CHAMPS = ['source', 'source_id', 'type', 'title', 'year', 'genres', 'countries', 'runtime', 'directors', 'actors', 'keywords', 'popularity', 'audienceRating', 'rating_public', 'votes_public', 'recFrom'];
const alleger = (candidat) => Object.fromEntries(CHAMPS.filter((champ) => candidat[champ] != null).map((champ) => [champ, candidat[champ]]));
const cleDe = (candidat) => `${candidat.source}:${candidat.source_id}`;

/** Classement venu du serveur → la même forme que dans le navigateur. Ce que j'ai vu ou refusé depuis est retiré. */
export function lireClassement(plat, parCle) {
  const entree = (n) => {
    const place = n < 0 ? -1 - n : n;
    const candidate = parCle.get(plat.cles[place]);
    if (!candidate || isExcluded(candidate)) return null;
    const { score, parts, reasons } = plat.notes[place];
    if (n < 0) { const raison = { key: 'découverte', kind: 'discovery', weight: 0, liked: null, text: 'Sors de ta zone : très apprécié du public' }; return { candidate, score, parts, discovery: true, reasons: [raison], reason: raison, reasonKey: raison.key }; }
    return { candidate, score, parts, reasons, reason: reasons[0], reasonKey: reasons[0]?.key };
  };
  const liste = (numeros) => numeros.map(entree).filter(Boolean);
  const rangees = (rows) => rows.map((row) => ({ ...row, entries: liste(row.entries) })).filter((row) => row.entries.length);
  return {
    rated: plat.rated, mean: plat.mean, genres: plat.genres,
    vue: (type = 'all', genre = '') => { const vue = plat.vues[`${type}|${genre}`] || { list: [], rows: [] }; return { list: liste(vue.list), rows: rangees(vue.rows) }; },
    get facets() { return rangees(plat.facets); },
  };
}

/** Pas (encore) de suggestions : seulement mes notes, connues sans rien demander. */
function rienAClasser() {
  const notes = collection().map((entry) => entry.rating).filter((note) => note != null);
  return { rated: notes.length, mean: notes.length ? notes.reduce((a, b) => a + b, 0) / notes.length : null, genres: [], facets: [], vue: () => ({ list: [], rows: [] }) };
}

/**
 * Le classement des suggestions, sans ce que j'ai vu, mis « à voir » ou refusé :
 *   { rated, mean, genres, vue(type, genre) → { list, rows }, facets }
 */
export function classer(candidats) {
  const dispo = candidats.filter((candidat) => !isExcluded(candidat));
  if (!dispo.length) return prete(rienAClasser());
  if (!surServeur) return ici((c) => c.classer(donnees(), dispo));
  const parCle = new Map(candidats.map((candidat) => [cleDe(candidat), candidat]));
  // (la liste des œuvres fait partie de la version : de nouvelles suggestions demandent un nouveau classement)
  const reponse = labas('classer', 'classement', () => ({ candidats: dispo.map(alleger) }), `${candidats.length}:${cleDe(candidats[0] || {})}:${cleDe(candidats.at(-1) || {})}`);
  const lire = (plat) => lireClassement(plat, parCle);
  // une ancienne réponse ne sert que si elle parle encore de ces suggestions
  const utile = reponse.valeur?.cles?.some((cle) => parCle.has(cle)) ? reponse.valeur : undefined;
  return { valeur: utile && lire(utile), frais: reponse.frais && reponse.frais.then(lire) };
}

/** Tout ce qu'affiche la page Statistiques : `demande` = { period, kind, genre, today }. */
export function stats(demande, cast) {
  if (!surServeur) return ici((c) => c.stats(donnees(cast), demande));
  const { period, kind = 'all', genre = '', today } = demande;
  return labas('stats', `stats:${period.kind}:${period.key}:${kind}:${genre}`, { period, kind, genre, today }, today);
}

/** Les données d'un récap (promesse), ou null si rien n'a été vu. */
export async function recap(period, today, cast) {
  if (surServeur) { await writesDone(); return demander('recap', { period, today }); }
  return attendre(ici((c) => c.recap(donnees(cast), { period, today })));
}

/** « Tu te souviens ? » (promesse) : ce que j'avais aimé à la même période une autre année, ou null. */
export async function souvenir(period) {
  if (surServeur) { await writesDone(); return demander('souvenir', { period }); }
  return attendre(ici((c) => c.souvenir(donnees(), { period })));
}

// ---------------------------------------------------------------------------
//  Une longueur d'avance (serveur) : les réponses les plus demandées sont préparées
//  au calme, après l'ouverture et après chaque changement. Les pages s'ouvrent alors
//  sans rien attendre, comme quand tout est calculé dans le navigateur.
// ---------------------------------------------------------------------------
const CALME = 3000; // ms sans changement avant de préparer
const CLASSEMENT_MS = 90000; // le classement (plus lourd) n'est repréparé qu'une fois par minute et demie
let minuteurAvance = 0;
let dernierClassement = 0;
async function preparer() {
  if (!state.loaded || state.fromDevice || !state.user || navigator.onLine === false || document.hidden || !state.items.size) return;
  const patient = ({ frais }) => frais?.catch(() => {});
  patient(stats({ period: { kind: 'all', key: '' }, today: todayISO() }));
  if (navigator.connection?.saveData || Date.now() - dernierClassement < CLASSEMENT_MS) return;
  dernierClassement = Date.now();
  const { cachedSuggestions } = await import('./reco/engine.js');
  const gardees = await cachedSuggestions();
  if (gardees && state.user) patient(classer(gardees.candidates));
}
if (surServeur) subscribe(() => { clearTimeout(minuteurAvance); minuteurAvance = setTimeout(() => preparer().catch(() => {}), CALME); });
