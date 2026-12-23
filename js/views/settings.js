// ============================================================================
//  Onglet « Réglages » de « Moi » (V7) : TOUS les paramètres de l'appli, rangés
//  comme les Réglages de l'iPhone : une courte liste de catégories (Mon espace,
//  Apparence, Notifications, Plateformes, Objectif, Statistiques, Actualisation,
//  Compte, Mes données, À propos) ; chacune ouvre sa page, avec un lien retour.
//  Ce que les amis voient de moi est dans l'autre onglet, « Profil ».
//
//  Apparence ouvre l'écran « Personnaliser » (V8, js/views/appearance.js).
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { state, savePrefs } from '../store.js';
import { goalSection, autoRefreshSection } from './extras-settings.js';
import { accountPanels, spaceLinks } from './account.js';
import { dataSection } from './data.js';
import { notifySettingsSection } from './notify-settings.js';
import { subscriptionsSection, aboutSection } from './watch-settings.js';
import { backLink } from '../ui/cards.js';
import * as tmdb from '../api/tmdb.js';
import { appSection } from './install.js';
import { renderAppearance } from './appearance.js';
import { isStandalone } from '../ui/motion.js';

/**
 * Bloc « Statistiques » (V7) : le bilan « Ton année ciné » est une option à activer (désactivé par
 * défaut, demandé par Paulin). Il est gardé dans prefs.year_recap (table user_settings, sans migration).
 */
function statsSection() {
  const row = ({ id, pref, on, title, text, said }) => {
    const input = h('input', { type: 'checkbox', class: 'switch__input', id, checked: on || null });
    input.addEventListener('change', async () => {
      input.disabled = true;
      try { await savePrefs({ [pref]: input.checked }); toast(said[input.checked ? 0 : 1]); } catch (error) { input.checked = !input.checked; toast(error.message, 'error'); }
      input.disabled = false;
    });
    return h('label', { class: 'switch privacy__row', for: id },
      h('span', { class: 'privacy__text' }, h('strong', {}, title), h('span', { class: 'muted' }, text)),
      input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
  };
  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Statistiques'),
    h('div', { class: 'switches' },
      row({ id: 'pref-year-recap', pref: 'year_recap', on: state.prefs?.year_recap === true, title: 'Ton année ciné',
        text: 'Un bilan complet de ton année (films vus, genre préféré, heures passées…), proposé en fin d’année.', said: ['Bilan de l’année activé', 'Bilan de l’année désactivé'] }),
      // V8 : la page « Tu te souviens ? » des récaps (allumée au départ)
      row({ id: 'pref-recap-memories', pref: 'recap_memories', on: state.prefs?.recap_memories !== false, title: 'Tu te souviens ?',
        text: 'Une page de plus dans tes récaps : une œuvre que tu avais aimée à la même période, il y a un an ou plus.', said: ['Souvenirs activés dans les récaps', 'Souvenirs retirés des récaps'] })));
}

export function renderSettings(root, { section = null } = {}) {
  const T = window.MCTheme;
  // ---- V7 (retour de Paulin) : rangé comme les Réglages de l'iPhone. La page « Réglages » n'est qu'une
  // liste courte de catégories ; chacune ouvre SA page (#/reglages/<id>) avec un lien retour en haut.
  // Les anciennes adresses marchent toujours : #/compte → Compte, #/reglages?section=<id> → cette catégorie.
  // Chaque bloc n'est construit que quand on l'ouvre (pas de chargement inutile, ex. la liste des plateformes TMDB).
  const themeValue = () => {
    const theme = T.get();
    const name = theme.preset === 'custom' ? 'Ma couleur' : (T.PRESETS.find((p) => p.id === theme.preset)?.name || '');
    return [name, { dark: 'sombre', light: 'clair', auto: 'auto' }[theme.mode]].filter(Boolean).join(' · ');
  };
  const providers = (state.prefs?.providers || []).length;

  // [id, nom, icône, contenu (construit à l'ouverture), petite valeur affichée à droite (facultative)]
  const groups = [
    [
      ['apparence', 'Apparence', 'palette', null, themeValue], // V8 : écran « Personnaliser » (js/views/appearance.js)
      ['notifications', 'Notifications', 'bell', () => [notifySettingsSection()]], // V5 : par type, heures calmes, résumé
      ['appli', 'Appli et animations', 'download', () => appSection(), () => (isStandalone() ? 'Installée' : '')], // V7 : écran d'accueil, animations
      ...(tmdb.isEnabled() ? [['abonnements', 'Mes plateformes', 'tv', () => [subscriptionsSection()],
        () => (providers ? `${providers} choisie${providers > 1 ? 's' : ''}` : '')]] : []), // V6 : seulement avec une clé TMDB
    ],
    [
      ['objectif', 'Objectif de l’année', 'target', () => [goalSection()]], // V4
      ['statistiques', 'Statistiques', 'chart', () => [statsSection()]], // V7 : bilan de l'année (à activer)
      ['actualisation', 'Actualisation', 'refresh', () => [autoRefreshSection()]], // V5
    ],
    [
      ['compte', 'Compte', 'user', () => accountPanels(), () => state.user?.email || ''],
      ['donnees', 'Mes données', 'data', () => [dataSection()]], // exports, réimport, sauvegardes, suppression du compte
      ['apropos', 'À propos', 'info', () => [aboutSection()]], // V6 : mentions TMDB / JustWatch
    ],
  ];
  const all = groups.flat();
  const current = all.find(([id]) => id === section);

  if (section === 'apparence') {
    const leaveAppearance = renderAppearance(root); // son propre en-tête : Annuler · Personnaliser · OK
    window.scrollTo(0, 0);
    return leaveAppearance;
  }

  if (current) {
    // ---- page d'une catégorie : retour + son contenu
    const [id, , , build] = current;
    root.replaceChildren(h('div', { class: 'settings settings--page' },
      backLink('#/reglages', 'Réglages'),
      h('div', { class: 'settings__block', id: `reglages-${id}` }, ...build().filter(Boolean))));
    window.scrollTo(0, 0);
    return () => {};
  }

  // ---- liste des catégories (un « groupe » = un bloc arrondi, comme sur l'iPhone)
  const row = ([id, label, iconName, , value]) => {
    const text = value ? value() : '';
    return h('a', { class: 'rowlink', href: `#/reglages/${id}`, dataset: { section: id } },
      h('span', { class: 'rowlink__icon' }, icon(iconName, 18)),
      h('span', { class: 'rowlink__label' }, label),
      ...(text ? [h('span', { class: 'rowlink__value' }, text)] : []),
      icon('chevron', 16));
  };
  root.replaceChildren(h('div', { class: 'settings settings--home' },
    h('h1', { class: 'page-title settings__title' }, 'Réglages'),
    h('p', { class: 'settings__group-label' }, 'Mon espace'),
    h('section', { class: 'panel panel--list', id: 'reglages-espace' }, h('div', { class: 'rowlinks' }, spaceLinks())),
    ...groups.map((list, i) => [
      h('p', { class: 'settings__group-label' }, ['Préférences', 'Habitudes', 'Compte et données'][i]),
      h('section', { class: 'panel panel--list' }, h('div', { class: 'rowlinks' }, list.map(row)))])));
  return () => {};
}
