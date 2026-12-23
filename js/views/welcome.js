// ============================================================================
//  Premier lancement (V8, mission 5) : 6 écrans, environ 1 minute.
//    1. Tes goûts        « Choisis 5 films ou séries que tu adores » (js/views/startpick.js)
//    2. Tes plateformes  « Où regardes-tu tes films ? »
//    3. Ton premier film « Note un film que tu as vu »
//    4. Ta première série « Note une série que tu as vue »
//    5. Les fonctions    « Ce que tu peux faire ici »
//    6. Tes amis         « Tes amis ne voient rien sans ton accord »
//  Textes validés par Paulin : à ne pas changer.
//  VISITE OBLIGATOIRE : chaque compte, ancien ou nouveau, la voit une fois en entier
//  (ni « Passer » ni Échap). Les réponses déjà données sont conservées.
//  NOTER UN FILM ET UNE SÉRIE : impossible à sauter, pour tous les comptes, même ceux qui
//  ont déjà des notes (ils peuvent renoter un titre : rien ne se perd). Une visite déjà
//  finie ne rouvre que ces deux écrans, une fois. La note se donne dans la vraie fenêtre
//  du site (js/ui/quickrate.js : demi-étoiles, avis, date, saison ou épisode).
//  Exceptions : le propriétaire du site est dispensé ; si la recherche ou l'enregistrement
//  est en panne, on laisse passer et la note est redemandée à l'ouverture suivante. Quand elle est rouverte exprès
//  (« Moi › Aide », « Essayer », astuce « Finir »), « Passer » et Échap sont là.
//  Les notifications ne sont pas demandées ici (js/tips.js, au premier « À voir »).
// ============================================================================
import { h, icon, toast, debounce, isAbort, remembered } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { state, savePrefs, withKnownId, findSameWork, ratingsOf } from '../store.js';
import * as tmdb from '../api/tmdb.js';
import { popularPicks } from '../reco/tmdb-source.js';
import { searchAll, loadItem } from '../catalog.js';
import { poster, typeLabel } from '../ui/cards.js';
import { starDisplay } from '../ui/stars.js';
import { openQuickRate } from '../ui/quickrate.js';
import { closeBar } from '../ui/added.js';
import { formatRating } from '../rating.js';
import { myProviders } from '../watch.js';
import { PRESETS, PSEUDO_RE, defaultShares, sameShares, saveDefaultShares, saveProfile } from '../friends.js';
import { pickTile, pickCount, keepPicks, markStart } from './startpick.js';
import { readGuide, updateGuide } from '../guide.js';
import { setMissingScreens, visitTaken } from '../tips.js';

/** Les 8 plateformes de l'écran 2 : identifiants TMDB en France (vérifiés le 23 décembre 2026). */
const PLATFORMS = [
  ['Netflix', 8], ['Prime Video', 119], ['Disney+', 337], ['Canal+', 381],
  ['Apple TV+', 350], ['Max', 1899], ['Paramount+', 531], ['France.tv', 236],
];

const picksOn = () => tmdb.isEnabled() && state.tmdb !== false && state.v6; // (sans TMDB : pas d'affiches connues à proposer)
const anyNote = () => state.ratings.some((row) => row.rating != null);
/** Ai-je noté un film (« film ») ou une série (« serie ») ? Une saison ou un épisode noté compte. */
const hasNote = (kind) => state.ratings.some((row) => row.rating != null && state.items.get(row.item_id)?.type === kind);
const noteDone = (kind) => !!readGuide().visit[kind] || hasNote(kind);
/** Les fonctions principales (écran « Ce que tu peux faire ici »). */
const FEATURES = [
  ['grid', 'Collection', 'Tes notes, tes listes, ton historique importé.'],
  ['bookmark', 'À voir', 'Ce qui te tente, avec des alertes.'],
  ['sparkles', 'Pour toi', 'Des idées, « Ce soir » et les sorties.'],
  ['search', 'Recherche', 'Titres, acteurs, pages et réglages.'],
  ['friends', 'Amis', 'Partage et compare vos goûts.', () => state.social],
  ['chart', 'Stats', 'Temps passé, récaps, badges, objectifs.'],
  ['user', 'Moi', 'Couleurs, icône, notifications, aide.'],
];
/** Les écrans, dans l'ordre d'affichage (le numéro est celui qu'on retient) : existe-t-il ici ? est-il déjà fait ? */
const SCREENS = [
  { n: 1, title: 'Choisis 5 films ou séries que tu adores', exists: picksOn, done: () => anyNote() || state.prefs?.recoStart === 'done' },
  { n: 2, title: 'Où regardes-tu tes films ?', exists: () => tmdb.isEnabled() && state.v4, done: () => myProviders().length > 0 || readGuide().noSubs },
  { n: 3, kind: 'film', title: 'Note un film que tu as vu', exists: () => true, done: () => noteDone('film') },
  { n: 6, kind: 'serie', title: 'Note une série que tu as vue', exists: () => true, done: () => noteDone('serie') },
  { n: 5, title: 'Ce que tu peux faire ici', exists: () => true, done: () => true }, // (à lire seulement : jamais « à finir »)
  { n: 4, title: 'Tes amis ne voient rien sans ton accord', exists: () => state.social, done: () => !!state.profile?.pseudo },
];
const todo = () => SCREENS.filter((s) => s.exists() && !s.done());

