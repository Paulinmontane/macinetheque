// ============================================================================
//  Moi › Aide (V8, mission 5) : tout retrouver, à tout moment.
//    #/aide             → Découvertes (26, cochées toutes seules), « Essayer »
//    #/aide/nouveautes  → les nouveautés de chaque version (js/news.js)
//    #/aide/astuces     → Normal, Moins ou Aucune
//  Et « Quoi de neuf » : la petite feuille montrée une fois après une mise à jour.
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { state } from '../store.js';
import { readGuide, updateGuide, MODES, modeLabel, tipsMode, setTipsMode } from '../guide.js';
import { readDiscoveries, toTry, hrefOf } from '../discoveries.js';
import { showMe, visitTaken } from '../tips.js';
import { NEWS, latestNews, newsLines, newsAll } from '../news.js';
import { openVisit, missedScreens } from './welcome.js';
import { pageHeader } from '../ui/cards.js';
import { openSheet, sheetRow } from '../ui/sheet.js';

const TRY = 3;

export function renderHelp(root, { section = null } = {}) {
  if (section === 'nouveautes') return newsPage(root);
  if (section === 'astuces') return tipsPage(root);
  let alive = true;

  function draw() {
    const { groups, all, done } = readDiscoveries();
    const percent = all.length ? Math.round((done / all.length) * 100) : 0;
    const mark = (isDone) => h('span', { class: `disco__mark${isDone ? ' is-done' : ''}`, 'aria-hidden': 'true' }, ...(isDone ? [icon('check', 13)] : []));
    const row = (entry, { button = true } = {}) => {
      const inside = [mark(entry.isDone), h('span', { class: 'disco__text' }, h('strong', {}, entry.title), ...(entry.sub && !entry.isDone ? [h('small', {}, entry.sub)] : [])),
        ...(entry.isDone ? [h('span', { class: 'sr-only' }, 'fait')] : [])];
      const go = entry.run || (() => showMe(hrefOf(entry), entry.target));
      return h('li', { class: `disco__row${entry.isDone ? ' is-done' : ''}`, dataset: { discovery: entry.id } }, ...inside,
        ...(button && !entry.isDone ? [h('button', { class: 'btn btn--small', type: 'button', 'aria-label': `Essayer : ${entry.title}`, onClick: go }, 'Essayer')] : []));
    };
    // les écrans passés au premier lancement viennent d'abord
    const missed = missedScreens().map(({ n, title }) => ({ id: `visite-${n}`, title, sub: 'Premier lancement', isDone: false, run: () => openVisit({ only: [n] }).then(() => { if (alive && root.isConnected) draw(); }) }));
    const now = [...missed, ...toTry(all, TRY)];
    const link = ({ href = null, onClick = null, iconName, label, value = '' }) => h(href ? 'a' : 'button', { class: 'rowlink', ...(href ? { href } : { type: 'button', onClick }) },
      h('span', { class: 'rowlink__icon' }, icon(iconName, 18)), h('span', { class: 'rowlink__label' }, label),
      ...(value ? [h('span', { class: 'rowlink__value' }, value)] : []), icon('chevron', 16));

    root.replaceChildren(h('div', { class: 'settings help' },
      h('h1', { class: 'page-title settings__title' }, 'Aide'),
      h('section', { class: 'panel help__head' },
        h('div', { class: 'help__count' }, h('strong', {}, 'Découvertes'), h('span', {}, `${done} sur ${all.length}`)),
        h('span', { class: 'pbar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': all.length, 'aria-valuenow': done, 'aria-label': `Découvertes : ${done} sur ${all.length}` },
          h('span', { class: 'pbar__fill', style: { width: `${percent}%` } }))),
      ...(now.length ? [h('p', { class: 'settings__group-label' }, 'À essayer maintenant'), h('section', { class: 'panel panel--list' }, h('ul', { class: 'disco', id: 'a-essayer' }, now.map((entry) => row(entry))))]
        : [h('p', { class: 'muted help__all' }, 'Bravo : tu as tout découvert.')]),
      h('p', { class: 'settings__group-label' }, 'La visite et les astuces'),
      h('section', { class: 'panel panel--list' }, h('div', { class: 'rowlinks' },
        link({ iconName: 'help', label: 'Revoir la visite de départ', onClick: () => openVisit({ all: true }) }),
        link({ iconName: 'gift', label: 'Nouveautés', value: latestNews().name, href: '#/aide/nouveautes' }),
        link({ iconName: 'bell', label: 'Astuces', value: modeLabel(), href: '#/aide/astuces' }))),
      ...groups.flatMap(([name, list]) => [
        h('p', { class: 'settings__group-label' }, `${name} · ${list.filter((e) => e.isDone).length} sur ${list.length}`),
        h('section', { class: 'panel panel--list' }, h('ul', { class: 'disco' }, list.map((entry) => row(entry))))])));
  }
  draw();
  const refresh = () => { if (alive && root.isConnected) draw(); };
  window.addEventListener('mc:fait', refresh);
  return () => { alive = false; window.removeEventListener('mc:fait', refresh); };
}

