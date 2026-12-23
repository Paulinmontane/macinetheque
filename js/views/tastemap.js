// ============================================================================
//  « Mes goûts » (« Ma carte des goûts » jusqu'à la V8 ; idée bonus 8 de la V6, page #/gouts) : un petit récapitulatif visuel de ce
//  qui pèse dans mes suggestions (genres, thèmes, réalisateurs, acteurs, pays, époques), calculé avec
//  le MÊME profil que « Pour toi » (js/moteur.js). Chaque élément aimé peut être retiré
//  (« Retirer ») : il ne compte plus du tout dans mes suggestions, jusqu'à ce que je le remette.
//  Les retraits sont gardés dans mes réglages (user_settings.prefs.tasteMuted) : mêmes sur tous mes appareils.
// ============================================================================
import { h, icon, toast, isAbort } from '../utils.js';
import { state, savePrefs } from '../store.js';
import { gouts, montrer } from '../moteur.js';
import { MIN_RATED, MUTABLE } from '../reco/profile.js';
import { toggleMuted, MAP_SECTIONS } from '../reco/bonus.js';
import { themeLabel } from '../reco/themes.js';
import { translateToFrench } from '../api/translate.js';
import { pageHeader, emptyState } from '../ui/cards.js';

/** Nom affiché : les thèmes TMDB sont en anglais (dictionnaire, sinon traduction à la demande). */
function nameNode(kind, entry, signal) {
  if (kind !== 'themes') return h('span', { class: 'taste__name' }, entry.name);
  const span = h('span', { class: 'taste__name' }, themeLabel(entry.key) || entry.key);
  if (!themeLabel(entry.key)) translateToFrench(entry.key, signal).then((text) => { if (text) span.textContent = text.toLowerCase(); }).catch((error) => { if (!isAbort(error)) { /* on garde l'anglais */ } });
  return span;
}