/** Écrans passés et toujours pas faits : premières lignes de la page Découvertes. */
export function missedScreens() {
  const { visit } = readGuide();
  if (!visit.fin) return [];
  return todo().filter((s) => visit[s.n] !== 'fait').map(({ n, title }) => ({ n, title }));
}
setMissingScreens(() => missedScreens().map((s) => s.n));

/**
 * Les écrans obligatoires qui restent : toute la visite, ou, si elle a été vue, seulement
 * le film et la série pas encore notés pendant une visite. Rien pour le propriétaire.
 */
function requiredScreens() {
  if (state.isOwner) return [];
  const { visit } = readGuide();
  return SCREENS.filter((s) => s.exists() && (s.kind ? !visit[s.kind] : !visit.obligatoire));
}
/** À l'ouverture du site : reste-t-il quelque chose d'obligatoire ? */
export const visitWanted = () => requiredScreens().length > 0;

let open = null; // visite affichée

/**
 * Ouvre la visite. `required` : la visite obligatoire (tous les écrans, sans « Passer ») ;
 * `all` : tous les écrans (« Revoir la visite ») ; `only` : seulement ces numéros.
 * Renvoie une promesse tenue à la fermeture.
 */
export function openVisit({ required = false, all = false, only = null } = {}) {
  if (open) return open;
  const list = required ? requiredScreens() : SCREENS.filter((s) => s.exists() && (all || (only ? only.includes(s.n) : !s.done())));
  if (!list.length) return Promise.resolve();
  open = run(list, { required }).finally(() => { open = null; });
  return open;
}

