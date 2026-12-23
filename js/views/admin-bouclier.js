// ============================================================================
//  Administration : la carte « Bouclier » (V8 mission 6). Elle montre si les copies
//  du site sont bloquées, celles qui ont été repérées, et permet de tout arrêter
//  d'un bouton si le blocage gênait le vrai site.
//
//  Données : rpc bouclier_etat() (posée à la mise en place du serveur). Sans elle,
//  la carte n'existe pas. L'ouvrir ici prouve aussi à la base qu'elle reconnaît bien
//  l'adresse du vrai site : sans cette preuve, elle refuse d'allumer le blocage.
// ============================================================================
import { h, icon, formatNumber, toast } from '../utils.js';
import { sb } from '../supabase.js';
import { ago } from './admin-today.js';

const MODES = [
  ['arret', 'Arrêté', 'Rien n’est surveillé, rien n’est bloqué : le site marche comme avant la protection.'],
  ['observer', 'Observer', 'Les copies sont repérées et tu es prévenu, mais rien n’est bloqué.'],
  ['bloquer', 'Bloquer', 'Les copies sont repérées et refusées par la base. Tes amis connectés ne sont jamais bloqués.'],
];
const REFUS = {
  pas_admin: 'Réservé au propriétaire du site.',
  preuve_manquante: 'La base ne reconnaît pas l’adresse du site : bloquer maintenant t’enfermerait dehors. Montre ce message à Claude.',
};
const PORTES = { mouchard: 'ouverte dans un navigateur', adresse: 'a essayé d’utiliser ton serveur', fausse_cle: 'a essayé la fausse clé' };
const phrase = (n, un, plusieurs) => `${formatNumber(n)} ${n > 1 ? plusieurs : un}`;

/** L'état du bouclier, ou null (pas installé, ou pas administrateur). */
export async function lireBouclier() {
  try { const { data, error } = await sb.rpc('bouclier_etat'); return error ? null : data || null; } catch { return null; }
}

/** La carte. `etat` : résultat de lireBouclier ; `relire` : à appeler après un changement. */
export function bouclierPanel(etat, relire) {
  if (!etat) return [];
  const actuel = MODES.find(([id]) => id === etat.mode) || MODES[1];
  const bloque = etat.mode === 'bloquer';
  async function changer(mode, bouton) {
    if (mode === etat.mode) return;
    if (mode === 'bloquer' && !confirm('Bloquer les copies du site ?\n\nSi quelque chose ne marche plus, reviens ici et touche « Arrêté » : tout repart aussitôt.')) return;
    bouton.disabled = true;
    // l'état est relu juste avant d'allumer : la base vérifie qu'elle reconnaît l'adresse de CETTE page
    if (mode === 'bloquer') await lireBouclier();
    const { data, error } = await sb.rpc('bouclier_mode', { p_mode: mode });
    bouton.disabled = false;
    if (error || data !== mode) { toast(REFUS[data] || error?.message || 'Changement refusé.', 'error'); return; }
    toast({ arret: 'Protection arrêtée', observer: 'Les copies sont surveillées', bloquer: 'Les copies sont bloquées' }[mode]);
    relire();
  }
  async function debloquer(event) {
    event.currentTarget.disabled = true;
    const { data, error } = await sb.rpc('bouclier_debloquer');
    if (error || data == null) toast(error?.message || REFUS.pas_admin, 'error'); else toast('Adresses débloquées');
    relire();
  }
  const copies = etat.copies || [];
  return [h('section', { class: 'panel bouclier' },
    h('h2', { class: 'panel__title' }, 'Bouclier anti-copie'),
    h('p', { class: 'panel__sub' }, actuel[2]),
    h('div', { class: 'segmented', role: 'group', 'aria-label': 'Bouclier anti-copie' }, MODES.map(([id, nom]) => h('button', {
      class: 'segmented__btn', type: 'button', 'aria-pressed': String(id === etat.mode), disabled: !etat.peut_regler, onClick: (event) => changer(id, event.currentTarget),
    }, nom))),
    ...(etat.reconnu ? [] : [h('div', { class: 'banner admin__alert admin__alert--danger', role: 'alert' }, icon('shield', 16),
      `La base ne reconnaît pas l’adresse d’où tu ouvres cette page (${etat.vue || 'inconnue'}).${bloque ? ' Touche « Arrêté » si le site ne marche plus.' : ''}`)]),
    h('dl', { class: 'admin__facts' },
      h('dt', {}, 'Adresse du site'), h('dd', {}, etat.reconnu ? 'reconnue' : 'pas reconnue'),
      h('dt', {}, 'Copies repérées'), h('dd', {}, copies.length ? phrase(copies.length, 'adresse', 'adresses') : 'aucune'),
      h('dt', {}, 'Curieux bloqués'), h('dd', {}, etat.bloquees ? phrase(etat.bloquees, 'connexion', 'connexions') : 'aucun')),
    ...(copies.length ? [h('ul', { class: 'admin__errors' }, copies.map((c) => h('li', {},
      h('code', {}, c.adresse),
      h('span', { class: 'muted' }, `${PORTES[c.porte] || 'repérée'} · ${phrase(c.fois, 'fois', 'fois')} · ${ago(c.derniere)}`))))] : []),
    ...(etat.bloquees && etat.peut_regler ? [h('div', { class: 'admin__actions' }, h('button', { class: 'btn btn--small', type: 'button', onClick: debloquer }, 'Débloquer tout le monde'))] : []),
    ...(etat.peut_regler ? [] : [h('p', { class: 'muted' }, 'Seul le propriétaire du site peut changer ce réglage.')]))];
}
