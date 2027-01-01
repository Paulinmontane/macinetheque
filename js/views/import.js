// ============================================================================
//  Page « Importer mon historique » : Netflix, Amazon Prime Video, Disney+.
//
//  Tout se passe dans le site : on dépose son fichier (ou on colle du texte),
//  il est lu ICI, dans le navigateur (ZIP compris). Rien n'est envoyé avant
//  la validation, et seules les œuvres reconnues et cochées sont enregistrées
//  dans Supabase, comme « vues » (sans note), à leur date de visionnage.
//  Aucun service extérieur, aucun code à coller, aucun mot de passe demandé.
// ============================================================================
import { h, icon, toast, formatDate, formatNumber, isAbort, todayISO, debounce, did } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { state, findSameWork, withKnownId, ratingsOf, importViewings, addToWatchlist, saveRating, trackEvent } from '../store.js';
import { pageHeader, poster } from '../ui/cards.js';
import { loadItem, thumbnail, searchAll } from '../catalog.js';
import { convertAll } from '../numbering.js';
import { readHistory, groupViewings, assignEpisodes, unknownSeasons, onlyProfile } from '../import/parse.js';
import { readFile } from '../import/files.js';
import { matchAll, lookup, score } from '../import/match.js';
import { datePicker } from '../ui/datepicker.js';

const VERIFIED = '19/11/2026'; // date de la dernière vérification des procédures
// import en cours (pour reprendre si la page se ferme) ; une clé par compte : un autre compte du même appareil ne le voit pas
const JOB = () => `macinetheque:import-job:${state.user?.id || ''}`;
try { localStorage.removeItem('macinetheque:import-job'); } catch { /* ancienne clé, sans compte */ }
const plural = (n, one, many = `${one}s`) => `${formatNumber(n)} ${n > 1 ? many : one}`;
const loadJob = () => { try { return JSON.parse(localStorage.getItem(JOB()) || 'null'); } catch { return null; } };
const saveJob = (job) => { try { localStorage.setItem(JOB(), JSON.stringify(job)); } catch { /* mémoire pleine */ } };
const dropJob = () => { try { localStorage.removeItem(JOB()); } catch { /* rien */ } };

// ---------------------------------------------------------------------------
//  Illustrations sobres (SVG, couleurs du thème) — pas de logos de marques
// ---------------------------------------------------------------------------
const SVGNS = 'http://www.w3.org/2000/svg';
function drawing(kind) {
  const el = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  const svg = el('svg', { viewBox: '0 0 240 64', class: 'import__art', 'aria-hidden': 'true' });
  const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  // 1. une fenêtre de navigateur ou une enveloppe (demande par email)
  if (kind === 'mail') svg.append(el('rect', { x: 8, y: 14, width: 52, height: 36, rx: 5, ...stroke }), el('path', { d: 'M8 18l26 18 26-18', ...stroke }));
  else svg.append(el('rect', { x: 8, y: 10, width: 52, height: 44, rx: 6, ...stroke }), el('path', { d: 'M8 20h52', ...stroke }), el('circle', { cx: 15, cy: 15, r: 1.6, fill: 'currentColor' }), el('path', { d: 'M18 31h32M18 39h24M18 47h28', ...stroke, opacity: '0.6' }));
  svg.append(el('path', { d: 'M74 32h22M90 26l6 6-6 6', ...stroke, opacity: '0.7' }));
  // 2. le fichier reçu (ou le texte copié)
  if (kind === 'paste') svg.append(el('rect', { x: 108, y: 12, width: 34, height: 42, rx: 4, ...stroke }), el('rect', { x: 117, y: 8, width: 16, height: 8, rx: 2, ...stroke }), el('path', { d: 'M115 28h20M115 36h20M115 44h12', ...stroke, opacity: '0.6' }));
  else svg.append(el('path', { d: 'M110 8h22l12 12v36H110z', ...stroke }), el('path', { d: 'M132 8v12h12', ...stroke }), el('path', { d: 'M117 34h20M117 42h14', ...stroke, opacity: '0.6' }));
  svg.append(el('path', { d: 'M156 32h22M172 26l6 6-6 6', ...stroke, opacity: '0.7' }));
  // 3. la zone de dépôt du site
  svg.append(el('rect', { x: 190, y: 12, width: 42, height: 42, rx: 8, ...stroke, 'stroke-dasharray': '4 4' }), el('path', { d: 'M211 24v18M204 35l7 7 7-7', ...stroke }));
  return svg;
}

