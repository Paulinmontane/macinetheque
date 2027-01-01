// ============================================================================
//  Compte (V7 : dans l'onglet Réglages) : email, déconnexion, changement de
//  mot de passe, liens « Mes contenus ».
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { sb } from '../supabase.js';
import { state, collection } from '../store.js';
import { leavePush } from '../push.js';
import { authMessage } from './auth.js';
import { passwordField, linkConfirmation, NEW_PASSWORD_MIN } from '../ui/password.js';

/**
 * Partie « Compte » de l'onglet Réglages (V7) : adresse, déconnexion,
 * changement de mot de passe. Renvoie un tableau de blocs (jamais de null).
 */
export function accountPanels() {
  const count = collection().length;

  // ---- changement de mot de passe : l'ancien est redemandé (Supabase le vérifie),
  // pour qu'une personne qui trouve le téléphone déverrouillé ne puisse pas le changer
  const current = passwordField({ id: 'account-current-password', label: 'Mot de passe actuel', autocomplete: 'current-password', placeholder: 'Ton mot de passe actuel' });
  const pass = passwordField({ id: 'account-password', label: 'Nouveau mot de passe', autocomplete: 'new-password', placeholder: `${NEW_PASSWORD_MIN} caractères minimum` });
  const confirm = passwordField({ id: 'account-password-confirm', label: 'Confirmer le mot de passe', autocomplete: 'new-password', placeholder: 'Le même mot de passe' });
  const password = pass.input;
  const save = h('button', { class: 'btn', type: 'submit' }, 'Changer le mot de passe');
  const passwordsMatch = linkConfirmation({ password, confirm: confirm.input, hint: confirm.hint, submit: save });
  const form = h('form', { class: 'form form--narrow' }, current.field, pass.field, confirm.field, h('div', {}, save));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!passwordsMatch()) return;
    save.disabled = true;
    const { error } = await sb.auth.updateUser({ password: password.value, current_password: current.input.value });
    if (error) { passwordsMatch(); toast(authMessage(error), 'error'); if (/current/i.test(error.code || error.message)) current.input.select(); return; }
    current.input.value = '';
    password.value = '';
    confirm.input.value = '';
    passwordsMatch();
    toast('Mot de passe modifié');
  });

  const logout = h('button', { class: 'btn btn--danger', type: 'button' }, 'Se déconnecter');
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    const endPush = await leavePush(); // plus de notifications de ce compte sur cet appareil (3 s au plus)
    const { error } = await sb.auth.signOut({ scope: 'local' });
    if (error) { logout.disabled = false; toast(authMessage(error), 'error'); } else endPush();
    // l'écran de connexion s'affiche via onAuthStateChange (app.js)
  });

  return [
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Compte'),
      h('p', { class: 'field__label' }, 'Connecté en tant que'),
      h('p', { class: 'account__email' }, state.user?.email || ''),
      h('p', { class: 'muted' }, `${count} œuvre${count > 1 ? 's' : ''} dans ta collection · ${state.watchlist.size} à voir. Tes données sont privées : toi seul peux les voir.`),
      logout),
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Mot de passe'), form),
  ];
}

/** « Mes contenus » : les pages qui ne sont pas dans la barre de navigation (lignes cliquables). */
export function spaceLinks() {
  return [...(state.social ? [['#/objectifs', 'target', 'Objectifs et défis']] : []),
    ['#/listes', 'list', 'Mes listes'], ['#/classement', 'sliders', 'Affiner mon classement'], ['#/badges', 'medal', state.social ? 'Badges' : 'Badges et objectif'],
    ['#/importer', 'download', 'Importer Netflix / Prime / Disney+'],
    ...(state.isAdmin ? [['admin.html', 'chart', 'Administration']] : [])]
    .map(([href, name, label]) => h('a', { class: 'rowlink', href }, h('span', { class: 'rowlink__icon' }, icon(name, 18)), h('span', { class: 'rowlink__label' }, label), icon('chevron', 16)));
}
