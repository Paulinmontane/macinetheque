// ============================================================================
//  Administration, V7 mission 5 : l'onglet « Aujourd'hui » (inspiré de l'admin
//  du jeu du Royaume : un bonjour, l'activité du jour, ce qui vient d'arriver),
//  les erreurs regroupées, l'état des notifications et les alertes copie.
//
//  Données : une seule lecture, rpc admin_today_data() (supabase/migration_v7_admin.sql).
//  Sans cette migration, chaque bloc affiche une petite note à la place.
//  Vie privée : les derniers ajouts sont des TITRES, jamais qui les a ajoutés.
// ============================================================================
import { h, icon, formatNumber, formatDate } from '../utils.js';
import { barChart } from '../ui/charts.js';
import { poster } from '../ui/cards.js';

const MIGRATION = 'Colle supabase/migration_v7_admin.sql dans Supabase (SQL Editor) pour voir ce bloc.';
const missing = () => h('p', { class: 'muted' }, MIGRATION);
const hourOf = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const parisHour = () => Number(new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(new Date()));

/** « il y a 5 min », « il y a 3 h », « hier »… */
export function ago(iso, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'hier' : `il y a ${days} j`;
}

/** Écart avec hier : « +3 par rapport à hier », « comme hier »… */
function versus(now, before) {
  if (before == null) return '';
  const d = (Number(now) || 0) - (Number(before) || 0);
  return d === 0 ? 'comme hier' : `${d > 0 ? '+' : '−'}${formatNumber(Math.abs(d))} par rapport à hier`;
}

const tile = (label, value, hint = '') => h('div', { class: 'tile' },
  h('span', { class: 'tile__value' }, formatNumber(Number(value) || 0)), h('span', { class: 'tile__label' }, label),
  ...(hint ? [h('span', { class: 'tile__sub' }, hint)] : []));

/** Bandeau d'alerte copie (7 derniers jours), en tête de l'onglet. */
function canaryBanner(t, goJournal) {
  const recent = (t.alertes_copie || []).filter((a) => Date.now() - Date.parse(a.at) < 7 * 86400000);
  if (!recent.length) return [];
  return [h('div', { class: 'banner admin__alert admin__alert--danger', role: 'alert' }, icon('shield', 16),
    `Alerte copie : ${recent.length} alerte${recent.length > 1 ? 's' : ''} cette semaine (dernière ${ago(recent[0].at)}).`,
    h('button', { class: 'link', type: 'button', onClick: goJournal }, 'Voir'))];
}

/**
 * Onglet « Aujourd'hui ».
 *   t : résultat de admin_today_data() (null si la migration n'est pas collée)
 *   o : admin_overview (toujours là), name : prénom/pseudo de l'admin
 */
export function todayPage({ t, o, name, errors24h, goJournal, goErrors }) {
  const hello = h('section', { class: 'admin__hello' },
    h('h2', { class: 'admin__hello-title' }, `Bonjour${name ? ` ${name}` : ''}`),
    h('p', { class: 'muted' }, `${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' })} · ${t ? `${formatNumber(t.actifs)} personne${t.actifs > 1 ? 's' : ''} sur le site aujourd’hui` : `${formatNumber(o.actifs_aujourdhui || 0)} actif${o.actifs_aujourdhui > 1 ? 's' : ''} aujourd’hui`}`));
  if (!t) return [hello, h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Aujourd’hui'), missing())];

  const now = parisHour();
  const hours = (t.par_heure || []).filter((x) => x.h <= now);
  const adds = t.derniers_ajouts || [];
  return [
    ...canaryBanner(t, goJournal),
    hello,
    h('section', { class: 'tiles admin__tiles' },
      tile('Visites', t.visites, versus(t.visites, t.hier?.visites)),
      tile('Actifs aujourd’hui', t.actifs),
      tile('Œuvres ajoutées', t.ajouts, versus(t.ajouts, t.hier?.ajouts)),
      tile('Notes données', t.notes, versus(t.notes, t.hier?.notes)),
      tile('Nouveaux comptes', t.inscrits),
      h('button', { class: 'tile admin__tile-link', type: 'button', onClick: goErrors },
        h('span', { class: 'tile__value' }, formatNumber(Number(errors24h) || 0)), h('span', { class: 'tile__label' }, 'Erreurs (24 h)'), h('span', { class: 'tile__sub' }, 'Voir le détail'))),
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Quand ils viennent'),
      h('p', { class: 'panel__sub' }, 'Ajouts et notes heure par heure, depuis minuit (heure de Paris).'),
      barChart({ data: hours.map((x) => ({ label: `${x.h}h`, name: `${x.h} h – ${x.h + 1} h`, value: (x.ajouts || 0) + (x.notes || 0) })), caption: 'Ajouts et notes par heure aujourd’hui', unit: (n) => `${formatNumber(n)} action${n > 1 ? 's' : ''}`, height: 150 })),
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Derniers ajouts sur le site'),
      h('p', { class: 'panel__sub' }, 'Les œuvres ajoutées ces 30 derniers jours, tous comptes confondus. Par respect de la vie privée, on ne montre jamais qui les a ajoutées.'),
      adds.length
        ? h('ul', { class: 'admin__adds' }, adds.map((a) => h('li', { class: 'admin__add' },
          poster({ title: a.titre, poster_url: a.affiche }, { lazy: true }),
          h('span', { class: 'admin__add-title' }, a.titre),
          h('span', { class: 'muted admin__add-meta' }, `${a.type === 'serie' ? 'Série' : 'Film'}${a.annee ? ` · ${a.annee}` : ''} · ${ago(a.le)}`))))
        : h('p', { class: 'muted' }, 'Rien d’ajouté ces 30 derniers jours.')),
    notificationsPanel(t),
  ];
}

