// Lignes « Aller à » (V8) : une page du site, son nom et son chemin (page de résultats et recherche des Réglages).
import { h, icon } from '../utils.js';

export function pageRows(pages) {
  return h('section', { class: 'panel panel--list' }, h('div', { class: 'rowlinks' }, pages.map((page) => h('a', { class: 'rowlink', href: page.href },
    h('span', { class: 'rowlink__icon' }, icon(page.icon, 18)),
    h('span', { class: 'rowlink__text' }, h('span', {}, page.title), h('small', {}, page.path)),
    icon('chevron', 16)))));
}
