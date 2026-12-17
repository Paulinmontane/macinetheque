// ============================================================================
//  Onglet « Réglages » de « Moi » (V7) : TOUS les paramètres de l'appli, dans
//  des blocs bien séparés (Mon espace, Apparence, Notifications, Objectif,
//  Statistiques, Actualisation, Abonnements, Compte, Mes données, À propos).
//  Ce que les amis voient de moi est dans l'autre onglet, « Profil ».
//
//  Apparence : thèmes (bandeau qu'on fait défiler), couleur personnalisée,
//  mode sombre / clair / automatique. Tout change en direct, sans recharger.
//  Le thème est gardé dans ce navigateur et, si la migration V3 est en place,
//  dans Supabase pour le retrouver sur tous les appareils.
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { state, saveSettings, savePrefs } from '../store.js';
import { logo } from '../ui/logo.js';
import { goalSection, autoRefreshSection } from './extras-settings.js';
import { accountPanels, spaceLinks } from './account.js';
import { dataSection } from './data.js';
import { notifySettingsSection } from './notify-settings.js';
import { subscriptionsSection, aboutSection } from './watch-settings.js';

const STAR = 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z';
let saveTimer = null;

/** Enregistre le thème dans Supabase, un instant après le dernier changement. */
function syncRemote(theme) {
  clearTimeout(saveTimer);
  if (!state.v3) return;
  saveTimer = setTimeout(() => {
    saveSettings(theme).catch((error) => {
      console.warn('[Réglages] thème non enregistré en ligne :', error.message);
      toast('Thème gardé sur cet appareil ; pas encore enregistré en ligne (connexion ?).', 'error');
    });
  }, 600);
}

/** Change de thème (aperçu immédiat) et l'enregistre. */
export function chooseTheme(patch) {
  const theme = window.MCTheme.set({ ...window.MCTheme.get(), ...patch });
  syncRemote(theme);
  return theme;
}

/** Mini-carte d'aperçu (logo, étoiles, bouton) dessinée avec la palette d'un thème. */
function preview(theme) {
  const p = window.MCTheme.palette(window.MCTheme.normalize({ ...theme, v: 7 }), window.MCTheme.resolvedMode());
  const style = Object.fromEntries(Object.entries(p).map(([k, v]) => [`--${k}`, v]));
  const star = (on) => h('span', { class: `swatch__star${on ? ' is-on' : ''}` },
    (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', STAR); s.append(path); return s; })());
  const card = h('span', { class: 'swatch__card', 'aria-hidden': 'true' },
    h('span', { class: 'swatch__logo' }, logo(16)),
    h('span', { class: 'swatch__stars' }, star(true), star(true), star(true), star(false)),
    h('span', { class: 'swatch__btn' }, 'Noter'));
  Object.entries(style).forEach(([k, v]) => card.style.setProperty(k, v));
  return card;
}

/**
 * Bloc « Statistiques » (V7) : le bilan « Ton année ciné » est une option à activer (désactivé par
 * défaut, demandé par Paulin). Il est gardé dans prefs.year_recap (table user_settings, sans migration).
 */
function statsSection() {
  const input = h('input', { type: 'checkbox', class: 'switch__input', id: 'pref-year-recap', checked: state.prefs?.year_recap === true || null });
  input.addEventListener('change', async () => {
    input.disabled = true;
    try { await savePrefs({ year_recap: input.checked }); toast(input.checked ? 'Bilan de l’année activé' : 'Bilan de l’année désactivé'); } catch (error) { input.checked = !input.checked; toast(error.message, 'error'); }
    input.disabled = false;
  });
  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Statistiques'),
    h('div', { class: 'switches' }, h('label', { class: 'switch privacy__row', for: 'pref-year-recap' },
      h('span', { class: 'privacy__text' }, h('strong', {}, 'Ton année ciné'),
        h('span', { class: 'muted' }, 'Un bilan complet de ton année (films vus, genre préféré, heures passées…), proposé en fin d’année.')),
      input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }))));
}

