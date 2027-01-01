// ============================================================================
//  Page d'une personne (#/personne/<id>) : acteur, actrice ou réalisateur.
//
//   - photo (ou initiales), courte biographie en français ;
//   - filmographie complète (films et séries), du plus récent au plus ancien ;
//   - ce que j'ai déjà vu : badge « Vu » + ma note, et mon pourcentage vu ;
//   - bouton « À voir » sur chaque œuvre pas encore vue.
//  Identifiant : « Q2263 » (Wikidata) ou « tm14245 » (TVMaze, acteurs des stats).
//  Si une source est en panne, la page l'explique et propose de réessayer.
// ============================================================================
import { h, icon, toast, normalize, isAbort, formatNumber, canGoBack } from '../utils.js';
import { state, collection, findItem, isInWatchlist, addToWatchlist } from '../store.js';
import { loadItem } from '../catalog.js';
import { getPerson, getFilmography } from '../api/people.js';
import { wikipediaSummary } from '../api/wikidata.js';
import { translateToFrench } from '../api/translate.js';
import { itemUrl, emptyState } from '../ui/cards.js';
import { avatar } from './stats.js';

const KIND_LABEL = { acteur: 'Acteur', realisateur: 'Réalisateur' };

/**
 * Index de ma collection pour reconnaître une œuvre de la filmographie :
 * par source + identifiant, sinon par titre + année (à un an près pour un film).
 */
function collectionIndex() {
  const bySource = new Map();
  const byTitle = new Map();
  for (const entry of collection()) {
    const { item } = entry;
    bySource.set(`${item.source}:${item.source_id}`, entry);
    if (item.wikidata_id) bySource.set(`wikidata:${item.wikidata_id}`, entry);
    const key = `${item.type}|${normalize(item.title)}`;
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push(entry);
  }
  return (work) => bySource.get(`${work.source}:${work.source_id}`)
    || (byTitle.get(`${work.type}|${normalize(work.title)}`) || [])
      .find((entry) => !work.year || !entry.item.year || Math.abs(entry.item.year - work.year) <= (work.type === 'film' ? 1 : 0))
    || null;
}

/** Œuvre déjà enregistrée chez moi (par identifiant, sinon par titre + année), même sans note. */
function savedItemOf(work) {
  const direct = findItem(work.source, work.source_id);
  if (direct) return direct;
  return [...state.items.values()].find((item) => item.type === work.type && normalize(item.title) === normalize(work.title)
    && (!work.year || !item.year || Math.abs(item.year - work.year) <= (work.type === 'film' ? 1 : 0))) || null;
}

