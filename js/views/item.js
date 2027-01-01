// ============================================================================
//  Fiche d'une œuvre : affiche, infos, résumé en français, notation.
//   - Film  : une note (étoiles + commentaire + date de visionnage).
//   - Série : on note au niveau qu'on veut, sans aucune obligation — la série
//             entière, une saison entière, quelques épisodes, ou n'importe
//             quelle combinaison. Chaque niveau a SA note, SON commentaire et
//             SA date, tous facultatifs et indépendants : noter une saison ne
//             touche à aucun épisode, et inversement.
//             Quand un niveau n'a pas de note directe, la moyenne des niveaux
//             en dessous est affichée en petit, à titre indicatif seulement.
// ============================================================================
import { formatRating } from '../rating.js';
import { h, icon, toast, formatDate, formatDuration, formatNumber, todayISO, isAbort, canGoBack } from '../utils.js';
import { loadItem, loadSeries, recall, remember, enrichFromWikidata, matchesSaved } from '../catalog.js';
import {
  findItem, getRating, saveRating, deleteRating, markSeasonSeen, importViewings,
  addToWatchlist, removeFromWatchlist, isInWatchlist, updateItem, ratingsOf,
  seasonAverage, seriesAverage, seasonsMetaOf, changeNumbering, reloadItem, flushPending, saveCustomEpisodes, state,
} from '../store.js';
import { ORIGINAL, convertAll, findGaps } from '../numbering.js';
import { isAnime, isYearly, absoluteOffsets, seasonTitle } from '../anime.js';
import * as jikan from '../api/jikan.js';
import { datePicker } from '../ui/datepicker.js';
import { showSaved, showFailed, levelLabel } from '../ui/confirm.js';
import { addMode, startAdded } from '../ui/added.js';
import { glide, liteMotion, EASE_OUT } from '../ui/motion.js';
import { refinePrompt } from './ranking.js';
import { translateToFrench, cachedTranslations, looksEnglish } from '../api/translate.js';
import { starInput, starDisplay } from '../ui/stars.js';
import { poster, typeLabel, emptyState, itemUrl } from '../ui/cards.js';
import { refreshItem, applyFresh, isStale } from '../refresh.js';
import { addToListButton } from './lists.js';
import { friendsRatingsBlock } from './friends.js';
import { rateHint } from './ratehint.js';
import { whereBlock } from '../watch.js';
import { mediaOf, cachedMedia, available as mediaAvailable } from '../media.js';
import { openTrailer } from '../ui/trailer.js';
import { share } from '../ui/gestures.js';
import { openShareSheet } from './sharesheet.js';
import { markRecoSeen } from './recos.js';
import { withWhere, withWhereText } from '../ui/withwhere.js';

