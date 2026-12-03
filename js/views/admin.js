// ============================================================================
//  Espace administration de MaCinéthèque (page admin.html, et #/admin du site).
//
//  Connexion avec le compte habituel du site (même email, même mot de passe).
//  Tout est vérifié par la base : les fonctions admin_* ne renvoient rien et
//  ne font rien pour un compte qui n'est pas administrateur, même appelées
//  directement. Le propriétaire (administrateur « permanent ») est le seul à
//  pouvoir donner ou retirer l'accès admin aux autres.
//
//  Onglets : Tableau de bord · Utilisateurs · Pubs · Santé · Erreurs · Journal.
//  Pubs (V5) : interrupteur global, groupe « Amis proches », « Sans pub » par
//  compte — tout passe par des fonctions de la base réservées aux admins.
//  Bannir (V5) : double confirmation, motif facultatif ; la personne est
//  déconnectée et la base lui refuse tout (supabase/migration_v5_admin.sql).
//  Les chiffres restent volontairement peu précis (visites par jour, nombre
//  de notes) : jamais le détail de ce que chacun regarde ou note.
// ============================================================================
import { h, icon, formatNumber, formatDate, toast } from '../utils.js';
import { sb } from '../supabase.js';
import { barChart } from '../ui/charts.js';

const CHECK_NAMES = {
  site: 'Site en ligne', database: 'Base de données', tvmaze: 'TVMaze (séries)', itunes: 'iTunes (films)',
  wikidata: 'Wikidata (films)', mymemory: 'MyMemory (traduction)', search: 'Recherche test', translation: 'Traduction test',
  db_size: 'Taille de la base', errors: 'Erreurs récentes',
};
const STATUS = { ok: ['OK', 'ok'], warning: ['Attention', 'warn'], error: ['Erreur', 'error'] };
const ACTIONS = {
  donner_admin: 'a donné l’accès admin à', retirer_admin: 'a retiré l’accès admin de', bannir: 'a banni',
  debannir: 'a débanni', deconnecter: 'a déconnecté partout', supprimer: 'a supprimé le compte de',
  sans_pub: 'a mis « sans pub »', avec_pub: 'a remis les pubs à', ami_proche: 'a ajouté aux amis proches', pas_ami_proche: 'a retiré des amis proches',
  pubs_on: 'a activé les pubs sur', pubs_off: 'a coupé les pubs sur', amis_proches_sans_pub: 'a mis les amis proches sans pub sur', amis_proches_avec_pub: 'a remis les pubs aux amis proches sur',
};
const REFUS = {
  pas_admin: 'Ce compte n’est pas administrateur.', soi_meme: 'Pas sur ton propre compte.', compte: 'Compte introuvable.',
  permanent: 'Cet administrateur est permanent : personne ne peut le modifier.',
  reserve_proprietaire: 'Réservé au propriétaire du site : donner ou retirer l’accès admin, et agir sur un autre admin.', action: 'Action inconnue.',
};
const TABS = [['bord', 'Tableau de bord'], ['users', 'Utilisateurs'], ['pubs', 'Pubs'], ['sante', 'Santé'], ['erreurs', 'Erreurs'], ['journal', 'Journal']];
const today = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const daysAgo = (iso) => (iso ? Math.round((Date.parse(today()) - Date.parse(iso)) / 86400000) : null);
const since = (iso) => { const d = daysAgo(iso); return d == null ? 'jamais' : d === 0 ? 'aujourd’hui' : d === 1 ? 'hier' : `il y a ${d} j`; };

/**
 * Dessine l'administration dans `root`. Renvoie une fonction de nettoyage.
 *   onLeave : bouton « Retour au site » (page autonome)
 */
