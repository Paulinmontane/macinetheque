// ============================================================================
//  Page « Réglages » : apparence (thèmes de couleurs, couleur personnalisée,
//  mode sombre / clair / automatique). Tout change en direct, sans recharger.
//  Le thème est gardé dans ce navigateur et, si la migration V3 est en place,
//  dans Supabase pour le retrouver sur tous les appareils.
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { state, saveSettings } from '../store.js';
import { pageHeader } from '../ui/cards.js';
import { logo } from '../ui/logo.js';
import { privacyPanel } from './friends.js';
import { goalSection, autoRefreshSection } from './extras-settings.js';
import { notifySettingsSection } from './notify-settings.js';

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
  const p = window.MCTheme.palette(window.MCTheme.normalize(theme), window.MCTheme.resolvedMode());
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

export function renderSettings(root) {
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
    const p = T.palette(T.normalize({ preset: 'custom', accent: theme.accent }), T.resolvedMode());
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

  const reset = h('button', { class: 'btn', type: 'button', onClick: () => { chooseTheme(T.DEFAULT); syncChecks(); syncCustom(); toast('Thème Bleu givré rétabli'); } }, icon('refresh', 16), 'Réinitialiser');

  root.replaceChildren(
    pageHeader('Réglages'),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Apparence'),
      h('p', { class: 'panel__sub' }, 'Touche un thème : le site change tout de suite. Ton choix est gardé sur tous tes appareils.'),
      h('h3', { class: 'field__label settings__label' }, 'Thème'),
      swatches,
      h('h3', { class: 'field__label settings__label' }, 'Couleur personnalisée'),
      h('div', { class: 'settings__custom' }, customCard, h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Code (facultatif)'), hex)),
      h('h3', { class: 'field__label settings__label' }, 'Mode'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Mode d’affichage' }, modes),
      h('p', { class: 'muted settings__hint' }, 'Automatique : suit le réglage clair / sombre de ton téléphone ou de ton ordinateur.'),
      h('div', { class: 'settings__actions' }, reset)),
    ...(state.v3 ? [] : [h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'Thème gardé sur cet appareil seulement.')),
      h('p', {}, 'Pour le retrouver sur tous tes appareils, colle le fichier supabase/migration_v3.sql dans Supabase (voir le README).'))]),
    privacyPanel(), // « Amis et confidentialité » (V4)
    goalSection(), // « Objectif de l'année » (V4)
    notifySettingsSection(), // « Notifications » (V5 : par type, heures calmes, résumé ; repli V4 sans migration)
    autoRefreshSection()); // « Actualisation automatique » (V5)
  paint();
  return () => {};
}

/**
 * À la connexion : le thème enregistré en ligne l'emporte (pour retrouver le
 * même sur tous les appareils). Sans thème en ligne, on garde celui de cet appareil.
 */
export function applyRemoteTheme() {
  const remote = state.settings?.theme;
  if (remote && remote.preset) {
    const current = window.MCTheme.get();
    const next = window.MCTheme.normalize(remote);
    if (JSON.stringify(current) !== JSON.stringify(next)) window.MCTheme.set(next);
  }
}
