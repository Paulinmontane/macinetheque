// ============================================================================
//  Amis : page « #/amis » (pseudo, invitations, demandes, liste, activité),
//  page d'un ami « #/ami/<id> » (notes, stats, compatibilité), réglages de
//  confidentialité et bloc « Tes amis l'ont noté » des fiches.
// ============================================================================
import { h, icon, toast, formatNumber, formatDate } from '../utils.js';
import { state } from '../store.js';
import { SITE_URL } from '../supabase.js';
import { onPageRefresh } from '../live.js';
import { poster, itemUrl, typeLabel, emptyState, pageHeader } from '../ui/cards.js';
import { starDisplay } from '../ui/stars.js';
import {
  PSEUDO_RE, SHARE_FIELDS, saveProfile, loadFriendships, friendRequest, friendAccept, friendRemove,
  friendView, friendsActivity, friendsRatings, myWorkRatings, compatibility,
} from '../friends.js';

/** Bandeau « colle la migration V4 » quand la base n'est pas prête. */
function migrationBanner() {
  return h('div', { class: 'banner' },
    h('p', {}, h('strong', {}, 'Une dernière étape pour activer cette page.')),
    h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v4.sql'), ' puis clique sur « Run ». Recharge ensuite cette page. Tes données ne sont pas touchées.'));
}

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
  const head = pageHeader('Amis', 'Compare tes goûts avec tes proches. Chacun choisit ce qu’il partage.');
  if (!state.v4) { root.replaceChildren(head, migrationBanner()); return () => {}; }
  let alive = true;
  const params = new URLSearchParams(query);
  const invited = (params.get('ajouter') || '').trim();
  const body = h('div', { class: 'social' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  root.replaceChildren(head, body);

  const pseudoNow = () => state.profile?.pseudo || '';
  const reload = () => draw();

  /** Envoie une demande d'ami et dit clairement ce qui s'est passé. */
  async function send(pseudo, input) {
    const text = pseudo.trim();
    if (!text) return;
    try {
      const result = await friendRequest(text);
      const messages = {
        envoyee: `Demande envoyée à ${text}`, acceptee: `Vous êtes maintenant amis, ${text} et toi`,
        'deja-amis': `Tu es déjà ami avec ${text}`, introuvable: `Aucun pseudo « ${text} » trouvé`,
        'soi-meme': 'C’est ton propre pseudo !', trop: 'Trop de demandes en attente : attends des réponses.',
      };
      toast(messages[result] || 'Demande traitée', ['envoyee', 'acceptee', 'deja-amis'].includes(result) ? 'info' : 'error');
      if (input) input.value = '';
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

  function invitePanel() {
    const pseudo = pseudoNow();
    const link = inviteLink(pseudo);
    const input = h('input', { class: 'input', type: 'text', readonly: true, value: link, 'aria-label': 'Lien d’invitation' });
    const addInput = h('input', { class: 'input', type: 'text', maxlength: 24, placeholder: 'Pseudo de ton ami', 'aria-label': 'Pseudo de ton ami', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
    const addForm = h('form', { class: 'social__row', novalidate: true }, addInput, h('button', { class: 'btn btn--primary', type: 'submit' }, 'Ajouter'));
    addForm.addEventListener('submit', (event) => { event.preventDefault(); send(addInput.value, addInput); });
    return h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Ajouter un ami'),
      h('p', { class: 'panel__sub' }, ['Ton pseudo : ', h('strong', {}, pseudo)]),
      addForm,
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
    h('div', { class: 'person__avatar', 'aria-hidden': 'true' }, (person.pseudo[0] || '?').toLocaleUpperCase('fr')),
    h('div', { class: 'person__name' }, person.pseudo),
    h('div', { class: 'person__actions' }, actions));

  async function draw() {
    try {
      const [{ friends, incoming, outgoing }, activity] = await Promise.all([loadFriendships(), friendsActivity().catch(() => [])]);
      if (!alive) return;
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

      body.replaceChildren(
        ...(pseudoNow() ? [] : [pseudoPanel()]),
        ...(pseudoNow() ? [invitedPanel(), invitePanel()].filter(Boolean) : []),
        ...(incoming.length ? [h('section', { class: 'panel' },
          h('h2', { class: 'panel__title' }, `Demandes reçues (${incoming.length})`),
          h('ul', { class: 'people' }, incoming.map((p) => personRow(p,
            act('Accepter', async () => { await friendAccept(p.id); toast(`${p.pseudo} est maintenant ton ami`); }, 'btn btn--small btn--primary'),
            act('Refuser', () => friendRemove(p.id), 'btn btn--small btn--ghost')))))] : []),
        ...(outgoing.length ? [h('section', { class: 'panel' },
          h('h2', { class: 'panel__title' }, 'Demandes envoyées'),
          h('ul', { class: 'people' }, outgoing.map((p) => personRow(p, h('span', { class: 'muted' }, 'En attente'), act('Annuler', () => friendRemove(p.id), 'btn btn--small btn--ghost')))))] : []),
        h('section', { class: 'panel' },
          h('h2', { class: 'panel__title' }, `Mes amis${friends.length ? ` (${friends.length})` : ''}`),
          friends.length
            ? h('ul', { class: 'people' }, friends.map((p) => personRow(p, h('a', { class: 'btn btn--small', href: `#/ami/${p.id}` }, 'Voir'), confirmRemove(p))))
            : h('p', { class: 'muted' }, 'Pas encore d’ami. Ajoute-en un avec son pseudo ou envoie-lui ton lien d’invitation.')),
        ...(activity.length ? [h('section', { class: 'panel' },
          h('h2', { class: 'panel__title' }, 'Activité de mes amis'),
          h('p', { class: 'panel__sub' }, 'Leurs dernières notes partagées (30 derniers jours).'),
          h('ul', { class: 'activity' }, activity.slice(0, 15).map((a) => h('li', { class: 'activity__row' },
            h('a', { class: 'activity__poster', href: itemUrl(a), 'aria-hidden': 'true', tabindex: '-1' }, poster(a)),
            h('div', { class: 'activity__text' },
              h('span', {}, h('strong', {}, a.pseudo), ' a noté '),
              h('a', { href: itemUrl(a) }, a.title)),
            starDisplay(a.rating)))))] : []),
        h('p', { class: 'muted' }, h('a', { href: '#/reglages' }, 'Choisir ce que mes amis voient de moi'), ' · ', h('a', { href: '#/listes' }, 'Mes listes')));
    } catch (error) {
      if (!alive) return;
      console.error(error);
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Amis indisponibles', text: `Impossible de charger tes amis : ${error.message}`,
        action: h('button', { class: 'btn', type: 'button', onClick: reload }, 'Réessayer') }));
    }
  }
  draw();
  // actualisation : relit demandes, amis et activité (toutes les minutes si la page est visible)
  onPageRefresh(() => draw(), { every: 60 * 1000 });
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
        h('div', { class: 'card__poster' }, poster(note), h('span', { class: 'card__badge' }, `★ ${note.rating ?? '·'}`), h('span', { class: 'card__type' }, typeLabel(note))),
        h('h2', { class: 'card__title' }, note.title),
        h('p', { class: 'card__meta' }, extra || note.year || ' ')));

    const compPanel = () => {
      if (!shares.notes) return null;
      if (!comp) return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Compatibilité'),
        h('p', { class: 'muted' }, 'Aucune œuvre notée en commun pour l’instant : le score apparaîtra dès que vous aurez noté un même film ou une même série.'));
      const line = (c) => h('li', { class: 'compat__row' },
        h('a', { class: 'compat__title', href: itemUrl(c) }, c.title),
        h('span', { class: 'compat__notes' }, `toi ${c.mine}★ · ${view.pseudo} ${c.theirs}★`));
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
