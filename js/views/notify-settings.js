// ============================================================================
//  Réglages → Notifications (V5, rangé par thème en V8).
//    - « Tout couper » en haut ;
//    - les types rangés par thème (Cinéma, Amis, Mes rappels, MaCinéthèque),
//      un interrupteur chacun ; toucher le NOM ouvre les détails : fréquence
//      (immédiat / résumé du jour / hebdo), canal (téléphone / seulement dans
//      l'appli) et bouton « Tester » ;
//    - heures calmes et heure du résumé quotidien ;
//    - état de CET appareil (reçoit ou non), avec les explications iPhone.
//  L'autorisation n'est demandée que quand on active une notification (ou
//  qu'on touche « Activer sur cet appareil »), jamais au lancement, et toujours
//  après un écran explicatif plein écran.
//  Sans la migration V5 « social » : seulement les 3 anciens types et l'heure
//  (ancien réglage state.prefs.notify).
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { backCloses } from '../ui/gestures.js';
import { state } from '../store.js';
import {
  FREQS, CHANNELS, KIND_GROUPS, availableKinds, getNotifyPrefs, saveNotifyPrefs, pushesTo, anyPush,
  pushSupport, currentSubscription, enablePush, disablePush, sendTest, loadVapidKey,
} from '../push.js';
import { bellIcon } from './notifications.js';

const hours = (selected, label, id) => h('select', { class: 'select select--auto', id, 'aria-label': label },
  Array.from({ length: 24 }, (_, i) => h('option', { value: i, selected: i === Number(selected) }, `${i} h`)));

/** Chemin pour réactiver des notifications refusées. */
const deniedPath = (support) => (support.ios
  ? ['Ouvre l’app Réglages de l’iPhone', 'Touche « Notifications »', 'Touche « MaCinéthèque »', 'Active « Autoriser les notifications »']
  : ['Clique sur le cadenas (ou l’icône de réglages) à gauche de l’adresse du site', 'Ouvre « Notifications » (ou « Paramètres du site »)', 'Choisis « Autoriser », puis recharge la page']);
const installSteps = [
  'Dans Safari, touche le bouton Partager (le carré avec une flèche vers le haut)',
  'Choisis « Sur l’écran d’accueil », puis « Ajouter »',
  'Ouvre MaCinéthèque depuis sa nouvelle icône, puis reviens ici activer les notifications',
];

// ---------------------------------------------------------------------------
//  Écran explicatif plein écran (avant la demande d'autorisation)
// ---------------------------------------------------------------------------
/**
 * Affiche l'écran explicatif. Renvoie true si l'utilisateur veut continuer
 * (la vraie demande d'autorisation du téléphone suit), false sinon.
 *   mode : 'ask' (avant la demande), 'install' (iPhone : écran d'accueil d'abord),
 *          'denied' (refusées : chemin pour réactiver)
 */
