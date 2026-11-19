// ============================================================================
//  Espace admin (réservé au compte qui a le rôle « admin »).
//  Le rôle est vérifié par la base : les vues admin_* ne renvoient rien à un
//  autre compte, même s'il appelle l'API directement. Ce que montre cette
//  page est volontairement peu précis : des compteurs par jour, jamais le
//  détail de ce que chacun regarde ou note.
// ============================================================================
import { h, icon, formatNumber, formatDate, toast } from '../utils.js';
import { sb } from '../supabase.js';
import { state } from '../store.js';
import { pageHeader, emptyState } from '../ui/cards.js';
import { barChart } from '../ui/charts.js';

const CHECK_NAMES = {
  site: 'Site en ligne', database: 'Base de données', tvmaze: 'TVMaze (séries)', itunes: 'iTunes (films)',
  wikidata: 'Wikidata (films)', mymemory: 'MyMemory (traduction)', search: 'Recherche test', translation: 'Traduction test',
  db_size: 'Taille de la base', errors: 'Erreurs récentes',
};
const STATUS = { ok: ['OK', 'ok'], warning: ['Attention', 'warn'], error: ['Erreur', 'error'] };

export function renderAdmin(root) {
  if (!state.isAdmin) {
    root.replaceChildren(pageHeader('Admin'), emptyState({ iconName: 'user', title: 'Page réservée', text: 'Cette page est réservée à l’administrateur du site.' }));
    return () => {};
  }
  if (!state.v4) {
    root.replaceChildren(pageHeader('Admin'), h('div', { class: 'banner' }, h('p', {}, 'Colle d’abord le fichier ', h('code', {}, 'supabase/migration_v4.sql'), ' dans Supabase.')));
    return () => {};
  }
  const body = h('div', { class: 'admin' }, h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Chargement…'));
  root.replaceChildren(pageHeader('Admin', 'Activité du site (compteurs par jour, rien de détaillé) et santé des services.'), body);

  async function load() {
    const [overview, daily, users, health, history, errors] = await Promise.all([
      sb.from('admin_overview').select('*').maybeSingle(),
      sb.from('admin_daily').select('*'),
      sb.from('admin_user_activity').select('*'),
      sb.from('admin_latest_health_checks').select('*'),
      sb.from('health_checks').select('at, check_name, status').order('at', { ascending: false }).limit(200),
      sb.from('admin_recent_errors').select('*').limit(30),
    ]);
    const failed = [overview, daily, users, health, history, errors].find((r) => r.error);
    if (failed) { body.replaceChildren(h('p', { class: 'form__error' }, `Lecture impossible : ${failed.error.message}`)); return; }
    const o = overview.data || {};
    const tile = (label, value) => h('div', { class: 'tile' }, h('span', { class: 'tile__value' }, formatNumber(Number(value) || 0)), h('span', { class: 'tile__label' }, label));

    // visites des 30 derniers jours (jours sans visite compris)
    const byDay = new Map((daily.data || []).map((d) => [d.jour, d]));
    const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(Date.now() - (29 - i) * 86400000); return d.toISOString().slice(0, 10); });
    const chart = barChart({
      data: days.map((d) => ({ label: String(Number(d.slice(8))), name: formatDate(d), value: byDay.get(d)?.visites || 0 })),
      caption: 'Visites par jour (30 derniers jours)', unit: (n) => `${formatNumber(n)} visite${n > 1 ? 's' : ''}`,
    });

    // santé : pastille par test + historique compact
    const last = health.data || [];
    const runNow = h('button', { class: 'btn btn--primary btn--small', type: 'button' }, icon('refresh', 15), 'Lancer une vérification maintenant');
    runNow.addEventListener('click', async () => {
      runNow.disabled = true;
      runNow.classList.add('is-loading');
      const { error } = await sb.functions.invoke('health-check', { body: { source: 'admin' } });
      runNow.disabled = false;
      runNow.classList.remove('is-loading');
      if (error) { toast('Vérification impossible : la fonction « health-check » est-elle déployée ? (README)', 'error'); return; }
      toast('Vérification terminée');
      load();
    });
    const lastAt = last.reduce((max, c) => (c.verifie_le > max ? c.verifie_le : max), '');
    const historyByCheck = new Map();
    for (const row of (history.data || []).slice().reverse()) {
      if (!historyByCheck.has(row.check_name)) historyByCheck.set(row.check_name, []);
      historyByCheck.get(row.check_name).push(row.status);
    }
    const healthList = last.length
      ? h('ul', { class: 'health' }, last.sort((a, b) => a.test.localeCompare(b.test)).map((c) => h('li', { class: 'health__row' },
        h('span', { class: `health__dot health__dot--${STATUS[c.statut]?.[1] || 'error'}`, 'aria-hidden': 'true' }),
        h('span', { class: 'health__name' }, CHECK_NAMES[c.test] || c.test),
        h('span', { class: 'health__status' }, `${STATUS[c.statut]?.[0] || c.statut}${c.temps_ms != null ? ` · ${c.temps_ms} ms` : ''}`),
        h('span', { class: 'health__msg' }, c.message || ''),
        h('span', { class: 'health__history', 'aria-label': 'Historique récent' }, (historyByCheck.get(c.test) || []).slice(-24).map((st) => h('i', { class: `health__dot health__dot--${STATUS[st]?.[1] || 'error'}` }))))))
      : h('p', { class: 'muted' }, 'Aucune vérification pour l’instant. Déploie la fonction « health-check » (README), puis lance une vérification.');

    body.replaceChildren(
      h('section', { class: 'tiles admin__tiles' },
        tile('Utilisateurs', o.utilisateurs), tile('Actifs aujourd’hui', o.actifs_aujourdhui), tile('Actifs sur 7 jours', o.actifs_7_jours),
        tile('Actifs sur 30 jours', o.actifs_30_jours), tile('Inscriptions (30 j)', o.inscriptions_30_jours), tile('Notes ajoutées (30 j)', o.notes_30_jours),
        tile('Imports (30 j)', o.imports_30_jours), tile('Erreurs (24 h)', o.erreurs_24h)),
      h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Visites par jour'), chart),
      h('section', { class: 'panel' },
        h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, 'Santé du site'), runNow),
        h('p', { class: 'panel__sub' }, lastAt ? `Dernière vérification : ${new Date(lastAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Pas encore vérifié.'),
        healthList),
      h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Utilisateurs'),
        h('p', { class: 'panel__sub' }, 'Volontairement peu précis : nombre de visites sur 30 jours, dernière visite au jour près, nombre total de notes.'),
        h('div', { class: 'admin__table-wrap' }, h('table', { class: 'admin__table' },
          h('thead', {}, h('tr', {}, ['Pseudo / email', 'Visites (30 j)', 'Dernière visite', 'Notes'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, (users.data || []).map((u) => h('tr', {},
            h('td', {}, h('strong', {}, u.pseudo), h('br'), h('small', { class: 'muted' }, u.email)),
            h('td', {}, formatNumber(u.visites_30_jours)),
            h('td', {}, u.derniere_visite ? formatDate(u.derniere_visite) : '—'),
            h('td', {}, formatNumber(u.notes)))))))),
      h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Erreurs récentes'),
        (errors.data || []).length
          ? h('ul', { class: 'admin__errors' }, errors.data.map((e) => h('li', {}, h('span', { class: 'muted' }, `${new Date(e.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · ${e.page || '?'}`), h('code', {}, e.message))))
          : h('p', { class: 'muted' }, 'Aucune erreur ces 30 derniers jours.')));
  }
  load().catch((error) => body.replaceChildren(h('p', { class: 'form__error' }, error.message)));
  return () => {};
}