export function renderPerson(root, id) {
  const controller = new AbortController();
  const { signal } = controller;
  let filter = 'all'; // 'all' | 'film' | 'serie'

  const head = h('header', { class: 'person__head' });
  const bio = h('div', { class: 'person__bio' });
  const body = h('div', { class: 'person__body' });
  const back = h('button', { class: 'btn btn--small person__back', type: 'button', onClick: () => { if (canGoBack()) history.back(); else location.hash = '#/stats'; } },
    icon('back', 16), 'Retour');
  root.replaceChildren(h('div', { class: 'person' }, back, head, bio, body));

  const loading = (text) => h('p', { class: 'muted person__loading' }, h('span', { class: 'spinner' }), text);
  head.replaceChildren(loading('Chargement de la fiche…'));
  body.replaceChildren(loading('Chargement de la filmographie…'));

  let person = null;
  let works = null;

  // ---------------------------------------------------------------- en-tête
  function drawHead() {
    if (!person) return;
    const stats = works && works.length ? seenStats() : null;
    head.replaceChildren(
      avatar(person, 'xl'),
      h('div', { class: 'person__id' },
        h('h1', { class: 'person__name' }, person.name),
        ...(person.description ? [h('p', { class: 'person__desc' }, person.description)] : []),
        ...(person.kinds.length ? [h('div', { class: 'person__kinds' }, person.kinds.map((k) => h('span', { class: 'badge badge--serie' }, KIND_LABEL[k])))] : []),
        ...(stats ? [h('p', { class: 'person__seen' },
          h('strong', {}, `${formatNumber(stats.percent)} %`), ` vu · ${stats.seen} sur ${stats.total} œuvres`)] : [])));
  }

  /** Mon pourcentage vu : œuvres de la filmographie que j'ai déjà notées ou marquées vues. */
  function seenStats() {
    const find = collectionIndex();
    const seen = works.filter((work) => find(work)).length;
    return { seen, total: works.length, percent: Math.round((seen / works.length) * 100) };
  }

  // ---------------------------------------------------------------- biographie
  async function loadBio() {
    try {
      const fr = person.wiki.fr ? await wikipediaSummary('fr', person.wiki.fr, signal) : null;
      let text = fr?.extract || null;
      if (!text && person.wiki.en) {
        const en = await wikipediaSummary('en', person.wiki.en, signal);
        if (en?.extract) text = await translateToFrench(en.extract, signal).catch((error) => { if (isAbort(error)) throw error; return null; });
      }
      if (text && !signal.aborted) {
        bio.replaceChildren(h('p', { class: 'person__bio-text' }, text), h('p', { class: 'person__source' }, 'Source : Wikipédia'));
      }
    } catch (error) {
      if (!isAbort(error)) console.warn('[Personne] biographie indisponible :', error.message);
    }
  }

  // ---------------------------------------------------------------- filmographie
  function drawBody() {
    if (!works) return;
    if (!works.length) {
      body.replaceChildren(emptyState({ iconName: 'search', title: 'Aucune œuvre trouvée', text: 'Wikidata et TVMaze ne connaissent pas encore de film ou de série pour cette personne.' }));
      return;
    }
    const find = collectionIndex();
    const list = works.filter((work) => filter === 'all' || work.type === filter);
    const buttons = [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([value, label]) =>
      h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(filter === value), onClick: () => { filter = value; drawBody(); } }, label));
    body.replaceChildren(
      h('div', { class: 'person__tools' },
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Type d’œuvre' }, buttons),
        h('span', { class: 'muted' }, `${list.length} œuvre${list.length > 1 ? 's' : ''}`)),
      ...(works.partial ? [h('p', { class: 'person__partial' }, 'Filmographie peut-être incomplète : Wikidata a mal répondu. ',
        h('button', { class: 'resume__link', type: 'button', onClick: load }, 'Réessayer'))] : []),
      h('ul', { class: 'person-works' }, list.map((work) => workRow(work, find(work)))));
  }

  function workRow(work, entry) {
    const mine = entry?.rating;
    const saved = entry?.item || savedItemOf(work);
    const queued = !!saved && isInWatchlist(saved.id);
    let side;
    if (entry) {
      side = h('span', { class: 'person-work__seen' }, h('span', { class: 'person-work__vu' }, icon('check', 14), 'Vu'),
        ...(mine != null ? [h('span', { class: 'person-work__note' }, `${entry.isAverage ? '≈ ' : '★ '}${formatNumber(mine, Number.isInteger(mine) ? 0 : 1)}`)] : []));
    } else if (queued) {
      side = h('span', { class: 'person-work__queued' }, icon('bookmark', 14), 'Dans ma liste');
    } else {
      const button = h('button', { class: 'btn btn--small', type: 'button' }, icon('bookmark', 14), 'À voir');
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const item = await loadItem(work.source, work.source_id);
          await addToWatchlist(item);
          toast(`« ${work.title} » ajouté à ta liste`);
          drawHead();
          drawBody();
        } catch (error) {
          if (isAbort(error)) return;
          console.error(error);
          button.disabled = false;
          toast('Impossible d’ajouter pour le moment, réessaie.', 'error');
        }
      });
      side = button;
    }
    return h('li', { class: 'person-work' },
      h('a', { class: 'person-work__main', href: itemUrl(work) },
        h('span', { class: 'person-work__year' }, work.year ? String(work.year) : '—'),
        h('span', { class: 'person-work__text' },
          h('span', { class: 'person-work__title' }, work.title),
          h('span', { class: 'person-work__meta' },
            [work.type === 'serie' ? 'Série' : 'Film', ...(work.roles || []).map((r) => KIND_LABEL[r])].join(' · ')))),
      side);
  }

  // ---------------------------------------------------------------- chargement
  const sortWorks = (list) => list.sort((a, b) => (b.year ?? -1) - (a.year ?? -1) || a.title.localeCompare(b.title, 'fr'));

  function load() {
    head.replaceChildren(loading('Chargement de la fiche…'));
    body.replaceChildren(loading('Chargement de la filmographie…'));
    // fiche et filmographie en parallèle : l'une peut s'afficher sans l'autre
    getPerson(id, signal).then((found) => {
      person = found;
      drawHead();
      loadBio();
    }).catch((error) => {
      if (isAbort(error)) return;
      console.warn('[Personne]', error.message);
      head.replaceChildren(emptyState({
        iconName: 'user', title: 'Fiche indisponible',
        text: 'La source ne répond pas pour le moment (ou cette personne n’existe pas).',
        action: h('button', { class: 'btn', type: 'button', onClick: load }, 'Réessayer'),
      }));
    });
    getFilmography(id, signal).then((list) => {
      const partial = list.partial;
      works = sortWorks(list);
      works.partial = partial;
      drawHead(); // le pourcentage vu apparaît
      drawBody();
    }).catch((error) => {
      if (isAbort(error)) return;
      console.warn('[Personne]', error.message);
      body.replaceChildren(h('div', { class: 'person__error' },
        h('p', { class: 'muted' }, 'La filmographie ne répond pas pour le moment.'),
        h('button', { class: 'btn', type: 'button', onClick: load }, 'Réessayer')));
    });
  }
  load();
  return () => controller.abort();
}
