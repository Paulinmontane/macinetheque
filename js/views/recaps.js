// ============================================================================
//  Page « Récaps » : tous mes récaps mensuels et annuels, du plus récent au
//  plus ancien. Un récap s'ouvre en plein écran (js/recap/story.js).
// ============================================================================
import { h, icon, formatNumber, formatTime, isAbort } from '../utils.js';
import { state, readRecaps } from '../store.js';
import { emptyState, pageHeader } from '../ui/cards.js';
import { ensureStatsData } from '../stats/complete.js';
import { listRecaps, getRecap, recapName, markRecapSeen, yearRecapOn } from '../recap/service.js';
import { friendCompatRows } from '../friends.js';
import { openStory } from '../recap/story.js';
import { souvenir } from '../moteur.js';

export function renderRecaps(root, { open = null } = {}) {
  const controller = new AbortController();
  if (!state.v3) {
    root.replaceChildren(pageHeader('Récaps'), h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'Une dernière étape pour activer les récaps.')),
      h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v3.sql'), ' puis clique sur « Run ». Recharge ensuite cette page.')));
    return () => {};
  }
  const recaps = listRecaps();
  const yearHidden = !yearRecapOn() && listRecaps({ withYear: true }).some((r) => r.kind === 'year');
  // « Ton année ciné » existe mais n'est pas activée : un petit lien vers Réglages
  const yearNote = yearHidden ? h('p', { class: 'reco-note', 'data-testid': 'year-off' }, 'Ton année ciné est prête mais désactivée. ', h('a', { class: 'link', href: '#/reglages/statistiques' }, 'L’activer dans Réglages')) : null;
  if (!recaps.length) {
    root.replaceChildren(pageHeader('Récaps'), ...(yearNote ? [yearNote] : []), emptyState({
      iconName: 'replay', title: 'Pas encore de récap',
      text: 'Le récap d’un mois arrive le 1er du mois suivant. Ton année ciné (à activer dans Réglages › Ton année ciné) arrive à partir du 1er décembre. Note ce que tu regardes, avec la date : tes premiers récaps arriveront vite.',
    }));
    return () => {};
  }

  const note = h('p', { class: 'reco-note', 'aria-live': 'polite' });
  const grid = h('div', { class: 'recaps' });
  root.replaceChildren(pageHeader('Récaps', 'Tes mois et tes années de films et de séries.'), ...(yearNote ? [yearNote] : []), note, grid);
  let cast = new Map();
  const loaded = new Map(); // « kind:clé » → données
  let stored = null; // récaps gardés dans la base : lus tous ensemble, une fois, et seulement s'il en faut un
  const fetchCached = async (key) => { stored ??= readRecaps(); stored.catch(() => { stored = null; }); return (await stored).get(key); };

  function card(recap) {
    const key = `${recap.kind}:${recap.key}`;
    const data = loaded.get(key);
    const star = data?.favoriteFilm || data?.favoriteSeries || data?.mostTimeSeries;
    const thumb = h('span', { class: 'recap-card__poster' });
    if (star?.poster) thumb.append(h('img', { loading: 'lazy', alt: '', src: star.poster }));
    return h('button', { class: `recap-card recap-card--${recap.kind}`, type: 'button', dataset: { recap: key }, onClick: () => play(recap) },
      thumb,
      h('span', { class: 'recap-card__text' },
        h('span', { class: 'recap-card__kind' }, recap.kind === 'year' ? 'Récap de l’année' : 'Récap du mois'),
        h('span', { class: 'recap-card__name' }, recapName(recap)),
        h('span', { class: 'recap-card__meta' }, data ? `${formatTime(data.minutes)} · ${formatNumber(data.films)} film${data.films > 1 ? 's' : ''} · ${formatNumber(data.episodes)} épisode${data.episodes > 1 ? 's' : ''}` : ' ')),
      recap.provisional ? h('span', { class: 'recap-card__badge' }, 'en cours') : !recap.seen ? h('span', { class: 'recap-card__badge recap-card__badge--new' }, 'Nouveau') : null,
      icon('chevron', 18));
  }
  const paint = () => grid.replaceChildren(...listRecaps().map(card));

  async function play(recap) {
    const key = `${recap.kind}:${recap.key}`;
    let data = loaded.get(key);
    if (!data) {
      note.replaceChildren(h('span', { class: 'spinner' }), 'Préparation du récap…');
      data = await getRecap(recap, cast, { fetchCached }).catch((error) => { console.error(error); return null; });
      note.replaceChildren(...(data ? [] : ['Ce récap ne peut pas être préparé pour le moment.']));
      if (!data) return;
      loaded.set(key, data);
    }
    // « meilleur ami ciné » : seulement pour Ton année ciné, et sans bloquer l'ouverture si les amis ne répondent pas
    let bestFriend = null;
    if (recap.kind === 'year' && state.social) {
      bestFriend = await Promise.race([friendCompatRows().then((rows) => rows.filter((r) => r.score != null && r.common >= 3).sort((a, b) => b.score - a.score || b.common - a.common)[0] || null).catch(() => null), new Promise((resolve) => setTimeout(() => resolve(null), 4000))]);
    }
    // « Tu te souviens ? » (V8) : calculé à l'ouverture (une note d'il y a un an peut avoir changé), réglable dans Statistiques
    const memory = state.prefs?.recap_memories === false ? null : await souvenir({ kind: recap.kind, key: recap.key }).catch(() => null); // (facultatif : jamais bloquant)
    openStory({ ...data, provisional: recap.provisional, bestFriend: bestFriend ? { pseudo: bestFriend.pseudo, score: bestFriend.score, common: bestFriend.common } : null, memory }, { onClose: paint });
    if (!recap.seen) markRecapSeen(recap.kind, recap.key).catch(() => {});
  }

  paint();
  // durées et acteurs à jour, puis données de chaque récap (relues du cache si rien n'a changé)
  (async () => {
    try {
      cast = await ensureStatsData(controller.signal, (text) => note.replaceChildren(h('span', { class: 'spinner' }), text));
      note.replaceChildren();
      // un an à la fois, du plus récent au plus ancien : les demandes faites ensemble partent dans un seul envoi
      for (let i = 0; i < recaps.length; i += 12) {
        if (controller.signal.aborted) return;
        await Promise.all(recaps.slice(i, i + 12).map(async (recap) => {
          const data = await getRecap(recap, cast, { fetchCached });
          if (!data) return;
          const key = `${recap.kind}:${recap.key}`;
          loaded.set(key, data);
          [...grid.children].find((el) => el.dataset.recap === key)?.replaceWith(card(recap)); // (seulement cette ligne : les autres affiches ne se rechargent pas)
        }));
      }
      if (open && !controller.signal.aborted) {
        const target = recaps.find((r) => `${r.kind}:${r.key}` === open);
        if (target) play(target);
      }
    } catch (error) {
      if (!isAbort(error)) { console.error(error); note.textContent = 'Les récaps ne peuvent pas être préparés pour le moment.'; }
    }
  })();
  return () => controller.abort();
}