// ---------------------------------------------------------------------------
//  Tutoriels (procédures vérifiées sur les pages d'aide officielles)
// ---------------------------------------------------------------------------
const TUTORIALS = {
  'netflix-fast': {
    title: 'Netflix — méthode rapide', delay: 'Immédiat', art: 'browser',
    where: 'Sur ordinateur ou sur iPhone, mais dans un navigateur (Safari, Chrome…) : l’application Netflix ne permet pas de télécharger.',
    steps: [
      ['Va sur ', h('a', { href: 'https://www.netflix.com/account', target: '_blank', rel: 'noopener noreferrer' }, 'netflix.com'), ' et connecte-toi.'],
      ['Ouvre ', h('strong', {}, 'Compte'), ' (ta photo en haut à droite → Compte).'],
      [h('strong', {}, 'Profils'), ' → choisis ton profil → ', h('strong', {}, 'Activité de visionnage'), '.'],
      ['Tout en bas de la liste : ', h('strong', {}, 'Tout télécharger'), '. (Si la liste s’arrête, touche d’abord « Afficher plus ».)'],
      ['Tu reçois le fichier ', h('code', {}, 'NetflixViewingHistory.csv'), ' (iPhone : app Fichiers → Téléchargements).'],
      ['Dépose-le sur cette page. Un fichier par profil : répète pour chaque profil.'],
    ],
    trouble: [
      ['Je ne trouve pas « Activité de visionnage »', 'Elle n’apparaît que sur le site web, pas dans l’application. Ouvre netflix.com dans Safari ou Chrome.'],
      ['Le fichier est presque vide', 'Tu as sûrement choisi un autre profil : chaque profil a son propre fichier.'],
      ['Les dates sont fausses (mois et jour inversés)', 'Le site te demandera l’ordre des dates si le fichier ne permet pas de le deviner.'],
    ],
  },
  'netflix-full': {
    title: 'Netflix — export complet', delay: 'Jusqu’à 30 jours', art: 'mail',
    where: 'Sur ordinateur ou sur iPhone, dans un navigateur. Utile pour avoir l’heure exacte et tous les profils d’un coup.',
    steps: [
      ['Sur netflix.com : ', h('strong', {}, 'Compte'), ' → ', h('strong', {}, 'Sécurité'), ' → ', h('strong', {}, 'Accès aux informations personnelles'), '.'],
      ['Envoie la demande, puis ', h('strong', {}, 'confirme-la avec le lien reçu par email'), ' (sinon elle n’est pas traitée).'],
      ['Attends l’email « tes informations sont prêtes » (souvent 1 jour, parfois plus).'],
      ['Télécharge le fichier ZIP rapidement : le lien expire au bout de quelques jours.'],
      ['Dépose le ZIP tel quel sur cette page (inutile de le décompresser) : le site lit ', h('code', {}, 'CONTENT_INTERACTION/ViewingActivity.csv'), '.'],
      ['Le fichier contient tous les profils du compte : le site te demande lequel importer.'],
    ],
    trouble: [
      ['Je n’ai rien reçu', 'Vérifie que tu as bien cliqué le lien de confirmation, et regarde dans les spams.'],
      ['Le lien de téléchargement ne marche plus', 'Il a expiré : refais une demande.'],
    ],
  },
  'amazon-fast': {
    title: 'Prime Video — méthode rapide', delay: 'Immédiat', art: 'paste',
    where: 'Sur ordinateur (la page d’historique est plus simple à copier).',
    steps: [
      ['Va sur ', h('a', { href: 'https://www.primevideo.com/settings/watch-history', target: '_blank', rel: 'noopener noreferrer' }, 'primevideo.com'), ' et connecte-toi.'],
      ['Menu de ton profil → ', h('strong', {}, 'Compte et paramètres'), ' → ', h('strong', {}, 'Historique de visionnage'), '.'],
      ['Fais défiler jusqu’en bas pour que tout s’affiche ; ouvre les listes « épisodes regardés » si tu veux le détail des épisodes.'],
      ['Sélectionne toute la page : ', h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'A'), ' (sur Mac : ', h('kbd', {}, '⌘'), ' + ', h('kbd', {}, 'A'), '), puis copie : ', h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'C'), '.'],
      ['Reviens ici, touche « Coller du texte » et colle (', h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'V'), ').'],
    ],
    trouble: [
      ['« Aucun visionnage trouvé »', 'Il faut copier toute la page, avec les dates des jours (« 13 novembre 2026 »). Refais Ctrl+A puis Ctrl+C.'],
      ['Il manque des épisodes', 'Ouvre les listes d’épisodes de chaque série avant de copier, sinon seule la série est importée.'],
    ],
  },
  'amazon-full': {
    title: 'Prime Video — méthode officielle', delay: 'Quelques jours', art: 'mail',
    where: 'Sur ordinateur ou sur iPhone, dans un navigateur.',
    steps: [
      ['Sur ', h('a', { href: 'https://www.amazon.fr/hz/privacy-central/data-requests/preview.html', target: '_blank', rel: 'noopener noreferrer' }, 'amazon.fr'), ' : ', h('strong', {}, 'Compte et listes'), ' → ', h('strong', {}, 'Votre compte'), ' → ', h('strong', {}, 'Demander vos données'), '.'],
      ['Choisis ', h('strong', {}, 'Prime Video'), ' (ou « Demander toutes vos données »), puis ', h('strong', {}, 'Envoyer la demande'), '.'],
      [h('strong', {}, 'Confirme la demande'), ' avec le lien reçu par email (indispensable).'],
      ['Quelques jours plus tard : email « Vos données sont prêtes » → ', h('strong', {}, 'Télécharger les données'), ' (une vérification d’identité peut être demandée).'],
      ['Dépose le ZIP tel quel ici : le site y trouve le dossier ', h('code', {}, 'Digital.PrimeVideo.ViewingHistory'), ' (et ta liste « à voir » si elle y est).'],
    ],
    trouble: [
      ['Plusieurs fichiers ZIP', 'Dépose-les un par un : le site garde celui qui contient l’historique Prime Video.'],
      ['Le lien de téléchargement a expiré', 'Il est valable peu de temps : refais une demande.'],
    ],
  },
  'disney': {
    title: 'Disney+', delay: 'Plusieurs jours à plusieurs semaines', art: 'mail',
    where: 'Disney+ ne permet pas de télécharger l’historique dans l’application ni sur le site. Seule voie : une demande d’accès à tes données.',
    steps: [
      ['Ouvre le ', h('a', { href: 'https://privacy.thewaltdisneycompany.com/fr/', target: '_blank', rel: 'noopener noreferrer' }, 'centre des droits de confidentialité de Disney'), '.'],
      ['Choisis ', h('strong', {}, 'France'), ', puis une demande d’', h('strong', {}, 'accès'), ' ou de ', h('strong', {}, 'portabilité'), ' de tes données.'],
      ['Vérifie ton identité comme demandé (email du compte Disney+).'],
      ['Attends la réponse (quelques jours à plusieurs semaines). Le format n’est pas garanti : CSV, JSON, Excel ou PDF.'],
      ['Dépose le fichier reçu (ou le ZIP) ici : le site cherche tout seul les titres et les dates.'],
      ['En attendant, utilise la ', h('strong', {}, 'saisie express'), ' : recherche un titre, « Vu », et ainsi de suite.'],
    ],
    trouble: [
      ['Le fichier reçu est un PDF', 'Pas de souci : le site lit le texte du PDF et y cherche les titres et les dates.'],
      ['Rien n’est reconnu', 'Le fichier ne contient peut-être pas l’historique : utilise la saisie express.'],
    ],
  },
};

