// ============================================================================
//  Sections ajoutées à la page Réglages : « Objectif de l'année » et
//  « Mise à jour automatique » (la section « Notifications » est dans notify-settings.js).
//  Les choix sont gardés dans state.prefs (table user_settings, colonne prefs)
//  via savePrefs() ; l'objectif de l'année est un objectif de la page Objectifs (js/goals.js).
// ============================================================================
import { h, toast } from '../utils.js';
import { state, savePrefs } from '../store.js';
import { autoRefreshEnabled, setAutoRefreshLocal } from '../live.js';
import { yearGoalFilms, setYearGoal } from '../goals.js';

const v4Notice = () => (state.v4 ? [] : [h('p', { class: 'muted settings__hint' },
  'Ce réglage reste sur cet appareil tant que le fichier supabase/migration_v4.sql n’est pas collé dans Supabase (voir le README).')]);

// ---------------------------------------------------------------------------
//  Objectif de l'année
// ---------------------------------------------------------------------------
export function goalSection() {
  const current = yearGoalFilms() || '';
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
    try { await setYearGoal(films); toast(`Objectif : ${films} films en ${new Date().getFullYear()}`); } catch (error) { toast(error.message, 'error'); }
    save.disabled = false;
  });
  clear.addEventListener('click', async () => {
    // la case se vide aussitôt, sans attendre la réponse ; si l'enregistrement échoue, le nombre revient
    const before = input.value;
    input.value = '';
    clear.disabled = true;
    try { await setYearGoal(0); toast('Objectif retiré'); } catch (error) { input.value ||= before; toast(error.message, 'error'); }
    clear.disabled = false;
  });
  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Objectif de l’année'),
    h('p', { class: 'panel__sub' }, 'Une barre de progression s’affiche sur l’accueil et dans les statistiques. Elle compte les films vus pendant l’année en cours.'),
    form, ...v4Notice());
}

// ---------------------------------------------------------------------------
//  Notifications : refaites en V5, voir js/views/notify-settings.js
//  (nom gardé pour les fichiers qui importaient encore l'ancienne section)
// ---------------------------------------------------------------------------
export { notifySettingsSection as notificationsSection } from './notify-settings.js';

// ---------------------------------------------------------------------------
//  Actualisation automatique (V5)
// ---------------------------------------------------------------------------
export function autoRefreshSection() {
  const box = h('input', { type: 'checkbox', class: 'notify__box', id: 'auto-refresh', checked: autoRefreshEnabled() });
  box.addEventListener('change', async () => {
    const on = box.checked;
    setAutoRefreshLocal(on); // gardé sur cet appareil tout de suite
    try { await savePrefs({ autoRefresh: on }); } catch (error) { toast(error.message, 'error'); }
    toast(on ? 'Mise à jour automatique activée' : 'Mise à jour automatique coupée');
  });
  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Mise à jour automatique'),
    h('label', { class: 'notify__label', for: 'auto-refresh' }, box,
      h('span', { class: 'notify__text' }, h('strong', {}, 'Mettre à jour tout seul'),
        h('span', { class: 'muted' }, 'Le site se met à jour tout seul quand tu reviens dessus après plus d’une minute (sans recharger ni perdre ta place). Coupé : seulement quand tu tires l’écran vers le bas ou touches ⟳.'))));
}
