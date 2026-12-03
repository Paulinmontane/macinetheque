// ============================================================================
//  Section « Mes données » de la page Compte : exports JSON / CSV, réimport
//  avec écran de vérification, sauvegardes automatiques, suppression du compte.
//  La logique est dans js/backup.js ; ici, seulement l'affichage.
// ============================================================================
import { h, formatDate, formatNumber, toast } from '../utils.js';
import { state } from '../store.js';
import { itemUrl } from '../ui/cards.js';
import { findGaps, seasonsFromMeta, ORIGINAL } from '../numbering.js';
import { seriesCounts } from '../api/wikidata.js';
import { refreshItem } from '../refresh.js';
import { loadSeries } from '../catalog.js';
import {
  buildExport, notesCsv, watchlistCsv, download, stamp, parseBackup, normalizeBackup, analyseBackup, currentListNames,
  applyBackup, listBackups, readBackup, backupNow, deleteAccount, MAX_FILE_BYTES,
} from '../backup.js';

const plural = (n, one, many = `${one}s`) => `${formatNumber(n)} ${n > 1 ? many : one}`;

/** Fenêtre modale simple ; renvoie { panel, close }. */
function openModal(label, ...content) {
  const panel = h('div', { class: 'modal__panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' }, ...content);
  const modal = h('div', { class: 'modal' }, panel);
  const close = () => { modal.classList.remove('is-visible'); document.removeEventListener('keydown', onKey); setTimeout(() => modal.remove(), 220); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(modal);
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
  panel.focus({ preventScroll: true });
  return { panel, close };
}

/** Écran de vérification avant import / restauration, puis import. */
async function confirmImport(data, { title, onDone }) {
  const info = analyseBackup(data, { listNames: await currentListNames() });
  const line = (label, part, many) => h('li', { class: 'verify__row' },
    h('span', { class: 'verify__label' }, label),
    h('span', { class: 'verify__value' }, part.total === 0 ? 'aucune' : `${plural(part.total, many[0], many[1])} : ${formatNumber(part.fresh)} nouvelle${part.fresh > 1 ? 's' : ''}, ${formatNumber(part.known)} déjà présente${part.known > 1 ? 's' : ''}`));
  const nothing = info.works.fresh === 0 && info.notes.fresh === 0 && info.watch.fresh === 0 && info.lists.fresh === 0 && info.badges.fresh === 0;
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Annuler');
  const go = h('button', { class: 'btn btn--primary', type: 'button' }, 'Importer ce qui est nouveau');
  const progress = h('p', { class: 'muted verify__progress', 'aria-live': 'polite' });
  const { close } = openModal(title,
    h('div', { class: 'modal__head' }, h('div', {}, h('h2', { class: 'modal__title' }, title),
      h('p', { class: 'modal__sub' }, info.date ? `Sauvegarde du ${formatDate(info.date)}` : 'Vérifie le contenu avant d’importer'))),
    h('ul', { class: 'verify' },
      line('Œuvres', info.works, ['œuvre', 'œuvres']),
      line('Notes et visionnages', info.notes, ['note', 'notes']),
      line('Liste à voir', info.watch, ['œuvre', 'œuvres']),
      line('Listes', info.lists, ['liste', 'listes']),
      line('Badges', info.badges, ['badge', 'badges'])),
    h('p', { class: 'muted' }, nothing
      ? 'Tout est déjà dans ton compte : il n’y a rien à importer.'
      : 'Rien n’est écrasé ni supprimé : seules les données qui manquent sont ajoutées, sans doublon.'),
    progress,
    h('div', { class: 'modal__foot' }, cancel, ...(nothing ? [] : [go])));
  cancel.addEventListener('click', close);
  go.addEventListener('click', async () => {
    go.disabled = true;
    cancel.disabled = true;
    try {
      const result = await applyBackup(data, (done, total) => { progress.textContent = `Import en cours… ${done}/${total}`; });
      progress.textContent = `Terminé : ${plural(result.works, 'œuvre ajoutée', 'œuvres ajoutées')}, ${plural(result.viewings + result.notes, 'note ajoutée', 'notes ajoutées')}${result.errors ? `, ${plural(result.errors, 'erreur')}` : ''}.`;
      progress.classList.add('is-done');
      toast(result.errors ? 'Import terminé avec quelques erreurs' : 'Import terminé');
      go.remove();
      cancel.disabled = false;
      cancel.textContent = 'Fermer';
      onDone?.(result);
    } catch (error) {
      progress.textContent = `Échec : ${error.message}`;
      cancel.disabled = false;
    }
  });
}

/** Double confirmation avant la suppression du compte : taper « SUPPRIMER ». */
function confirmDelete() {
  const word = h('input', { class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Tape SUPPRIMER pour confirmer', placeholder: 'SUPPRIMER' });
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Annuler');
  const go = h('button', { class: 'btn btn--danger', type: 'button', disabled: true }, 'Supprimer définitivement');
  const message = h('p', { class: 'muted', 'aria-live': 'polite' });
  const { close } = openModal('Supprimer mon compte',
    h('div', { class: 'modal__head' }, h('h2', { class: 'modal__title' }, 'Supprimer mon compte ?')),
    h('p', {}, 'Ton compte et toutes tes données (notes, listes, badges, sauvegardes) seront effacés pour toujours. Cette action est définitive.'),
    h('p', { class: 'muted' }, 'Pense à exporter tes données avant. Pour confirmer, tape SUPPRIMER en majuscules.'),
    word, message,
    h('div', { class: 'modal__foot' }, cancel, go));
  word.addEventListener('input', () => { go.disabled = word.value.trim() !== 'SUPPRIMER'; });
  cancel.addEventListener('click', close);
  go.addEventListener('click', async () => {
    if (word.value.trim() !== 'SUPPRIMER') return;
    go.disabled = true;
    cancel.disabled = true;
    try {
      await deleteAccount(); // l'écran de connexion s'affiche ensuite via onAuthStateChange (app.js)
      close();
      toast('Compte supprimé');
    } catch (error) {
      message.textContent = `Impossible de supprimer le compte : ${error.message}`;
      cancel.disabled = false;
      go.disabled = false;
    }
  });
  word.focus();
}

/**
 * « Vérifier mes séries » (V5) : repère les saisons ou épisodes qui manquent
 * dans les séries enregistrées (numéros sautés, moins de saisons ou d'épisodes
 * que ce qu'annonce Wikidata). Chaque série en cause a un bouton « Actualiser ».
 */
function checkSeriesBlock() {
  const out = h('div', { class: 'checkseries', 'aria-live': 'polite' });
  const run = h('button', { class: 'btn', type: 'button' }, 'Vérifier mes séries');

  /**
   * Problèmes d'une série. Les chiffres officiels (Wikidata) ne valent que pour
   * la numérotation d'origine, et comptent aussi les saisons annoncées : on
   * retire celles que TVMaze donne « à venir ».
   */
  const problemsOf = (item, counts, seasons = seasonsFromMeta(item.seasons_meta), upcoming = 0) => {
    const official = !item.numbering || item.numbering === ORIGINAL ? counts.get(String(item.source_id)) : null;
    return findGaps(seasons, official && { ...official, seasons: official.seasons ? official.seasons - upcoming : 0 });
  };

  function row(item, problems, stale) {
    const fix = h('button', { class: 'btn btn--small', type: 'button' }, 'Actualiser');
    const what = h('span', { class: 'muted' }, stale
      ? `Fiche enregistrée pas à jour (${problems.join(' · ')}) : touche « Actualiser ».`
      : `${problems.join(' · ')} : la source ne les a pas encore ; tu peux les ajouter à la main sur la fiche.`);
    fix.hidden = !stale;
    const li = h('li', { class: 'checkseries__row' },
      h('span', { class: 'checkseries__what' }, h('a', { href: itemUrl(item) }, item.title), what), fix);
    fix.addEventListener('click', async () => {
      fix.disabled = true;
      what.textContent = 'Actualisation…';
      try {
        await refreshItem(item);
        what.textContent = 'Fiche actualisée ✓';
        fix.hidden = true;
      } catch (error) { what.textContent = error.message; }
      fix.disabled = false;
    });
    return li;
  }

  run.addEventListener('click', async () => {
    run.disabled = true;
    out.replaceChildren(h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Vérification…'));
    const series = [...state.items.values()].filter((item) => item.type === 'serie' && item.source === 'tvmaze' && item.seasons_meta);
    let counts = new Map();
    try { counts = await seriesCounts(series.filter((i) => !i.numbering || i.numbering === ORIGINAL).map((i) => i.source_id)); } catch { /* Wikidata en panne : seulement les numéros sautés */ }
    // séries suspectes : on recharge leur fiche pour savoir si c'est la copie enregistrée qui est ancienne
    const suspects = series.map((item) => ({ item, problems: problemsOf(item, counts) })).filter((x) => x.problems.length);
    const bad = [];
    for (const suspect of suspects) {
      try {
        const fresh = await loadSeries(suspect.item.source_id, undefined, { numbering: suspect.item.numbering || null });
        const left = problemsOf(suspect.item, counts, fresh.seasons, (fresh.upcomingSeasons || []).length);
        if (left.length) bad.push({ ...suspect, problems: left, stale: false });
        else if (JSON.stringify(seasonsFromMeta(suspect.item.seasons_meta).map((x) => x.episodes.length)) !== JSON.stringify(fresh.seasons.filter((x) => x.number > 0).map((x) => x.episodes.length))) bad.push({ ...suspect, stale: true });
      } catch { bad.push({ ...suspect, stale: false }); } // source en panne : on montre ce qu'on sait
    }
    bad.sort((a, b) => a.item.title.localeCompare(b.item.title, 'fr'));
    out.replaceChildren(
      h('p', { class: 'muted' }, bad.length
        ? `${plural(bad.length, 'série')} sur ${formatNumber(series.length)} avec des trous possibles :`
        : `Aucun trou repéré dans tes ${plural(series.length, 'série')}.`),
      ...(bad.length ? [h('ul', { class: 'checkseries__list' }, bad.map(({ item, problems, stale }) => row(item, problems, stale)))] : []));
    run.disabled = false;
  });
  return [h('h3', { class: 'field__label settings__label' }, 'Vérifier mes séries'),
    h('p', { class: 'muted' }, 'Cherche les saisons ou épisodes qui manquent dans tes séries (par exemple une saison 2 absente).'),
    h('div', { class: 'data__row' }, run), out];
}

/** La section complète, à poser dans la page Compte. */
export function dataSection() {
  // ---- exports
  const exportJson = h('button', { class: 'btn', type: 'button' }, 'Exporter tout (JSON)');
  exportJson.addEventListener('click', async () => {
    exportJson.disabled = true;
    try { download(`macinetheque-${stamp()}.json`, JSON.stringify(await buildExport(), null, 2)); } catch (error) { toast(`Export impossible : ${error.message}`, 'error'); }
    exportJson.disabled = false;
  });
  const exportCsv = h('button', { class: 'btn', type: 'button' }, 'Mes notes (CSV, Excel)');
  exportCsv.addEventListener('click', async () => { download(`macinetheque-notes-${stamp()}.csv`, notesCsv(await buildExport()), 'text/csv'); });
  const exportWatch = h('button', { class: 'btn', type: 'button' }, 'Ma liste à voir (CSV)');
  exportWatch.addEventListener('click', async () => { download(`macinetheque-a-voir-${stamp()}.csv`, watchlistCsv(await buildExport()), 'text/csv'); });

  // ---- réimport d'un fichier JSON
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': 'Choisir une sauvegarde JSON' });
  const importButton = h('button', { class: 'btn', type: 'button', onClick: () => file.click() }, 'Importer une sauvegarde');
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    if (chosen.size > MAX_FILE_BYTES) { toast('Ce fichier est trop gros pour être une sauvegarde.', 'error'); return; }
    try { await confirmImport(parseBackup(await chosen.text()), { title: 'Importer une sauvegarde' }); } catch (error) { toast(error.message, 'error'); }
  });

  // ---- sauvegardes automatiques
  const list = h('ul', { class: 'backups' });
  const status = h('p', { class: 'muted', 'aria-live': 'polite' });
  const now = h('button', { class: 'btn btn--primary', type: 'button' }, 'Sauvegarder maintenant');
  async function refresh() {
    if (!state.v4) { list.replaceChildren(); status.textContent = 'Les sauvegardes automatiques demandent la migration V4 (supabase/migration_v4.sql).'; now.disabled = true; return; }
    try {
      const rows = await listBackups();
      status.textContent = rows.length ? 'Les 8 dernières sauvegardes sont gardées (une automatique chaque lundi).' : 'Aucune sauvegarde pour l’instant. Une est faite automatiquement chaque lundi.';
      list.replaceChildren(...rows.map((row) => {
        const when = new Date(row.created_at);
        const restore = h('button', { class: 'btn btn--small', type: 'button' }, 'Restaurer');
        const save = h('button', { class: 'btn btn--small', type: 'button' }, 'Télécharger');
        restore.addEventListener('click', async () => {
          restore.disabled = true;
          try { await confirmImport(normalizeBackup(await readBackup(row.id)), { title: 'Restaurer cette sauvegarde' }); } catch (error) { toast(error.message, 'error'); }
          restore.disabled = false;
        });
        save.addEventListener('click', async () => {
          save.disabled = true;
          try { download(`macinetheque-sauvegarde-${row.created_at.slice(0, 10)}.json`, JSON.stringify(await readBackup(row.id), null, 2)); } catch (error) { toast(error.message, 'error'); }
          save.disabled = false;
        });
        return h('li', { class: 'backups__row' },
          h('span', { class: 'backups__what' },
            h('strong', {}, new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(when)),
            h('span', { class: 'muted' }, `${row.kind === 'manuel' ? 'manuelle' : 'automatique'} · ${formatNumber(row.size_kb || 0)} Ko`)),
          h('span', { class: 'backups__actions' }, restore, save));
      }));
    } catch (error) { status.textContent = `Sauvegardes indisponibles : ${error.message}`; }
  }
  now.addEventListener('click', async () => {
    now.disabled = true;
    try { await backupNow(); toast('Sauvegarde faite'); await refresh(); } catch (error) { toast(error.message, 'error'); }
    now.disabled = !state.v4;
  });
  refresh();

  // ---- suppression
  const remove = h('button', { class: 'btn btn--danger', type: 'button', onClick: confirmDelete }, 'Supprimer mon compte et toutes mes données');

  return h('section', { class: 'panel data' },
    h('h2', { class: 'panel__title' }, 'Mes données'),
    h('p', { class: 'muted' }, 'Télécharge une copie complète de tes données : le JSON se réimporte (ici ou dans un autre compte), le CSV s’ouvre dans Excel.'),
    h('div', { class: 'data__row' }, exportJson, exportCsv, exportWatch),
    h('h3', { class: 'field__label settings__label' }, 'Réimporter'),
    h('p', { class: 'muted' }, 'Choisis un fichier JSON exporté ici. Tu verras ce qu’il contient avant que quoi que ce soit soit ajouté ; rien n’est écrasé.'),
    h('div', { class: 'data__row' }, importButton, file),
    h('h3', { class: 'field__label settings__label' }, 'Sauvegardes automatiques'),
    status, h('div', { class: 'data__row' }, now), list,
    ...checkSeriesBlock(),
    h('h3', { class: 'field__label settings__label' }, 'Zone sensible'),
    h('p', { class: 'muted' }, 'Efface ton compte, tes notes, tes listes, tes badges et tes sauvegardes. C’est définitif.'),
    h('div', { class: 'data__row' }, remove));
}