function openTutorial(id) {
  const t = TUTORIALS[id];
  const close = () => { vanish(modal); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  const modal = h('div', { class: 'modal import__tuto', role: 'dialog', 'aria-modal': 'true', 'aria-label': t.title, onClick: (event) => { if (event.target === modal) close(); } },
    h('div', { class: 'modal__panel' },
      h('div', { class: 'modal__head' }, h('h2', { class: 'modal__title' }, t.title),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onClick: close }, icon('close', 20))),
      h('p', { class: 'import__delay' }, icon('clock', 15), `Délai : ${t.delay}`),
      drawing(t.art),
      h('p', { class: 'muted' }, t.where),
      h('ol', { class: 'import__steps' }, t.steps.map((step) => h('li', {}, step))),
      h('details', { class: 'import__trouble' }, h('summary', {}, 'Ça ne marche pas ?'),
        h('dl', {}, t.trouble.map(([q, a]) => [h('dt', {}, q), h('dd', {}, a)]))),
      h('p', { class: 'import__verified' }, `Procédure vérifiée le ${VERIFIED}`)));
  document.body.append(modal);
  document.addEventListener('keydown', onKey);
  requestAnimationFrame(() => modal.classList.add('is-visible'));
  modal.querySelector('.icon-btn').focus();
}