export function explainPush(mode = 'ask') {
  const support = pushSupport();
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const close = (answer) => {
      document.removeEventListener('keydown', onKey);
      document.documentElement.classList.remove('nexplain-open');
      leave();
      vanish(overlay);
      previous?.focus?.({ preventScroll: true }); // (la page derrière ne bouge pas)
      resolve(answer);
    };
    const onKey = (event) => { if (event.key === 'Escape') close(false); };
    const steps = (list) => h('ol', { class: 'nexplain__steps' }, list.map((text, i) => h('li', {}, h('span', { class: 'nexplain__num', 'aria-hidden': 'true' }, String(i + 1)), h('span', {}, text))));
    const primary = h('button', { class: 'btn btn--primary btn--block', type: 'button', onClick: () => close(mode === 'ask') },
      mode === 'ask' ? 'Continuer' : 'J’ai compris');
    const later = h('button', { class: 'btn btn--block', type: 'button', onClick: () => close(false) }, 'Plus tard');
    const device = support.ios ? 'ton iPhone' : 'ton navigateur';
    const content = {
      ask: [
        h('h2', { class: 'nexplain__title', id: 'nexplain-title' }, 'Recevoir des notifications ?'),
        h('ul', { class: 'nexplain__points' },
          [['clock', state.notifV8 ? 'Une à la fois, au moins 1 h entre deux, 10 par jour au maximum.' : 'Peu mais utile : 3 par jour au maximum, regroupées.'],
            ['eye-off', 'Jamais pendant tes heures calmes (22 h – 8 h par défaut).'],
            ['gear', 'Tu choisis chaque type, ou tu coupes tout en un geste.'],
            ['user', 'Rien pour tes propres actions (noter, ajouter à une liste…).']]
            .map(([name, text]) => h('li', {}, icon(name, 18), h('span', {}, text)))),
        h('p', { class: 'nexplain__text' }, `À l’étape suivante, ${device} va te demander l’autorisation : ${support.ios ? 'touche' : 'clique sur'} « Autoriser ».`),
      ],
      install: [
        h('h2', { class: 'nexplain__title', id: 'nexplain-title' }, 'Sur iPhone : d’abord l’écran d’accueil'),
        h('p', { class: 'nexplain__text' }, 'Apple ne permet les notifications que pour un site ajouté à l’écran d’accueil (iOS 16.4 ou plus).'),
        steps(installSteps),
      ],
      denied: [
        h('h2', { class: 'nexplain__title', id: 'nexplain-title' }, 'Notifications refusées'),
        h('p', { class: 'nexplain__text' }, `${support.ios ? 'iOS' : 'Ton navigateur'} bloque les notifications de MaCinéthèque. Pour les réactiver :`),
        steps(deniedPath(support)),
      ],
    }[mode];
    const overlay = h('div', { class: 'nexplain', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'nexplain-title' },
      h('div', { class: 'nexplain__panel' },
        h('div', { class: 'nexplain__bell', 'aria-hidden': 'true' }, bellIcon(34)),
        ...content,
        h('div', { class: 'nexplain__actions' }, primary, ...(mode === 'ask' ? [later] : []))));
    document.body.append(overlay);
    const leave = backCloses(overlay, () => close(false)); // le retour du téléphone = « Plus tard »
    document.documentElement.classList.add('nexplain-open');
    document.addEventListener('keydown', onKey);
    requestAnimationFrame(() => requestAnimationFrame(() => { overlay.classList.add('is-visible'); primary.focus({ preventScroll: true }); }));
  });
}

// ---------------------------------------------------------------------------
//  Section des Réglages
// ---------------------------------------------------------------------------
/** « 3 par jour, regroupées » avant la V8 ; « une à la fois » après. */
const promise = () => (state.notifV8
  ? 'Une raison par notification, au moins 1 h entre deux, 10 par jour au plus, jamais pendant tes heures calmes.'
  : 'Peu mais utile : au plus 3 par jour, regroupées, jamais pendant tes heures calmes.');