export function renderItem(root, { source, id, focusRating = false, reco = null }) {
  if (reco && state.potes) markRecoSeen(reco); // V8 : fiche ouverte depuis la recommandation d'un ami
  const controller = new AbortController();
  const { signal } = controller;
  const translator = createTranslator(signal);

  const page = h('article', { class: 'item' });
  root.replaceChildren(page);
  // Commentaires en cours de frappe : enregistrés si on quitte la fiche sans
  // être sorti du champ (pour ne rien perdre).
  const pendingComments = new Set();
  const editors = new Map(); // « saison|épisode » → avis affiché par ce dessin (pour le retrouver au dessin suivant)
  // La fiche se redessine quand la source répond : jamais pendant qu'on tape (sur iPhone le texte en cours serait perdu
  // et le clavier se fermerait). Le dessin attend la sortie du champ ; un texte pas encore enregistré suit.
  const typing = () => page.contains(document.activeElement) && document.activeElement.matches('textarea, input:not([type=date])');
  let later = null; // dessin qui attend
  page.addEventListener('focusout', () => setTimeout(() => {
    if (!later || typing() || signal.aborted) return;
    const [item, options] = later;
    draw(item, options);
  }, 0));
  let drafts = new Map(); // « saison|épisode » → avis tapé, pas encore enregistré
  let drawing = null; // sert à retirer les écouteurs du dessin précédent
  /** Prévient toute la fiche qu'une note a changé (moyennes indicatives, liste à voir…). */
  const notify = () => page.dispatchEvent(new CustomEvent('mc:rated'));
  /** Exécute `fn` à chaque changement de note, tant que ce dessin est affiché. */
  const onRated = (fn) => page.addEventListener('mc:rated', fn, { signal: drawing.signal });
  /** Blocs de la fiche qui peuvent bouger quand une note ou la liste change (jamais un bloc et son parent : voir glide). */
  const movable = () => page.querySelectorAll(':scope > :not(.item__top):not(#ma-note), .item__top > .item__poster, .item__info > *, #ma-note > :not(.rating), #ma-note .rating > *');

  // Série trouvée via Wikidata sans identifiant TVMaze : on la retrouve sur TVMaze
  // par son identifiant IMDb, puis on bascule sur sa vraie adresse
  // (#/oeuvre/tvmaze/…), pour que notes et liste « à voir » soient bien rangées.
  if (source === 'tvmaze-imdb') {
    page.replaceChildren(backLink(), skeleton());
    loadItem(source, id, signal).then((item) => {
      if (!signal.aborted) location.replace(`#/oeuvre/tvmaze/${encodeURIComponent(item.source_id)}`);
    }).catch((error) => {
      if (isAbort(error) || signal.aborted) return;
      page.replaceChildren(backLink(), emptyState({
        iconName: 'search',
        title: 'Fiche indisponible',
        text: 'Cette série est introuvable sur TVMaze, ou le service ne répond pas pour le moment.',
      }));
    });
    return () => { controller.abort(); translator.stop(); };
  }

  // 1) Affichage immédiat de ce qu'on connaît déjà (suggestion cliquée, ou
  //    copie de la collection), sinon un squelette de chargement.
  const mine = findItem(source, id);
  const seenBefore = recall(source, id);
  const known = (seenBefore && matchesSaved(seenBefore, mine) ? seenBefore : null) || mine; // (numérotation changée ailleurs depuis : on repart de ma copie)
  if (known?.redirect) { location.replace(`#/oeuvre/${known.redirect.source}/${encodeURIComponent(known.redirect.id)}`); return () => controller.abort(); }
  // Fiche complète déjà chargée pendant cette visite (retour arrière, par
  // exemple) : on l'affiche telle quelle, sans la recharger — sinon la page
  // se redessinerait une seconde plus tard et refermerait la saison ouverte.
  if (known?.title && known.offline === false && !known.partial) {
    draw(known, { loading: false });
    return () => {
      for (const flush of pendingComments) flush();
      drawing?.abort();
      controller.abort();
      translator.stop();
    };
  }
  if (known?.title) draw(known, { loading: true });
  else page.replaceChildren(backLink(), skeleton());

  // 2) Chargement de la fiche complète auprès de la source.
  loadItem(source, id, signal).then(async (item) => {
    if (signal.aborted) return;
    // anime trouvé par Jikan mais connu aussi de TVMaze / Wikidata : on ouvre sa vraie fiche
    if (item.redirect) { location.replace(`#/oeuvre/${item.redirect.source}/${encodeURIComponent(item.redirect.id)}`); return; }
    draw(item, { loading: false });
    // fiche enregistrée pas vérifiée depuis plus de 30 jours : mise à jour complète,
    // sinon on se contente de combler ce qui manquait
    const savedNow = findItem(source, id);
    if (state.v4 && savedNow && !item.offline && isStale(savedNow)) applyFresh(savedNow, item).catch(() => {});
    else refreshSavedCopy(item);
    // 3) Film iTunes : le pays de production vient de Wikidata.
    const patch = await enrichFromWikidata(item, signal);
    if (patch && !signal.aborted) {
      Object.assign(item, patch);
      const saved = findItem(source, id);
      if (saved) updateItem(saved.id, patch).catch(() => {});
      draw(item, { loading: false });
    }
  }).catch((error) => {
    if (isAbort(error) || signal.aborted) return;
    console.error(error);
    page.replaceChildren(backLink(), emptyState({
      iconName: 'search',
      title: 'Fiche indisponible',
      text: 'La source de données ne répond pas pour le moment. Vérifie ta connexion ou réessaie dans un instant.',
      action: h('button', { class: 'btn', type: 'button', onClick: () => renderItem(root, { source, id }) }, 'Réessayer'),
    }));
  });

  /**
   * Si l'œuvre est déjà dans la collection, on complète sa copie enregistrée
   * avec ce que la source vient de fournir et qui manquait (affiche, résumé,
   * durée, pays…), par exemple après une panne passagère le jour de l'ajout.
   */
  function refreshSavedCopy(item) {
    const saved = findItem(source, id);
    if (!saved || item.offline) return;
    const patch = {};
    for (const field of ['poster_url', 'summary_fr', 'summary_original', 'runtime', 'year']) {
      if (!saved[field] && item[field]) patch[field] = item[field];
    }
    for (const field of ['countries', 'genres']) {
      if (!saved[field]?.length && item[field]?.length) patch[field] = item[field];
    }
    // série : durée de chaque épisode (temps de visionnage, saisons marquées vues)
    if (item.type === 'serie' && item.seasons?.length && !saved.seasons_meta) {
      patch.seasons_meta = seasonsMetaOf(item.seasons);
      patch.meta_at = new Date().toISOString();
    }
    if (Object.keys(patch).length) updateItem(saved.id, patch).catch(() => {});
  }

  // ------------------------------------------------------------------ dessin
  /** `force` : la personne vient de le demander (bouton, formulaire envoyé) : pas d'attente. */
  function draw(item, { loading, force = false }) {
    if (!force && typing()) { later = [item, { loading }]; return; }
    later = null;
    drafts = new Map([...editors].filter(([, editor]) => editor.dirty()).map(([key, editor]) => [key, editor.text()]));
    editors.clear();
    drawing?.abort();
    drawing = new AbortController();
    pendingComments.clear();
    const facts = [
      item.year,
      item.countries?.length ? item.countries.join(', ') : null,
      item.runtime ? `${formatDuration(item.runtime)}${item.type === 'serie' ? ' par épisode' : ''}` : null,
    ].filter(Boolean);

    const ratingPanel = h('section', { class: 'panel', id: 'ma-note' },
      h('h2', { class: 'panel__title' }, item.type === 'serie' ? 'Ma note sur la série' : 'Ma note'),
      ratingEditor({ item, label: `Note de ${item.title}` }));

    // « Tu as vu S04E04 ? » : prochaine action logique sur une série commencée (V5)
    const hint = item.type === 'serie' ? rateHint(item, { onSaved: notify }) : null;
    if (hint) onRated(() => hint.update());

    page.replaceChildren(
      backLink(),
      ...(hint ? [hint] : []),
      h('div', { class: 'item__top' },
        h('div', { class: 'item__poster' }, poster(item, { size: 'full', lazy: false })),
        h('div', { class: 'item__info' },
          h('span', { class: `badge badge--${item.type}` }, typeLabel(item)),
          h('h1', { class: 'item__title' }, item.title),
          facts.length ? h('p', { class: 'item__facts' }, facts.join(' · ')) : null,
          item.genres?.length ? h('ul', { class: 'chips' }, item.genres.map((g) => h('li', { class: 'chip' }, g))) : null,
          h('div', { class: 'item__actions' }, trailerButton(item), watchlistButton(item), refreshButton(item), ...(state.v4 ? [addToListButton(item)] : []), shareButton(item)),
          whereBlock(item, { signal: drawing.signal }), // « Où regarder en France » (rien sans clé TMDB)
          h('section', { class: 'item__summary' },
            h('h2', { class: 'sr-only' }, 'Résumé'),
            mainSummary(item, loading)))),
      ratingPanel,
      ...(item.type === 'serie' ? [seasonsSection(item, loading)] : []),
    );

    // « Tes amis l'ont noté » : inséré seulement s'il y a des notes d'amis à montrer
    if (state.v4) {
      const mine = drawing;
      friendsRatingsBlock(item.source, item.source_id).then((block) => {
        if (block && !mine.signal.aborted && ratingPanel.isConnected) ratingPanel.after(block);
      }).catch(() => {});
    }

    if (focusRating) {
      focusRating = false;
      requestAnimationFrame(() => {
        ratingPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
        ratingPanel.classList.add('is-highlight');
        ratingPanel.querySelector('.star')?.focus({ preventScroll: true });
      });
    }
  }

  // ------------------------------------------------------------------ résumé principal
  function mainSummary(item, loading) {
    if (item.summary_fr) return summaryBlock({ french: item.summary_fr, original: item.summary_original });
    if (item.summary_original) {
      if (!looksEnglish(item.summary_original)) return summaryBlock({ french: item.summary_original });
      const block = summaryBlock({ original: item.summary_original, pending: true });
      translateToFrench(item.summary_original, signal).then((french) => {
        if (signal.aborted) return;
        item.summary_fr = french;
        block.setFrench(french);
        const saved = findItem(item.source, item.source_id);
        if (saved && !saved.summary_fr) updateItem(saved.id, { summary_fr: french }).catch(() => {});
      }).catch((error) => { if (!isAbort(error)) { block.setFailed(); translator.warn(error); } });
      return block;
    }
    if (loading) return h('div', {}, h('div', { class: 'skeleton skeleton--line' }), h('div', { class: 'skeleton skeleton--line' }), h('div', { class: 'skeleton skeleton--line skeleton--short' }));
    return h('p', { class: 'muted' }, item.partial
      ? 'Le résumé n’a pas pu être chargé pour le moment (Wikipédia ne répond pas). Il apparaîtra à une prochaine visite.'
      : 'Aucun résumé disponible pour cette œuvre.');
  }

  // ------------------------------------------------------------------ bande-annonce (V8, TMDB)
  /** Bouton plein, en premier : caché tant qu'aucune vidéo n'est connue (pas de vidéo = pas de bouton). */
  function trailerButton(item) {
    if (!mediaAvailable()) return null;
    const button = h('button', { class: 'btn btn--primary item__trailer', type: 'button', hidden: true }, icon('play', 18), 'Bande-annonce');
    let trailer = null;
    button.addEventListener('click', () => { if (trailer) openTrailer(trailer, item.title); });
    const known = cachedMedia(item);
    if (known) { trailer = known.trailer; button.hidden = !trailer; }
    else {
      mediaOf(item).then((media) => {
        trailer = media?.trailer || null;
        if (!trailer || signal.aborted || !button.isConnected) return;
        // le bouton arrive sans à-coup : le reste de la fiche glisse à sa nouvelle place
        glide(page.querySelectorAll('.item__actions > :not(.item__trailer), .item__actions ~ *, :scope > :not(.item__top)'), () => { button.hidden = false; });
      }).catch(() => {});
    }
    return button;
  }

  // ------------------------------------------------------------------ liste à voir
  function watchlistButton(item) {
    const button = h('button', { class: 'btn', type: 'button' });
    // Après la V7 : le bouton garde toujours la largeur de son texte le plus long (l'autre texte, invisible,
    // réserve la place : css « .btn__label »). Ajouter ou noter ne réorganise donc plus la rangée de boutons,
    // et le reste de la fiche ne saute plus au milieu des animations.
    const texts = { in: 'Dans ma liste à voir · Retirer', out: 'Ajouter à ma liste à voir' };
    /** Dessine le bouton (dedans / pas dedans) ; rien ne change s'il montre déjà le bon état (la coche dessinée reste). */
    const paint = (inList) => {
      if (button.dataset.state === (inList ? 'in' : 'out')) return;
      button.dataset.state = inList ? 'in' : 'out';
      button.replaceChildren(icon(inList ? 'check' : 'plus', 18),
        h('span', { class: 'btn__label', 'data-alt': inList ? texts.out : texts.in }, h('span', {}, inList ? texts.in : texts.out)));
      button.classList.toggle('btn--active', inList);
      button.setAttribute('aria-pressed', String(inList));
    };
    const sync = () => paint(isInWatchlist(findItem(item.source, item.source_id)?.id));
    button.addEventListener('click', async () => {
      button.disabled = true;
      let started = null;
      try {
        const saved = findItem(item.source, item.source_id);
        if (isInWatchlist(saved?.id)) { await removeFromWatchlist(saved.id); toast('Retiré de ta liste à voir'); } else {
          // Après la V7 : le bouton passe tout de suite à « Dans ma liste », la coche s'y dessine et l'affiche
          // file vers « Pour toi » DÈS LE TOUCHER ; le bandeau « Annuler » suit l'enregistrement.
          paint(true);
          started = startAdded({ from: button, poster: page.querySelector('.item__poster'), to: 'avoir' });
          await addToWatchlist(item);
          button.disabled = false;
          sync();
          // V7 (mission 6) : coche dans le bouton, affiche qui file vers « Pour toi », bandeau « Annuler »
          showSaved({
            label: 'Ajouté à À voir', title: item.title, short: true, from: button, poster: page.querySelector('.item__poster'), to: 'avoir', started,
            onUndo: async () => { const known = findItem(item.source, item.source_id); if (known) await removeFromWatchlist(known.id); sync(); },
          });
          return;
        }
      } catch (error) { started?.cancel(); toast(`Impossible d’enregistrer : ${error.message}`, 'error'); }
      button.disabled = false;
      sync();
    });
    onRated(sync); // noter l'œuvre la retire de la liste
    sync();
    return button;
  }

  // ------------------------------------------------------------------ actualiser
  /** « Actualiser » : recharge la fiche depuis la source (visible seulement si l'œuvre est enregistrée). */
  /** V7 : envoyer la fiche à un pote avec le menu de partage du téléphone (sinon le lien est copié). V8 : ou la recommander dans le site. */
  function shareButton(item) {
    return h('button', { class: 'btn', type: 'button', onClick: () => (state.potes ? openShareSheet(item) : share({ href: itemUrl(item) }, item.title)) }, icon('share', 18), 'Partager');
  }

  function refreshButton(item) {
    const button = h('button', { class: 'btn', type: 'button', title: 'Recharger la fiche depuis la source (affiche, résumé, épisodes…)' }, icon('refresh', 18), 'Actualiser');
    const sync = () => { button.hidden = !findItem(item.source, item.source_id); };
    button.addEventListener('click', async () => {
      const saved = findItem(item.source, item.source_id);
      if (!saved) return;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      try {
        const { fresh, newEpisodes: added } = await refreshItem(saved, signal);
        if (signal.aborted) return;
        draw(fresh, { loading: false, force: true }); // le bouton est redessiné avec la fiche
        toast(added > 0 ? `Fiche actualisée · ${added} nouve${added > 1 ? 'aux épisodes' : 'l épisode'}` : 'Fiche actualisée');
      } catch (error) {
        if (isAbort(error) || signal.aborted) return;
        toast(`Impossible d’actualiser pour le moment : ${error.message}`, 'error');
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    });
    onRated(sync); // noter une œuvre l'enregistre : le bouton apparaît
    sync();
    return button;
  }

  // ------------------------------------------------------------------ saisons
  function seasonsSection(item, loading) {
    const section = h('section', { class: 'seasons' },
      h('h2', { class: 'section-title' }, isYearly(item.seasons) ? 'Épisodes' : 'Saisons et épisodes'),
      h('p', { class: 'muted seasons__help' }, 'Note ce que tu veux : une saison entière, quelques épisodes, ou rien du tout. Chaque note est indépendante.'));
    if (!item.seasons) {
      section.append(loading
        ? h('div', {}, [1, 2, 3].map(() => h('div', { class: 'season season--skeleton skeleton' })))
        : h('p', { class: 'muted' }, 'Les saisons ne peuvent pas être chargées pour le moment (la source TVMaze ne répond pas). Tes notes sont bien conservées ; réessaie un peu plus tard.'));
      return section;
    }
    const numbering = numberingPicker(item);
    if (numbering) section.append(numbering);
    if (!item.seasons.length && !item.specials?.length) section.append(h('p', { class: 'muted' }, 'Aucun épisode connu pour cette série.'));
    const total = item.seasons.reduce((sum, s) => sum + s.episodes.length, 0);
    if (total > 80) section.append(markFirstTool(item)); // très longues séries (animes…)
    const recaps = isAnime(item) ? animeFlags(item) : null; // épisodes récapitulatifs (Jikan)
    section.append(...item.seasons.map((season) => seasonBlock(item, season, { recaps })));
    for (const next of item.upcomingSeasons || []) {
      section.append(h('div', { class: 'season season--upcoming' },
        h('div', { class: 'season__head season__head--static' },
          h('span', { class: 'season__name' }, `Saison ${next.number}`),
          h('span', { class: 'season__meta' }, ['à venir', next.announced ? `${next.announced} épisodes annoncés` : null, next.date ? formatDate(next.date) : null].filter(Boolean).join(' · ')))));
    }
    if (item.specials?.length) section.append(seasonBlock(item, { number: 0, name: null, year: null, episodes: item.specials }, { special: true }));
    if (item.source === 'tvmaze') section.append(missingTool(item));
    if (isAnime(item) && item.type === 'serie') section.append(relatedAnimes(item));
    return section;
  }

  // ------------------------------------------------------------------ numérotation
  /**
   * Sélecteur « Numérotation : Netflix · Diffusion d'origine » (séries qui en ont
   * plusieurs). Changer de numérotation convertit les notes déjà enregistrées.
   */
  function numberingPicker(item) {
    if (!state.v5 || !(item.numberings?.length > 1)) return null;
    const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
    const buttons = item.numberings.map((option) => h('button', {
      class: 'segmented__btn', type: 'button', 'aria-pressed': String(option.key === item.numbering),
      onClick: () => { if (option.key !== item.numbering) switchTo(option); },
    }, `${option.key === ORIGINAL ? 'Diffusion d’origine' : option.label} · ${plural(option.seasonCount, 'saison')}`));
    const status = h('p', { class: 'muted numbering__help' }, 'Les saisons ne sont pas découpées pareil partout (ex. « Parties » Netflix). Choisis celle que tu suis : tes notes suivent.');

    async function switchTo(option) {
      const saved = findItem(item.source, item.source_id);
      const from = item.alternates?.[item.numbering];
      const to = item.alternates?.[option.key];
      if (!from || !to) return;
      const help = status.textContent;
      const ready = () => { buttons.forEach((b) => { b.disabled = false; }); status.textContent = help; };
      buttons.forEach((b) => { b.disabled = true; });
      status.replaceChildren(h('span', { class: 'spinner' }), ' Changement de numérotation…');
      try {
        // mes notes telles qu'elles sont maintenant dans la base : celles données ailleurs, et celles qui attendaient d'être envoyées
        let rows = [];
        if (saved) {
          await flushPending();
          const now = await reloadItem(saved.id);
          if (signal.aborted) return;
          if (now.item.numbering && now.item.numbering !== item.numbering) { renderItem(root, { source, id }); return; } // déjà changée sur un autre appareil
          rows = now.rows.filter((row) => row.season != null);
        }
        const result = convertAll(rows, from, to, { halves: state.v7, customs: saved?.custom_episodes });
        const codes = (list) => `${list.slice(0, 8).map((r) => (r.episode == null ? `saison ${r.season}` : `S${r.season}E${r.episode}`)).join(', ')}${list.length > 8 ? '…' : ''}`;
        const where = option.key === ORIGINAL ? 'Diffusion d’origine' : option.label;
        if (rows.length && !window.confirm([`Passer à la numérotation « ${where} » ? Tes épisodes vus, tes notes, tes dates et tes commentaires seront convertis.`,
          ...(result.kept.length ? [`Sans équivalent dans « ${where} » : ${codes(result.kept)}. ${result.kept.length > 1 ? 'Ils restent enregistrés et reviendront' : 'Il reste enregistré et reviendra'} si tu changes à nouveau.`] : []),
          ...(result.lost.length ? [`ATTENTION, impossible à convertir, ce sera effacé : ${codes(result.lost)}.`] : [])].join('\n\n'))) { ready(); return; }
        const fresh = await loadSeries(item.source_id, signal, { numbering: option.key });
        if (saved) {
          if (rows.length) await changeNumbering(fresh, option.key, fresh.seasons, result.rows);
          else await updateItem(saved.id, { numbering: option.key, seasons_meta: seasonsMetaOf(fresh.seasons), meta_at: new Date().toISOString() });
        }
        if (signal.aborted) return;
        remember(fresh);
        draw(fresh, { loading: false, force: true });
        notify();
        toast(rows.length ? 'Numérotation changée · tes notes ont été converties' : 'Numérotation changée');
      } catch (error) {
        if (isAbort(error) || signal.aborted) return;
        console.error(error);
        buttons.forEach((b) => { b.disabled = false; });
        status.textContent = `Impossible de changer de numérotation : ${error.message}`;
      }
    }
    return h('div', { class: 'numbering' },
      h('span', { class: 'field__label' }, 'Numérotation'),
      h('div', { class: 'segmented segmented--small numbering__options', role: 'group', 'aria-label': 'Numérotation des saisons' }, buttons),
      status);
  }

  // ------------------------------------------------------------------ épisodes 1 à N
  /** « Marquer les épisodes 1 à N comme vus » (très longues séries, ex. One Piece). */
  function markFirstTool(item) {
    const all = item.seasons.flatMap((season) => season.episodes.map((ep) => ({ season: season.number, ep })));
    const field = h('input', { class: 'input input--number', type: 'number', min: 1, max: all.length, inputmode: 'numeric', value: '', placeholder: String(Math.min(100, all.length)), 'aria-label': 'Dernier épisode vu' });
    const date = datePicker({ label: 'Date pour les épisodes marqués comme vus' });
    const button = h('button', { class: 'btn btn--small', type: 'button' }, icon('check', 16), 'Marquer comme vus');
    const run = async () => {
      const n = Math.min(all.length, Math.max(0, Math.floor(Number(field.value) || 0)));
      if (!n) { field.focus(); return; }
      button.disabled = true;
      try {
        const { added } = await importViewings(item, all.slice(0, n).map(({ season, ep }) => ({ season, episode: ep.number, watched_on: date.getValue(), runtime: ep.runtime ?? null })), { celebrate: true }); // (marquage à la main : célébration si c'est la fin)
        showSaved({ label: added ? `Épisodes 1 à ${n} marqués comme vus` : 'Déjà tout vu', title: item.title, detail: added ? `${added} épisode${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''} · aucune note imposée` : 'Ces épisodes étaient déjà marqués comme vus' });
        notify();
      } catch (error) {
        showFailed({ onRetry: run });
      }
      button.disabled = false;
    };
    button.addEventListener('click', run);
    return h('div', { class: 'markfirst' },
      h('label', { class: 'markfirst__label' }, 'J’ai vu les épisodes 1 à ', field),
      h('div', { class: 'markfirst__date' }, h('span', { class: 'field__label' }, 'Vus le'), date),
      button);
  }

  // ------------------------------------------------------------------ épisodes manquants
  /**
   * « Il manque une saison ou un épisode ? » : relance d'abord une actualisation
   * de la fiche, puis permet d'ajouter à la main ce que la source ne connaît pas.
   */
  function missingTool(item) {
    const gaps = findGaps(item.seasons);
    const box = h('div', { class: 'missing' });
    const open = h('button', { class: 'link', type: 'button', 'aria-expanded': 'false' }, icon('plus', 15), 'Il manque une saison ou un épisode ?');
    const body = h('div', { class: 'missing__body', hidden: true });
    const customs = () => (findItem(item.source, item.source_id)?.custom_episodes || []);

    function form() {
      const num = (label, attrs) => h('label', { class: 'field' }, h('span', { class: 'field__label' }, label), h('input', { class: 'input input--number', type: 'number', min: 1, inputmode: 'numeric', ...attrs }));
      const seasonF = num('Saison', { value: String(item.seasons.at(-1)?.number || 1), max: 3000 });
      const episodeF = num('Épisode', { max: 5000 });
      const runtimeF = num('Durée (min)', { max: 600, placeholder: String(item.runtime || 45) });
      const titleF = h('label', { class: 'field missing__title' }, h('span', { class: 'field__label' }, 'Titre (facultatif)'), h('input', { class: 'input', type: 'text', maxlength: 200 }));
      const add = h('button', { class: 'btn btn--small btn--primary', type: 'button' }, icon('plus', 16), 'Ajouter');
      const value = (field) => Math.floor(Number(field.querySelector('input').value) || 0);
      add.addEventListener('click', async () => {
        const season = value(seasonF); const number = value(episodeF);
        if (!season || !number) { (season ? episodeF : seasonF).querySelector('input').focus(); return; }
        if (item.seasons.some((s) => s.number === season && s.episodes.some((ep) => ep.number === number))) { toast('Cet épisode existe déjà.'); return; }
        add.disabled = true;
        try {
          const entry = { season, number, title: titleF.querySelector('input').value.trim() || null, runtime: value(runtimeF) || null };
          await saveCustomEpisodes(item, [...customs(), entry]);
          const fresh = await loadSeries(item.source_id, signal, { numbering: item.numbering });
          if (signal.aborted) return;
          remember(fresh);
          draw(fresh, { loading: false, force: true });
          toast(`Épisode ${number} de la saison ${season} ajouté`);
        } catch (error) {
          if (isAbort(error)) return;
          toast(error.message, 'error');
          add.disabled = false;
        }
      });
      const mine = customs();
      return h('div', { class: 'missing__form' },
        h('p', { class: 'muted' }, 'Toujours pas là ? Ajoute-le toi-même. Il sera remplacé tout seul le jour où la source l’ajoutera.'),
        h('div', { class: 'missing__fields' }, seasonF, episodeF, runtimeF, titleF),
        add,
        ...(mine.length ? [h('ul', { class: 'missing__list' }, mine.map((c, i) => h('li', {},
          `S${String(c.season).padStart(2, '0')}E${String(c.number).padStart(2, '0')}${c.title ? ` · ${c.title}` : ''}`,
          h('button', { class: 'link link--small link--danger', type: 'button', onClick: async () => {
            try {
              await saveCustomEpisodes(item, customs().filter((_, j) => j !== i));
              const fresh = await loadSeries(item.source_id, signal, { numbering: item.numbering });
              if (!signal.aborted) { remember(fresh); draw(fresh, { loading: false, force: true }); }
            } catch (error) { if (!isAbort(error)) toast(error.message, 'error'); }
          } }, 'Retirer'))))] : []));
    }

    open.addEventListener('click', async () => {
      const opening = body.hidden;
      body.hidden = !opening;
      open.setAttribute('aria-expanded', String(opening));
      if (!opening) return;
      // 1) on relance l'actualisation de la fiche (si elle est enregistrée)
      const saved = findItem(item.source, item.source_id);
      if (!state.v5) {
        body.replaceChildren(h('p', { class: 'muted' }, 'Pour ajouter un épisode à la main, colle d’abord le fichier supabase/migration_v5.sql dans Supabase.'));
        return;
      }
      if (saved && !body.dataset.refreshed) {
        body.dataset.refreshed = '1';
        body.replaceChildren(h('p', { class: 'muted' }, h('span', { class: 'spinner' }), ' Je vérifie la fiche auprès de la source…'));
        try {
          const { fresh, newEpisodes: added } = await refreshItem(saved, signal);
          if (signal.aborted) return;
          if (added > 0) { draw(fresh, { loading: false, force: true }); toast(`${added} nouve${added > 1 ? 'aux épisodes trouvés' : 'l épisode trouvé'}`); return; }
        } catch (error) { if (isAbort(error)) return; }
      }
      body.replaceChildren(form());
    });
    return h('div', { class: 'missing__wrap' },
      ...(gaps.length ? [h('p', { class: 'missing__gaps', role: 'note' }, `Trous repérés : ${gaps.join(' · ')}`)] : []),
      box, open, body);
  }

  // ------------------------------------------------------------------ animes (Jikan)
  /**
   * Épisodes récapitulatifs et hors-série d'un anime, d'après MyAnimeList.
   * Seulement pour les longues séries rangées par année (One Piece…), où les
   * numéros absolus correspondent à ceux de MyAnimeList. Chargés à l'ouverture
   * d'un bloc d'épisodes, par pages de 100. Renvoie { forRange(from, to) → Promise<Map> }.
   */
  function animeFlags(item) {
    if (!isYearly(item.seasons) && item.source !== 'jikan') return null;
    let malId = item.mal_id || findItem(item.source, item.source_id)?.mal_id || null;
    const pages = new Map();
    const findId = async () => {
      if (malId || item.source === 'jikan') return malId || item.source_id;
      malId = await jikan.findMalId(item.title, item.year, signal);
      const saved = findItem(item.source, item.source_id);
      if (malId && saved && state.v5) updateItem(saved.id, { mal_id: malId }).catch(() => {});
      return malId;
    };
    return {
      async forRange(from, to) {
        const flags = new Map();
        const id = await findId();
        if (!id) return flags;
        for (let page = Math.ceil(from / 100); page <= Math.ceil(to / 100); page += 1) {
          if (!pages.has(page)) pages.set(page, jikan.animeEpisodes(id, page, signal).catch(() => ({ episodes: [] })));
          for (const ep of (await pages.get(page)).episodes) if (ep.recap || ep.filler) flags.set(ep.number, ep);
        }
        return flags;
      },
    };
  }

  /** « Films et OAV liés » : films, OAV et épisodes spéciaux connus de MyAnimeList. */
  function relatedAnimes(item) {
    const box = h('div', { class: 'related', hidden: true });
    (async () => {
      try {
        const id = item.mal_id || findItem(item.source, item.source_id)?.mal_id || (item.source === 'jikan' ? item.source_id : await jikan.findMalId(item.title, item.year, signal));
        if (!id || signal.aborted) return;
        const anime = await jikan.getAnime(id, signal);
        const KIND = { 'Side Story': 'histoire parallèle', Summary: 'résumé', 'Alternative version': 'autre version', 'Spin-Off': 'spin-off', Sequel: 'suite', Prequel: 'préquelle', 'Parent Story': 'série principale', Other: 'autre' };
        const links = anime.relations.filter((r) => r.relation !== 'Character' && r.relation !== 'Adaptation').slice(0, 24);
        if (!links.length || !box.isConnected) return;
        box.replaceChildren(
          h('h3', { class: 'season__label' }, 'Films, OAV et suites liés'),
          h('ul', { class: 'related__list' }, links.map((r) => h('li', {},
            h('a', { href: `#/oeuvre/jikan/${r.mal_id}` }, r.title),
            h('span', { class: 'muted' }, ` · ${KIND[r.relation] || r.relation.toLowerCase()}`)))));
        box.hidden = false;
      } catch (error) { /* Jikan indisponible : on n'affiche rien */ }
    })();
    return box;
  }

  function seasonBlock(item, season, { special = false, recaps = null } = {}) {
    const body = h('div', { class: 'season__body', hidden: true });
    const progress = h('span', { class: 'season__progress' });
    const mine = h('span', { class: 'season__mine' });
    const title = seasonTitle(item.seasons, season);
    const offsets = absoluteOffsets(item.seasons);
    const head = h('button', { class: 'season__head', type: 'button', 'aria-expanded': 'false' },
      icon('chevron', 18),
      h('span', { class: 'season__name' }, title),
      h('span', { class: 'season__meta' }, [`${season.episodes.length} épisode${season.episodes.length > 1 ? 's' : ''}`, offsets.has(season.number) ? null : season.year].filter(Boolean).join(' · ')),
      mine, progress);

    // En-tête : ma note de la saison ; à défaut, la moyenne indicative de ses
    // épisodes notés, en petit et en gris.
    const syncHead = () => {
      const saved = findItem(item.source, item.source_id);
      const seen = saved ? season.episodes.filter((ep) => getRating(saved.id, season.number, ep.number)).length : 0;
      progress.textContent = seen ? `${seen}/${season.episodes.length} vu${seen > 1 ? 's' : ''}` : '';
      progress.classList.toggle('is-complete', seen === season.episodes.length);
      const rating = saved && !special ? getRating(saved.id, season.number)?.rating : null;
      const average = saved && !rating ? seasonAverage(saved.id, season.number) : null;
      if (rating) mine.replaceChildren(starDisplay(rating));
      else if (average) mine.replaceChildren(h('span', { class: 'indicative', title: 'Moyenne indicative de tes épisodes notés (ce n’est pas une note de la saison)' }, `moy. épisodes ${formatNumber(average.value, 1)}`));
      else mine.replaceChildren();
    };
    onRated(syncHead);

    const STEP = 50; // épisodes affichés à la fois (très longues saisons)
    const fill = () => {
      // « Marquer toute la saison comme vue » : enregistre seulement une date
      // pour chaque épisode pas encore vu — aucune note n'est imposée.
      const markDate = datePicker({ label: 'Date pour les épisodes marqués comme vus' });
      const markAll = h('button', { class: 'btn btn--small', type: 'button' }, icon('check', 16), special ? 'Marquer tous les spéciaux comme vus' : 'Marquer toute la saison comme vue');
      const run = async () => {
        markAll.disabled = true;
        try {
          const { added } = await markSeasonSeen(item, season.number, season.episodes, markDate.getValue());
          showSaved({
            label: added ? `${special ? 'Spéciaux' : title} marqué${special ? 's' : 'e'} comme vu${special ? 's' : 'e'}` : 'Déjà tout vu',
            title: item.title,
            detail: added ? `${added} épisode${added > 1 ? 's' : ''} · aucune note imposée` : 'Tous les épisodes étaient déjà marqués comme vus',
          });
          fill();
          notify();
        } catch (error) {
          markAll.disabled = false;
          showFailed({ onRetry: run });
        }
      };
      markAll.addEventListener('click', run);

      const toTranslate = []; // [bloc de résumé, texte anglais]
      const list = h('ol', { class: 'episodes' });
      let shown = 0;
      const more = h('button', { class: 'btn btn--small episodes__more', type: 'button' });
      const showMore = () => {
        const next = season.episodes.slice(shown, shown + STEP);
        const rows = next.map((ep, i) => episodeRow(item, season, ep, toTranslate, offsets.has(season.number) ? offsets.get(season.number) + shown + i + 1 : null));
        list.append(...rows);
        if (recaps && next.length) {
          const first = offsets.has(season.number) ? offsets.get(season.number) + shown + 1 : next[0].number;
          const last = first + next.length - 1;
          recaps.forRange(first, last).then((flags) => {
            rows.forEach((row, i) => { const f = flags.get(first + i); if (f) row.querySelector('.episode__head')?.append(h('span', { class: 'badge badge--soft' }, f.recap ? 'Récap' : 'Hors-série')); });
          }).catch(() => {});
        }
        shown += next.length;
        const left = season.episodes.length - shown;
        more.hidden = left <= 0;
        more.textContent = `Afficher ${Math.min(STEP, left)} épisode${Math.min(STEP, left) > 1 ? 's' : ''} de plus (${left} restant${left > 1 ? 's' : ''})`;
        translator.watchAll(toTranslate.splice(0));
      };
      more.addEventListener('click', showMore);
      body.replaceChildren(
        ...(special ? [] : [h('div', { class: 'season__rate' },
          h('h3', { class: 'season__label' }, offsets.has(season.number) ? `Ma note sur ${title.split(' · ')[0].toLowerCase()}` : `Ma note sur la saison ${season.number}`),
          ratingEditor({ item, season: season.number, label: `Note de ${title}` }))]),
        h('div', { class: 'season__tools' },
          markAll,
          h('div', { class: 'season__markdate' }, h('span', { class: 'field__label' }, 'Vus le'), markDate)),
        list, more);
      // On lit d'abord, en une seule requête, les traductions déjà en cache ;
      // le reste sera traduit au fur et à mesure du défilement.
      showMore();
    };

    head.addEventListener('click', () => {
      const opening = body.hidden;
      if (opening && !body.children.length) fill(); // les épisodes ne sont créés qu'à l'ouverture
      body.hidden = !opening;
      head.setAttribute('aria-expanded', String(opening));
    });
    syncHead();
    return h('section', { class: `season${special ? ' season--special' : ''}` }, head, body);
  }

  function episodeRow(item, season, ep, toTranslate, absolute = null) {
    const details = h('div', { class: 'episode__details', hidden: true });
    const shownNumber = absolute ?? ep.number;
    const editor = ratingEditor({
      item, season: season.number, episode: ep.number, runtime: ep.runtime, compact: true,
      label: season.number === 0 ? `Note de ${ep.title}` : `Note de l’épisode ${shownNumber}`,
    });
    const toggle = h('button', { class: 'icon-btn', type: 'button', 'aria-expanded': 'false', 'aria-label': 'Commentaire et date de visionnage', title: 'Commentaire et date' }, icon('comment', 18));
    toggle.addEventListener('click', () => {
      details.hidden = !details.hidden;
      toggle.setAttribute('aria-expanded', String(!details.hidden));
      if (!details.hidden && !details.children.length) details.append(editor.fields());
    });
    const meta = [ep.airdate ? formatDate(ep.airdate) : null, ep.runtime ? formatDuration(ep.runtime) : null].filter(Boolean).join(' · ');
    let summary = null;
    if (ep.summary) {
      if (looksEnglish(ep.summary)) {
        summary = summaryBlock({ original: ep.summary, pending: true, small: true });
        toTranslate.push([summary, ep.summary]);
      } else summary = summaryBlock({ french: ep.summary, small: true });
    }
    return h('li', { class: 'episode' },
      editor.seenToggle,
      h('div', { class: 'episode__main' },
        h('div', { class: 'episode__head' },
          h('span', { class: 'episode__num' }, season.number === 0 ? 'Sp.' : `É${shownNumber}`),
          h('span', { class: 'episode__title' }, ep.title),
          ...(ep.custom ? [h('span', { class: 'badge badge--soft' }, 'ajouté par toi')] : []),
          ...(ep.recap ? [h('span', { class: 'badge badge--soft' }, 'Récap')] : ep.filler ? [h('span', { class: 'badge badge--soft' }, 'Hors-série')] : [])),
        meta && h('p', { class: 'episode__meta' }, meta),
        summary,
        details),
      h('div', { class: 'episode__side' }, editor.stars, toggle));
  }

  // ------------------------------------------------------------------ éditeur de note
  /**
   * Étoiles + date de visionnage + commentaire, pour UN niveau : l'œuvre
   * (season/episode vides), une saison ou un épisode.
   *  - tout est facultatif : on peut noter sans commenter, commenter sans
   *    noter, laisser la date « inconnue », retirer la note seule, etc. ;
   *  - chaque changement est enregistré aussitôt, et confirmé en grand ;
   *  - seule la ligne de ce niveau est écrite : les autres niveaux ne sont
   *    jamais créés, modifiés ni effacés.
   */
  function ratingEditor({ item, season = null, episode = null, runtime = null, label, compact = false }) {
    const current = () => {
      const saved = findItem(item.source, item.source_id);
      return saved ? getRating(saved.id, season, episode) : null;
    };
    // « avec qui, où » d'une ligne (V8), pour pouvoir la remettre comme avant avec « Annuler »
    const seenOf = (row) => (state.potes ? { seen_with: row.seen_with ?? null, seen_where: row.seen_where ?? null } : {});
    const what = episode != null ? 'cet épisode' : season != null ? 'cette saison' : item.type === 'serie' ? 'cette série' : 'ce film';
    const about = { title: item.title, detail: levelLabel(season, episode) };
    // Date qui sera enregistrée au premier enregistrement : aujourd'hui (heure
    // de Paris) par défaut, modifiable avec le sélecteur avant même de noter.
    // (calculée au moment d'enregistrer : la fiche peut rester ouverte d'un jour à l'autre)
    let pendingDate;
    const firstDate = () => (pendingDate === undefined ? todayISO() : pendingDate);
    // « Affiner mon classement » (V7, mission 6) : place de l'encadré, seulement pour l'œuvre entière
    const refineSlot = !compact && season == null && episode == null ? h('div', { class: 'refine-slot' }) : null;
    /**
     * Après la V7 : applique un changement de la fiche (note enregistrée, encadré qui s'ouvre, « Annuler »…)
     * sans que rien ne saute : les étoiles restent à leur place à l'écran et les blocs déplacés glissent
     * (glide, ui/motion.js). Seulement pour la note principale (les épisodes ne déplacent rien).
     */
    const steady = (change) => (refineSlot ? glide(movable(), change, { anchor: stars }) : change());

    /**
     * Envoie une modification. `feedback` décrit la confirmation à afficher.
     * En cas d'échec : écran « Échec de l'enregistrement — réessayer », et
     * rien de ce qui a été saisi n'est effacé.
     */
    async function save(patch, feedback) {
      const row = current();
      // V7 (mission 6) : l'œuvre entre-t-elle dans ma collection ? (aucune note ni « vu » avant)
      const known = findItem(item.source, item.source_id);
      const isNew = !known || !ratingsOf(known.id).length;
      // Après la V7 : la coche (et l'affiche qui file, si l'œuvre entre) partent DÈS LE TOUCHER, sans attendre
      // la base ; le bandeau « Annuler » suivra l'enregistrement. (Mesures : tests/fluidite/)
      const tappedAt = performance.now();
      if (patch.rating === null) stars.setValue(null); // « Retirer la note » : les étoiles se vident dès le toucher (V8, mission 8)
      const started = feedback.from ? startAdded({ from: feedback.from, ...(isNew ? { poster: page.querySelector('.item__poster'), to: 'collection' } : {}) }) : null;
      const full = {
        ...(runtime != null ? { runtime } : {}),
        ...(!row && !('watched_on' in patch) ? { watched_on: firstDate() } : {}),
        // un commentaire tapé mais pas encore enregistré (après une panne, par
        // exemple) part avec cet envoi : rien de ce qui est saisi ne se perd
        ...(!('comment' in patch) && commentDirty() && document.activeElement !== comment ? { comment: comment.value.trim() || null } : {}),
        ...patch,
      };
      // ce que « Annuler » remettra : seulement ce qui est changé ici
      const before = row ? Object.fromEntries(Object.keys(full).map((key) => [key, row[key] ?? null])) : null;
      try {
        const result = await saveRating(item, { season, episode }, full);
        if ('comment' in full) shownComment = full.comment || '';
        steady(() => { sync(); notify(); });
        const light = addMode() !== 'grand';
        // « Annuler » : remet la ligne comme avant (ou la retire), et l'œuvre dans « À voir » si la note l'en avait sortie
        const onUndo = result.offline ? null : async () => {
          if (result.removedFromWatchlist) await addToWatchlist(item);
          const saved = findItem(item.source, item.source_id);
          if (before) await saveRating(item, { season, episode }, before);
          else if (saved) await deleteRating(saved.id, season, episode);
          pendingDate = undefined;
          if ('comment' in full) comment.value = shownComment = current()?.comment || '';
          steady(() => { sync(); notify(); refineSlot?.replaceChildren(); });
        };
        showSaved({
          ...about, ...feedback,
          ...(isNew ? { label: 'Ajouté à ta collection', to: 'collection', poster: page.querySelector('.item__poster') } : {}),
          ...(light && result.removedFromWatchlist ? { detail: [about.detail, 'retiré de À voir'].filter(Boolean).join(' · ') } : {}),
          onUndo, started,
          work: season == null && patch.rating != null ? item : null, // V9 : notes des amis
        });
        if (result.removedFromWatchlist && !light) toast('Retiré de ta liste à voir.');
        // « Affiner mon classement » : juste après une note de l'œuvre entière (fiche), si d'autres ont la même note.
        // Après la V7 : l'encadré arrive une fois la coche et l'affiche passées (~0,45 s après le toucher),
        // en glissant doucement, au lieu de pousser la page pendant les animations.
        if (refineSlot && 'rating' in patch) {
          const show = () => {
            const prompt = patch.rating != null ? refinePrompt(item, patch.rating) : null;
            if (!prompt && !refineSlot.children.length) return;
            // la suite de la fiche glisse vers le bas pour lui faire de la place ; l'encadré apparaît en fondu
            // un peu après, quand les blocs l'ont presque découvert (sinon les textes se croiseraient)
            steady(() => refineSlot.replaceChildren(...[prompt].filter(Boolean)));
            if (prompt && light && !liteMotion()) prompt.animate?.([{ opacity: 0, transform: 'translate3d(0,-6px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 240, delay: 110, easing: EASE_OUT, fill: 'backwards' });
          };
          const later = Math.max(0, 450 - (performance.now() - tappedAt));
          if (started && later > 0 && patch.rating != null) setTimeout(show, later); else show();
        }
        return true;
      } catch (error) {
        console.error(error);
        started?.cancel(); // la coche dessinée au toucher est retirée : rien n'a été enregistré
        if (patch.rating === null) stars.setValue(row?.rating ?? null);
        showFailed({
          message: /futur/.test(error.message) ? error.message : '',
          onRetry: () => save(patch, feedback),
        });
        return false;
      }
    }

    async function remove() {
      const row = current();
      if (!row) return;
      if ((row.rating || row.comment) && !window.confirm(`Supprimer ta note, ton commentaire et la date pour ${what} ?`)) return;
      stars.setValue(null); // tout de suite sous le doigt, sans attendre la base (V8, mission 8) ; remis si elle refuse
      seenToggle.classList.remove('is-seen');
      try {
        const saved = findItem(item.source, item.source_id);
        const before = { rating: row.rating, comment: row.comment, watched_on: row.watched_on, ...seenOf(row), ...(row.runtime != null ? { runtime: row.runtime } : {}) };
        await deleteRating(saved.id, season, episode);
        pendingDate = undefined;
        comment.value = shownComment = '';
        sync();
        notify();
        refineSlot?.replaceChildren();
        // bandeau « Supprimé · Annuler » (V7) : la ligne revient telle qu'elle était
        showSaved({ ...about, label: 'Supprimé', short: true, onUndo: async () => { await saveRating(item, { season, episode }, before); sync(); notify(); } });
      } catch (error) {
        console.error(error);
        sync();
        showFailed({ onRetry: remove });
      }
    }

    // ---- étoiles
    const stars = starInput({
      value: current()?.rating ?? null, label, size: compact ? 'sm' : 'lg',
      onChange: (n) => save({ rating: n }, { label: 'Note enregistrée', rating: n, from: stars }),
    });
    const value = h('span', { class: 'rating__value' });
    const indicative = h('p', { class: 'indicative indicative--line', hidden: true });
    const clearRating = h('button', { class: 'link link--small', type: 'button', onClick: () => save({ rating: null }, { label: 'Note retirée', short: true }) }, 'Retirer la note');

    // ---- date de visionnage (sélecteur, jamais de saisie au clavier)
    let picker = null;
    const makePicker = () => {
      picker = datePicker({
        value: current() ? current().watched_on : pendingDate,
        onChange: (date) => {
          if (!current()) { pendingDate = date; return; } // rien d'enregistré encore : la date servira au premier enregistrement
          save({ watched_on: date }, { label: date ? 'Date enregistrée' : 'Date inconnue enregistrée', detail: [about.detail, date ? formatDate(date) : ''].filter(Boolean).join(' · '), short: true });
        },
      });
      return picker;
    };

    // ---- commentaire (enregistré quand on quitte le champ)
    const comment = h('textarea', { class: 'input input--area', rows: compact ? 2 : 3, maxlength: 5000, placeholder: 'Ton avis, ce que tu as aimé ou non… (facultatif)', 'aria-label': 'Commentaire' });
    // L'avis mis dans le champ par le site. « À enregistrer » = la personne a tapé autre chose ; comparer à la base ne
    // suffit pas : un avis écrit entre-temps sur un autre appareil serait effacé par ce champ resté vide.
    let shownComment = current()?.comment || '';
    comment.value = shownComment;
    const commentDirty = () => ![shownComment.trim(), current()?.comment || ''].includes(comment.value.trim());
    const slot = `${season ?? ''}|${episode ?? ''}`;
    if (drafts.has(slot)) { comment.value = drafts.get(slot); drafts.delete(slot); }
    editors.set(slot, { dirty: commentDirty, text: () => comment.value });
    const saveComment = () => {
      if (!commentDirty()) return;
      const text = comment.value.trim();
      save({ comment: text || null }, { label: text ? 'Commentaire enregistré' : 'Commentaire supprimé', short: true });
    };
    comment.addEventListener('blur', saveComment);
    pendingComments.add(saveComment); // enregistré aussi si on quitte la page sans sortir du champ

    // ---- « avec qui, où » (V8) : pour l'œuvre entière, une fois vue. Facultatif, replié, visible par moi seul.
    const seenValue = () => ({ seen_with: current()?.seen_with ?? null, seen_where: current()?.seen_where ?? null });
    const company = refineSlot && state.potes ? withWhere({ value: seenValue(), onChange: () => { clearTimeout(companyTimer); companyTimer = setTimeout(saveCompany, 1200); } }) : null;
    let shownCompany = company ? JSON.stringify(company.getValue()) : ''; // (même règle que pour l'avis)
    let companyTimer = 0; // on touche souvent deux ou trois boutons de suite : un seul enregistrement
    const saveCompany = () => {
      clearTimeout(companyTimer); companyTimer = 0;
      if (!company || !current() || JSON.stringify(company.getValue()) === shownCompany) return;
      const next = company.getValue();
      shownCompany = JSON.stringify(next);
      const text = withWhereText(next);
      save(next, { label: text ? 'C’est noté' : 'Avec qui, où : effacé', detail: text, short: true });
    };
    if (company) pendingComments.add(saveCompany); // enregistré aussi en quittant la page

    const removeBtn = h('button', { class: 'link link--danger', type: 'button', onClick: remove }, icon('trash', 15), 'Tout supprimer');
    const seenBtn = h('button', { class: 'btn btn--small', type: 'button', onClick: () => save({}, { label: 'Marqué comme vu', short: true, from: seenBtn }) }, icon('check', 16), 'Marquer comme vu, sans noter');
    // Pastille « vu » des épisodes : un clic marque / démarque.
    const seenToggle = h('button', { class: 'seen', type: 'button', onClick: () => (current() ? remove() : save({}, { label: 'Marqué comme vu', short: true, from: seenToggle })) }, icon('check', 16));

    let fieldsNode = null;
    const fields = () => {
      if (!fieldsNode) {
        fieldsNode = h('div', { class: 'rating__fields' },
          h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Vu le'), makePicker()),
          h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Commentaire'), comment),
          ...(company ? [company] : []),
          h('div', { class: 'rating__actions' }, compact ? clearRating : null, removeBtn));
        sync();
      }
      return fieldsNode;
    };

    function sync() {
      const row = current();
      stars.setValue(row?.rating ?? null);
      value.textContent = row?.rating ? `${formatRating(row.rating)}/5` : row ? 'Vu, pas encore noté' : 'Pas encore noté';
      clearRating.hidden = !row?.rating;
      if (picker) picker.setValue(row ? row.watched_on : pendingDate);
      if (comment.value.trim() === (row?.comment || '')) shownComment = comment.value; // ce qui est tapé est enregistré
      else if (document.activeElement !== comment && !commentDirty()) comment.value = shownComment = row?.comment || '';
      removeBtn.hidden = !row;
      if (company) { company.hidden = !row; if (!companyTimer) { company.setValue(seenValue()); shownCompany = JSON.stringify(company.getValue()); } }
      seenBtn.hidden = !!row;
      seenToggle.classList.toggle('is-seen', !!row);
      seenToggle.setAttribute('aria-pressed', String(!!row));
      seenToggle.setAttribute('aria-label', row ? 'Vu — cliquer pour retirer' : 'Marquer comme vu');
      seenToggle.title = row ? `Vu${row.watched_on ? ` le ${formatDate(row.watched_on)}` : ' (date inconnue)'}` : 'Marquer comme vu';

      // Moyenne indicative : seulement s'il n'y a PAS de note directe à ce niveau.
      // Elle est calculée à l'affichage et n'est jamais enregistrée.
      if (!compact) {
        const saved = findItem(item.source, item.source_id);
        let text = '';
        if (saved && !row?.rating) {
          if (season != null) {
            const avg = seasonAverage(saved.id, season);
            if (avg) text = `Moyenne de tes ${avg.count > 1 ? `${avg.count} épisodes notés` : 'épisodes notés (1 épisode)'} : ${formatNumber(avg.value, 1)} / 5 — à titre indicatif`;
          } else if (item.type === 'serie') {
            const avg = seriesAverage(saved.id);
            if (avg) text = `Moyenne de tes ${avg.basis} noté${avg.basis === 'saisons' ? 'e' : ''}s (${avg.count}) : ${formatNumber(avg.value, 1)} / 5 — à titre indicatif`;
          }
        }
        indicative.textContent = text;
        indicative.hidden = !text;
      }
    }
    sync();
    if (!compact) onRated(sync); // la moyenne indicative suit les notes des niveaux en dessous

    if (compact) return { stars, fields, seenToggle };
    return h('div', { class: 'rating' },
      h('div', { class: 'rating__row' }, stars, value, clearRating),
      ...(refineSlot ? [refineSlot] : []),
      indicative,
      fields(),
      h('div', { class: 'rating__more' }, seenBtn));
  }

  function backLink() {
    return h('button', { class: 'back', type: 'button', onClick: () => (canGoBack() ? history.back() : (location.hash = '#/')) },
      icon('back', 18), 'Retour');
  }

  // Nettoyage quand on quitte la page : on enregistre un éventuel commentaire
  // en cours, puis on annule les requêtes de chargement.
  return () => {
    for (const flush of pendingComments) flush();
    drawing?.abort();
    controller.abort();
    translator.stop();
  };
}

// ============================================================================
//  Bloc de résumé : texte français + petit lien « voir l'original ».
// ============================================================================
function summaryBlock({ french = null, original = null, pending = false, small = false }) {
  const text = h('p', { class: 'summary__text' });
  const note = h('span', { class: 'summary__note' });
  const toggle = h('button', { class: 'link link--small', type: 'button', hidden: true });
  const block = h('div', { class: `summary${small ? ' summary--small' : ''}` }, text, h('div', { class: 'summary__foot' }, note, toggle));
  let showingOriginal = false;

  const paint = () => {
    const hasBoth = french && original && french !== original;
    text.textContent = (showingOriginal || !french) ? original : french;
    text.lang = (showingOriginal || !french) && original ? 'en' : 'fr';
    toggle.hidden = !hasBoth;
    toggle.textContent = showingOriginal ? 'voir la traduction' : 'voir l’original';
    block.classList.toggle('is-pending', pending && !french);
    note.textContent = pending && !french ? 'Traduction en cours…' : '';
  };
  toggle.addEventListener('click', () => { showingOriginal = !showingOriginal; paint(); });

  block.setFrench = (value) => { french = value; pending = false; paint(); };
  block.setFailed = () => { pending = false; paint(); note.textContent = 'Traduction indisponible pour le moment (texte original).'; };
  paint();
  return block;
}

// ============================================================================
//  File d'attente de traduction des résumés d'épisodes.
//  Un résumé n'est traduit que lorsqu'il devient visible à l'écran, et un
//  seul à la fois, pour ménager le service gratuit.
// ============================================================================
function createTranslator(signal) {
  const queue = [];
  const jobs = new WeakMap(); // bloc de résumé → texte original
  let running = false;
  let warned = false;

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      queue.push(entry.target);
      run();
    }
  }, { rootMargin: '150px' });

  function warn(error) {
    if (warned) return;
    warned = true;
    toast(error?.reason === 'quota'
      ? 'Quota gratuit de traduction atteint pour aujourd’hui : les résumés restent en anglais.'
      : 'Le service de traduction ne répond pas : les résumés restent en anglais pour l’instant.', 'error');
  }

  async function run() {
    if (running) return;
    running = true;
    while (queue.length && !signal.aborted) {
      const block = queue.shift();
      try {
        block.setFrench(await translateToFrench(jobs.get(block), signal));
      } catch (error) {
        if (isAbort(error)) break;
        block.setFailed();
        warn(error);
      }
    }
    running = false;
  }

  return {
    warn,
    /**
     * Reçoit des paires [bloc de résumé, texte anglais]. Les traductions déjà
     * en cache sont affichées tout de suite (une seule requête, aucun appel au
     * traducteur) ; les autres seront traduites quand elles deviendront visibles.
     */
    async watchAll(pairs) {
      let cached = new Map();
      try { cached = await cachedTranslations(pairs.map(([, text]) => text)); } catch { /* cache facultatif */ }
      if (signal.aborted) return;
      for (const [block, text] of pairs) {
        if (cached.has(text)) block.setFrench(cached.get(text));
        else { jobs.set(block, text); observer.observe(block); }
      }
    },
    stop() { observer.disconnect(); queue.length = 0; },
  };
}

function skeleton() {
  return h('div', { class: 'item__top', 'aria-hidden': 'true' },
    h('div', { class: 'item__poster' }, h('div', { class: 'poster skeleton' })),
    h('div', { class: 'item__info' },
      h('div', { class: 'skeleton skeleton--title' }),
      h('div', { class: 'skeleton skeleton--line skeleton--short' }),
      h('div', { class: 'skeleton skeleton--line' }),
      h('div', { class: 'skeleton skeleton--line' }),
      h('div', { class: 'skeleton skeleton--line skeleton--short' })));
}
