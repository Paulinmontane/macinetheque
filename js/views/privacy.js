// ============================================================================
//  Confidentialité (V5) : partie « Ce que mes amis voient » de l'onglet Profil
//  (V7 ; l'ancienne adresse #/confidentialite y mène), écran plein écran à
//  chaque nouvel ami (« Tout partager » ou « Choisir moi-même »), badge
//  « Profil privé / Partagé » du profil.
//
//  Rappel des règles (appliquées par la base, migration_v5_social.sql) :
//    - réglage commun = ce que voient tous mes amis sans exception ;
//    - pour chaque nouvel ami, je choisis ; tant que je n'ai rien choisi,
//      il ne voit RIEN ;
//    - exception = choix propre à un ami (ex. « Jorys voit tout »).
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { backCloses } from '../ui/gestures.js';
import { state } from '../store.js';
import { emptyState } from '../ui/cards.js';
import { onPageRefresh } from '../live.js';
import {
  CATEGORIES, CATEGORY_KEYS, PRESETS, defaultShares, sharedCount, sameShares, saveDefaultShares, saveProfile,
  loadFriendships, loadFriendShares, saveFriendShares, pendingPrivacy, loadBlocks, unblockUser, profileView,
} from '../friends.js';

/** Bandeau « colle la migration » quand la base n'est pas prête. */
export function socialMigrationBanner() {
  return h('div', { class: 'banner' },
    h('p', {}, h('strong', {}, 'Une dernière étape pour activer cette page.')),
    h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v5_social.sql'), ' puis clique sur « Run ». Tes données ne sont pas touchées.'));
}

// ---------------------------------------------------------------------------
//  Interrupteurs des 9 catégories
// ---------------------------------------------------------------------------
/**
 * Liste d'interrupteurs. `values` : { notes: true, … } ; onChange(key, value).
 * Renvoie { node, set(values) } pour mettre à jour l'affichage sans tout redessiner.
 */
function categorySwitches(values, onChange, { idPrefix = 'share' } = {}) {
  const inputs = new Map();
  const states = new Map();
  const rows = CATEGORIES.map((cat) => {
    const input = h('input', { type: 'checkbox', class: 'switch__input', id: `${idPrefix}-${cat.key}`, checked: !!values[cat.key] || null,
      'aria-describedby': `${idPrefix}-${cat.key}-text` });
    const stateText = h('span', { class: 'privacy__state' });
    inputs.set(cat.key, input);
    states.set(cat.key, stateText);
    input.addEventListener('change', () => { paint(cat.key, input.checked); onChange(cat.key, input.checked, input); });
    return h('label', { class: 'switch privacy__row', for: `${idPrefix}-${cat.key}` },
      h('span', { class: 'privacy__emoji', 'aria-hidden': 'true' }, icon(cat.icon, 18)),
      h('span', { class: 'privacy__text' },
        h('strong', {}, cat.label),
        h('span', { class: 'muted', id: `${idPrefix}-${cat.key}-text` }, cat.text),
        stateText),
      input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
  });
  function paint(key, on) {
    const node = states.get(key);
    node.textContent = on ? 'Visible par mes amis' : 'Privé';
    node.classList.toggle('is-on', on);
  }
  CATEGORY_KEYS.forEach((key) => paint(key, !!values[key]));
  return {
    node: h('div', { class: 'switches privacy__list' }, rows),
    set(next) { for (const key of CATEGORY_KEYS) { inputs.get(key).checked = !!next[key]; paint(key, !!next[key]); } },
    values: () => Object.fromEntries(CATEGORY_KEYS.map((k) => [k, inputs.get(k).checked])),
  };
}

/** Résumé court d'un choix : « voit tout », « notes seulement », « 3 catégories »… */
export function sharesSummary(shares) {
  const n = sharedCount(shares);
  if (!n) return 'ne voit rien';
  if (n === CATEGORY_KEYS.length) return 'voit tout';
  const names = CATEGORIES.filter((c) => shares[c.key]).map((c) => c.label.replace(/^Mes |^Ma |^Mon /, '').toLowerCase());
  if (n <= 2) return `voit ${names.join(' et ')}`;
  return `voit ${n} catégories sur ${CATEGORY_KEYS.length}`;
}

// ---------------------------------------------------------------------------
//  Fenêtre plein écran (choix pour un ami)
// ---------------------------------------------------------------------------
let sheetOpen = false;
function fullSheet(content, { label, onClose = () => {} }) {
  const box = h('div', { class: 'fullsheet__box', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, content);
  const node = h('div', { class: 'fullsheet' }, box);
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  function close() {
    if (!node.isConnected) return;
    document.removeEventListener('keydown', onKey);
    leave();
    vanish(node);
    sheetOpen = false;
    document.documentElement.classList.remove('has-fullsheet');
    onClose();
  }
  document.addEventListener('keydown', onKey);
  document.body.append(node);
  const leave = backCloses(node, close); // le retour du téléphone = « Plus tard »
  sheetOpen = true;
  document.documentElement.classList.add('has-fullsheet');
  requestAnimationFrame(() => requestAnimationFrame(() => { node.classList.add('is-visible'); box.querySelector('button')?.focus(); }));
  return close;
}

/**
 * « Qu'est-ce que <ami> pourra voir ? » : deux gros boutons, ou les
 * interrupteurs puis « Confirmer ». `current` = choix actuel (modification),
 * sinon tout est décoché (rien n'est partagé sans choix).
 * Renvoie une promesse : true si un choix a été enregistré.
 */
export function chooseForFriend(friend, { current = null, editing = false } = {}) {
  return new Promise((resolve) => {
    let saved = false;
    const start = current || PRESETS.none;
    const switches = categorySwitches(start, () => {}, { idPrefix: `friend-${friend.id.slice(0, 8)}` });
    const status = h('p', { class: 'field__hint field__hint--error', 'aria-live': 'polite' });
    const custom = h('div', { class: 'fullsheet__custom', hidden: !editing || null },
      h('div', { class: 'privacy__quick' },
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => switches.set(PRESETS.none) }, 'Tout privé'),
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => switches.set(defaultShares()) }, 'Comme pour tous mes amis'),
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => switches.set(PRESETS.recommended) }, 'Recommandé')),
      switches.node);
    async function save(shares, button) {
      button.disabled = true;
      try {
        await saveFriendShares(friend.id, shares);
        saved = true;
        toast(`${friend.pseudo} ${sharesSummary(shares)} de toi`);
        close();
      } catch (error) { status.textContent = `Impossible d’enregistrer : ${error.message}`; button.disabled = false; }
    }
    const shareAll = h('button', { class: 'btn btn--primary fullsheet__big', type: 'button' }, icon('friends', 20), 'Tout partager avec cette personne');
    shareAll.addEventListener('click', () => save(PRESETS.all, shareAll));
    const chooseBtn = h('button', { class: 'btn fullsheet__big', type: 'button', hidden: editing || null }, icon('sliders', 20), 'Choisir moi-même');
    const confirm = h('button', { class: 'btn btn--primary', type: 'button', hidden: !editing || null }, 'Confirmer');
    chooseBtn.addEventListener('click', () => { custom.hidden = false; chooseBtn.hidden = true; confirm.hidden = false; custom.querySelector('input')?.focus(); });
    confirm.addEventListener('click', () => save(switches.values(), confirm));
    const later = h('button', { class: 'btn btn--ghost btn--small', type: 'button' }, editing ? 'Annuler' : 'Plus tard (rien n’est partagé en attendant)');
    later.addEventListener('click', () => close());
    const close = fullSheet([
      h('div', { class: 'person__avatar person__avatar--big fullsheet__avatar', 'aria-hidden': 'true' }, initialsOf(friend.pseudo)),
      h('h2', { class: 'fullsheet__title' }, `Qu’est-ce que ${friend.pseudo} pourra voir ?`),
      h('p', { class: 'fullsheet__sub' }, editing
        ? 'Change ce que cette personne voit de toi. Tes autres amis ne sont pas concernés.'
        : 'Vous êtes maintenant amis. Tant que tu n’as pas choisi, cette personne ne voit rien de toi.'),
      h('div', { class: 'fullsheet__actions' }, shareAll, chooseBtn),
      custom,
      h('div', { class: 'fullsheet__foot' }, confirm, later),
      status,
    ], { label: `Ce que ${friend.pseudo} pourra voir`, onClose: () => resolve(saved) });
  });
}