function run(list, { required }) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const { signal } = controller;
    let at = 0;
    let keeping = Promise.resolve([]); // choix de l'écran 1, enregistrés pendant qu'on continue
    let closed = false;
    const from = document.activeElement;

    const dots = h('div', { class: 'visit__dots', role: 'img' });
    const skip = h('button', { class: 'visit__skip', type: 'button' }, 'Passer');
    const body = h('div', { class: 'visit__body' });
    const foot = h('div', { class: 'visit__foot' });
    const node = h('div', { class: 'visit', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Premier lancement', tabindex: '-1' },
      h('div', { class: 'visit__box' }, h('div', { class: 'visit__head' }, dots, ...(required ? [] : [skip])), body, foot));

    const mark = (n, value) => updateGuide((g) => { if (g.visit[n] !== 'fait') g.visit[n] = value; });

    let sheet = null; // fenêtre de notation ouverte par un écran de note

    async function next(value) {
      const screen = list[at];
      closeBar(); // « Ajouté · Annuler » ne suit pas sur l'écran d'après
      mark(screen.n, value);
      if (screen.n === 1 && value === 'passe' && !state.prefs?.recoStart) markStart('skip');
      if (at + 1 < list.length) { at += 1; paint(); return; }
      await leave();
    }

    async function leave() {
      if (closed) return;
      closed = true;
      // les choix de l'écran 1 comptent pour les premières suggestions : on les attend un peu
      let waiting = true;
      const kept = keeping.then(() => { waiting = false; });
      await Promise.race([kept, new Promise((done) => setTimeout(done, 250))]);
      if (waiting) {
        skip.disabled = true;
        foot.replaceChildren(h('p', { class: 'visit__wait', role: 'status' }, h('span', { class: 'spinner' }), 'On prépare tes suggestions…'));
        await Promise.race([kept, new Promise((done) => setTimeout(done, 6000))]);
      }
      updateGuide((g) => {
        const now = new Date().toISOString();
        g.visit.fin = now;
        if (required) g.visit.obligatoire = now; // vue en entier : ne reviendra plus
      }, { now: true });
      visitTaken(); // pas d'astuce tout de suite après
      tearDown();
      // une invitation d'ami dans l'adresse reste ouverte ; sinon, Pour toi, déjà rempli
      // (visite déjà vue, il ne manquait qu'une note : on reste sur la page)
      const notesOnly = required && list.every((s) => s.kind);
      if (!notesOnly && !/[?&]ajouter=/.test(location.hash)) location.hash = '#/pour-toi';
      else if (from?.isConnected) from.focus?.({ preventScroll: true });
      window.dispatchEvent(new CustomEvent('mc:visite-finie'));
      resolve();
    }

    function tearDown() {
      controller.abort();
      sheet?.close();
      sheet = null;
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mc:deconnecte', onSignedOut);
      document.documentElement.classList.remove('has-fullsheet');
      vanish(node);
      for (const [el, was] of inert) el.inert = was;
    }

    /** Déconnexion (bouton d'un autre onglet, compte suspendu…) : la visite s'efface, sans rien retenir. */
    function onSignedOut() {
      if (closed) return;
      closed = true;
      closeBar();
      tearDown();
      resolve();
    }

    function onKey(event) {
      if (event.key !== 'Escape' || document.querySelector('.modal, .confirm')) return;
      event.preventDefault();
      event.stopPropagation();
      if (required) return; // visite obligatoire : on ne la quitte pas
      for (const screen of list.slice(at)) mark(screen.n, 'passe'); // Échap : on quitte, tout reste dans Découvertes
      if (list.slice(at).some((s) => s.n === 1) && !state.prefs?.recoStart) markStart('skip');
      leave();
    }

    /** Titre, contenu et bas d'un écran. */
    function draw(screen, content, actions) {
      const title = h('h1', { class: 'visit__title', tabindex: '-1' }, screen.title);
      body.replaceChildren(h('div', { class: 'visit__screen' }, title, ...content));
      foot.replaceChildren(...actions);
      body.scrollTop = 0;
      title.focus({ preventScroll: true });
    }

    function paint() {
      dots.setAttribute('aria-label', `Étape ${at + 1} sur ${list.length}`);
      dots.replaceChildren(...list.map((_, i) => h('span', { class: `visit__dot${i === at ? ' is-on' : i < at ? ' is-past' : ''}` })));
      skip.disabled = false;
      const screen = list[at];
      const last = at === list.length - 1;
      // où en est la visite obligatoire (lu par la page Admin : « pas vue », « en cours », « finie »)
      if (required) updateGuide((g) => { g.visit.etape = screen.n; });
      ({ 1: tastes, 2: platforms, 3: firstNote, 6: firstNote, 4: friends, 5: features })[screen.n](screen, last);
    }
    skip.addEventListener('click', () => next('passe'));
    const lastLabel = (last) => (last ? 'C’est parti' : 'Continuer');

    // ------------------------------------------------------------ 1. tes goûts
    function tastes(screen, last) {
      const chosen = new Map();
      const count = h('p', { class: 'visit__count', 'aria-live': 'polite' });
      const go = h('button', { class: 'btn btn--primary btn--block visit__go', type: 'button' }, lastLabel(last));
      const sync = () => { count.textContent = pickCount(chosen.size); go.disabled = !required && chosen.size === 0; };
      const grid = h('div', { class: 'start__grid visit__grid' }, Array.from({ length: 9 }, () => h('div', { class: 'start__tile skeleton', 'aria-hidden': 'true' })));
      const failed = () => grid.replaceChildren(h('p', { class: 'muted visit__note' }, `Les affiches ne se chargent pas pour le moment. Touche « ${required ? lastLabel(last) : 'Passer'} » : tu pourras le faire plus tard.`));
      popularPicks('', { signal }).then((picks) => {
        if (signal.aborted) return;
        if (picks.length) grid.replaceChildren(...picks.map((light) => pickTile(light, chosen, sync))); else failed();
      }).catch((error) => { if (!isAbort(error)) failed(); });
      go.addEventListener('click', () => {
        const lights = [...chosen.values()];
        if (!lights.length) { next('passe'); return; }
        go.disabled = true;
        keeping = keepPicks(lights).then(async (kept) => { await markStart(kept.length ? 'done' : 'skip'); return kept; });
        next('fait');
      });
      sync();
      draw(screen, [h('p', { class: 'visit__sub' }, 'Pour te proposer de bonnes idées tout de suite. Tu peux en choisir plus ou moins.'), grid], [count, go]);
    }

    // ------------------------------------------------------------ 2. tes plateformes
    function platforms(screen, last) {
      const before = myProviders();
      const known = new Set(PLATFORMS.map(([, id]) => id));
      const others = before.filter((entry) => !known.has(entry.id)); // choisies dans les Réglages, hors de ces 8 : gardées
      const chosen = new Set(before.filter((entry) => known.has(entry.id)).map((entry) => entry.id));
      const logos = new Map(before.map((entry) => [entry.id, entry.logo || null]));
      const go = h('button', { class: 'btn btn--primary btn--block visit__go', type: 'button' }, lastLabel(last));
      const none = h('button', { class: 'btn btn--ghost btn--block visit__none', type: 'button' }, 'Je n’ai aucun abonnement');
      const chips = PLATFORMS.map(([name, id]) => {
        const button = h('button', { class: 'visit__chip', type: 'button', 'aria-pressed': String(chosen.has(id)) }, name);
        button.addEventListener('click', () => {
          if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
          button.setAttribute('aria-pressed', String(chosen.has(id)));
          go.disabled = !required && !chosen.size;
        });
        return button;
      });
      remembered('tmdb:plateformes', 7, () => tmdb.providerList()).then((all) => {
        for (const entry of all) if (known.has(entry.id) && entry.logo) logos.set(entry.id, entry.logo);
      }).catch(() => {}); // (les logos ne servent qu'aux fiches et aux Réglages : les noms suffisent ici)
      const save = (providers, noSubs) => {
        updateGuide((g) => { g.noSubs = noSubs; });
        savePrefs({ providers }).catch((error) => toast(error.message, 'error'));
        next('fait');
      };
      go.disabled = !required && !chosen.size;
      const had = chosen.size;
      go.addEventListener('click', () => {
        // rien de coché et rien à décocher : on continue sans toucher aux réglages
        if (!chosen.size && !had) { next(others.length || readGuide().noSubs ? 'fait' : 'passe'); return; }
        save([...PLATFORMS.filter(([, id]) => chosen.has(id)).map(([name, id]) => ({ id, name, logo: logos.get(id) || null })), ...others], false);
      });
      none.addEventListener('click', () => save([], true));
      draw(screen, [
        h('p', { class: 'visit__sub' }, 'Pour t’indiquer où regarder chaque film. Tu pourras changer ça dans Réglages › Mes plateformes.'),
        h('div', { class: 'visit__chips', role: 'group', 'aria-label': 'Mes plateformes' }, chips),
      ], [go, none]);
    }

    // ------------------------------------------------------------ 3 et 4. noter un film, puis une série
    function firstNote(screen, last) {
      const { kind } = screen; // « film » ou « serie »
      const [one, many, none] = kind === 'film' ? ['un film', 'films', 'Aucun film'] : ['une série', 'séries', 'Aucune série'];
      let asked = 0;
      let given = null; // { item, rating } : ce qui vient d'être noté sur cet écran
      let stuck = navigator.onLine === false; // recherche ou enregistrement en panne : on laisse passer, on redemandera
      const field = h('input', { class: 'input', type: 'search', placeholder: `Titre d’${one}`, 'aria-label': `Chercher ${one}`, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search' });
      const found = h('div', { class: 'visit__found', 'aria-live': 'polite' });
      const go = h('button', { class: 'btn btn--primary btn--block visit__go', type: 'button' });
      const why = h('p', { class: 'visit__end', 'aria-live': 'polite' });
      /** Le bouton du bas : il faut avoir noté (sauf panne, pendant la visite obligatoire). */
      function sync() {
        const free = required && stuck && !given;
        go.textContent = free ? 'Continuer sans noter' : lastLabel(last);
        go.disabled = !given && !free;
        why.textContent = !required || given ? '' : stuck ? 'Ça ne répond pas pour le moment. On te le redemandera à la prochaine ouverture.' : 'Note un titre pour continuer.';
        why.hidden = !why.textContent;
      }
      const setStuck = (value) => { stuck = value; sync(); };
      window.addEventListener('offline', () => setStuck(true), { signal });
      window.addEventListener('online', () => setStuck(false), { signal });
      go.addEventListener('click', () => {
        if (given) updateGuide((g) => { g.visit[kind] = new Date().toISOString(); });
        next(given ? 'fait' : 'passe');
      });

      const about = (item) => [typeLabel(item), item.year].filter(Boolean).join(' · ');
      const row = (item) => h('button', { class: 'visit__work', type: 'button', onClick: () => choose(item) },
        h('span', { class: 'visit__poster' }, poster(item)),
        h('span', { class: 'visit__work-text' }, h('strong', {}, item.title), h('span', {}, about(item))),
        icon('chevron', 16));

      /** La vraie fenêtre de notation du site, par-dessus la visite. */
      async function choose(item) {
        field.blur();
        const mine = ++asked;
        // la fiche complète (réalisateur, genres…) si elle arrive vite, sinon ce que la recherche a donné
        const full = findSameWork(item) ? item : await Promise.race([loadItem(item.source, item.source_id, signal).catch(() => item), new Promise((done) => setTimeout(() => done(item), 3500))]);
        if (mine !== asked || signal.aborted || !field.isConnected) return;
        const work = withKnownId(full?.offline ? item : full);
        sheet = openQuickRate(work, {
          prefill: true, needRating: true,
          hint: state.v7 ? 'Moitié gauche d’une étoile : demi-étoile. Tu peux aussi glisser le doigt.' : 'Tu peux aussi glisser le doigt.',
          onError: () => setStuck(true),
          onSaved: (saved) => {
            const same = findSameWork(work);
            const left = same ? ratingsOf(same.id).find((r) => r.rating != null) : null; // (« Annuler » peut l'avoir retirée)
            given = left ? { item: work, rating: saved?.rating ?? left.rating } : null;
            if (given) stuck = false;
            if (field.isConnected) { if (given) showGiven(); else suggest(); sync(); }
          },
        });
      }

      function showGiven() {
        field.value = '';
        found.replaceChildren(row(given.item), h('div', { class: 'visit__rate' },
          starDisplay(given.rating, 'xl'),
          h('p', { class: 'visit__value' }, `${formatRating(given.rating)} sur 5`)));
      }

      const search = debounce(async () => {
        const text = field.value.trim();
        const mine = ++asked;
        if (text.length < 2) { suggest(); return; }
        found.replaceChildren(h('p', { class: 'visit__note' }, h('span', { class: 'spinner' }), 'Recherche en cours…'));
        const down = () => {
          if (mine !== asked || signal.aborted) return;
          found.replaceChildren(h('p', { class: 'muted visit__note' }, `La recherche de ${many} ne répond pas pour le moment.${required ? '' : ' Tu peux passer.'}`));
          setStuck(true);
        };
        let shown = false;
        const show = ({ results, pending, failed }) => {
          if (mine !== asked || signal.aborted) return;
          const list = results.filter((r) => r.type === kind); // un film sur l'écran du film, une série sur l'autre
          if (list.length) { shown = true; found.replaceChildren(...list.slice(0, 6).map(row)); setStuck(false); }
          else if (!pending && failed?.includes(many)) down();
          else if (!pending) { found.replaceChildren(h('p', { class: 'muted visit__note' }, `${none} pour « ${text} ». Essaie le titre original.`)); setStuck(false); }
        };
        const slow = setTimeout(() => { if (!shown) down(); }, 12000);
        searchAll(text, signal, show).then(show).catch((error) => { if (!isAbort(error)) down(); }).finally(() => clearTimeout(slow));
      }, 300);
      field.addEventListener('input', () => search());

      /** Champ vide : mes titres déjà notés (à renoter), puis les œuvres choisies juste avant. */
      function suggest() {
        const mine = asked;
        const rated = [...new Set(state.ratings.filter((r) => r.rating != null).map((r) => r.item_id))]
          .map((id) => state.items.get(id)).filter((entry) => entry?.type === kind).slice(0, 4);
        found.replaceChildren(...rated.map(row));
        keeping.then((kept) => {
          if (mine !== asked || field.value.trim() || signal.aborted || given) return;
          found.replaceChildren(...[...rated, ...kept.filter((r) => r.type === kind && !rated.some((x) => x.title === r.title))].slice(0, 5).map(row));
        });
      }
      draw(screen, [
        h('p', { class: 'visit__sub' }, `Cherche ${one}, ou choisis-en ${kind === 'film' ? 'un' : 'une'} ci-dessous : tu notes comme partout sur le site (étoiles, demi-étoiles, avis, date).`),
        h('div', { class: 'settings__search visit__search', role: 'search' }, icon('search', 18), field), found], [go, why]);
      sync();
      suggest();
    }

    // ------------------------------------------------------------ 5. les fonctions principales
    function features(screen, last) {
      const go = h('button', { class: 'btn btn--primary btn--block visit__go', type: 'button' }, lastLabel(last));
      go.addEventListener('click', () => next('fait'));
      const rows = FEATURES.filter(([, , , exists]) => !exists || exists()).map(([iconName, title, text]) => h('li', { class: 'visit__feat' },
        h('span', { class: 'visit__feat-icon', 'aria-hidden': 'true' }, icon(iconName, 20)),
        h('span', { class: 'visit__opt-text' }, h('strong', {}, title), h('small', {}, text))));
      draw(screen, [h('ul', { class: 'visit__feats' }, rows)], [go, h('p', { class: 'visit__end' }, 'Le reste se découvre dans Moi › Aide.')]);
    }

    // ------------------------------------------------------------ 6. tes amis
    function friends(screen) {
      let refused = ''; // choix que la base a refusé : un 2e appui identique continue sans enregistrer
      const options = [
        ['none', 'Tout privé', 'Personne ne voit rien. Tu partageras plus tard, ami par ami.'],
        ['recommended', 'Recommandé', 'Tes favoris et tes stats, pas tes commentaires.'],
        ['all', 'Tout partager', 'Tes amis voient tout. Réglable à tout moment.'],
      ];
      const now = defaultShares();
      const start = options.find(([key]) => sameShares(now, PRESETS[key]))?.[0] ?? null; // réglage fait à la main : rien de coché, rien d'écrasé
      const hint = h('p', { class: 'field__hint field__hint--error', 'aria-live': 'polite' });
      const radios = options.map(([key, title, text]) => h('label', { class: 'visit__opt' },
        h('input', { type: 'radio', name: 'visite-partage', value: key, checked: key === start || null }),
        h('span', { class: 'visit__opt-text' }, h('strong', {}, title), h('small', {}, text))));
      const pseudo = h('input', { class: 'input', type: 'text', id: 'visite-pseudo', maxlength: 24, value: state.profile?.pseudo || '', placeholder: 'Choisis un pseudo', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
      const go = h('button', { class: 'btn btn--primary btn--block visit__go', type: 'button' }, 'C’est parti');
      pseudo.addEventListener('input', () => { hint.textContent = ''; });
      pseudo.addEventListener('keydown', (event) => { if (event.key === 'Enter') go.click(); });
      go.addEventListener('click', async () => {
        const key = body.querySelector('input[name="visite-partage"]:checked')?.value || null;
        const name = pseudo.value.trim();
        if (name ? !PSEUDO_RE.test(name) : key && key !== 'none') {
          hint.textContent = name ? 'Entre 3 et 24 caractères : lettres, chiffres, point, tiret ou tiret bas.' : 'Choisis un pseudo pour partager : c’est avec lui que tes amis te trouvent.';
          pseudo.focus();
          return;
        }
        go.disabled = true;
        try {
          if (name && name !== state.profile?.pseudo) await saveProfile({ pseudo: name });
          if (key && state.profile?.pseudo && (key !== start || !readGuide().done['partage-choisi'])) await saveDefaultShares(PRESETS[key]);
        } catch (error) {
          const same = `${name}|${key}`;
          if (!required || refused !== same) {
            refused = same;
            hint.textContent = required ? `${error.message} Touche encore « C’est parti » pour continuer sans enregistrer.` : error.message;
            go.disabled = false;
            return;
          }
        }
        next(state.profile?.pseudo ? 'fait' : 'passe'); // sans pseudo, l'écran reste à finir (Découvertes)
      });
      draw(screen, [
        h('div', { class: 'visit__opts', role: 'radiogroup', 'aria-label': 'Ce que tes amis voient' }, radios),
        h('label', { class: 'field visit__pseudo', for: 'visite-pseudo' }, h('span', { class: 'field__label' }, 'Ton pseudo'), pseudo), hint,
      ], [go, h('p', { class: 'visit__end' }, 'Tu verras tes premières suggestions tout de suite.')]);
    }

    // le reste de la page ne se touche plus (clavier et lecteurs d'écran compris)
    const inert = [...document.querySelectorAll('#app')].map((el) => [el, el.inert]);
    for (const [el] of inert) el.inert = true;
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('mc:deconnecte', onSignedOut);
    document.documentElement.classList.add('has-fullsheet');
    document.body.append(node);
    paint();
    requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-visible')));
  });
}