function newsPage(root) {
  root.replaceChildren(h('div', { class: 'settings settings--page help' },
    pageHeader('Nouveautés', 'Ce qui a changé, version après version.', ['#/aide', 'Aide']),
    ...NEWS.flatMap((entry) => [
      h('p', { class: 'settings__group-label' }, entry.name),
      h('section', { class: 'panel panel--list' }, h('div', { class: 'rowlinks' }, newsAll(entry).map((line) => h('a', { class: 'rowlink', href: line.href },
        h('span', { class: 'rowlink__icon' }, icon(line.icon, 18)),
        h('span', { class: 'rowlink__text' }, h('span', {}, line.title), h('small', {}, line.text)), icon('chevron', 16)))))])));
  return () => {};
}

function tipsPage(root) {
  const TEXTS = { normal: 'Une astuce par visite au plus, et de moins en moins souvent.', moins: 'Deux fois moins d’astuces.', aucune: 'Plus aucune astuce. La page Aide reste là.' };
  const buttons = MODES.map(([value, label]) => h('label', { class: 'visit__opt' },
    h('input', { type: 'radio', name: 'astuces', value, checked: tipsMode() === value || null, onChange: () => { setTipsMode(value); toast(`Astuces : ${label.toLowerCase()}`); } }),
    h('span', { class: 'visit__opt-text' }, h('strong', {}, label), h('small', {}, TEXTS[value]))));
  root.replaceChildren(h('div', { class: 'settings settings--page help' },
    pageHeader('Astuces', 'De petits conseils, au moment où ils servent.', ['#/aide', 'Aide']),
    h('div', { class: 'visit__opts', role: 'radiogroup', 'aria-label': 'Fréquence des astuces' }, buttons)));
  return () => {};
}

// ---------------------------------------------------------------------------
//  « Quoi de neuf » : une seule fois, au premier lancement après une mise à jour
// ---------------------------------------------------------------------------
export const newsWanted = () => !readGuide().news[latestNews().id];
export const markNewsSeen = () => updateGuide((g) => { g.news[latestNews().id] = 1; });

export function showNews() {
  if (!state.user) return;
  const entry = latestNews();
  markNewsSeen();
  visitTaken(); // pas d'astuce pendant cette visite
  const sheet = openSheet({ label: 'Quoi de neuf', cls: 'news' });
  sheet.set({ title: 'Quoi de neuf', sub: entry.name },
    ...newsLines(entry).map((line) => sheetRow({ iconName: line.icon, title: line.title, text: line.text, href: line.href })),
    h('a', { class: 'btn btn--block news__all', href: '#/aide/nouveautes' }, 'Toutes les nouveautés'));
}