// ---------------------------------------------------------------------------
//  Page
// ---------------------------------------------------------------------------
export function renderImport(root) {
  const controller = new AbortController();
  let works = [];
  let parsed = null;
  let tab = 'sure';
  let typeFilter = 'all';

  // ------------------------------------------------------------ 1. choisir / déposer
  function chooseStep(error = null) {
    const job = loadJob();
    const input = h('input', { type: 'file', accept: '.csv,.txt,.json,.xlsx,.pdf,.zip,text/csv,text/plain,application/json,application/zip,application/pdf', class: 'import__file', 'aria-label': 'Choisir un fichier d’historique' });
    input.addEventListener('change', () => { if (input.files?.[0]) readFiles(input.files[0]); });
    const drop = h('label', { class: 'import__drop' },
      icon('download', 28),
      h('strong', {}, 'Dépose ton fichier ici'),
      h('span', { class: 'muted' }, 'CSV, ZIP, JSON, Excel ou PDF — Netflix, Prime Video ou Disney+, le site reconnaît tout seul.'),
      h('span', { class: 'btn btn--primary' }, 'Choisir un fichier'),
      input);
    for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.add('is-over'); });
    for (const type of ['dragleave', 'drop']) drop.addEventListener(type, () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (event) => { event.preventDefault(); const file = event.dataTransfer?.files?.[0]; if (file) readFiles(file); });

    const paste = h('textarea', { class: 'input import__paste', rows: 5, placeholder: 'Colle ici toute la page « Historique de visionnage » de Prime Video', 'aria-label': 'Texte copié depuis Prime Video' });
    const pasteBox = h('details', { class: 'import__pastebox' }, h('summary', { class: 'btn' }, 'Coller du texte (Prime Video)'),
      paste, h('button', { class: 'btn btn--primary', type: 'button', onClick: () => readText(paste.value, 'prime-video.txt') }, 'Lire le texte collé'));

    const card = (name, art, methods, extra = []) => h('section', { class: 'panel import__card' },
      h('div', { class: 'import__card-head' }, h('span', { class: 'import__logo', 'aria-hidden': 'true' }, name[0]), h('h2', { class: 'panel__title' }, name)),
      methods.map(([id, label, delay, recommended]) => h('div', { class: 'import__method' },
        h('div', {}, h('p', { class: 'import__method-name' }, label, recommended ? h('span', { class: 'badge' }, 'Recommandé') : null),
          h('p', { class: 'import__delay' }, icon('clock', 14), delay)),
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => openTutorial(id) }, 'Voir le tutoriel'))),
      extra);

    root.replaceChildren(
      pageHeader('Importer mon historique', 'Ajoute d’un coup tout ce que tu as regardé. Ton fichier est lu sur ton appareil ; rien n’est enregistré avant ta validation.', ['#/reglages', 'Réglages']),
      ...(job && job.done.length < job.works.length ? [h('div', { class: 'banner import__resume' },
        h('p', {}, h('strong', {}, 'Un import n’est pas terminé. '), `${job.done.length} sur ${job.works.length} œuvres déjà importées (${job.platform}).`),
        h('div', { class: 'import__actions' },
          h('button', { class: 'btn btn--primary', type: 'button', onClick: () => importStep(job) }, 'Reprendre l’import'),
          h('button', { class: 'btn', type: 'button', onClick: () => { dropJob(); chooseStep(); } }, 'Abandonner')))] : []),
      ...(error ? [h('p', { class: 'form__error import__error', role: 'alert' }, error)] : []),
      drop,
      pasteBox,
      h('div', { class: 'import__cards' },
        card('Netflix', 'browser', [['netflix-fast', 'Méthode rapide', 'Immédiat', true], ['netflix-full', 'Export complet (tous les profils, heure exacte)', 'Jusqu’à 30 jours', false]]),
        card('Prime Video', 'paste', [['amazon-fast', 'Copier la page Historique', 'Immédiat', true], ['amazon-full', 'Demande de données Amazon', 'Quelques jours', false]]),
        card('Disney+', 'mail', [['disney', 'Demande d’accès à tes données', 'Plusieurs jours à semaines', false]],
          [h('button', { class: 'btn import__express-btn', type: 'button', onClick: expressStep }, icon('plus', 16), 'Saisie express en attendant')])),
      h('p', { class: 'muted import__privacy' }, icon('eye', 16),
        'Le site ne se connecte jamais à ton compte Netflix, Amazon ou Disney+ et ne te demande aucun mot de passe. Seules les œuvres que tu valides sont ajoutées, comme « vues », sans note.'));
  }

  // ------------------------------------------------------------ lecture
  async function readFiles(file) {
    root.replaceChildren(pageHeader('Lecture du fichier…', '', ['#/reglages', 'Réglages']), h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), file.name));
    try {
      const entries = await readFile(file);
      let firstError = null;
      for (const entry of entries) {
        try { return analyse(readHistory(entry.content, { fileName: entry.name, pdf: entry.kind === 'pdf' }), entry); } catch (error) { firstError = firstError || error; }
      }
      throw firstError || new Error('Aucun historique trouvé dans ce fichier.');
    } catch (error) {
      console.warn('[Import]', error);
      chooseStep(error.message || 'Ce fichier ne peut pas être lu.');
    }
  }
  function readText(text, name) {
    try { analyse(readHistory(text, { fileName: name }), { content: text, name }); } catch (error) { chooseStep(error.message); }
  }

  /** Questions éventuelles (profil, ordre des dates), puis vérification. */
  function analyse(result, entry) {
    if (result.profiles?.length > 1 && !result.profile) {
      root.replaceChildren(pageHeader('Quel profil importer ?', 'Ce fichier Netflix contient plusieurs profils.', ['#/reglages', 'Réglages']),
        h('div', { class: 'import__choices' }, result.profiles.map((name) => h('button', { class: 'btn', type: 'button', onClick: () => analyse(onlyProfile(result, name), entry) },
          name, h('span', { class: 'muted' }, ` · ${plural(result.viewings.filter((v) => v.profile === name).length, 'visionnage')}`)))));
      return;
    }
    if (result.dateAmbiguous) {
      const sample = (entry.content && typeof entry.content === 'string' ? entry.content.split(/\r?\n/)[1] : '') || '';
      const again = (dayFirst) => analyse(readHistory(entry.content, { fileName: entry.name, dayFirst }), entry);
      root.replaceChildren(pageHeader('Dans quel ordre sont les dates ?', 'Le fichier ne permet pas de le deviner (aucun jour après le 12).', ['#/reglages', 'Réglages']),
        h('p', { class: 'muted' }, `Exemple dans ton fichier : ${sample.slice(0, 80)}`),
        h('div', { class: 'import__choices' },
          h('button', { class: 'btn', type: 'button', onClick: () => again(true) }, 'Jour / mois / année (France)'),
          h('button', { class: 'btn', type: 'button', onClick: () => again(false) }, 'Mois / jour / année (États-Unis)')));
      return;
    }
    parsed = result;
    if (result.watchlist) { watchlistStep(result); return; }
    works = groupViewings(result.viewings, result.platform, todayISO(), { keep: result.keep }).filter((w) => w.title && w.title.length > 1);
    if (!works.length) { chooseStep('Aucune œuvre trouvée dans ce fichier.'); return; }
    reviewStep();
  }

  // ------------------------------------------------------------ 2. vérifier
  function reviewStep() {
    const films = works.filter((w) => w.kind === 'film').length;
    const dates = works.flatMap((w) => [w.first, w.last]).filter(Boolean).sort();
    const progress = h('p', { class: 'reco-note', 'aria-live': 'polite' }, h('span', { class: 'spinner' }), h('span', {}, `Recherche des œuvres… 0 / ${works.length}`));
    const meter = h('progress', { class: 'import__meter', max: works.length, value: 0 });
    const tabs = h('div', { class: 'segmented import__tabs', role: 'tablist' });
    const types = h('div', { class: 'segmented segmented--small', role: 'group', 'aria-label': 'Type' });
    const list = h('div', { class: 'import__list' });
    const acceptAll = h('button', { class: 'btn btn--small', type: 'button', disabled: true, onClick: () => {
      for (const w of works) if (w.match) w.checked = true;
      paint();
    } }, icon('check', 15), 'Tout accepter');
    const go = h('button', { class: 'btn btn--primary', type: 'button', disabled: true, onClick: () => startImport() }, 'Importer');
    const bar = h('div', { class: 'import__bar' }, h('span', { class: 'import__count' }), go);
    root.replaceChildren(
      pageHeader(`Import ${parsed.platform}${parsed.profile ? ` · ${parsed.profile}` : ''}`,
        `${plural(parsed.viewings.length, 'ligne lue', 'lignes lues')} · ${plural(films, 'film')} · ${plural(works.length - films, 'série')}${parsed.skipped ? ` · ${plural(parsed.skipped, 'ignorée')} (bandes-annonces, lectures de moins de 2 min)` : ''}${dates.length ? ` · du ${formatDate(dates[0])} au ${formatDate(dates.at(-1))}` : ''}`, ['#/reglages', 'Réglages']),
      parsed.platform === 'Netflix' ? h('p', { class: 'muted' }, 'Netflix note aussi ce qui a seulement été commencé : décoche ce que tu n’as pas vraiment regardé.') : h('p', { class: 'muted' }, 'Rien n’est enregistré avant que tu touches « Importer ».'),
      progress, meter,
      h('div', { class: 'import__filters' }, tabs, types, acceptAll),
      list, bar);

    const count = (status) => works.filter((w) => w.status === status).length;
    function paintTabs() {
      tabs.replaceChildren(...[['sure', 'Reconnus'], ['check', 'À vérifier'], ['missing', 'Non reconnus']].map(([id, label]) =>
        h('button', { class: 'segmented__btn', type: 'button', role: 'tab', 'aria-selected': String(tab === id), 'aria-pressed': String(tab === id), onClick: () => { tab = id; paint(); } }, `${label} (${count(id)})`)));
      types.replaceChildren(...[['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([id, label]) =>
        h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(typeFilter === id), onClick: () => { typeFilter = id; paint(); } }, label)));
    }
    function updateBar() {
      const chosen = works.filter((w) => w.checked && w.match);
      const eps = chosen.reduce((t, w) => t + (w.kind === 'serie' ? w.count : 0), 0);
      bar.querySelector('.import__count').textContent = chosen.length ? `${plural(chosen.length, 'œuvre')}${eps ? ` · ${plural(eps, 'épisode')}` : ''}` : 'Rien de coché';
      go.disabled = !chosen.length;
      go.textContent = chosen.length ? `Importer ${plural(chosen.length, 'œuvre')}` : 'Importer';
    }
    function paint() {
      paintTabs();
      const shown = works.filter((w) => (w.status || 'sure') === tab && (typeFilter === 'all' || w.kind === typeFilter));
      list.replaceChildren(...(shown.length ? shown.slice(0, 400).map(row) : [h('p', { class: 'muted panel__empty' }, tab === 'missing' ? 'Tout a été reconnu.' : 'Rien ici.')]),
        ...(shown.length > 400 ? [h('p', { class: 'muted' }, `… et ${shown.length - 400} autres (elles seront importées aussi si elles sont cochées).`)] : []));
      updateBar();
    }

    const detail = (work) => (work.kind === 'film'
      ? (work.date ? `Vu le ${formatDate(work.date)}` : 'Date inconnue')
      : `${plural(work.count, 'épisode')}${work.seasonsOnly.length ? `${work.count ? ' + ' : ''}${plural(work.seasonsOnly.length, 'saison entière', 'saisons entières')}` : ''}${work.first ? ` · ${work.first === work.last ? formatDate(work.first) : `${formatDate(work.first, { short: true })} → ${formatDate(work.last, { short: true })}`}` : ''}`);

    const mini = (item) => {
      const box = h('span', { class: 'import__thumb' }, poster(item));
      if (!item.thumb_url && !item.poster_url && item.wiki) thumbnail(item, controller.signal).then((url) => { if (url) { item.thumb_url = url; box.replaceChildren(poster(item)); } }).catch(() => {});
      return box;
    };
    const choose = (work, item) => {
      work.match = item;
      work.kind = item.type;
      work.status = 'sure';
      work.checked = true;
      toast(`« ${work.title} » → ${item.title}${item.year ? ` (${item.year})` : ''}`);
      paint();
    };

    function row(work) {
      const m = work.match;
      const owned = m && findSameWork(m); // même œuvre déjà enregistrée, même si elle vient d'une autre source
      const seen = owned && ratingsOf(owned.id).length > 0;
      const box = h('input', { type: 'checkbox', class: 'import__check', checked: !!work.checked, disabled: !m, 'aria-label': `Importer ${work.title}` });
      box.addEventListener('change', () => { work.checked = box.checked; updateBar(); });
      const head = h('div', { class: 'import__text' },
        h('p', { class: 'import__title' }, m ? `${m.title}${m.year ? ` (${m.year})` : ''}` : work.title, m ? h('span', { class: 'badge' }, m.type === 'serie' ? 'Série' : 'Film') : null),
        ...(m && m.title !== work.title ? [h('p', { class: 'import__from' }, `${parsed.platform} : « ${work.title} »`)] : []),
        h('p', { class: 'import__detail' }, detail(work)),
        ...(seen ? [h('p', { class: 'import__status import__status--owned' }, 'Déjà dans ta collection : seules les dates manquantes seront ajoutées')] : owned ? [h('p', { class: 'import__status import__status--owned' }, 'Dans ta liste à voir')] : []));
      // à vérifier : 3 propositions
      if (work.status === 'check' && work.candidates?.length) {
        head.append(h('div', { class: 'import__proposals', role: 'radiogroup', 'aria-label': `Quelle œuvre pour « ${work.title} » ?` },
          work.candidates.slice(0, 3).map((c) => h('button', { class: 'import__proposal', type: 'button', role: 'radio', 'aria-checked': String(c.item === m && !!work.checked), onClick: () => choose(work, c.item) },
            mini(c.item), h('span', {}, c.item.title, h('small', {}, [c.item.year, c.item.type === 'serie' ? 'série' : 'film'].filter(Boolean).join(' · ')))))));
      }
      // non reconnue : recherche à la main ou ignorer
      if (work.status === 'missing') {
        const results = h('div', { class: 'import__proposals' });
        const field = h('input', { class: 'input input--search', type: 'search', value: work.title, 'aria-label': `Chercher « ${work.title} » à la main` });
        const run = debounce(async () => {
          const q = field.value.trim();
          if (q.length < 2) return;
          results.replaceChildren(h('span', { class: 'spinner' }));
          try {
            const { list: found } = await lookup(q, 'any', controller.signal);
            const ranked = found.map((item) => ({ item, s: score(item, { ...work, title: q }) })).sort((a, b) => b.s - a.s).slice(0, 3);
            results.replaceChildren(...(ranked.length ? ranked.map(({ item }) => h('button', { class: 'import__proposal', type: 'button', onClick: () => choose(work, item) }, mini(item), h('span', {}, item.title, h('small', {}, [item.year, item.type === 'serie' ? 'série' : 'film'].filter(Boolean).join(' · ')))))
              : [h('span', { class: 'muted' }, 'Aucun résultat.')]));
          } catch (error) { if (!isAbort(error)) results.replaceChildren(h('span', { class: 'muted' }, 'Recherche impossible pour le moment.')); }
        }, 400);
        field.addEventListener('input', run);
        head.append(h('div', { class: 'import__manual' }, field,
          h('button', { class: 'btn btn--small', type: 'button', onClick: () => { work.status = 'ignored'; paint(); } }, 'Ignorer')), results);
      }
      return h('div', { class: `import__row${!m ? ' is-missing' : ''}`, dataset: { key: work.key } }, box, m ? mini(m) : h('span', { class: 'import__thumb' }), head);
    }

    const search = (targets) => matchAll(targets, controller.signal, (done, total) => { progress.lastChild.textContent = `Recherche des œuvres… ${done} / ${total}`; meter.value = done; })
      .then(() => {
        for (const w of targets) w.checked = !!w.match && (w.status === 'sure' || !!findSameWork(w.match));
        const found = works.filter((w) => w.status === 'sure').length;
        const retry = works.filter((w) => w.status === 'missing' && w.failed);
        meter.hidden = true;
        progress.replaceChildren(`${found} sur ${works.length} reconnues automatiquement (${Math.round((found / works.length) * 100)} %).`,
          ...(retry.length ? [h('button', { class: 'btn btn--small import__retry', type: 'button', onClick: () => {
            progress.replaceChildren(h('span', { class: 'spinner' }), h('span', {}, `Recherche des œuvres… 0 / ${retry.length}`));
            search(retry);
          } }, icon('refresh', 15), `Relancer la recherche (${retry.length})`)] : []));
        acceptAll.disabled = false;
        if (!count('sure') && count('check')) tab = 'check';
        paint();
      })
      .catch((error) => { if (!isAbort(error)) { console.error(error); progress.textContent = 'La recherche a échoué. Vérifie ta connexion et réessaie.'; } });
    paintTabs();
    search(works);
  }

  // ------------------------------------------------------------ 3. importer (par lots, reprise possible)
  function startImport() {
    const chosen = works.filter((w) => w.checked && w.match);
    const job = {
      platform: parsed.platform,
      started: new Date().toISOString(),
      ignored: works.length - chosen.length,
      works: chosen.map((w) => ({ key: w.key, title: w.title, kind: w.kind, date: w.date, episodes: w.episodes, seasonsOnly: w.seasonsOnly, match: w.match })),
      done: [], failed: [], films: 0, episodes: 0, series: 0, dated: 0, guessed: 0, already: 0,
    };
    saveJob(job);
    importStep(job);
  }

  async function importStep(job) {
    const status = h('p', { class: 'import__progress', 'aria-live': 'polite' });
    const meter = h('progress', { class: 'import__meter', max: job.works.length, value: job.done.length });
    root.replaceChildren(pageHeader(`Import ${job.platform}`, 'Tu peux fermer la page : l’import reprendra là où il s’est arrêté.', ['#/reglages', 'Réglages']), h('section', { class: 'panel' }, status, meter));
    const done = new Set(job.done);
    for (const [i, work] of job.works.entries()) {
      if (controller.signal.aborted) return;
      if (done.has(work.key)) continue;
      status.replaceChildren(h('span', { class: 'spinner' }), `${i + 1} / ${job.works.length} · ${work.match.title}`);
      try {
        // fiche complète : genres, pays, durée, et la liste des épisodes d'une série
        const item = await loadItem(work.match.source, work.match.source_id, controller.signal).catch((error) => {
          if (isAbort(error) || work.match.type === 'serie') throw error;
          return work.match; // film : la fiche courte suffit si la source ne répond pas
        });
        let rows;
        if (item.type === 'serie') {
          const detailed = work.episodes.length + work.seasonsOnly.length > 0;
          // TVMaze n'a pas répondu (fiche sans ses épisodes) : mieux vaut le dire que perdre les épisodes en silence
          if (detailed && (item.offline || !item.seasons?.length)) throw new Error('épisodes indisponibles');
          // ma numérotation ne connaît pas une saison du fichier (« Saison 2 » de Netflix, une seule à l'origine) :
          // les épisodes sont placés dans la numérotation qui la connaît, puis convertis dans la mienne
          let seasons = item.seasons || [];
          let missing = unknownSeasons(work, seasons);
          const other = missing.length ? Object.values(item.alternates || {}).find((list) => unknownSeasons(work, list).length < missing.length) : null;
          if (other) { seasons = other; missing = unknownSeasons(work, seasons); }
          const eps = assignEpisodes(work, seasons);
          job.guessed += eps.filter((e) => e.guessed).length;
          rows = eps.map((e) => ({ season: e.season, episode: e.episode, watched_on: e.date, runtime: e.runtime }));
          if (other) {
            const moved = convertAll(rows, other, item.alternates[item.numbering]);
            rows = moved.rows.filter((row) => row.episode != null && !moved.kept.some((k) => k.season === row.season && k.episode === row.episode));
          }
          if (missing.length) (job.unknown ||= []).push(`${item.title} (${plural(missing.length, 'épisode')}, saison ${[...new Set(missing.map((e) => e.season))].join(', ')})`);
          if (!rows.length && detailed) throw new Error('aucune saison reconnue');
          // titre sans détail d'épisode : la série est marquée vue, sans épisode
          if (!rows.length) rows = [{ season: null, episode: null, watched_on: work.date, runtime: null }];
        } else {
          rows = [{ season: null, episode: null, watched_on: work.date, runtime: item.runtime ?? null }];
        }
        const result = await importViewings(withKnownId(item), rows); // (jamais de doublon : l'œuvre déjà enregistrée est réutilisée)
        // on ne compte que ce qui a vraiment été ajouté (réimporter le même fichier → 0)
        if (item.type === 'serie') { job.episodes += result.addedEpisodes; if (result.added) job.series += 1; } else if (result.added) job.films += 1;
        if (!result.added) job.already += 1;
        job.dated += result.dated;
      } catch (error) {
        if (isAbort(error)) return;
        console.warn('[Import]', work.title, error);
        job.failed.push(work.match?.title || work.title);
      }
      job.done.push(work.key);
      saveJob(job);
      meter.value = job.done.length;
      await new Promise((resolve) => setTimeout(resolve, 0)); // laisse respirer l'interface
    }
    dropJob();
    trackEvent('import');
    if (job.films || job.episodes || job.already) did('import');
    doneStep(job);
  }

  function doneStep(job) {
    root.replaceChildren(
      pageHeader('Import terminé', '', ['#/reglages', 'Réglages']),
      h('section', { class: 'panel import__done' },
        h('div', { class: 'import__done-icon' }, icon('check', 30)),
        h('p', { class: 'import__done-title' }, `${plural(job.episodes, 'épisode')}, ${plural(job.series, 'série')} et ${plural(job.films, 'film')} importés · ${plural(job.ignored + job.failed.length, 'ignoré')}`),
        job.already ? h('p', { class: 'muted' }, `${plural(job.already, 'œuvre était', 'œuvres étaient')} déjà dans ta collection : aucun doublon créé.`) : null,
        job.dated ? h('p', { class: 'muted' }, `${plural(job.dated, 'date complétée', 'dates complétées')} sur des œuvres que tu avais déjà.`) : null,
        job.guessed ? h('p', { class: 'muted' }, `${plural(job.guessed, 'épisode rattaché', 'épisodes rattachés')} à leur saison sans titre correspondant exactement : vérifie les numéros sur la fiche si besoin.`) : null,
        h('p', { class: 'muted' }, 'Aucune note n’a été donnée automatiquement, et tes notes existantes n’ont pas été modifiées.'),
        job.unknown?.length ? h('p', { class: 'form__error' }, `Saison inconnue de la fiche, non ajoutée : ${job.unknown.join(', ')}.`) : null,
        job.failed.length ? h('p', { class: 'form__error' }, `Pas pu importer : ${job.failed.join(', ')}.`) : null,
        h('div', { class: 'import__actions' },
          h('a', { class: 'btn btn--primary', href: '#/?notes=aucune' }, icon('check', 16), 'Noter mes imports'),
          h('a', { class: 'btn', href: '#/stats' }, 'Voir mes stats'),
          h('button', { class: 'btn', type: 'button', onClick: () => chooseStep() }, 'Importer autre chose'))));
  }

  // ------------------------------------------------------------ liste « à voir » Amazon
  async function watchlistStep(result) {
    works = groupViewings(result.viewings.map((v) => ({ ...v, date: null })), result.platform, todayISO()).filter((w) => w.title);
    const status = h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Recherche des œuvres…');
    root.replaceChildren(pageHeader('Ta liste « à voir » Prime Video', `${plural(works.length, 'œuvre')} trouvée${works.length > 1 ? 's' : ''} dans ce fichier.`, ['#/reglages', 'Réglages']), status);
    await matchAll(works, controller.signal, (d, t) => { status.lastChild.textContent = `Recherche des œuvres… ${d} / ${t}`; });
    const found = works.filter((w) => w.match);
    status.replaceChildren(`${found.length} reconnue${found.length > 1 ? 's' : ''}.`);
    root.append(h('button', { class: 'btn btn--primary', type: 'button', onClick: async (event) => {
      event.currentTarget.disabled = true;
      for (const w of found) { try { await addToWatchlist(withKnownId(w.match)); } catch (error) { console.warn(error); } }
      toast(`${found.length} œuvre${found.length > 1 ? 's' : ''} ajoutée${found.length > 1 ? 's' : ''} à ta liste à voir`);
      location.hash = '#/a-voir';
    } }, `Ajouter les ${found.length} à ma liste « à voir »`));
  }

  // ------------------------------------------------------------ saisie express (Disney+ en attendant)
  function expressStep() {
    const picker = datePicker({ value: todayISO() });
    const field = h('input', { class: 'input input--search', type: 'search', placeholder: 'Titre d’un film ou d’une série', 'aria-label': 'Chercher une œuvre à marquer comme vue', autocomplete: 'off' });
    const results = h('div', { class: 'import__list' });
    const added = h('p', { class: 'muted', 'aria-live': 'polite' });
    let n = 0;
    const run = debounce(async () => {
      const q = field.value.trim();
      if (q.length < 2) { results.replaceChildren(); return; }
      results.replaceChildren(h('span', { class: 'spinner' }));
      const { results: found } = await searchAll(q, controller.signal).catch(() => ({ results: [] }));
      results.replaceChildren(...found.slice(0, 8).map((item) => {
        const btn = h('button', { class: 'btn btn--primary btn--small', type: 'button' }, icon('check', 15), 'Vu');
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const full = await loadItem(item.source, item.source_id, controller.signal).catch(() => item);
            const known = findSameWork(full);
            if (known && ratingsOf(known.id).length) { btn.replaceChildren(icon('check', 15), 'Déjà vu'); return; } // jamais de doublon ni de date écrasée
            await saveRating(withKnownId(full), {}, { watched_on: picker.getValue() });
            btn.replaceChildren(icon('check', 15), 'Ajouté');
            n += 1;
            added.textContent = `${plural(n, 'œuvre ajoutée', 'œuvres ajoutées')} pendant cette saisie.`;
          } catch (error) { btn.disabled = false; toast('Impossible d’enregistrer pour le moment.', 'error'); }
        });
        return h('div', { class: 'import__row' }, h('span', {}), h('span', { class: 'import__thumb' }, poster(item)),
          h('div', { class: 'import__text' }, h('p', { class: 'import__title' }, `${item.title}${item.year ? ` (${item.year})` : ''}`, h('span', { class: 'badge' }, item.type === 'serie' ? 'Série' : 'Film')), h('div', {}, btn)));
      }));
    }, 350);
    field.addEventListener('input', run);
    root.replaceChildren(pageHeader('Saisie express', 'Cherche ce que tu as vu, touche « Vu », et continue. La date choisie s’applique à chaque ajout.', ['#/reglages', 'Réglages']),
      h('section', { class: 'panel import__express' }, h('p', { class: 'field__label' }, 'Vu le'), picker, field, added),
      results,
      h('button', { class: 'btn', type: 'button', onClick: () => chooseStep() }, icon('back', 16), 'Retour à l’import'));
    field.focus();
  }

  if (!state.user) return () => {};
  chooseStep();
  return () => controller.abort();
}
