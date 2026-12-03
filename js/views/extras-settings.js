// ============================================================================
//  Sections ajoutées à la page Réglages : « Objectif de l'année » et
//  « Notifications ». Les choix sont gardés dans state.prefs (table
//  user_settings, colonne prefs) via savePrefs().
// ============================================================================
import { h, toast } from '../utils.js';
import { state, savePrefs } from '../store.js';
import { autoRefreshEnabled, setAutoRefreshLocal } from '../live.js';
import { NOTIFY_TYPES, notifyPrefs, pushSupport, currentSubscription, enablePush, disablePush, sendTest } from '../push.js';

const v4Notice = () => (state.v4 ? [] : [h('p', { class: 'muted settings__hint' },
  'Ce réglage reste sur cet appareil tant que le fichier supabase/migration_v4.sql n’est pas collé dans Supabase (voir le README).')]);

// ---------------------------------------------------------------------------
//  Objectif de l'année
// ---------------------------------------------------------------------------
export function goalSection() {
  const current = Number(state.prefs?.goal?.films) || '';
  const input = h('input', { class: 'input input--number', type: 'number', inputmode: 'numeric', min: 1, max: 2000, step: 1, value: current, placeholder: '100', id: 'goal-films', 'aria-label': 'Nombre de films à voir cette année' });
  const save = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Enregistrer');
  const clear = h('button', { class: 'btn', type: 'button' }, 'Retirer l’objectif');
  const form = h('form', { class: 'goal-form' },
    h('label', { class: 'field', for: 'goal-films' }, h('span', { class: 'field__label' }, 'Films à voir cette année'), input),
    h('div', { class: 'goal-form__actions' }, save, clear));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const films = Math.floor(Number(input.value));
    if (!Number.isFinite(films) || films < 1 || films > 2000) { toast('Choisis un nombre de films entre 1 et 2000.', 'error'); return; }
    save.disabled = true;
    try { await savePrefs({ goal: { films } }); toast(`Objectif : ${films} films en ${new Date().getFullYear()}`); } catch (error) { toast(error.message, 'error'); }
    save.disabled = false;
  });
  clear.addEventListener('click', async () => {
    try { await savePrefs({ goal: null }); input.value = ''; toast('Objectif retiré'); } catch (error) { toast(error.message, 'error'); }
  });
  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Objectif de l’année'),
    h('p', { class: 'panel__sub' }, 'Une barre de progression s’affiche sur l’accueil et dans les statistiques. Elle compte les films vus pendant l’année en cours.'),
    form, ...v4Notice());
}

