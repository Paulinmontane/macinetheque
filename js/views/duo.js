// ============================================================================
//  « Soirée à deux » (idée bonus 6 de la V6) : des films et des séries « à mi-chemin » entre mes goûts et
//  ceux d'un ami choisi, en haut de « Mes amis ont aimé ».
//    1. MON navigateur prépare ce que J'ai envie de voir : ma liste « À voir » et mes meilleures suggestions ;
//    2. la base (fonction duo_match, supabase/migration_v6_bonus.sql) répond, pour chacune, un niveau
//       d'accord (0-100) avec les goûts de l'ami — jamais ses notes, ses titres ni ses genres préférés ;
//    3. on mélange (55 % moi, 45 % l'ami : js/reco/bonus.js) et on montre les 8 meilleures.
//  Sans la migration, ou si l'ami a trop peu de notes : un message clair, le reste de la page marche.
// ============================================================================
import { h, isAbort } from '../utils.js';
import { sb } from '../supabase.js';
import { state, addToWatchlist, isInWatchlist } from '../store.js';
import { loadFriendships } from '../friends.js';
import { cachedSuggestions } from '../reco/engine.js';
import { attendre, classer } from '../moteur.js';
import { duoBlend, agreementLabel } from '../reco/bonus.js';
import { remember } from '../catalog.js';
import { poster, typeLabel, itemUrl } from '../ui/cards.js';
import { showWatchAdded, startWatchAdded, showFailed } from '../ui/confirm.js';

const keyOf = (work) => `${work.source}:${work.source_id}`;
let chosen = ''; // ami choisi (gardé tant que l'onglet reste ouvert)

/** Ce que j'ai envie de voir : ma liste « À voir » (envie 0,8) puis mes suggestions (envie selon leur rang). */
async function myWishes() {
  const wishes = [];
  const listed = [...state.watchlist.keys()].map((id) => state.items.get(id)).filter(Boolean).slice(0, 30);
  for (const item of listed) wishes.push({ key: keyOf(item), candidate: item, base: 0.8, from: 'liste' });
  const cached = await cachedSuggestions();
  const ranked = cached ? (await attendre(classer(cached.candidates))).vue().list.slice(0, 50) : [];
  ranked.forEach((entry, i) => wishes.push({ key: keyOf(entry.candidate), candidate: entry.candidate, base: 0.9 - (0.5 * i) / Math.max(1, ranked.length), from: 'suggestion' }));
  const seen = new Set();
  return wishes.filter((w) => !seen.has(w.key) && seen.add(w.key)).slice(0, 80);
}

/** Ce qu'on envoie à la base pour une œuvre : sa clé, son identifiant Wikidata, ses genres et réalisateurs (rien d'autre). */
const payloadOf = (w) => ({
  k: w.key,
  q: w.candidate.wikidata_id || (w.candidate.source === 'wikidata' ? w.candidate.source_id : ''),
  g: (w.candidate.genres || []).slice(0, 6),
  d: (w.candidate.directors || []).map((p) => p.id).filter(Boolean).slice(0, 4),
});

const ERRORS = {
  pas_assez_de_notes: (name) => `${name} n’a pas encore noté assez d’œuvres (au moins 5) pour qu’on devine ses goûts.`,
  pas_ami: (name) => `${name} n’est plus dans tes amis.`,
  limite_atteinte: () => 'Trop de recherches à la suite : réessaie dans un moment.',
};