export function notifySettingsSection() {
  const social = state.social;
  let prefs = getNotifyPrefs();
  const opened = new Set(); // types dont les détails sont dépliés
  const status = h('p', { class: 'muted notify__status', 'aria-live': 'polite' });
  const device = h('div', { class: 'nset__device' });
  const say = (text) => { status.textContent = text; };

  // ---- enregistrement (un instant après le dernier changement)
  let timer = null;
  function save({ now = false } = {}) {
    clearTimeout(timer);
    const run = () => saveNotifyPrefs(prefs).catch((error) => toast(error.message, 'error'));
    if (now) return run();
    timer = setTimeout(run, 450);
    return Promise.resolve();
  }

  // ---- cet appareil
  /** Demande l'autorisation (après l'écran explicatif) et abonne l'appareil. Renvoie true si c'est fait. */
  async function ensureDevice() {
    const support = pushSupport();
    if (await currentSubscription()) return true;
    if (support.needsInstall) { await explainPush('install'); return false; }
    if (support.permission === 'denied') { await explainPush('denied'); return false; }
    if (!support.api || !support.configured || support.oldIos) { await paintDevice(); return false; }
    if (!(await explainPush('ask'))) { say('Plus tard : tes notifications restent visibles dans le centre de notifications (la cloche).'); return false; }
    try {
      say('Autorisation en cours…');
      await enablePush();
      say('Cet appareil recevra tes notifications.');
      toast('Notifications activées sur cet appareil');
      return true;
    } catch (error) {
      say(error.message);
      if (error.denied) await explainPush('denied'); else toast(error.message, 'error');
      return false;
    } finally { await paintDevice(); }
  }

  async function paintDevice() {
    await loadVapidKey().catch(() => '');
    const support = pushSupport();
    const sub = support.api && support.permission === 'granted' ? await currentSubscription() : null; // sans autorisation : pas d'abonnement possible
    const line = (tone, text, ...actions) => device.replaceChildren(
      h('span', { class: `nset__dot nset__dot--${tone}`, 'aria-hidden': 'true' }),
      h('span', { class: 'nset__device-text' }, text), ...actions);
    if (!state.v4) line('off', 'Les notifications demandent la migration V4 (supabase/migration_v4.sql).');
    else if (!support.configured) line('off', 'Les notifications ne sont pas encore configurées sur ce site (clé VAPID manquante, voir le README).');
    else if (support.oldIos) line('off', 'Il faut iOS 16.4 ou plus pour recevoir des notifications : mets l’iPhone à jour (Réglages → Général → Mise à jour logicielle).');
    else if (support.needsInstall) line('off', 'Sur iPhone, les notifications marchent seulement si le site est ajouté à l’écran d’accueil.', h('button', { class: 'btn btn--small', type: 'button', onClick: () => explainPush('install') }, 'Comment faire ?'));
    else if (!support.api) line('off', 'Ce navigateur ne gère pas les notifications. Elles restent visibles dans le centre de notifications (la cloche).');
    else if (support.permission === 'denied') line('off', `${support.ios ? 'iOS' : 'Le navigateur'} a refusé les notifications pour ce site.`, h('button', { class: 'btn btn--small', type: 'button', onClick: () => explainPush('denied') }, 'Comment les réactiver ?'));
    else if (sub) {
      line('on', 'Cet appareil reçoit tes notifications.', h('button', { class: 'btn btn--small', type: 'button', onClick: async () => { await disablePush(); say('Cet appareil ne recevra plus de notifications.'); paintDevice(); } }, 'Arrêter ici'));
    } else line('off', 'Cet appareil ne reçoit pas encore tes notifications.', h('button', { class: 'btn btn--small btn--primary', type: 'button', onClick: ensureDevice }, 'Activer sur cet appareil'));
  }

  /**
   * Après un changement qui peut demander le téléphone : on propose l'autorisation,
   * au plus une fois par visite (ensuite, la ligne de l'appareil et ses boutons suffisent).
   */
  let proposed = false;
  async function maybeAsk() {
    if (proposed || document.querySelector('.nexplain') || !anyPush(prefs) || (await currentSubscription())) return;
    proposed = true;
    await ensureDevice();
  }

  // ---- « Tout couper »
  const allOff = h('input', { type: 'checkbox', class: 'switch__input', checked: prefs.all_off || null, id: 'notify-all-off' });
  allOff.addEventListener('change', async () => {
    prefs = { ...prefs, all_off: allOff.checked };
    paintTypes();
    await save({ now: true });
    toast(allOff.checked ? 'Toutes les notifications sont coupées' : 'Notifications réactivées');
    if (!allOff.checked) maybeAsk();
  });

  // ---- types
  const typeList = h('div', { class: 'nset__types' });
  const segmented = (options, value, label, onPick, key) => h('div', { class: 'segmented segmented--small', role: 'group', 'aria-label': label },
    options.map(([id, text]) => h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(id === value), dataset: { focus: `${key}:${id}` }, onClick: () => onPick(id) }, text)));

  function typeRow(kind) {
    const pref = prefs.types[kind.id];
    const open = opened.has(kind.id);
    const toggle = h('input', { type: 'checkbox', class: 'switch__input', checked: pref.on !== false || null, 'aria-label': `Notifications : ${kind.label}`, dataset: { focus: `${kind.id}:on` } });
    toggle.addEventListener('change', async () => {
      setType(kind.id, { on: toggle.checked });
      await save({ now: true });
      if (toggle.checked && pushesTo(prefs, kind.id)) maybeAsk();
    });
    const details = h('div', { class: 'nset__details', id: `nset-${kind.id}`, hidden: !open || null });
    const name = h('button', { class: 'nset__name', type: 'button', 'aria-expanded': String(open), 'aria-controls': `nset-${kind.id}`, dataset: { focus: `${kind.id}:name` } },
      h('span', {}, kind.label), icon('chevron', 16));
    name.addEventListener('click', () => {
      const now = details.hidden;
      details.hidden = !now;
      name.setAttribute('aria-expanded', String(now));
      if (now) opened.add(kind.id); else opened.delete(kind.id);
    });
    const test = h('button', { class: 'btn btn--small', type: 'button', disabled: (!state.v4 || pref.on === false) || null, dataset: { focus: `${kind.id}:test` } }, icon('share', 14), 'Tester');
    test.addEventListener('click', () => runTest(kind, test));
    const options = social ? [h('div', { class: 'nset__opts' },
      h('div', { class: 'nset__opt' }, h('span', { class: 'nset__opt-label' }, 'Fréquence'),
        segmented(FREQS, pref.freq, `Fréquence : ${kind.label}`, (freq) => { setType(kind.id, { freq }); save(); }, `${kind.id}:freq`)),
      h('div', { class: 'nset__opt' }, h('span', { class: 'nset__opt-label' }, 'Canal'),
        segmented(CHANNELS, pref.channel, `Canal : ${kind.label}`, async (channel) => { setType(kind.id, { channel }); await save({ now: true }); if (channel === 'push') maybeAsk(); }, `${kind.id}:channel`)))] : [];
    details.append(h('p', { class: 'muted nset__text' }, kind.text), ...options, h('div', { class: 'nset__test' }, test));
    return h('li', { class: `nset__type${pref.on === false ? ' is-off' : ''}`, dataset: { kind: kind.id } },
      h('div', { class: 'nset__head' }, name,
        h('label', { class: 'switch nset__switch' }, toggle, h('span', { class: 'switch__track', 'aria-hidden': 'true' }))),
      details);
  }
  function setType(id, patch) {
    prefs = { ...prefs, types: { ...prefs.types, [id]: { ...prefs.types[id], ...patch } } };
    paintTypes();
  }
  function paintTypes() {
    // la liste est redessinée : on garde le focus du clavier sur le même bouton
    const focused = typeList.contains(document.activeElement) ? document.activeElement.dataset.focus : '';
    typeList.classList.toggle('is-muted', !!prefs.all_off);
    const kinds = new Map(availableKinds().map((k) => [k.id, k]));
    typeList.replaceChildren(...KIND_GROUPS.flatMap(([title, ids]) => {
      const rows = ids.map((id) => kinds.get(id)).filter(Boolean);
      return rows.length ? [h('section', { class: 'nset__group' }, h('h3', { class: 'nset__group-title' }, title), h('ul', { class: 'nset__list' }, rows.map(typeRow)))] : [];
    }));
    if (focused) typeList.querySelector(`[data-focus="${focused}"]`)?.focus();
  }

  async function runTest(kind, button) {
    button.disabled = true;
    try {
      const inApp = social && prefs.types[kind.id]?.channel === 'app';
      if (!inApp && !(await ensureDevice())) return;
      say('Envoi…');
      await save({ now: true }); // le serveur lit le canal choisi
      const result = await sendTest(kind.id);
      if (result?.inApp) { say(`Test « ${kind.label} » ajouté au centre de notifications (canal « Seulement dans l’appli »).`); window.dispatchEvent(new CustomEvent('mc:notifications')); } else if (result?.sent) say(`Notification test « ${kind.label} » envoyée : elle arrive dans quelques secondes.`);
      else say('Aucune notification envoyée : aucun appareil abonné.');
    } catch (error) {
      say(/VAPID|configur/i.test(error.message) ? 'La fonction d’envoi n’est pas encore configurée côté serveur (clés VAPID manquantes).' : error.message);
    } finally { button.disabled = false; }
  }

  // ---- heures calmes et heure du résumé
  const quietStart = hours(prefs.quiet_start, 'Début des heures calmes', 'notify-quiet-start');
  const quietEnd = hours(prefs.quiet_end, 'Fin des heures calmes', 'notify-quiet-end');
  const digest = hours(prefs.digest_hour, 'Heure du résumé quotidien', 'notify-hour');
  quietStart.addEventListener('change', () => { prefs = { ...prefs, quiet_start: Number(quietStart.value) }; save(); });
  quietEnd.addEventListener('change', () => { prefs = { ...prefs, quiet_end: Number(quietEnd.value) }; save(); });
  digest.addEventListener('change', () => { prefs = { ...prefs, digest_hour: Number(digest.value) }; save(); toast(`Résumé quotidien à ${digest.value} h`); });
  if (!state.v4) [allOff, quietStart, quietEnd, digest].forEach((el) => { el.disabled = true; });

  paintTypes();
  paintDevice();
  return h('section', { class: 'panel notify nset', id: 'notifications' },
    h('h2', { class: 'panel__title' }, 'Notifications'),
    h('p', { class: 'panel__sub' }, `${promise()} Rien n’est demandé à ton téléphone avant que tu actives une notification. Touche un nom pour les détails.`),
    device,
    h('label', { class: 'switch nset__alloff' },
      h('span', { class: 'switch__label nset__label' }, h('strong', {}, 'Tout couper'), h('span', { class: 'muted' }, 'Plus aucune notification sur le téléphone (elles restent dans la cloche).')),
      allOff, h('span', { class: 'switch__track', 'aria-hidden': 'true' })),
    typeList,
    h('div', { class: 'nset__hours' },
      ...(social ? [h('div', { class: 'field nset__quiet' },
        h('span', { class: 'field__label' }, 'Heures calmes (rien n’est envoyé)'),
        h('div', { class: 'nset__range' }, h('span', {}, 'De'), quietStart, h('span', {}, 'à'), quietEnd))] : []),
      h('label', { class: 'field', for: 'notify-hour' }, h('span', { class: 'field__label' }, social ? 'Heure du résumé quotidien' : 'Heure de réception (heure de Paris)'), digest)),
    status,
    ...(social ? [] : [h('p', { class: 'muted settings__hint' }, 'Fréquence, canal, heures calmes et les types « Amis », « Objectifs », « Système » arrivent avec la migration supabase/migration_v5_social.sql.')]),
    h('details', { class: 'nset__help' },
      h('summary', {}, 'Comment les recevoir sur iPhone ?'),
      h('p', { class: 'muted' }, 'Il faut iOS 16.4 ou plus et avoir ajouté le site à l’écran d’accueil :'),
      h('ol', { class: 'nset__help-steps' }, installSteps.map((text) => h('li', {}, text))),
      h('p', { class: 'muted' }, 'Si tu as refusé par erreur : Réglages de l’iPhone → Notifications → MaCinéthèque → Autoriser les notifications.')));
}