const initialsOf = (pseudo) => (pseudo || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toLocaleUpperCase('fr') || '?';
export { initialsOf };

// ---------------------------------------------------------------------------
//  Nouveaux amis sans choix : l'écran s'affiche, un ami après l'autre
// ---------------------------------------------------------------------------
let checking = false;
const skipped = new Set(); // « Plus tard » : on ne redemande pas pendant cette visite
export async function checkPendingPrivacy() {
  if (!state.social || !state.user || checking || sheetOpen) return;
  if (/^#\/l\//.test(location.hash)) return;
  checking = true;
  try {
    if (document.querySelector('.visit')) return; // premier lancement en cours (js/views/welcome.js)
    const pending = (await pendingPrivacy()).filter((p) => !skipped.has(p.user_id));
    for (const p of pending) {
      if (document.querySelector('.confirm, .badge-pop, .celebrate')) await new Promise((r) => setTimeout(r, 1500));
      const done = await chooseForFriend({ id: p.user_id, pseudo: p.pseudo || 'Ton ami' });
      if (!done) skipped.add(p.user_id);
      window.dispatchEvent(new CustomEvent('mc:privacy'));
    }
  } catch (error) { console.warn('[Confidentialité]', error.message); } finally { checking = false; }
}

// ---------------------------------------------------------------------------
//  Badge du profil
// ---------------------------------------------------------------------------
/** « Profil privé » ou « Partagé avec tes amis (6 sur 9 catégories) » ; mène à la partie « Ce que tes amis voient ». */
export function privacyBadge(exceptions = 0) {
  const n = sharedCount(defaultShares());
  const text = n
    ? `Partagé avec tes amis (${n} sur ${CATEGORY_KEYS.length} catégories)`
    : (exceptions ? 'Privé par défaut' : 'Profil privé');
  return h('a', { class: `privacy-badge${n ? ' is-shared' : ''}`, href: '#/confidentialite', 'data-testid': 'privacy-badge' },
    icon(n ? 'friends' : 'lock', 14), text, ...(exceptions ? [h('span', { class: 'privacy-badge__more' }, ` · ${exceptions} exception${exceptions > 1 ? 's' : ''}`)] : []),
    icon('chevron', 14));
}

// ---------------------------------------------------------------------------
//  Page « Ce que mes amis voient »
// ---------------------------------------------------------------------------
/**
 * Dessine « Ce que mes amis voient » dans `body` (onglet Profil, V7) : réglage commun, ami par ami,
 * me trouver / me suivre, personnes bloquées. `extra()` = blocs ajoutés à la fin (ex. « Fin d'année »).
 * Renvoie la fonction de nettoyage.
 */
export function mountPrivacy(body, { extra = () => [], only = null } = {}) {
  let alive = true;
  body.replaceChildren(h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));

  /** Enregistre le réglage commun (avec retour en arrière en cas d'échec). */
  async function saveCommon(next, previous, switches) {
    try { await saveDefaultShares(next); } catch (error) {
      switches.set(previous);
      toast(`Impossible d’enregistrer : ${error.message}`, 'error');
      return false;
    }
    return true;
  }

  async function draw() {
    let friends = [];
    let choices = new Map();
    let blocked = [];
    try {
      [{ friends }, choices, blocked] = await Promise.all([loadFriendships(), loadFriendShares(), loadBlocks().catch(() => [])]);
    } catch (error) {
      if (!alive) return;
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Page indisponible', text: error.message, action: h('button', { class: 'btn', type: 'button', onClick: draw }, 'Réessayer') }));
      return;
    }
    if (!alive) return;

    // ---- réglage commun
    let common = defaultShares();
    const summary = h('p', { class: 'privacy__summary', 'aria-live': 'polite' });
    const paintSummary = () => {
      const n = sharedCount(common);
      summary.textContent = n ? `Tes amis voient ${n} catégorie${n > 1 ? 's' : ''} sur ${CATEGORY_KEYS.length}.` : 'Tout est privé : tes amis ne voient rien de toi.';
    };
    const switches = categorySwitches(common, async (key, value, input) => {
      const previous = common;
      common = { ...common, [key]: value };
      paintSummary();
      input.disabled = true;
      if (!(await saveCommon(common, previous, switches))) { common = previous; paintSummary(); }
      input.disabled = false;
      drawFriends();
    });
    const quick = (label, preset) => h('button', { class: 'btn privacy__preset', type: 'button', onClick: async (event) => {
      const button = event.currentTarget;
      const previous = common;
      common = { ...PRESETS[preset] };
      switches.set(common);
      paintSummary();
      button.disabled = true;
      if (await saveCommon(common, previous, switches)) toast(`${label} : enregistré`); else { common = previous; paintSummary(); }
      button.disabled = false;
      drawFriends();
    } }, label);
    paintSummary();

    // ---- par ami
    const friendsBox = h('ul', { class: 'people privacy__friends' });
    function drawFriends() {
      if (!friends.length) { friendsBox.replaceChildren(h('li', { class: 'muted' }, 'Pas encore d’ami.')); return; }
      friendsBox.replaceChildren(...friends.map((f) => {
        const choice = choices.get(f.id);
        const effective = !choice ? PRESETS.none : (choice.shares || defaultShares());
        const label = !choice ? 'À choisir : ne voit rien pour l’instant'
          : choice.shares ? `Exception : ${sharesSummary(choice.shares)}`
            : `Comme pour tous : ${sharesSummary(effective)}`;
        const edit = h('button', { class: `btn btn--small${choice ? '' : ' btn--primary'}`, type: 'button' }, choice ? 'Modifier' : 'Choisir');
        edit.addEventListener('click', async () => {
          if (await chooseForFriend(f, { current: effective, editing: true })) { choices = await loadFriendShares(); drawFriends(); }
        });
        return h('li', { class: 'person' },
          h('a', { class: 'person__avatar', href: `#/profil/${f.id}`, 'aria-hidden': 'true', tabindex: '-1' }, initialsOf(f.pseudo)),
          h('div', { class: 'person__name' }, h('a', { href: `#/profil/${f.id}` }, f.pseudo), h('span', { class: `privacy__friend-state${choice ? '' : ' is-pending'}` }, label)),
          h('div', { class: 'person__actions' }, edit));
      }));
    }
    drawFriends();

    // ---- trouvable, abonnés
    const profileSwitch = (field, label, text, fallback) => {
      const input = h('input', { type: 'checkbox', class: 'switch__input', id: `privacy-${field}`, checked: (state.profile?.[field] ?? fallback) || null });
      input.addEventListener('change', async () => {
        input.disabled = true;
        try { await saveProfile({ [field]: input.checked }); toast(`${label} : ${input.checked ? 'activé' : 'coupé'}`); } catch (error) { input.checked = !input.checked; toast(error.message, 'error'); }
        input.disabled = false;
      });
      return h('label', { class: 'switch privacy__row', for: `privacy-${field}` },
        h('span', { class: 'privacy__text' }, h('strong', {}, label), h('span', { class: 'muted' }, text)),
        input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
    };

    const blockedBox = blocked.length ? [h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Personnes bloquées'),
      h('p', { class: 'panel__sub' }, 'Elles ne peuvent ni te trouver, ni te demander en ami, ni voir ton profil.'),
      h('ul', { class: 'people' }, await Promise.all(blocked.map(async (id) => {
        const view = await profileView(id).catch(() => null);
        const button = h('button', { class: 'btn btn--small', type: 'button' }, 'Débloquer');
        button.addEventListener('click', async () => { button.disabled = true; try { await unblockUser(id); toast('Débloqué'); draw(); } catch (error) { toast(error.message, 'error'); button.disabled = false; } });
        return h('li', { class: 'person' }, h('div', { class: 'person__name' }, view?.pseudo || 'Compte bloqué'), h('div', { class: 'person__actions' }, button));
      }))))] : [];
    if (!alive) return;

    // V7 : « only » = n'afficher qu'une partie (Mon profil est rangé en petites pages, comme sur l'iPhone)
    const parts = {
      partage: () => [h('section', { class: 'panel', id: 'profil-partage' },
        h('h2', { class: 'panel__title' }, 'Ce que tes amis voient'),
        h('p', { class: 'panel__sub privacy__note' }, 'Pour tous tes amis, catégorie par catégorie. Ce qui est privé reste invisible, même par l’adresse directe.'),
        summary,
        h('div', { class: 'privacy__quick' }, quick('Tout privé', 'none'), quick('Tout partager', 'all'), quick('Recommandé', 'recommended')),
        h('p', { class: 'panel__sub' }, '« Recommandé » = tes favoris et tes stats, pas tes notes ni tes commentaires.'),
        switches.node,
        h('a', { class: 'btn privacy__preview', href: '#/profil?apercu=tous', 'data-testid': 'preview' }, icon('eye', 18), 'Voir mon profil comme un ami'))],
      'ami-par-ami': () => [h('section', { class: 'panel', id: 'profil-ami-par-ami' },
        h('h2', { class: 'panel__title' }, 'Ami par ami'),
        h('p', { class: 'panel__sub' }, 'À chaque nouvel ami, tu choisis ce qu’il voit. Une exception ne change que pour cette personne.'),
        friendsBox)],
      visibilite: () => [h('section', { class: 'panel', id: 'profil-visibilite' },
        h('h2', { class: 'panel__title' }, 'Me trouver et me suivre'),
        h('div', { class: 'switches' },
          profileSwitch('discoverable', 'Me trouver par mon pseudo', 'Mon pseudo apparaît dans les suggestions quand quelqu’un cherche un ami (jamais mon email).', true),
          profileSwitch('allow_follow', 'On peut me suivre', 'Quelqu’un qui n’est pas mon ami peut me suivre et voir ce que montre mon réglage « Pour tous mes amis ».', false)))],
      'fin-annee': () => extra(),
      bloques: () => blockedBox.length ? blockedBox : [h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Personnes bloquées'), h('p', { class: 'muted' }, 'Personne n’est bloqué.'))],
    };
    body.replaceChildren(...(only ? parts[only]?.() || [] : [...parts.partage(), ...parts['ami-par-ami'](), ...parts.visibilite(), ...extra(), ...blockedBox]));
  }
  draw();
  onPageRefresh(() => draw());
  const onPrivacy = () => { if (alive) draw(); };
  window.addEventListener('mc:privacy', onPrivacy);
  return () => { alive = false; window.removeEventListener('mc:privacy', onPrivacy); };
}

export { sameShares };