/** État des notifications : appareils abonnés, envois, dernier passage de la tâche automatique. */
export function notificationsPanel(t) {
  if (!t) return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Notifications'), missing());
  const n = t.notifications || {};
  const run = n.dernier_passage;
  const runText = run
    ? `${hourOf(run.le)} (${ago(run.le)}) · ${run.ok === false ? 'en échec' : 'OK'} · ${formatNumber(run.sent || 0)} envoi${run.sent > 1 ? 's' : ''}${run.quiet ? ' · heures calmes' : ''}${run.limited ? ' · limite de 10 par jour atteinte' : ''}${(run.errors || []).length ? ` · ${run.errors.length} erreur${run.errors.length > 1 ? 's' : ''} : ${run.errors.slice(0, 2).join(' ; ')}` : ''}`
    : 'pas encore visible';
  const fact = (label, value) => [h('dt', {}, label), h('dd', {}, value)];
  return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Notifications'),
    h('dl', { class: 'admin__facts' },
      ...fact('Téléphones et ordinateurs abonnés', `${formatNumber(n.appareils || 0)} (${formatNumber(n.comptes || 0)} compte${n.comptes > 1 ? 's' : ''})`),
      ...fact('Envoyées ces 7 jours', formatNumber(n.envois_7_jours || 0)),
      ...fact('En attente d’envoi', formatNumber(n.en_attente || 0)),
      ...fact('Dernier passage automatique', runText)),
    h('p', { class: 'muted' }, 'La tâche passe toutes les 15 minutes ; la recherche des nouveautés (épisodes, sorties, récaps, objectifs) se fait une fois par jour vers 7 h.'));
}

/** Erreurs : courbe sur 14 jours et messages regroupés (le plus récent d'abord). */
export function errorsSummary(t) {
  if (!t) return [];
  const days = t.erreurs_par_jour || [];
  const groups = t.erreurs_groupees || [];
  return [
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Erreurs par jour (14 jours)'),
      barChart({ data: days.map((d) => ({ label: String(Number(String(d.jour).slice(8, 10))), name: formatDate(d.jour), value: d.n })), caption: 'Erreurs par jour sur 14 jours', unit: (x) => `${formatNumber(x)} erreur${x > 1 ? 's' : ''}`, height: 140 })),
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Erreurs regroupées (30 jours)'),
      groups.length
        ? h('ul', { class: 'admin__errors' }, groups.map((g) => h('li', {},
          h('span', {}, h('strong', {}, `× ${formatNumber(g.n)}`), h('span', { class: 'muted' }, ` · dernière ${ago(g.dernier)} · ${g.page || '?'}`)),
          h('code', {}, g.message))))
        : h('p', { class: 'muted' }, 'Aucune erreur ces 30 derniers jours.')),
  ];
}

const PORTES = { mouchard: 'copie ouverte dans un navigateur', adresse: 'copie qui a essayé d’utiliser le serveur', fausse_cle: 'essai de la clé du serveur', export_all_users: 'essai d’export' };
/** Alertes copie (90 jours au plus). */
export function canaryPanel(t) {
  if (!t) return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Alertes copie'), missing());
  const hits = t.alertes_copie || [];
  return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Alertes copie'),
    h('p', { class: 'panel__sub' }, 'Si quelqu’un fait tourner une copie du site ou fouille dans son code (lui-même ou avec une IA), il apparaît ici et tu reçois une notification.'),
    hits.length
      ? h('ul', { class: 'admin__errors' }, hits.map((a) => h('li', {},
        h('span', {}, h('strong', {}, a.ip || a.origine || 'adresse inconnue'), h('span', { class: 'muted' }, ` · ${PORTES[a.porte] || a.porte || 'alerte'} · ${new Date(a.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · ${a.connecte ? 'avec un compte du site' : 'sans compte'}${a.ip && a.origine ? ` · depuis ${a.origine}` : ''}`)),
        ...(a.navigateur ? [h('code', {}, a.navigateur.slice(0, 160))] : []))))
      : h('p', { class: 'muted' }, 'Aucune alerte : personne n’a essayé.'));
}
