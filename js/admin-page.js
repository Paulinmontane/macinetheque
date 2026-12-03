// Page d'administration autonome (admin.html) : même compte que le site
// (email + mot de passe), accès vérifié par la base (table « admins »).
// Fichier séparé (et non un script dans la page) : la règle de sécurité
// « Content-Security-Policy » n'autorise que les scripts du site.
import { renderAdmin } from './views/admin.js';
import { h } from './utils.js';

const root = document.getElementById('app');
if (window.top !== window.self) {
  // affichée dans la page d'un autre site (piège au clic) : on n'affiche rien
  root.replaceChildren(h('p', { class: 'muted' }, 'Ouvre l’administration directement, pas dans une autre page.'));
} else {
  renderAdmin(root, { standalone: true });
}