/** La section « Soirée à deux » (un élément à insérer), ou null sans les fonctions « amis ». */
export function duoSection({ signal } = {}) {
  if (!state.social) return null;
  const select = h('select', { class: 'select', 'aria-label': 'Choisis un ami' }, h('option', { value: '' }, 'Choisis un ami…'));
  const go = h('button', { class: 'btn btn--small btn--primary', type: 'button', disabled: true }, 'Trouver');
  const out = h('div', { class: 'duo__out', 'aria-live': 'polite' });
  const section = h('details', { class: 'duo panel', open: chosen ? true : null },
    h('summary', { class: 'duo__summary' }, h('strong', {}, 'Soirée à deux'), h('span', { class: 'muted' }, ' · une idée qui plaira à toi ET à un ami')),
    h('p', { class: 'muted duo__intro' }, 'On cherche dans ta liste « À voir » et tes suggestions ce qui colle aussi aux goûts de ton ami. Ses notes restent privées : le site ne reçoit qu’un niveau d’accord par œuvre.'),
    h('div', { class: 'duo__bar' }, select, go),
    out);
  let friends = [];
  select.addEventListener('change', () => { chosen = select.value; go.disabled = !chosen; });
  go.addEventListener('click', () => find());

  loadFriendships().then((data) => {
    if (signal?.aborted) return;
    friends = data.friends;
    if (!friends.length) { out.replaceChildren(h('p', { class: 'muted' }, 'Ajoute des amis (onglet Amis) pour préparer une soirée à deux.')); select.disabled = true; return; }
    select.append(...friends.map((f) => h('option', { value: f.id, selected: f.id === chosen || null }, f.pseudo)));
    if (!friends.some((f) => f.id === chosen)) chosen = '';
    go.disabled = !chosen;
  }).catch(() => { out.replaceChildren(h('p', { class: 'muted' }, 'Liste d’amis indisponible pour le moment.')); });

  async function find() {
    const friend = friends.find((f) => f.id === chosen);
    if (!friend) return;
    go.disabled = true;
    out.replaceChildren(h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), `Recherche d’idées pour toi et ${friend.pseudo}…`));
    try {
      const wishes = await myWishes();
      if (!wishes.length) { out.replaceChildren(h('p', { class: 'muted' }, 'Ajoute des œuvres à ta liste « À voir » ou ouvre tes suggestions : on y cherchera une idée pour vous deux.')); return; }
      const { data, error } = await sb.rpc('duo_match', { p_friend: friend.id, p_works: wishes.map(payloadOf) });
      if (signal?.aborted) return;
      if (error) {
        const code = Object.keys(ERRORS).find((c) => (error.message || '').includes(c));
        const missing = /duo_match|function|schema cache|PGRST202/i.test(error.message || '') && !code;
        out.replaceChildren(h('p', { class: 'muted' }, code ? ERRORS[code](friend.pseudo)
          : missing ? 'Cette fonction demande une petite mise à jour de la base (fichier supabase/migration_v6_bonus.sql, voir le README).'
            : 'Recherche impossible pour le moment. Réessaie dans un instant.'));
        return;
      }
      const matches = new Map((data || []).map((row) => [row.k, Number(row.match)]));
      const picks = duoBlend(wishes, matches);
      if (!picks.length) { out.replaceChildren(h('p', { class: 'muted' }, `Pas d’idée commune avec ${friend.pseudo} pour le moment. Ajoute d’autres envies à ta liste « À voir » !`)); return; }
      out.replaceChildren(h('div', { class: 'duo__grid' }, picks.map((pick) => duoCard(pick, friend))));
    } catch (error) {
      if (isAbort(error) || signal?.aborted) return;
      out.replaceChildren(h('p', { class: 'muted' }, 'Recherche impossible pour le moment. Réessaie dans un instant.'));
    } finally { go.disabled = !chosen; }
  }

  function duoCard(pick, friend) {
    const work = pick.candidate;
    remember(work);
    const saved = work.id != null && isInWatchlist(work.id);
    const later = saved || pick.from === 'liste' ? h('span', { class: 'duo__tag' }, 'Dans ta liste')
      : h('button', { class: 'btn btn--small', type: 'button', onClick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        const started = startWatchAdded(button); // coche et affiche qui file dès le toucher (après la V7)
        try { await addToWatchlist({ ...work, credits_at: null }); showWatchAdded(work, button, { started }); button.replaceWith(h('span', { class: 'duo__tag' }, 'Dans ta liste')); } catch { started?.cancel(); button.disabled = false; showFailed({}); }
      } }, 'À voir');
    return h('article', { class: 'duo__card', dataset: { key: pick.key } },
      h('a', { class: 'duo__poster', href: itemUrl(work), tabindex: '-1', 'aria-hidden': 'true' }, poster(work)),
      h('div', { class: 'duo__body' },
        h('h3', { class: 'duo__title' }, h('a', { href: itemUrl(work) }, work.title)),
        h('p', { class: 'muted duo__meta' }, [typeLabel(work), work.year, (work.genres || [])[0]].filter(Boolean).join(' · ')),
        h('p', { class: 'duo__why' }, pick.from === 'liste' ? 'Tu veux le voir' : 'Suggéré pour toi', ` · ${agreementLabel(pick.match)} avec les goûts de ${friend.pseudo}`),
        later));
  }
  return section;
}
