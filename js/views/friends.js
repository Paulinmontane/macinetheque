// ============================================================================
//  Amis : page « #/amis » (pseudo, invitations, demandes, liste, activité),
//  page d'un ami « #/ami/<id> » (notes, stats, compatibilité), réglages de
//  confidentialité et bloc « Tes amis l'ont noté » des fiches.
// ============================================================================
import { formatRating } from '../rating.js';
import { h, icon, EMOJI_ICONS, toast, formatNumber, formatDate, debounce } from '../utils.js';
import { state } from '../store.js';
import { dayInParis } from '../stats/core.js';
import { SITE_URL } from '../supabase.js';
import { onPageRefresh } from '../live.js';
import { showThenRefresh } from '../remember.js';
import { poster, itemUrl, typeLabel, emptyState, pageHeader } from '../ui/cards.js';
import { starDisplay } from '../ui/stars.js';
import {
  PSEUDO_RE, SHARE_FIELDS, saveProfile, loadFriendships, friendRequest, friendAccept, friendRemove,
  friendView, friendsActivity, friendsRatings, myWorkRatings, compatibility,
  searchPseudos, loadFriendShares, defaultShares, blockUser, loadFollowing, unfollow,
  friendsFeed, react, REACTIONS, activityThread, addComment, deleteComment, activityText, sharedWithMe, CATEGORY_KEYS,
} from '../friends.js';
import { fillRecoLine } from './recos.js';
import { checkPendingPrivacy, sharesSummary, initialsOf, privacyBadge } from './privacy.js';