export function renderAdmin(root, { standalone = false } = {}) {
  const view = { tab: 'bord', filter: 'tous', search: '', sort: 'derniere_visite', desc: true, open: null };
  let data = null;
  let me = { admin: false, permanent: false };
  let timer = 0;
  const status = h('span', { class: 'admin__live' });
  const body = h('div', { class: 'admin' });
  const tabs = h('nav', { class: 'segmented admin__tabs', role: 'tablist', 'aria-label': 'Sections de l’administration' });

  // ------------------------------------------------------------------ connexion
  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return loginScreen();
    const { data: st, error } = await sb.rpc('my_admin_status');
    if (error) return message('La base n’est pas prête : colle d’abord supabase/migration_v4.sql dans Supabase (README, version 4).', true);
    me = st || me;
    if (!me.admin) return message(`${session.user.email} n’est pas administrateur. Seul le propriétaire du site (ou quelqu’un qu’il a nommé) peut ouvrir cette page.`, true);
    shell();
    await refresh();
    timer = setInterval(() => { if (!view.open && document.visibilityState === 'visible') refresh(); }, 60000);
  }

  function loginScreen(error = '') {
    const email = h('input', { class: 'input', type: 'email', id: 'admin-email', autocomplete: 'email', required: true, placeholder: 'prenom@exemple.fr' });
    const password = h('input', { class: 'input', type: 'password', id: 'admin-password', autocomplete: 'current-password', required: true, placeholder: 'Ton mot de passe' });
    const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, 'Entrer');
    const form = h('form', { class: 'form' },
      ...(error ? [h('p', { class: 'form__message form__message--error', role: 'alert' }, error)] : []),
      h('label', { class: 'field', for: 'admin-email' }, h('span', { class: 'field__label' }, 'Email'), email),
      h('label', { class: 'field', for: 'admin-password' }, h('span', { class: 'field__label' }, 'Mot de passe'), password),
      submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      const { error: e } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      submit.disabled = false;
      if (e) return loginScreen(/invalid/i.test(e.message) ? 'Email ou mot de passe incorrect.' : e.message);
      start();
    });
    root.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth__card' },
      h('h1', { class: 'auth__title' }, 'Administration'),
      h('p', { class: 'auth__sub' }, 'Connecte-toi avec ton compte MaCinéthèque habituel.'), form,
      ...(standalone ? [h('div', { class: 'auth__links' }, h('a', { class: 'link', href: './' }, 'Retour au site'))] : []))));
    email.focus();
  }

  function message(text, withLogout = false) {
    root.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth__card' },
      h('h1', { class: 'auth__title' }, 'Administration'), h('p', { class: 'auth__sub' }, text),
      h('div', { class: 'auth__links' },
        ...(standalone ? [h('a', { class: 'link', href: './' }, 'Retour au site')] : []),
        ...(withLogout ? [h('button', { class: 'link', type: 'button', onClick: async () => { await sb.auth.signOut(); loginScreen(); } }, 'Changer de compte')] : [])))));
  }

  function shell() {
    const head = h('header', { class: 'admin__head' },
      h('div', {}, h('h1', { class: 'page-title' }, 'Administration'), h('p', { class: 'page-sub' }, me.permanent ? 'Propriétaire du site' : 'Administrateur')),
      h('div', { class: 'admin__head-actions' }, status,
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => refresh(true) }, icon('refresh', 15), 'Rafraîchir'),
        ...(standalone ? [h('a', { class: 'btn btn--small', href: './' }, icon('back', 15), 'Le site'),
          h('button', { class: 'btn btn--small', type: 'button', onClick: async () => { await sb.auth.signOut(); loginScreen(); } }, 'Se déconnecter')] : [])));
    root.replaceChildren(...(standalone ? [h('div', { class: 'admin__page' }, head, tabs, body)] : [head, tabs, body]));
  }

  // ------------------------------------------------------------------ données
  async function refresh(manual = false) {
    const [overview, daily, users, health, history, errors, log, site] = await Promise.all([
      sb.rpc('admin_overview_data').maybeSingle(),
      sb.rpc('admin_daily_data'),
      sb.rpc('admin_users'),
      sb.rpc('admin_health_data'),
      sb.from('health_checks').select('at, check_name, status').order('at', { ascending: false }).limit(300),
      sb.rpc('admin_errors_data'),
      sb.from('admin_log').select('*').order('at', { ascending: false }).limit(200),
      sb.from('site_settings').select('*').maybeSingle(), // V5 : absent tant que la migration n'est pas collée
    ]);
    const failed = [overview, daily, users, health, history, errors, log].find((r) => r.error);
    if (failed) { body.replaceChildren(h('p', { class: 'form__error' }, `Lecture impossible : ${failed.error.message}`)); return; }
    data = { o: overview.data || {}, daily: daily.data || [], users: users.data || [], health: health.data || [], history: history.data || [], errors: errors.data || [], log: log.data || [], site: site.error ? null : site.data, at: new Date() };
    status.textContent = `À jour à ${data.at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
    if (manual) toast('Données à jour');
    draw();
  }

  async function act(action, user, confirmText = null, note = null) {
    if (confirmText && !confirm(confirmText)) return;
    if (action === 'supprimer') {
      const typed = prompt(`Supprimer définitivement le compte ${user.email} et toutes ses données ?\nTape SUPPRIMER pour confirmer.`);
      if (typed !== 'SUPPRIMER') return;
    }
    const { data: result, error } = await sb.rpc('admin_action', { action, target: user.id, ...(note ? { note } : {}) });
    if (error || result !== 'ok') { toast(REFUS[result] || error?.message || 'Action refusée.', 'error'); return; }
    toast('C’est fait');
    if (action === 'supprimer') view.open = null;
    await refresh();
  }

  // ------------------------------------------------------------------ dessin
  function draw() {
    const counts = { users: data.users.length, erreurs: data.errors.length, journal: data.log.length };
    tabs.replaceChildren(...TABS.map(([id, label]) => h('button', {
      class: 'segmented__btn', type: 'button', role: 'tab', 'aria-selected': String(view.tab === id), 'aria-pressed': String(view.tab === id),
      onClick: () => { view.tab = id; view.open = null; draw(); },
    }, label, ...(counts[id] ? [h('span', { class: 'admin__count' }, ` ${counts[id]}`)] : []))));
    const pages = { bord: dashboard, users: usersPage, pubs: adsPage, sante: healthPage, erreurs: errorsPage, journal: journalPage };
    body.replaceChildren(...pages[view.tab]());
  }

  const tile = (label, value, hint = '') => h('div', { class: 'tile' }, h('span', { class: 'tile__value' }, formatNumber(Number(value) || 0)), h('span', { class: 'tile__label' }, label), ...(hint ? [h('span', { class: 'tile__sub' }, hint)] : []));

  function dashboard() {
    const o = data.o;
    const byDay = new Map(data.daily.map((d) => [d.jour, d]));
    const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10));
    const bad = data.health.filter((c) => c.statut !== 'ok');
    const recent = [...data.users].filter((u) => u.derniere_visite).sort((a, b) => b.derniere_visite.localeCompare(a.derniere_visite)).slice(0, 8);
    const newcomers = [...data.users].sort((a, b) => b.inscrit_le.localeCompare(a.inscrit_le)).slice(0, 5);
    return [
      ...(bad.length ? [h('div', { class: 'banner admin__alert' }, icon('clock', 16), `${bad.length} service${bad.length > 1 ? 's' : ''} à surveiller : ${bad.map((c) => CHECK_NAMES[c.test] || c.test).join(', ')}`,
        h('button', { class: 'link', type: 'button', onClick: () => { view.tab = 'sante'; draw(); } }, 'Voir'))] : []),
      h('section', { class: 'tiles admin__tiles' },
        tile('Utilisateurs', o.utilisateurs, `+${o.inscriptions_7_jours || 0} cette semaine`), tile('Actifs aujourd’hui', o.actifs_aujourdhui),
        tile('Actifs sur 7 jours', o.actifs_7_jours), tile('Actifs sur 30 jours', o.actifs_30_jours),
        tile('Notes (30 j)', o.notes_30_jours), tile('Notes au total', o.notes_total),
        tile('Imports (30 j)', o.imports_30_jours), tile('Erreurs (24 h)', o.erreurs_24h)),
      h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Visites par jour'),
        barChart({ data: days.map((d) => ({ label: String(Number(d.slice(8))), name: formatDate(d), value: byDay.get(d)?.visites || 0 })), caption: 'Visites par jour (30 derniers jours)', unit: (n) => `${formatNumber(n)} visite${n > 1 ? 's' : ''}` }),
        h('p', { class: 'panel__sub' }, `Connexions sur 30 jours : ${formatNumber(data.daily.filter((d) => daysAgo(d.jour) < 30).reduce((t, d) => t + d.connexions, 0))}`)),
      h('div', { class: 'admin__two' },
        h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Derniers venus'),
          recent.length ? h('ul', { class: 'admin__people' }, recent.map((u) => personRow(u, since(u.derniere_visite)))) : h('p', { class: 'muted' }, 'Personne pour l’instant.')),
        h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Nouveaux inscrits'),
          h('ul', { class: 'admin__people' }, newcomers.map((u) => personRow(u, `inscrit ${since(u.inscrit_le)}`))))),
    ];
  }

  function personRow(u, detail) {
    return h('li', {}, h('button', { class: 'admin__person', type: 'button', onClick: () => { view.tab = 'users'; view.open = u.id; draw(); } },
      h('span', { class: 'admin__avatar', 'aria-hidden': 'true' }, (u.pseudo || u.email)[0].toUpperCase()),
      h('span', {}, h('strong', {}, u.pseudo || u.email.split('@')[0]), ...badges(u)),
      h('span', { class: 'muted' }, detail)));
  }
  const badges = (u) => [
    ...(u.permanent ? [h('span', { class: 'badge admin__badge--owner' }, 'propriétaire')] : u.admin ? [h('span', { class: 'badge' }, 'admin')] : []),
    ...(u.banni ? [h('span', { class: 'badge admin__badge--ban' }, 'banni')] : []),
    ...(data.site && !hasAds(u) && !u.admin ? [h('span', { class: 'badge' }, u.sans_pub ? 'sans pub' : 'ami proche')] : []),
  ];
  /** Ce compte voit-il des pubs ? (même règle que la fonction my_ads de la base) */
  const hasAds = (u) => !!data.site?.ads_enabled && !u.admin && !u.sans_pub && !(u.ami_proche && data.site?.close_friends_free);

  function usersPage() {
    if (view.open) {
      const u = data.users.find((x) => x.id === view.open);
      if (u) return [userSheet(u)];
      view.open = null;
    }
    const search = h('input', { class: 'input input--search', type: 'search', placeholder: 'Chercher un pseudo ou un email', value: view.search, 'aria-label': 'Chercher un utilisateur' });
    search.addEventListener('input', () => { view.search = search.value; paintTable(); });
    const filters = [['tous', 'Tous'], ['actifs', 'Actifs (7 j)'], ['inactifs', 'Inactifs (30 j)'], ['admins', 'Admins'], ['bannis', 'Bannis'],
      ...(data.site ? [['avec_pub', 'Avec pub'], ['sans_pub', 'Sans pub']] : [])];
    const chips = h('div', { class: 'segmented segmented--small' }, filters.map(([id, label]) => h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(view.filter === id), onClick: () => { view.filter = id; draw(); } }, label)));
    const wrap = h('div', { class: 'admin__table-wrap' });
    const cols = [['pseudo', 'Pseudo / email'], ['inscrit_le', 'Inscrit'], ['derniere_visite', 'Dernière visite'], ['visites_30_jours', 'Visites 30 j'], ['oeuvres', 'Œuvres'], ['notes', 'Notes']];
    function paintTable() {
      const q = view.search.trim().toLowerCase();
      const keep = { tous: () => true, actifs: (u) => daysAgo(u.derniere_visite) != null && daysAgo(u.derniere_visite) < 7, inactifs: (u) => daysAgo(u.derniere_visite) == null || daysAgo(u.derniere_visite) >= 30, admins: (u) => u.admin, bannis: (u) => u.banni, avec_pub: hasAds, sans_pub: (u) => !hasAds(u) }[view.filter] || (() => true);
      const rows = data.users.filter(keep).filter((u) => !q || `${u.pseudo || ''} ${u.email}`.toLowerCase().includes(q))
        .sort((a, b) => { const x = a[view.sort] ?? ''; const y = b[view.sort] ?? ''; const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y)); return view.desc ? -c : c; });
      wrap.replaceChildren(h('table', { class: 'admin__table' },
        h('thead', {}, h('tr', {}, cols.map(([key, label]) => h('th', { scope: 'col' }, h('button', { class: 'admin__sort', type: 'button', onClick: () => { view.desc = view.sort === key ? !view.desc : true; view.sort = key; paintTable(); } }, label, view.sort === key ? (view.desc ? ' ↓' : ' ↑') : ''))))),
        h('tbody', {}, rows.map((u) => h('tr', { class: 'admin__row', tabindex: 0, onClick: () => { view.open = u.id; draw(); }, onKeydown: (e) => { if (e.key === 'Enter') { view.open = u.id; draw(); } } },
          h('td', {}, h('strong', {}, u.pseudo || u.email.split('@')[0]), ...badges(u), h('br'), h('small', { class: 'muted' }, u.email)),
          h('td', {}, formatDate(u.inscrit_le, { short: true })),
          h('td', {}, since(u.derniere_visite)),
          h('td', {}, formatNumber(u.visites_30_jours)), h('td', {}, formatNumber(u.oeuvres)), h('td', {}, formatNumber(u.notes)))))),
      h('p', { class: 'muted admin__foot' }, `${rows.length} compte${rows.length > 1 ? 's' : ''}`));
    }
    paintTable();
    return [h('section', { class: 'panel' }, h('div', { class: 'admin__toolbar' }, search, chips), wrap)];
  }

  function userSheet(u) {
    const actions = [];
    if (!u.permanent) {
      if (me.permanent) actions.push(u.admin
        ? h('button', { class: 'btn', type: 'button', onClick: () => act('retirer_admin', u, `Retirer l’accès admin à ${u.pseudo || u.email} ?`) }, 'Retirer l’accès admin')
        : h('button', { class: 'btn btn--primary', type: 'button', onClick: () => act('donner_admin', u, `Donner l’accès à l’administration à ${u.pseudo || u.email} ?`) }, 'Donner l’accès admin'));
      actions.push(h('button', { class: 'btn', type: 'button', onClick: () => act('deconnecter', u, `Déconnecter ${u.email} de tous ses appareils ?`) }, 'Déconnecter partout'));
      actions.push(u.banni
        ? h('button', { class: 'btn', type: 'button', onClick: () => act('debannir', u, `Débannir ${u.pseudo || u.email} ? Ce compte pourra de nouveau se connecter et réapparaîtra pour ses amis.`) }, 'Débannir')
        : h('button', { class: 'btn btn--danger', type: 'button', onClick: () => { banForm.hidden = false; banForm.querySelector('textarea').focus(); } }, 'Bannir…'));
      actions.push(h('button', { class: 'btn btn--danger', type: 'button', onClick: () => act('supprimer', u) }, 'Supprimer le compte'));
    }
    const fact = (label, value) => [h('dt', {}, label), h('dd', {}, value)];
    // Bannir : 1re confirmation = ouvrir ce formulaire, 2e = « Oui, bannir »
    const reason = h('textarea', { class: 'input admin__ban-reason', rows: 2, maxlength: 300, placeholder: 'Motif (facultatif, visible des admins seulement)', 'aria-label': 'Motif du bannissement' });
    const banForm = h('div', { class: 'admin__ban', hidden: true },
      h('p', {}, h('strong', {}, `Bannir ${u.pseudo || u.email} ?`), ' Ce compte sera déconnecté de partout, ne pourra plus se reconnecter (il verra « Ton compte a été suspendu ») et disparaîtra pour ses amis. Ses données sont gardées : tu pourras le débannir.'),
      reason,
      h('div', { class: 'admin__actions' },
        h('button', { class: 'btn', type: 'button', onClick: () => { banForm.hidden = true; } }, 'Annuler'),
        h('button', { class: 'btn btn--danger', type: 'button', onClick: () => act('bannir', u, null, reason.value.trim()) }, 'Oui, bannir')));
    // Pubs : « Sans pub » et « Amis proches » (vérifié par la base : réservé aux admins)
    const adSwitch = (field, label, text) => {
      const input = h('input', { type: 'checkbox', class: 'switch__input', id: `admin-${field}`, checked: !!u[field === 'ad_free' ? 'sans_pub' : 'ami_proche'] || null });
      input.addEventListener('change', async () => {
        input.disabled = true;
        const { data: result, error } = await sb.rpc('admin_set_ads', { target: u.id, [field]: input.checked });
        input.disabled = false;
        if (error || result !== 'ok') { input.checked = !input.checked; toast(REFUS[result] || error?.message || 'Action refusée.', 'error'); return; }
        toast('C’est fait');
        await refresh();
      });
      return h('label', { class: 'switch', for: `admin-${field}` },
        h('span', { class: 'privacy__text' }, h('strong', {}, label), h('span', { class: 'muted' }, text)),
        input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
    };
    const adsBox = data.site && !u.admin ? [h('div', { class: 'admin__ads' },
      h('h3', { class: 'admin__subtitle' }, `Publicités : ${hasAds(u) ? 'oui' : 'non'}`),
      adSwitch('ad_free', 'Sans pub', 'Ce compte ne voit jamais de publicité.'),
      adSwitch('close_friend', 'Amis proches', data.site.close_friends_free ? 'Groupe sans pub (réglable dans l’onglet Pubs).' : 'Groupe qui a des pubs en ce moment (onglet Pubs).'))]
      : u.admin ? [h('p', { class: 'muted' }, 'Administrateur : jamais de publicité.')] : [];
    return h('section', { class: 'panel admin__sheet' },
      h('button', { class: 'link', type: 'button', onClick: () => { view.open = null; draw(); } }, icon('back', 15), 'Tous les utilisateurs'),
      h('div', { class: 'admin__sheet-head' }, h('span', { class: 'admin__avatar admin__avatar--lg', 'aria-hidden': 'true' }, (u.pseudo || u.email)[0].toUpperCase()),
        h('div', {}, h('h2', { class: 'panel__title' }, u.pseudo || u.email.split('@')[0], ...badges(u)), h('p', { class: 'muted' }, u.email))),
      h('dl', { class: 'admin__facts' },
        ...fact('Inscrit le', formatDate(u.inscrit_le)), ...fact('Email confirmé', u.confirme ? 'oui' : 'non'),
        ...fact('Dernière visite', u.derniere_visite ? `${formatDate(u.derniere_visite)} (${since(u.derniere_visite)})` : 'jamais'),
        ...fact('Visites sur 30 jours', formatNumber(u.visites_30_jours)), ...fact('Œuvres dans sa collection', formatNumber(u.oeuvres)), ...fact('Notes données', formatNumber(u.notes)),
        ...(u.banni ? fact('Banni', `${u.banni_le ? `le ${formatDate(u.banni_le.slice(0, 10))}` : 'oui'}${u.motif_ban ? ` — motif : ${u.motif_ban}` : ''}`) : [])),
      ...adsBox,
      h('p', { class: 'muted' }, 'Par respect de la vie privée, le détail de ce que chacun regarde ou note n’est jamais affiché ici.'),
      ...(u.permanent ? [h('p', { class: 'muted' }, 'Propriétaire du site : ce compte ne peut pas être modifié.')] : u.id && !actions.length ? [] : [h('div', { class: 'admin__actions' }, actions), banForm]),
      ...(!me.permanent && !u.permanent ? [h('p', { class: 'muted' }, 'Seul le propriétaire peut donner ou retirer l’accès admin.')] : []));
  }

  function adsPage() {
    if (!data.site) return [h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Publicités'),
      h('p', { class: 'muted' }, 'Colle d’abord le fichier supabase/migration_v5_admin.sql dans Supabase (README, version 5).'))];
    const siteSwitch = (field, label, text) => {
      const input = h('input', { type: 'checkbox', class: 'switch__input', id: `site-${field}`, checked: !!data.site[field] || null });
      input.addEventListener('change', async () => {
        input.disabled = true;
        const { data: result, error } = await sb.rpc('admin_set_site_ads', { [field]: input.checked });
        input.disabled = false;
        if (error || result !== 'ok') { input.checked = !input.checked; toast(REFUS[result] || error?.message || 'Action refusée.', 'error'); return; }
        toast(input.checked ? 'Activé' : 'Coupé');
        await refresh();
      });
      return h('label', { class: 'switch', for: `site-${field}` },
        h('span', { class: 'privacy__text' }, h('strong', {}, label), h('span', { class: 'muted' }, text)),
        input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
    };
    const people = data.users.filter((u) => !u.admin);
    const withAds = people.filter(hasAds).length;
    const group = data.users.filter((u) => u.ami_proche);
    return [
      h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Publicités'),
        h('p', { class: 'panel__sub' }, `${withAds} compte${withAds > 1 ? 's' : ''} sur ${people.length} voi${withAds > 1 ? 'ent' : 't'} des pubs. Les admins n’en voient jamais.`),
        h('div', { class: 'switches' },
          siteSwitch('ads_enabled', 'Pubs activées sur le site', 'Coupe toutes les publicités d’un coup, pour tout le monde.'),
          siteSwitch('close_friends_free', 'Amis proches sans pub', 'Les comptes du groupe « Amis proches » n’ont pas de pub.')),
        h('p', { class: 'muted' }, 'Pour mettre un compte « Sans pub » ou dans les « Amis proches » : onglet Utilisateurs, puis touche le compte.')),
      h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, `Amis proches (${group.length})`),
        group.length ? h('ul', { class: 'admin__people' }, group.map((u) => personRow(u, u.sans_pub ? 'sans pub' : ''))) : h('p', { class: 'muted' }, 'Personne pour l’instant.')),
    ];
  }

  function healthPage() {
    const runNow = h('button', { class: 'btn btn--primary btn--small', type: 'button' }, icon('refresh', 15), 'Lancer une vérification maintenant');
    runNow.addEventListener('click', async () => {
      runNow.disabled = true;
      runNow.classList.add('is-loading');
      const { error } = await sb.functions.invoke('health-check', { body: { source: 'admin' } });
      runNow.disabled = false;
      runNow.classList.remove('is-loading');
      if (error) { toast('Vérification impossible : la fonction « health-check » est-elle déployée ? (README)', 'error'); return; }
      toast('Vérification terminée');
      refresh();
    });
    const history = new Map();
    for (const row of [...data.history].reverse()) { if (!history.has(row.check_name)) history.set(row.check_name, []); history.get(row.check_name).push(row.status); }
    const lastAt = data.health.reduce((max, c) => (c.verifie_le > max ? c.verifie_le : max), '');
    return [h('section', { class: 'panel' },
      h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, 'Santé du site'), runNow),
      h('p', { class: 'panel__sub' }, lastAt ? `Dernière vérification : ${new Date(lastAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })} · automatique toutes les 6 heures` : 'Pas encore vérifié.'),
      data.health.length
        ? h('ul', { class: 'health' }, [...data.health].sort((a, b) => a.test.localeCompare(b.test)).map((c) => h('li', { class: 'health__row' },
          h('span', { class: `health__dot health__dot--${STATUS[c.statut]?.[1] || 'error'}`, 'aria-hidden': 'true' }),
          h('span', { class: 'health__name' }, CHECK_NAMES[c.test] || c.test),
          h('span', { class: 'health__status' }, `${STATUS[c.statut]?.[0] || c.statut}${c.temps_ms != null ? ` · ${c.temps_ms} ms` : ''}`),
          h('span', { class: 'health__msg' }, c.message || ''),
          h('span', { class: 'health__history', 'aria-label': 'Historique récent' }, (history.get(c.test) || []).slice(-28).map((st) => h('i', { class: `health__dot health__dot--${STATUS[st]?.[1] || 'error'}` }))))))
        : h('p', { class: 'muted' }, 'Aucune vérification pour l’instant. Déploie la fonction « health-check » (README), puis lance une vérification.'))];
  }

  function errorsPage() {
    return [h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Erreurs techniques (30 jours)'),
      h('p', { class: 'panel__sub' }, 'Anonymes : la page, le message et le navigateur, jamais le compte.'),
      data.errors.length
        ? h('ul', { class: 'admin__errors' }, data.errors.map((e) => h('li', {}, h('span', { class: 'muted' }, `${new Date(e.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · ${e.page || '?'} · ${(e.navigateur || '').slice(0, 60)}`), h('code', {}, e.message))))
        : h('p', { class: 'muted' }, 'Aucune erreur ces 30 derniers jours.'))];
  }

  function journalPage() {
    return [h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Journal des administrateurs'),
      data.log.length
        ? h('ul', { class: 'admin__errors' }, data.log.map((j) => h('li', {}, h('span', {}, h('strong', {}, j.admin), ` ${ACTIONS[j.action] || j.action} `, h('strong', {}, j.target || '?'), ...(j.detail ? [` — motif : ${j.detail}`] : [])), h('span', { class: 'muted' }, new Date(j.at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })))))
        : h('p', { class: 'muted' }, 'Aucune action pour l’instant.'))];
  }

  start().catch((error) => message(`Erreur : ${error.message}`));
  return () => clearInterval(timer);
}