// ---------------------------------------------------------------------------
//  Notifications
// ---------------------------------------------------------------------------
export function notificationsSection() {
  const support = pushSupport();
  const prefs = notifyPrefs();
  const status = h('p', { class: 'muted notify__status', 'aria-live': 'polite' });
  const boxes = new Map();

  const hour = h('select', { class: 'select select--auto', id: 'notify-hour', 'aria-label': 'Heure de réception' },
    Array.from({ length: 24 }, (_, i) => h('option', { value: i, selected: i === Number(prefs.hour) }, `${i} h`)));
  const test = h('button', { class: 'btn', type: 'button' }, 'Envoyer une notification test');

  const rows = NOTIFY_TYPES.map((type) => {
    const box = h('input', { type: 'checkbox', class: 'notify__box', id: `notify-${type.id}`, checked: !!prefs[type.id] });
    boxes.set(type.id, box);
    box.addEventListener('change', () => toggle(type.id, box));
    return h('li', { class: 'notify__row' },
      h('label', { class: 'notify__label', for: `notify-${type.id}` }, box,
        h('span', { class: 'notify__text' }, h('strong', {}, type.label), h('span', { class: 'muted' }, type.text))));
  });

  /** Active ou coupe un type de notification ; la permission n'est demandée qu'ici. */
  async function toggle(id, box) {
    const next = { ...notifyPrefs(), [id]: box.checked };
    box.disabled = true;
    try {
      if (box.checked && !(await currentSubscription())) {
        status.textContent = 'Autorisation en cours…';
        await enablePush();
      }
      await savePrefs({ notify: next });
      if (!Object.keys(next).some((key) => key !== 'hour' && next[key])) await disablePush();
      status.textContent = '';
    } catch (error) {
      box.checked = !box.checked; // échec : on revient en arrière
      status.textContent = error.message;
      toast(error.message, 'error');
    }
    box.disabled = !state.v4;
  }

  hour.addEventListener('change', async () => {
    try { await savePrefs({ notify: { ...notifyPrefs(), hour: Number(hour.value) } }); toast(`Notifications à ${hour.value} h`); } catch (error) { toast(error.message, 'error'); }
  });
  test.addEventListener('click', async () => {
    test.disabled = true;
    status.textContent = 'Envoi…';
    try {
      if (!(await currentSubscription())) throw new Error('Active d’abord un type de notification sur cet appareil.');
      const result = await sendTest();
      status.textContent = result?.sent ? 'Notification envoyée : elle arrive dans quelques secondes.' : 'Aucune notification envoyée (aucun appareil abonné ?).';
    } catch (error) {
      status.textContent = /VAPID|configur/i.test(error.message) ? 'La fonction d’envoi n’est pas encore configurée côté serveur (clés VAPID manquantes).' : error.message;
    }
    test.disabled = false;
  });

  // Les cases sont bloquées quand les notifications ne peuvent pas marcher ici.
  let blocked = '';
  if (!state.v4) blocked = 'Les notifications demandent la migration V4 (supabase/migration_v4.sql).';
  else if (!support.configured) blocked = 'Les notifications ne sont pas encore configurées sur ce site : la clé VAPID_PUBLIC_KEY de js/config.js est vide (voir le README).';
  else if (support.needsInstall) blocked = 'Sur iPhone, les notifications ne marchent que si le site est ajouté à l’écran d’accueil : touche le bouton Partager, puis « Sur l’écran d’accueil », puis ouvre MaCinéthèque depuis cette icône.';
  else if (!support.api) blocked = 'Ce navigateur ne gère pas les notifications.';
  else if (support.permission === 'denied') blocked = 'Les notifications sont bloquées pour ce site dans ton navigateur : autorise-les dans ses réglages pour pouvoir les activer.';
  if (blocked) { boxes.forEach((box) => { box.disabled = true; }); test.disabled = true; hour.disabled = true; }

  return h('section', { class: 'panel notify' },
    h('h2', { class: 'panel__title' }, 'Notifications'),
    h('p', { class: 'panel__sub' }, 'Reçois un message sur cet appareil, une fois par jour au plus, à l’heure de ton choix. Rien n’est demandé avant que tu actives une case.'),
    ...(blocked ? [h('div', { class: 'banner' }, h('p', {}, blocked))] : []),
    h('ul', { class: 'notify__list' }, rows),
    h('label', { class: 'field field--inline notify__hour', for: 'notify-hour' }, h('span', { class: 'field__label' }, 'Heure de réception (heure de Paris)'), hour),
    h('div', { class: 'settings__actions' }, test),
    status,
    h('p', { class: 'muted settings__hint' }, 'iPhone / iPad : il faut iOS 16.4 ou plus et avoir ajouté le site à l’écran d’accueil'
      + (support.ios ? (support.standalone ? ' (c’est le cas ici).' : ' (ce n’est pas encore le cas ici).') : '.')));
}

// ---------------------------------------------------------------------------
//  Actualisation automatique (V5)
// ---------------------------------------------------------------------------
export function autoRefreshSection() {
  const box = h('input', { type: 'checkbox', class: 'notify__box', id: 'auto-refresh', checked: autoRefreshEnabled() });
  box.addEventListener('change', async () => {
    const on = box.checked;
    setAutoRefreshLocal(on); // gardé sur cet appareil tout de suite
    try { await savePrefs({ autoRefresh: on }); } catch (error) { toast(error.message, 'error'); }
    toast(on ? 'Actualisation automatique activée' : 'Actualisation automatique coupée');
  });
  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Actualisation'),
    h('label', { class: 'notify__label', for: 'auto-refresh' }, box,
      h('span', { class: 'notify__text' }, h('strong', {}, 'Actualisation automatique'),
        h('span', { class: 'muted' }, 'Le site se met à jour tout seul quand tu reviens dessus après plus d’une minute (sans recharger ni perdre ta place). Coupé : seulement quand tu tires l’écran vers le bas ou touches ⟳.'))));
}
