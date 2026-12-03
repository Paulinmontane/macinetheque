// ============================================================================
//  Page « Compte » : email, déconnexion, changement de mot de passe,
//  export de ses données.
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { sb } from '../supabase.js';
import { state, collection } from '../store.js';
import { pageHeader } from '../ui/cards.js';
import { authMessage } from './auth.js';
import { passwordField, linkConfirmation } from '../ui/password.js';
import { dataSection } from './data.js';

export function renderAccount(root) {
  const count = collection().length;

  // ---- changement de mot de passe
  const pass = passwordField({ id: 'account-password', label: 'Nouveau mot de passe', autocomplete: 'new-password', placeholder: '6 caractères minimum' });
  const confirm = passwordField({ id: 'account-password-confirm', label: 'Confirmer le mot de passe', autocomplete: 'new-password', placeholder: 'Le même mot de passe' });
  const password = pass.input;
  const save = h('button', { class: 'btn', type: 'submit' }, 'Changer le mot de passe');
  const passwordsMatch = linkConfirmation({ password, confirm: confirm.input, hint: confirm.hint, submit: save });
  const form = h('form', { class: 'form form--narrow' }, pass.field, confirm.field, h('div', {}, save));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!passwordsMatch()) return;
    save.disabled = true;
    const { error } = await sb.auth.updateUser({ password: password.value });
    if (error) { passwordsMatch(); toast(authMessage(error), 'error'); return; }
    password.value = '';
    confirm.input.value = '';
    passwordsMatch();
    toast('Mot de passe modifié');
  });

  const logout = h('button', { class: 'btn btn--danger', type: 'button' }, 'Se déconnecter');
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    const { error } = await sb.auth.signOut();
    if (error) { logout.disabled = false; toast(authMessage(error), 'error'); }
    // l'écran de connexion s'affiche via onAuthStateChange (app.js)
  });

  root.replaceChildren(
    pageHeader('Compte'),
    h('div', { class: 'account__links' },
      // « mon espace » : toutes les pages qui ne sont pas dans la barre de navigation
      ...[...(state.social ? [['#/profil', 'user', 'Mon profil'], ['#/confidentialite', 'friends', 'Ce que mes amis voient'], ['#/objectifs', 'check', 'Objectifs et défis']] : []),
        ['#/listes', 'grid', 'Mes listes'], ['#/badges', 'sparkles', state.social ? 'Badges' : 'Badges et objectif'],
        ['#/importer', 'download', 'Importer Netflix / Prime / Disney+'], ['#/reglages', 'gear', 'Réglages'],
        ...(state.isAdmin ? [['admin.html', 'chart', 'Administration']] : [])]
        .map(([href, name, label]) => h('a', { class: 'btn account__settings', href }, icon(name, 18), label))),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Connecté en tant que'),
      h('p', { class: 'account__email' }, state.user?.email || ''),
      h('p', { class: 'muted' }, `${count} œuvre${count > 1 ? 's' : ''} dans ta collection · ${state.watchlist.size} à voir. Tes données sont privées : toi seul peux les voir.`),
      logout),
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Mot de passe'), form),
    dataSection()); // « Mes données » : exports, réimport, sauvegardes, suppression du compte (js/views/data.js)
}