/** Bandeau « colle la migration V4 » quand la base n'est pas prête. */
function migrationBanner() {
  return h('div', { class: 'banner' },
    h('p', {}, h('strong', {}, 'Une dernière étape pour activer cette page.')),
    h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v4.sql'), ' puis clique sur « Run ». Recharge ensuite cette page. Tes données ne sont pas touchées.'));
}

/** Nom de chaque réaction du fil (lu par les lecteurs d'écran et au survol). */
const REACTION_NAMES = { '❤️': 'J’adore', '🔥': 'Génial', '😂': 'Drôle', '😮': 'Surprenant', '👏': 'Bravo', '🍿': 'À voir' };

const inviteLink = (pseudo) => `${SITE_URL}#/amis?ajouter=${encodeURIComponent(pseudo)}`;

/** Partage le lien d'invitation (feuille de partage du téléphone, sinon copie). */
async function shareInvite(pseudo) {
  const url = inviteLink(pseudo);
  try {
    if (navigator.share) { await navigator.share({ title: 'MaCinéthèque', text: `Ajoute-moi en ami sur MaCinéthèque (je suis ${pseudo}) :`, url }); return; }
  } catch (error) { if (error?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Lien d’invitation copié'); } catch { toast(`Copie ce lien : ${url}`); }
}

/** Interrupteur « oui / non » (case à cocher accessible). */
function switchRow(label, checked, onChange) {
  const input = h('input', { type: 'checkbox', class: 'switch__input', checked: checked || null });
  input.addEventListener('change', () => onChange(input.checked, input));
  return h('label', { class: 'switch' }, h('span', { class: 'switch__label' }, label), input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
}

// ---------------------------------------------------------------------------
//  Confidentialité (affichée dans Réglages)
// ---------------------------------------------------------------------------
export function privacyPanel() {
  if (!state.v4) return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Amis et confidentialité'), migrationBanner());
  // V5 : une vraie page « Ce que mes amis voient », impossible à rater
  if (state.social) {
    return h('section', { class: 'panel', id: 'confidentialite' },
      h('h2', { class: 'panel__title' }, 'Amis et confidentialité'),
      h('p', { class: 'panel__sub' }, 'Choisis ce que tes amis voient de toi, pour tous ou ami par ami.'),
      privacyBadge(),
      h('div', { class: 'settings__actions' },
        h('a', { class: 'btn btn--primary', href: '#/confidentialite' }, icon('lock', 16), 'Ce que mes amis voient'),
        h('a', { class: 'btn btn--small', href: '#/profil' }, 'Mon profil'),
        h('a', { class: 'btn btn--small', href: '#/amis' }, 'Gérer mes amis')));
  }
  const rows = SHARE_FIELDS.map(([field, label]) => switchRow(label, !!state.profile?.[field], async (value, input) => {
    input.disabled = true;
    try { await saveProfile({ [field]: value }); toast(value ? `${label} : visible par tes amis` : `${label} : privé`); } catch (error) {
      input.checked = !value;
      toast(`Impossible d’enregistrer : ${error.message}`, 'error');
    }
    input.disabled = false;
  }));
  return h('section', { class: 'panel', id: 'confidentialite' },
    h('h2', { class: 'panel__title' }, 'Amis et confidentialité'),
    h('p', { class: 'panel__sub' }, 'Ton profil est privé par défaut. Seuls tes amis (ceux que tu as acceptés) voient ce que tu coches ici.'),
    h('p', { class: 'field__label social__who' }, 'Mes amis voient :'),
    h('div', { class: 'switches' }, rows),
    h('div', { class: 'settings__actions' },
      h('a', { class: 'btn btn--small', href: '#/amis' }, 'Gérer mes amis'),
      h('a', { class: 'btn btn--small', href: '#/listes' }, 'Mes listes')));
}

// ---------------------------------------------------------------------------
//  Page « Amis »
// ---------------------------------------------------------------------------
export function renderFriends(root, { query = '' } = {}) {
  const head = pageHeader('Amis', 'Compare tes goûts avec tes proches.');
  if (!state.v4) { root.replaceChildren(head, migrationBanner()); return () => {}; }
  let alive = true;
  const params = new URLSearchParams(query);
  const invited = (params.get('ajouter') || '').trim();
  const body = h('div', { class: 'social' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  const recos = h('div', { class: 'recos' }); // V8 : « 1 film recommandé », ou rien
  root.replaceChildren(head, recos, body);
  if (state.potes) fillRecoLine(recos);

  const pseudoNow = () => state.profile?.pseudo || '';
  const reload = () => draw({ early: false, force: true });

  /** Envoie une demande d'ami et dit clairement ce qui s'est passé. */
  async function send(pseudo, input) {
    const text = pseudo.trim();
    if (!text) { input?.focus(); return; } // (rien d'écrit : le curseur va dans le champ)
    try {
      const result = await friendRequest(text);
      const messages = {
        envoyee: `Demande envoyée à ${text}`, acceptee: `Vous êtes maintenant amis, ${text} et toi`,
        'deja-amis': `Tu es déjà ami avec ${text}`, introuvable: `Aucun pseudo « ${text} » trouvé`,
        'soi-meme': 'C’est ton propre pseudo !', trop: 'Trop de demandes en attente : attends des réponses.',
      };
      toast(messages[result] || 'Demande traitée', ['envoyee', 'acceptee', 'deja-amis'].includes(result) ? 'info' : 'error');
      if (input) input.value = '';
      if (result === 'acceptee') checkPendingPrivacy();
      if (alive) reload();
    } catch (error) { toast(`Impossible d’envoyer la demande : ${error.message}`, 'error'); }
  }

  /** Bloc « choisis ton pseudo » (première fois). */
  function pseudoPanel() {
    const input = h('input', { class: 'input', type: 'text', maxlength: 24, placeholder: 'ex. cinephile_42', 'aria-label': 'Mon pseudo', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
    const hint = h('p', { class: 'field__hint field__hint--error', 'aria-live': 'polite' });
    const save = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Choisir ce pseudo');
    const form = h('form', { class: 'social__row', novalidate: true }, input, save);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const pseudo = input.value.trim();
      if (!PSEUDO_RE.test(pseudo)) { hint.textContent = 'Entre 3 et 24 caractères : lettres, chiffres, point, tiret ou tiret bas.'; return; }
      hint.textContent = '';
      save.disabled = true;
      try { await saveProfile({ pseudo }); toast('Pseudo enregistré'); if (alive) reload(); } catch (error) { hint.textContent = error.message; save.disabled = false; }
    });
    return h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Choisis ton pseudo'),
      h('p', { class: 'panel__sub' }, 'Tes amis te retrouveront avec. 3 à 24 caractères : lettres, chiffres, point, tiret, tiret bas.'),
      form, hint);
  }

  /**
   * Champ « Pseudo de ton ami » avec suggestions pendant la frappe (dès 2
   * caractères, ~300 ms) : amis d'amis d'abord, puis les autres inscrits qui
   * se laissent trouver. Seulement le pseudo, jamais l'email. Un tap envoie
   * la demande. Clavier : flèches, Entrée, Échap.
   */
  function pseudoField() {
    const addInput = h('input', { class: 'input', type: 'text', maxlength: 24, placeholder: 'Pseudo de ton ami', 'aria-label': 'Pseudo de ton ami', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false',
      role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'pseudo-list', 'aria-autocomplete': 'list' });
    const list = h('ul', { class: 'search__list pseudo__list', id: 'pseudo-list', role: 'listbox', hidden: true });
    let results = [];
    let active = -1;
    let asked = '';
    const setOpen = (open) => { list.hidden = !open; addInput.setAttribute('aria-expanded', String(open)); if (!open) { active = -1; addInput.removeAttribute('aria-activedescendant'); } };
    const highlight = (index) => {
      active = index;
      [...list.querySelectorAll('.suggestion')].forEach((node, i) => {
        node.setAttribute('aria-selected', String(i === index));
        if (i === index) { addInput.setAttribute('aria-activedescendant', node.id); node.scrollIntoView({ block: 'nearest' }); }
      });
    };
    const stateLabel = { ami: 'Déjà ami', envoyee: 'Demande envoyée', recue: 'T’a envoyé une demande' };
    async function choose(r) {
      setOpen(false);
      if (r.state === 'ami') { location.hash = `#/profil/${r.user_id}`; return; }
      if (r.state === 'envoyee') { toast(`Demande déjà envoyée à ${r.pseudo}`); return; }
      await send(r.pseudo, addInput);
    }
    function paint() {
      if (!results.length) { list.replaceChildren(h('li', { class: 'search__note', role: 'presentation' }, `Aucun pseudo ne correspond à « ${asked} ».`)); setOpen(true); return; }
      list.replaceChildren(...results.map((r, i) => {
        const node = h('li', { class: 'suggestion pseudo__row', id: `pseudo-${i}`, role: 'option', 'aria-selected': 'false' },
          h('span', { class: 'person__avatar', 'aria-hidden': 'true' }, initialsOf(r.pseudo)),
          h('span', { class: 'suggestion__text' },
            h('span', { class: 'suggestion__title' }, r.pseudo),
            h('span', { class: 'suggestion__meta' }, [
              r.mutual ? `${r.mutual} ami${r.mutual > 1 ? 's' : ''} en commun` : '',
              stateLabel[r.state] || '',
            ].filter(Boolean).join(' · ') || 'Toucher pour envoyer une demande')));
        node.addEventListener('mousedown', (event) => event.preventDefault()); // garde le focus dans le champ
        node.addEventListener('click', () => choose(r));
        return node;
      }));
      setOpen(true);
    }
    const lookup = debounce(async (text) => {
      try {
        const found = await searchPseudos(text);
        if (addInput.value.trim() !== text) return; // l'utilisateur a continué de taper
        results = found; asked = text; active = -1; paint();
      } catch (error) {
        list.replaceChildren(h('li', { class: 'search__note search__note--warn', role: 'presentation' }, error.message));
        setOpen(true);
      }
    }, 300);
    addInput.addEventListener('input', () => {
      const text = addInput.value.trim();
      if (!state.social || text.length < 2) { lookup.cancel(); setOpen(false); return; }
      lookup(text);
    });
    addInput.addEventListener('keydown', (event) => {
      if (list.hidden || !results.length) return;
      if (event.key === 'ArrowDown') { event.preventDefault(); highlight((active + 1) % results.length); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); highlight((active - 1 + results.length) % results.length); }
      else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); choose(results[active]); }
      else if (event.key === 'Escape') { setOpen(false); }
    });
    addInput.addEventListener('blur', () => setTimeout(() => setOpen(false), 150));
    const addForm = h('form', { class: 'social__row pseudo', novalidate: true }, h('div', { class: 'pseudo__field' }, addInput, list), h('button', { class: 'btn btn--primary', type: 'submit' }, 'Ajouter'));
    addForm.addEventListener('submit', (event) => { event.preventDefault(); if (active >= 0 && !list.hidden) choose(results[active]); else send(addInput.value, addInput); });
    return addForm;
  }

  function invitePanel() {
    const pseudo = pseudoNow();
    const link = inviteLink(pseudo);
    const input = h('input', { class: 'input', type: 'text', readonly: true, value: link, 'aria-label': 'Lien d’invitation' });
    return h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Ajouter un ami'),
      h('p', { class: 'panel__sub' }, ['Ton pseudo : ', h('strong', {}, pseudo), state.social ? ' · Tape au moins 2 lettres : des pseudos te sont proposés.' : '']),
      pseudoField(),
      h('p', { class: 'field__label social__who' }, 'Ou envoie-lui ton lien d’invitation'),
      h('div', { class: 'social__row' }, input,
        h('button', { class: 'btn', type: 'button', onClick: () => shareInvite(pseudo) }, icon('share', 16), 'Partager')));
  }

  /** Quelqu'un m'a envoyé un lien d'invitation : je confirme avant d'envoyer la demande. */
  function invitedPanel() {
    if (!invited || invited.toLowerCase() === pseudoNow().toLowerCase()) return null;
    const node = h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, `${invited} t’invite à devenir ami.`)),
      h('div', { class: 'social__row social__row--tight' },
        h('button', { class: 'btn btn--primary btn--small', type: 'button', onClick: async () => { await send(invited); location.replace('#/amis'); } }, 'Accepter l’invitation'),
        h('a', { class: 'btn btn--small', href: '#/amis' }, 'Ignorer')));
    return node;
  }

  const personRow = (person, ...actions) => h('li', { class: 'person' },
    h('div', { class: 'person__avatar', 'aria-hidden': 'true' }, initialsOf(person.pseudo)),
    h('div', { class: 'person__name' }, ...(person.line ? [person.pseudo, h('span', { class: 'privacy__friend-state' }, person.line)] : [person.pseudo])),
    h('div', { class: 'person__actions' }, actions));

  // fil (V5) : discussions ouvertes gardées d'un affichage à l'autre
  const openThreads = new Set(params.get('activite') ? [Number(params.get('activite'))] : []);
  let scrolledToThread = false;

  /** Une ligne du fil : texte, réactions (un emoji), commentaires. */
  function feedRow(a) {
    const href = a.source ? `#/profil/${a.user_id}/oeuvre/${encodeURIComponent(a.source)}/${encodeURIComponent(a.source_id)}` : `#/profil/${a.user_id}`;
    const [verb, what] = activityText(a);
    let mine = a.my_reaction || null;
    const counts = { ...(a.reactions || {}) };
    const reactBox = h('div', { class: 'feed__reactions', role: 'group', 'aria-label': 'Réagir' });
    function paintReactions() {
      reactBox.replaceChildren(...REACTIONS.map((emoji) => {
        const n = counts[emoji] || 0;
        // (V7) l'emoji reste la valeur enregistrée dans la base, mais s'affiche en icône fine
        const name = REACTION_NAMES[emoji] || 'Réagir';
        const button = h('button', { class: `feed__react${mine === emoji ? ' is-mine' : ''}`, type: 'button', 'aria-pressed': String(mine === emoji), 'aria-label': `${name}${n ? ` (${n})` : ''}`, title: name },
          icon(EMOJI_ICONS[emoji] || 'heart', 17), ...(n ? [h('span', { class: 'feed__count' }, String(n))] : []));
        button.addEventListener('click', async () => {
          const before = mine;
          const next = mine === emoji ? null : emoji;
          if (before) counts[before] = Math.max(0, (counts[before] || 1) - 1);
          if (next) counts[next] = (counts[next] || 0) + 1;
          mine = next; paintReactions();
          try { await react(a.id, next); } catch (error) {
            if (next) counts[next] -= 1; if (before) counts[before] = (counts[before] || 0) + 1;
            mine = before; paintReactions(); toast(`Réaction impossible : ${error.message}`, 'error');
          }
        });
        return button;
      }));
    }
    paintReactions();

    const thread = h('div', { class: 'feed__thread', hidden: !openThreads.has(a.id) || null });
    let commentCount = a.comments || 0;
    const toggle = h('button', { class: 'btn btn--small btn--ghost feed__toggle', type: 'button', 'aria-expanded': String(openThreads.has(a.id)) }, icon('comment', 14), commentCount ? `${commentCount}` : 'Commenter');
    async function loadThread() {
      thread.replaceChildren(h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
      try {
        const comments = await activityThread(a.id);
        const input = h('input', { class: 'input', type: 'text', maxlength: 500, placeholder: 'Ton commentaire', 'aria-label': 'Ton commentaire' });
        const send = h('button', { class: 'btn btn--small btn--primary', type: 'submit' }, 'Envoyer');
        const form = h('form', { class: 'social__row', novalidate: true }, input, send);
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (send.disabled || !input.value.trim()) return; // (double appui : une seule fois)
          input.disabled = true;
          send.disabled = true;
          try { await addComment(a.id, input.value); commentCount += 1; toggle.lastChild.textContent = String(commentCount); await loadThread(); } catch (error) { toast(`Commentaire impossible : ${error.message}`, 'error'); input.disabled = false; send.disabled = false; }
        });
        thread.replaceChildren(
          h('ul', { class: 'feed__comments' }, comments.map((c) => h('li', {},
            h('strong', {}, c.pseudo || 'Ami'), ' ', c.body,
            ...((c.mine || a.user_id === state.user.id) ? [h('button', { class: 'feed__delete', type: 'button', 'aria-label': 'Supprimer ce commentaire', onClick: async () => {
              try { await deleteComment(c.id); commentCount = Math.max(0, commentCount - 1); toggle.lastChild.textContent = commentCount ? String(commentCount) : 'Commenter'; loadThread(); } catch (error) { toast(error.message, 'error'); }
            } }, icon('close', 12))] : [])))),
          form);
      } catch (error) { thread.replaceChildren(h('p', { class: 'muted' }, `Commentaires indisponibles : ${error.message}`)); }
    }
    toggle.addEventListener('click', () => {
      const open = thread.hidden;
      thread.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) { openThreads.add(a.id); loadThread(); } else openThreads.delete(a.id);
    });
    if (openThreads.has(a.id)) loadThread();

    const row = h('li', { class: 'feed__row', id: `activite-${a.id}` },
      h('div', { class: 'activity__row' },
        ...(a.source ? [h('a', { class: 'activity__poster', href, 'aria-hidden': 'true', tabindex: '-1' }, poster(a))] : [h('a', { class: 'person__avatar', href: `#/profil/${a.user_id}`, 'aria-hidden': 'true', tabindex: '-1' }, initialsOf(a.pseudo))]),
        h('div', { class: 'activity__text' },
          h('a', { href: `#/profil/${a.user_id}` }, h('strong', {}, a.pseudo || 'Ami')), ' ', verb,
          a.source ? h('a', { href }, what) : what,
          h('span', { class: 'muted activity__when' }, ` · ${formatDate(dayInParis(a.created_at), { short: true })}`)),
        ...(a.rating ? [starDisplay(a.rating)] : [])),
      h('div', { class: 'feed__bar' }, reactBox, toggle),
      thread);
    return row;
  }

  /** Tout ce que la page montre, lu en une fois. */
  async function read() {
    const ships = await loadFriendships();
    const [feed, choices, following, sharing] = await Promise.all([
      state.social ? friendsFeed().catch(() => null) : friendsActivity().catch(() => []),
      state.social ? loadFriendShares().catch(() => new Map()) : Promise.resolve(new Map()),
      state.social ? loadFollowing().catch(() => []) : Promise.resolve([]),
      state.social ? sharedWithMe(ships.friends.map((f) => f.id)).catch(() => null) : Promise.resolve(null),
    ]);
    return { ships, feed, choices, following, sharing };
  }

  function paint({ ships, feed, choices, following, sharing }) {
    if (!alive) return;
    const { incoming, outgoing } = ships;
    // V7 : en haut l'ami qui me partage tout, tout en bas celui qui ne me partage rien (puis par pseudo)
    const sharedBy = (p) => sharing?.get(p.id) ?? 0;
    const friends = sharing
      ? [...ships.friends].sort((a, b) => sharedBy(b) - sharedBy(a) || a.pseudo.localeCompare(b.pseudo, 'fr', { sensitivity: 'base' }))
      : ships.friends;
    const act = (label, fn, cls = 'btn btn--small') => {
      const button = h('button', { class: cls, type: 'button' }, label);
      button.addEventListener('click', async () => {
        button.disabled = true;
        try { await fn(); } catch (error) { toast(`Action impossible : ${error.message}`, 'error'); }
        if (alive) reload();
      });
      return button;
    };
    const confirmRemove = (person) => act('Retirer', async () => {
      if (!confirm(`Retirer ${person.pseudo} de tes amis ?`)) return;
      await friendRemove(person.id);
      toast(`${person.pseudo} retiré de tes amis`);
    }, 'btn btn--small btn--ghost');
    const confirmBlock = (person) => act('Bloquer', async () => {
      if (!confirm(`Bloquer ${person.pseudo} ? Vous ne serez plus amis et cette personne ne pourra plus te trouver ni te demander en ami.`)) return;
      await blockUser(person.id);
      toast(`${person.pseudo} est bloqué`);
    }, 'btn btn--small btn--ghost');
    // rappel de ce que chaque ami voit de moi
    const seesLine = (person) => {
      if (!state.social) return '';
      const choice = choices.get(person.id);
      if (!choice) return 'Ne voit rien de toi (à choisir)';
      return `De toi, ${sharesSummary(choice.shares || defaultShares())}`;
    };
    // ce que l'ami me partage (V7, en petit)
    const sharesLine = (person) => {
      if (!sharing) return '';
      const n = sharedBy(person);
      return n >= CATEGORY_KEYS.length ? 'Te partage tout' : n ? `Te partage ${n} catégorie${n > 1 ? 's' : ''} sur ${CATEGORY_KEYS.length}` : 'Ne te partage rien';
    };
    /** Ligne d'un ami (V7, aérée) : toute la ligne ouvre son profil ; « … » montre Retirer / Bloquer. */
    const friendRow = (p) => {
      const actions = h('div', { class: 'friend-row__menu', hidden: true }, confirmRemove(p), ...(state.social ? [confirmBlock(p)] : []));
      const more = h('button', { class: 'icon-btn friend-row__more', type: 'button', 'aria-label': `Plus d’actions pour ${p.pseudo}`, 'aria-expanded': 'false' }, icon('more', 20));
      more.addEventListener('click', () => { const open = actions.hidden; actions.hidden = !open; more.setAttribute('aria-expanded', String(open)); });
      const line = sharesLine(p);
      const sees = seesLine(p);
      return h('li', { class: 'friend-row', dataset: { shared: String(sharedBy(p)) } },
        h('div', { class: 'friend-row__main' },
          h('a', { class: 'friend-row__link', href: state.social ? `#/profil/${p.id}` : `#/ami/${p.id}` },
            h('span', { class: 'person__avatar', 'aria-hidden': 'true' }, initialsOf(p.pseudo)),
            h('span', { class: 'friend-row__text' },
              h('strong', { class: 'friend-row__name' }, p.pseudo),
              ...(line ? [h('span', { class: 'friend-row__line' }, line)] : []),
              ...(sees ? [h('span', { class: `friend-row__sees${choices.get(p.id) ? '' : ' is-pending'}` }, sees)] : [])),
            icon('chevron', 16)),
          more),
        actions);
    };
    const activity = state.social ? (feed || []) : feed;

    body.replaceChildren(
      ...(pseudoNow() ? [] : [pseudoPanel()]),
      ...(pseudoNow() ? [invitedPanel()].filter(Boolean) : []),
      ...(incoming.length ? [h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, `Demandes reçues (${incoming.length})`),
        h('ul', { class: 'people' }, incoming.map((p) => personRow(p,
          act('Accepter', async () => { await friendAccept(p.id); toast(`${p.pseudo} est maintenant ton ami`); checkPendingPrivacy(); }, 'btn btn--small btn--primary'),
          act('Refuser', () => friendRemove(p.id), 'btn btn--small btn--ghost')))))] : []),
      h('section', { class: 'panel friends__list' },
        h('div', { class: 'panel__head' },
          h('h2', { class: 'panel__title' }, `Mes amis${friends.length ? ` (${friends.length})` : ''}`),
          // simple raccourci (V7) vers « Ce que tes amis voient », dans l'onglet Profil de « Moi »
          h('a', { class: 'link link--small friends__privacy', href: state.social ? '#/confidentialite' : '#/profil' }, icon('lock', 14), 'Confidentialité')),
        ...(sharing && friends.length > 1 ? [h('p', { class: 'privacy__note' }, 'Ceux qui te partagent le plus en premier.')] : []),
        friends.length
          ? h('ul', { class: 'friend-rows' }, friends.map(friendRow))
          : h('p', { class: 'muted' }, 'Pas encore d’ami. Ajoute-en un avec son pseudo ou envoie-lui ton lien d’invitation.')),
      ...(pseudoNow() ? [invitePanel()] : []),
      ...(outgoing.length ? [h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, 'Demandes envoyées'),
        h('ul', { class: 'people' }, outgoing.map((p) => personRow(p, h('span', { class: 'muted' }, 'En attente'), act('Annuler', () => friendRemove(p.id), 'btn btn--small btn--ghost')))))] : []),
      ...(following.length ? [h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, `Je suis (${following.length})`),
        h('ul', { class: 'people' }, following.map((p) => personRow(p,
          h('a', { class: 'btn btn--small', href: `#/profil/${p.id}` }, 'Profil'),
          act('Ne plus suivre', () => unfollow(p.id), 'btn btn--small btn--ghost')))))] : []),
      ...(state.social ? [h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, 'Fil de mes amis'),
        h('p', { class: 'panel__sub' }, 'Ce que tes amis (et les personnes que tu suis) ont choisi de partager, sur 30 jours.'),
        feed === null ? h('p', { class: 'muted' }, 'Fil indisponible pour le moment.')
          : activity.length ? h('ul', { class: 'activity feed' }, activity.map(feedRow))
            : h('p', { class: 'muted' }, 'Rien pour l’instant. Le fil se remplit quand tes amis notent, commencent ou terminent quelque chose.'))]
        : (activity.length ? [h('section', { class: 'panel' },
          h('h2', { class: 'panel__title' }, 'Activité de mes amis'),
          h('p', { class: 'panel__sub' }, 'Leurs dernières notes partagées (30 derniers jours).'),
          h('ul', { class: 'activity' }, activity.slice(0, 15).map((a) => h('li', { class: 'activity__row' },
            h('a', { class: 'activity__poster', href: itemUrl(a), 'aria-hidden': 'true', tabindex: '-1' }, poster(a)),
            h('div', { class: 'activity__text' },
              h('span', {}, h('strong', {}, a.pseudo), ' a noté '),
              h('a', { href: itemUrl(a) }, a.title)),
            starDisplay(a.rating)))))] : [])),
      h('p', { class: 'muted friends__foot' }, h('a', { href: state.social ? '#/confidentialite' : '#/profil' }, 'Choisir ce que mes amis voient de moi'), ' · ', h('a', { href: '#/listes' }, 'Mes listes')));
    // lien « commentaire » d'une notification : on montre la discussion
    if (!scrolledToThread && params.get('activite')) {
      scrolledToThread = true;
      document.getElementById(`activite-${params.get('activite')}`)?.scrollIntoView({ block: 'center' });
    }
  }

  /**
   * Affiche la page : à l'ouverture, d'abord ce qu'on savait déjà (js/remember.js), puis la réponse de la base.
   * « force » : après une action (accepter, retirer…), on redessine toujours.
   */
  async function draw(options) {
    try { await showThenRefresh('amis', read, paint, options); } catch (error) {
      if (!alive) return;
      console.error(error);
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Amis indisponibles', text: `Impossible de charger tes amis : ${error.message}`,
        action: h('button', { class: 'btn', type: 'button', onClick: reload }, 'Réessayer') }));
    }
  }
  // (lien vers une discussion : la page doit d'abord être à jour, puis elle défile jusqu'à elle)
  draw(params.get('activite') ? { early: false, force: true } : { early: true });
  // actualisation : relit demandes, amis et activité (toutes les minutes si la page est visible)
  onPageRefresh(() => draw({ early: false }), { every: 60 * 1000 });
  return () => { alive = false; };
}