export function renderSettings(root, { section = null } = {}) {
  const T = window.MCTheme;
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Thème de couleurs' });
  const custom = h('input', { type: 'color', class: 'color-input', 'aria-label': 'Choisir une couleur personnalisée' });
  const hex = h('input', { class: 'input input--hex', type: 'text', inputmode: 'text', maxlength: 7, placeholder: '#9ABAE6', 'aria-label': 'Code hexadécimal (facultatif)', autocapitalize: 'off', spellcheck: 'false' });
  const customCard = h('label', { class: 'swatch swatch--custom' });
  const modes = [['dark', 'Sombre'], ['light', 'Clair'], ['auto', 'Automatique']].map(([value, label]) =>
    h('button', { class: 'segmented__btn', type: 'button', dataset: { mode: value }, onClick: () => { chooseTheme({ mode: value }); paint(); } }, label));

  // Carte « Personnalisée » construite UNE seule fois : le sélecteur de couleur
  // ne doit jamais être retiré de la page pendant qu'on fait glisser la roue
  // (sinon le sélecteur natif se referme ou saute, surtout sur iPhone).
  const customPreview = preview({ preset: 'custom', accent: T.get().accent });
  const customCheck = h('span', { class: 'swatch__check' }, icon('check', 14));
  customCard.append(customPreview, h('span', { class: 'swatch__name' }, 'Personnalisée'), customCheck, custom);

  /** Met à jour la carte personnalisée sans la reconstruire. */
  function syncCustom() {
    const theme = T.get();
    const p = T.palette(T.normalize({ preset: 'custom', accent: theme.accent, v: 7 }), T.resolvedMode());
    Object.entries(p).forEach(([k, v]) => customPreview.style.setProperty(`--${k}`, v));
    customCheck.hidden = theme.preset !== 'custom';
    if (document.activeElement !== custom && custom.value !== theme.accent.toLowerCase()) custom.value = theme.accent.toLowerCase();
    if (document.activeElement !== hex) hex.value = theme.accent.toUpperCase();
    custom.setAttribute('aria-label', theme.preset === 'custom' ? 'Couleur personnalisée (choisie) : changer la couleur' : 'Choisir une couleur personnalisée');
  }

  /** Coches des thèmes prédéfinis (sans recalculer leurs aperçus). */
  function syncChecks() {
    const theme = T.get();
    for (const node of swatches.querySelectorAll('.swatch[data-preset]')) {
      const on = node.dataset.preset === theme.preset;
      node.setAttribute('aria-checked', String(on));
      node.querySelector('.swatch__check').hidden = !on;
    }
    modes.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.mode === theme.mode)));
  }

  /** Aperçus des thèmes prédéfinis : recalculés seulement quand le mode change. */
  function paint() {
    swatches.replaceChildren(...T.PRESETS.map((preset) => h('button', {
      class: 'swatch', type: 'button', role: 'radio', 'aria-label': preset.name, dataset: { preset: preset.id },
      onClick: () => { chooseTheme({ preset: preset.id }); syncChecks(); syncCustom(); },
    }, preview({ preset: preset.id }), h('span', { class: 'swatch__name' }, preset.name), h('span', { class: 'swatch__check' }, icon('check', 14)))));
    syncChecks();
    syncCustom();
  }

  // Couleur personnalisée : appliquée au plus une fois par image affichée
  // (la roue envoie des dizaines d'événements par seconde).
  let wanted = null;
  let frame = 0;
  let calm = 0;
  function liveColor(value) {
    wanted = value;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      document.documentElement.classList.add('is-live-color'); // pas de fondu pendant le glissement
      chooseTheme({ preset: 'custom', accent: wanted });
      syncChecks();
      syncCustom();
      clearTimeout(calm);
      calm = setTimeout(() => document.documentElement.classList.remove('is-live-color'), 300);
    });
  }
  custom.addEventListener('input', () => liveColor(custom.value));
  custom.addEventListener('change', () => liveColor(custom.value));
  hex.addEventListener('input', () => {
    const value = hex.value.trim().replace(/^([0-9a-f])/i, '#$1');
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) liveColor(value);
  });

  const reset = h('button', { class: 'btn btn--small', type: 'button', onClick: () => { chooseTheme({ ...T.DEFAULT, mode: T.get().mode }); syncChecks(); syncCustom(); toast('Noir et blanc rétabli'); } }, icon('refresh', 16), 'Revenir au Noir et blanc');

  // ---- blocs de la page (une ancre par bloc : #/reglages?section=notifications, #/compte → « compte »)
  const block = (id, ...nodes) => h('div', { class: 'settings__block', id: `reglages-${id}` }, ...nodes);
  const blocks = [
    ['espace', 'Mon espace', block('espace', h('section', { class: 'panel panel--list' },
      h('h2', { class: 'panel__title' }, 'Mon espace'),
      h('div', { class: 'rowlinks' }, spaceLinks())))],
    ['apparence', 'Apparence', block('apparence', h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Apparence'),
      h('h3', { class: 'field__label settings__label' }, 'Mode'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Mode d’affichage' }, modes),
      h('p', { class: 'muted settings__hint' }, 'Automatique : suit le réglage clair / sombre de ton téléphone ou de ton ordinateur.'),
      h('h3', { class: 'field__label settings__label' }, 'Thème'),
      h('p', { class: 'muted settings__hint' }, 'Fais défiler pour voir les autres thèmes. Ton choix est gardé sur tous tes appareils.'),
      h('div', { class: 'swatches-band' }, swatches, customCard),
      h('div', { class: 'settings__custom' }, h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Couleur personnalisée (code, facultatif)'), hex)),
      h('div', { class: 'settings__actions' }, reset)),
    ...(state.v3 ? [] : [h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'Thème gardé sur cet appareil seulement.')),
      h('p', {}, 'Pour le retrouver sur tous tes appareils, colle le fichier supabase/migration_v3.sql dans Supabase (voir le README).'))]))],
    ['notifications', 'Notifications', block('notifications', notifySettingsSection())], // V5 : par type, heures calmes, résumé ; repli V4 sans migration
    ['objectif', 'Objectif', block('objectif', goalSection())], // « Objectif de l'année » (V4)
    ['statistiques', 'Statistiques', block('statistiques', statsSection())], // V7 : bilan de l'année (à activer)
    ['actualisation', 'Actualisation', block('actualisation', autoRefreshSection())], // V5
    ...[subscriptionsSection()].filter(Boolean).map((node) => ['abonnements', 'Abonnements', block('abonnements', node)]), // V6 : seulement avec une clé TMDB
    ['compte', 'Compte', block('compte', ...accountPanels())],
    ['donnees', 'Mes données', block('donnees', dataSection())], // exports, réimport, sauvegardes, suppression du compte (js/views/data.js)
    ['apropos', 'À propos', block('apropos', aboutSection())], // V6 : mentions TMDB / JustWatch
  ];

  // sommaire : une rangée de raccourcis qu'on fait défiler (téléphone), pour ne pas parcourir toute la page
  const index = h('nav', { class: 'settings__index', 'aria-label': 'Sections des réglages' },
    blocks.map(([id, label]) => h('a', { class: 'chipbtn', href: `#/reglages?section=${id}`, onClick: (event) => {
      event.preventDefault();
      document.getElementById(`reglages-${id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    } }, label)));

  root.replaceChildren(h('div', { class: 'settings' }, index, blocks.map(([, , node]) => node)));
  // arrivée par #/compte ou #/reglages?section=… : on va directement au bon bloc
  if (section) requestAnimationFrame(() => document.getElementById(`reglages-${section}`)?.scrollIntoView({ block: 'start' }));
  paint();
  return () => {};
}
