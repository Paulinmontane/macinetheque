// ============================================================================
//  Publicités (V5).
//
//  - QUI voit des pubs : décidé par la BASE (fonction my_ads), à chaque
//    chargement. Par défaut tout le monde ; jamais l'admin ; jamais un compte
//    « Sans pub » ou du groupe « Amis proches » ; rien si l'admin a coupé
//    l'interrupteur global. Personne ne peut se l'accorder lui-même.
//  - OÙ : deux emplacements seulement (accueil, « Pour toi »), à taille fixe
//    réservée pour que la page ne saute pas. Jamais pendant la notation, ni
//    dans les récaps, ni sur les écrans de confirmation.
//  - QUELLE régie : réglée dans js/config.js (ADS_PROVIDER). Tant qu'aucune
//    n'est configurée : pubs « maison » qui mettent en avant le site.
//    Changer de régie = écrire un nouvel « adaptateur » dans PROVIDERS.
//  - Cookies : avec une vraie régie, une bannière de consentement s'affiche
//    (seulement pour ceux qui voient des pubs) ; en cas de refus, les pubs
//    restent, mais non personnalisées.
//  Sans la migration (supabase/migration_v5_admin.sql) : aucune pub.
// ============================================================================
import { h, icon } from './utils.js';
import { sb } from './supabase.js';
import { state } from './store.js';
import { ADS_PROVIDER, ADSENSE_CLIENT, ADSENSE_SLOTS } from './config.js';

const CONSENT_KEY = 'macinetheque:pubs-consentement'; // 'oui' | 'non'

/** Demande à la base si ce compte voit des pubs (appelé au chargement). */
export async function loadAdStatus() {
  try {
    const { data, error } = await sb.rpc('my_ads');
    state.ads = !error && data?.show === true;
  } catch {
    state.ads = false; // base pas à jour ou hors ligne : pas de pub
  }
  return state.ads;
}

// ---------------------------------------------------------------------------
//  Pubs « maison » : mettent en avant une fonction du site (aucun cookie)
// ---------------------------------------------------------------------------
const HOUSE = [
  { icon: 'friends', title: 'Invite tes amis', text: 'Compare vos notes et lancez-vous des défis.', href: '#/amis', cta: 'Ajouter un ami' },
  { icon: 'sparkles', title: 'Fixe-toi un objectif', text: '3 films cette semaine ? Une série par mois ?', href: '#/objectifs', cta: 'Créer un objectif' },
  { icon: 'replay', title: 'Revis ton année', text: 'Tes récaps du mois et de l’année t’attendent.', href: '#/recaps', cta: 'Voir mes récaps' },
  { icon: 'download', title: 'Importe ton historique', text: 'Netflix, Prime Video, Disney+ : tout en une fois.', href: '#/importer', cta: 'Importer' },
  { icon: 'bookmark', title: 'Crée une liste', text: 'Partage tes films préférés avec un simple lien.', href: '#/listes', cta: 'Mes listes' },
];
let houseTurn = Math.floor(Math.random() * HOUSE.length);

function houseAd(place) {
  // pas de pub pour la page où l'on est déjà
  const here = location.hash.split('?')[0];
  const options = HOUSE.filter((ad) => ad.href !== here);
  const ad = options[houseTurn++ % options.length];
  return h('a', { class: 'ad-house', href: ad.href, 'data-place': place },
    h('span', { class: 'ad-house__icon', 'aria-hidden': 'true' }, icon(ad.icon, 20)),
    h('span', { class: 'ad-house__text' }, h('strong', {}, ad.title), h('span', {}, ad.text)),
    h('span', { class: 'ad-house__cta' }, ad.cta, icon('chevron', 14)));
}

// ---------------------------------------------------------------------------
//  Régies (adaptateurs). Chacune reçoit la boîte réservée et la remplit.
// ---------------------------------------------------------------------------
let adsenseLoaded = false;
const PROVIDERS = {
  maison: (box, place) => box.append(houseAd(place)),
  adsense: (box, place) => {
    if (!ADSENSE_CLIENT || !ADSENSE_SLOTS?.[place]) { box.append(houseAd(place)); return; }
    window.adsbygoogle = window.adsbygoogle || [];
    // refus des cookies (ou pas encore de réponse) : pubs NON personnalisées
    window.adsbygoogle.requestNonPersonalizedAds = consent() === 'oui' ? 0 : 1;
    if (!adsenseLoaded) {
      adsenseLoaded = true;
      document.head.append(h('script', { async: true, crossorigin: 'anonymous', src: `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(ADSENSE_CLIENT)}` }));
    }
    box.append(h('ins', { class: 'adsbygoogle ad-slot__ins', 'data-ad-client': ADSENSE_CLIENT, 'data-ad-slot': ADSENSE_SLOTS[place], 'data-ad-format': 'horizontal', 'data-full-width-responsive': 'false' }));
    try { window.adsbygoogle.push({}); } catch { /* bloqueur de pub : la boîte reste vide */ }
  },
};
const provider = () => (PROVIDERS[ADS_PROVIDER] ? ADS_PROVIDER : 'maison');

/**
 * Un emplacement publicitaire, ou null s'il ne faut rien afficher (compte sans
 * pub, pubs coupées…). À insérer avec ...(slot ? [slot] : []).
 *   place : 'accueil' | 'pour-toi'
 */
export function adSlot(place) {
  if (!state.ads) return null;
  const box = h('aside', { class: 'ad-slot', 'aria-label': 'Publicité', 'data-place': place },
    h('span', { class: 'ad-slot__label' }, provider() === 'maison' ? 'À découvrir' : 'Publicité'));
  PROVIDERS[provider()](box, place);
  if (provider() !== 'maison') askConsent();
  return box;
}

// ---------------------------------------------------------------------------
//  Consentement aux cookies (seulement avec une vraie régie, et seulement
//  pour ceux qui voient des pubs)
// ---------------------------------------------------------------------------
function consent() { try { return localStorage.getItem(CONSENT_KEY); } catch { return null; } }

function askConsent() {
  if (consent() || document.querySelector('.consent')) return;
  const choose = (value) => {
    try { localStorage.setItem(CONSENT_KEY, value); } catch { /* navigation privée */ }
    banner.remove();
    if (window.adsbygoogle) window.adsbygoogle.requestNonPersonalizedAds = value === 'oui' ? 0 : 1;
  };
  const banner = h('div', { class: 'consent', role: 'dialog', 'aria-label': 'Cookies publicitaires' },
    h('p', { class: 'consent__text' }, 'Ce site affiche des publicités. Acceptes-tu des cookies pour qu’elles correspondent à tes goûts ? Si tu refuses, tu verras quand même des pubs, mais pas personnalisées.'),
    h('div', { class: 'consent__actions' },
      h('button', { class: 'btn', type: 'button', onClick: () => choose('non') }, 'Refuser'),
      h('button', { class: 'btn btn--primary', type: 'button', onClick: () => choose('oui') }, 'Accepter')));
  document.body.append(banner);
}

/** Pour la page Réglages : revenir sur son choix de cookies. */
export function resetAdConsent() { try { localStorage.removeItem(CONSENT_KEY); } catch { /* rien */ } }