export function renderTasteMap(root) {
  const controller = new AbortController();
  const { signal } = controller;
  const canSave = state.v4; // les réglages (prefs) demandent la migration V4
  let busy = false;

  async function change(kind, key, remove, name = '', row = null) {
    if (busy || !canSave) return;
    busy = true;
    row?.classList.add('is-going'); // la ligne touchée s'efface tout de suite, sans attendre la base (V8, mission 8)
    const before = state.prefs?.tasteMuted || {};
    // le nom d'une personne retirée est gardé pour l'afficher dans « Retirés de tes goûts » (une seule écriture)
    const tasteMuted = toggleMuted(before, kind, key, { remove });
    const people = new Set([...(tasteMuted.directors || []), ...(tasteMuted.actors || [])]);
    const allNames = { ...(state.prefs?.tasteNames || {}), ...(name ? { [key]: name } : {}) };
    const tasteNames = Object.fromEntries(Object.entries(allNames).filter(([id]) => people.has(id))); // seulement les personnes retirées
    const oldNames = state.prefs?.tasteNames;
    try {
      await savePrefs({ tasteMuted, tasteNames });
      toast(remove ? 'Remis dans tes goûts' : 'Retiré de tes goûts : tes suggestions en tiendront compte');
    } catch {
      state.prefs = { ...state.prefs, tasteMuted: before, tasteNames: oldNames }; // pas enregistré : la page (et les suggestions) reviennent comme avant
      toast('Changement non enregistré. Vérifie ta connexion.', 'error');
    }
    busy = false;
    draw();
  }

  const header = pageHeader('Mes goûts', 'Ce qui compte le plus quand le site te propose des films et des séries.', ['#/pour-toi', 'Pour toi']);
  let painted = false;
  const draw = () => montrer(gouts(), { // (sans ce que j'ai retiré)
    afficher: (tastes) => { if (!signal.aborted) { painted = true; paint(tastes); } },
    // (après un « Retirer », la page reste affichée pendant le calcul : la vider un instant la faisait remonter)
    attente: () => { if (!painted) root.replaceChildren(header, h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Je regarde tes goûts…')); },
    echec: () => { if (!signal.aborted) root.replaceChildren(header, emptyState({ iconName: 'chart', title: 'Tes goûts ne se chargent pas', text: 'Vérifie ta connexion, puis réessaie dans un instant.', action: h('button', { class: 'btn', type: 'button', onClick: draw }, 'Réessayer') })); },
  });
  function paint(profile) {
    if (profile.rated < MIN_RATED) {
      root.replaceChildren(header, emptyState({ iconName: 'chart', title: 'Pas encore assez de notes', text: `Note au moins ${MIN_RATED} films ou séries : tes goûts apparaîtront ici, et tu pourras retirer ce qui ne te ressemble pas.`, action: h('a', { class: 'btn btn--primary', href: '#/pour-toi' }, 'Voir mes suggestions') }));
      return;
    }
    const sections = profile.carte.filter((s) => s.liked.length || s.disliked.length);
    const muted = state.prefs?.tasteMuted || {};
    const mutedList = MUTABLE.flatMap((kind) => (Array.isArray(muted[kind]) ? muted[kind] : []).map((key) => ({ kind, key })));
    const label = (kind) => MAP_SECTIONS.find((s) => s.kind === kind)?.label || kind;
    const mutedName = (kind, key) => (kind === 'decades' ? `années ${key}` : kind === 'directors' || kind === 'actors' ? (state.prefs?.tasteNames?.[key] || key) : key);

    root.replaceChildren(
      header,
      h('p', { class: 'taste__intro' }, `D’après tes ${profile.rated} œuvres notées${profile.mean != null ? ` (ta moyenne : ${profile.mean.toFixed(1).replace('.', ',')}★)` : ''}, ce que tu aimes le plus, section par section. `,
        canSave ? 'Un élément ne te ressemble pas ? « Retirer » : il ne comptera plus dans tes suggestions.' : ''),
      h('div', { class: 'taste__grid' }, sections.map((section) => h('section', { class: 'taste__section panel', dataset: { kind: section.kind }, 'aria-label': section.label },
        h('h2', { class: 'taste__title' }, section.label),
        h('ul', { class: 'taste__list' }, section.liked.map((entry) => h('li', { class: 'taste__row', dataset: { key: entry.key } },
          nameNode(section.kind, entry, signal),
          h('span', { class: 'taste__bar', 'aria-hidden': 'true' }, h('span', { class: 'taste__fill', style: `width:${Math.max(6, entry.share)}%` })),
          h('span', { class: 'taste__count muted' }, `${entry.n} œuvre${entry.n > 1 ? 's' : ''}`),
          ...(canSave ? [h('button', { class: 'taste__remove', type: 'button', 'aria-label': `Retirer ${entry.name} de mes goûts`, title: 'Retirer de mes goûts', onClick: (event) => change(section.kind, entry.key, false, entry.name, event.currentTarget.closest('li')) }, icon('close', 14))] : [])))),
        ...(section.disliked.length ? [h('p', { class: 'taste__less muted' }, `Tu aimes moins : ${section.disliked.map((e) => e.name).join(', ')}.`)] : [])))),
      ...(mutedList.length ? [h('section', { class: 'taste__muted panel', 'aria-label': 'Retirés de tes goûts' },
        h('h2', { class: 'taste__title' }, 'Retirés de tes goûts'),
        h('p', { class: 'muted' }, 'Ils ne comptent plus dans tes suggestions (ni pour, ni contre).'),
        h('ul', { class: 'taste__chips' }, mutedList.map(({ kind, key }) => h('li', {},
          h('span', { class: 'chip' }, `${label(kind)} : ${kind === 'themes' ? (themeLabel(key) || key) : mutedName(kind, key)}`),
          h('button', { class: 'btn btn--small btn--ghost', type: 'button', onClick: (event) => change(kind, key, true, '', event.currentTarget.closest('li')) }, 'Remettre')))))] : []),
      h('p', { class: 'muted taste__foot' }, 'Les suggestions se recalculent toutes seules à ta prochaine visite de « Pour toi ».'));
  }
  draw();
  return () => controller.abort();
}
