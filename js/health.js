// ============================================================================
//  Santé du site (V8), pour la page Admin : noms des tests, frise sur 7 jours,
//  phrase « quoi faire » et texte à copier pour Claude. Fonctions pures.
// ============================================================================
export const CHECK_NAMES = {
  site: 'Site en ligne', database: 'Base de données', auth: 'Connexion aux comptes', tmdb: 'TMDB (affiches, où regarder)',
  notifications: 'Notifications', cron: 'Tâches automatiques', tvmaze: 'TVMaze (séries)', itunes: 'iTunes (films)',
  wikidata: 'Wikidata (films)', mymemory: 'MyMemory (traduction)', search: 'Recherche test', translation: 'Traduction test',
  db_size: 'Taille de la base', errors: 'Erreurs récentes', moteur: 'Serveur des calculs',
};
export const STATUS = { ok: ['OK', 'ok'], warning: ['Attention', 'warn'], error: ['En panne', 'error'] };

const OUTSIDE = 'Service extérieur, souvent lent ou en panne quelques heures. Le site se sert de ses solutions de secours en attendant. Si ça dure plus d’un jour, copie pour Claude.';
const ADVICE = {
  site: 'Ouvre le site. S’il ne s’affiche pas, c’est souvent GitHub qui met à jour ou qui est en panne : attends un quart d’heure, puis copie pour Claude.',
  database: 'Ouvre le tableau de bord Supabase : le projet est peut-être en pause (offre gratuite), le bouton « Restore » le relance.',
  auth: 'Les connexions sont peut-être bloquées. Regarde status.supabase.com, sinon copie pour Claude.',
  tmdb: 'Si la clé est refusée, crée-en une nouvelle sur themoviedb.org et donne-la à Claude. Sinon le site marche sans, en attendant.',
  notifications: 'Les envois sont peut-être arrêtés : copie pour Claude, qui vérifiera la fonction « send-notifications ».',
  cron: 'Une tâche automatique (envois, santé, sauvegarde) ne passe plus : copie pour Claude, il la relancera.',
  tvmaze: OUTSIDE, itunes: OUTSIDE, wikidata: OUTSIDE, search: OUTSIDE, mymemory: OUTSIDE,
  translation: 'La traduction est peut-être au quota du jour : elle revient demain. Sinon copie pour Claude.',
  db_size: 'La base approche des 500 Mo gratuits : copie pour Claude avant qu’elle soit pleine.',
  moteur: '« Pour toi », les statistiques et TMDB en dépendent ; le site montre les dernières réponses gardées en attendant. Attends un quart d’heure, puis copie pour Claude.',
  errors: 'Regarde l’onglet « Erreurs » pour voir laquelle revient, puis copie pour Claude.',
};
export const adviceFor = (name) => ADVICE[name] || 'Copie pour Claude.';

const RANK = { ok: 1, warning: 2, error: 3 };
const SLOTS = 28; // 7 jours par tranches de 6 heures
const SLOT_MS = 6 * 3600000;

/** Le pire état de chaque tranche de 6 h des 7 derniers jours (la dernière = maintenant), '' si pas de test. */
export function weekSlots(history, name, now = Date.now()) {
  const slots = Array(SLOTS).fill('');
  for (const row of history) {
    if (row.check_name !== name) continue;
    const i = SLOTS - 1 - Math.floor((now - Date.parse(row.at)) / SLOT_MS);
    if (i < 0 || i >= SLOTS) continue;
    if (!slots[i] || RANK[row.status] > RANK[slots[i]]) slots[i] = row.status;
  }
  return slots;
}

const when = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });

/** Texte prêt à coller à Claude pour un test qui ne va pas. `check` : ligne de admin_health_data. */
export function claudeReport(check, history) {
  const rows = history.filter((r) => r.check_name === check.test).sort((a, b) => b.at.localeCompare(a.at));
  const bad = rows.filter((r) => r.status !== 'ok');
  const lastOk = rows.find((r) => r.status === 'ok');
  return [
    `Problème sur MaCinéthèque (dépôt Paulinmontane/macinetheque) : test « ${CHECK_NAMES[check.test] || check.test} ».`,
    `État : ${STATUS[check.statut]?.[0] || check.statut}, vérifié le ${when(check.verifie_le)} (heure de Paris).`,
    `Message : ${check.message || 'aucun'}`,
    ...(check.temps_ms != null ? [`Temps de réponse : ${check.temps_ms} ms`] : []),
    `Sur 7 jours : ${rows.length} essai${rows.length > 1 ? 's' : ''}, dont ${bad.length} à problème. Dernière fois OK : ${lastOk ? when(lastOk.at) : 'jamais sur la période'}.`,
    ...(bad.length ? [`Derniers problèmes : ${bad.slice(0, 5).map((r) => `${when(r.at)} ${r.message || r.status}`).join(' ; ')}`] : []),
    'Peux-tu trouver la cause et corriger ?',
  ].join('\n');
}