// ---------------------------------------------------------------------------
//  Page d'un ami
// ---------------------------------------------------------------------------
export function renderFriend(root, friendId) {
  const back = h('a', { class: 'back', href: '#/amis' }, icon('back', 18), 'Mes amis');
  if (!state.v4) { root.replaceChildren(back, migrationBanner()); return () => {}; }
  let alive = true;
  const body = h('div', { class: 'social' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  root.replaceChildren(back, body);

  friendView(friendId).then((view) => {
    if (!alive) return;
    if (!view) {
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Profil introuvable', text: 'Tu n’es pas ami avec cette personne, ou elle a retiré l’amitié.',
        action: h('a', { class: 'btn', href: '#/amis' }, 'Retour à mes amis') }));
      return;
    }
    const shares = view.shares || {};
    const notes = Array.isArray(view.notes) ? view.notes : [];
    const comp = shares.notes ? compatibility(myWorkRatings(), notes) : null;
    const nothing = !shares.notes && !shares.watchlist && !shares.stats;

    const posterCard = (note, extra) => h('article', { class: 'card' },
      h('a', { class: 'card__link', href: itemUrl(note), 'aria-label': note.title },
        h('div', { class: 'card__poster' }, poster(note), h('span', { class: 'card__badge' }, `★ ${note.rating != null ? formatRating(note.rating) : '·'}`), h('span', { class: 'card__type' }, typeLabel(note))),
        h('h2', { class: 'card__title' }, note.title),
        h('p', { class: 'card__meta' }, extra || note.year || ' ')));

    const compPanel = () => {
      if (!shares.notes) return null;
      if (!comp) return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Compatibilité'),
        h('p', { class: 'muted' }, 'Aucune œuvre notée en commun pour l’instant : le score apparaîtra dès que vous aurez noté un même film ou une même série.'));
      const line = (c) => h('li', { class: 'compat__row' },
        h('a', { class: 'compat__title', href: itemUrl(c) }, c.title),
        h('span', { class: 'compat__notes' }, `toi ${formatRating(c.mine)}★ · ${view.pseudo} ${formatRating(c.theirs)}★`));
      return h('section', { class: 'panel compat' },
        h('h2', { class: 'panel__title' }, 'Compatibilité'),
        h('div', { class: 'compat__score' },
          h('span', { class: 'compat__value', 'data-testid': 'score' }, `${comp.score} %`),
          h('span', { class: 'muted' }, `sur ${comp.count} œuvre${comp.count > 1 ? 's' : ''} notée${comp.count > 1 ? 's' : ''} en commun`)),
        h('div', { class: 'compat__bar', role: 'img', 'aria-label': `Compatibilité ${comp.score} pour cent` }, h('span', { style: { width: `${comp.score}%` } })),
        h('p', { class: 'panel__sub compat__sub' }, '100 % = exactement les mêmes notes.'),
        ...(comp.agree.length ? [h('h3', { class: 'field__label social__who' }, 'Les plus d’accord'), h('ul', { class: 'compat__list' }, comp.agree.map(line))] : []),
        ...(comp.disagree.length ? [h('h3', { class: 'field__label social__who' }, 'Pas d’accord du tout'), h('ul', { class: 'compat__list' }, comp.disagree.map(line))] : []));
    };

    const stats = view.stats;
    const statsPanel = () => (!shares.stats || !stats) ? null : h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Ses stats'),
      h('div', { class: 'friend__tiles' },
        [[stats.films, 'films notés'], [stats.series, 'séries'], [stats.episodes, 'épisodes'], [stats.average != null ? formatNumber(Number(stats.average), 1) : '—', 'note moyenne']]
          .map(([value, label]) => h('div', { class: 'friend__tile' }, h('strong', {}, String(value ?? 0)), h('span', {}, label)))));

    const recent = notes.slice(0, 18);
    const notesPanel = () => !shares.notes ? null : h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Ses dernières notes'),
      recent.length
        ? h('div', { class: 'grid' }, recent.map((n) => posterCard(n, n.comment ? `« ${n.comment.slice(0, 60)} »` : null)))
        : h('p', { class: 'muted' }, 'Aucune note pour le moment.'));

    const watchPanel = () => (!shares.watchlist || !Array.isArray(view.watchlist)) ? null : h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Sa liste à voir'),
      view.watchlist.length
        ? h('div', { class: 'grid' }, view.watchlist.slice(0, 18).map((w) => posterCard({ ...w, rating: null }, w.year)).map((c) => { c.querySelector('.card__badge')?.remove(); return c; }))
        : h('p', { class: 'muted' }, 'Sa liste à voir est vide.'));

    body.replaceChildren(
      h('header', { class: 'page-head friend__head' },
        h('div', { class: 'person__avatar person__avatar--big', 'aria-hidden': 'true' }, (view.pseudo?.[0] || '?').toLocaleUpperCase('fr')),
        h('div', {}, h('h1', { class: 'page-title' }, view.pseudo || 'Ami'), h('p', { class: 'page-sub' }, 'Ce qu’il a choisi de partager avec toi'))),
      ...(nothing ? [h('div', { class: 'banner' }, h('p', {}, h('strong', {}, `${view.pseudo || 'Cet ami'} ne partage rien pour le moment.`)),
        h('p', {}, 'Vous êtes amis, mais il n’a pas encore choisi de montrer ses notes, sa liste ou ses stats. Chacun règle cela dans Réglages.'))] : []),
      ...[compPanel(), statsPanel(), notesPanel(), watchPanel()].filter(Boolean));
  }).catch((error) => {
    if (!alive) return;
    body.replaceChildren(emptyState({ iconName: 'user', title: 'Profil indisponible', text: `Impossible de charger ce profil : ${error.message}`,
      action: h('a', { class: 'btn', href: '#/amis' }, 'Retour') }));
  });
  return () => { alive = false; };
}

// ---------------------------------------------------------------------------
//  Fiche d'une œuvre : « Tes amis l'ont noté »
// ---------------------------------------------------------------------------
/** Renvoie le bloc à insérer, ou null s'il n'y a rien à montrer. */
export async function friendsRatingsBlock(source, id) {
  if (!state.v4) return null;
  let rows;
  try { rows = await friendsRatings(source, id); } catch { return null; }
  if (!rows.length) return null;
  return h('section', { class: 'panel friendsrate' },
    h('h2', { class: 'panel__title' }, 'Tes amis l’ont noté'),
    h('ul', { class: 'friendsrate__list' }, rows.map((r) => h('li', { class: 'friendsrate__row' },
      h('span', { class: 'friendsrate__who' }, r.pseudo || 'Ami'),
      starDisplay(r.rating),
      r.watched_on ? h('span', { class: 'muted' }, formatDate(r.watched_on, { short: true })) : null,
      r.comment ? h('p', { class: 'friendsrate__comment' }, `« ${r.comment} »`) : null))));
}
