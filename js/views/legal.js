// ============================================================================
//  Pages juridiques (V7 mission 5) : Mentions légales, Vie privée (politique de
//  confidentialité, RGPD) et Conditions d'utilisation.
//  © MaCinéthèque — tous droits réservés (voir LICENSE).
//
//  Connecté : #/mentions-legales, #/vie-privee, #/conditions (dans « Moi »,
//  liens depuis Réglages → À propos). Déconnecté : ouvertes depuis l'écran de
//  connexion (renderLegalStandalone), avec un bouton « Retour ».
//
//  Le texte décrit le site tel qu'il est : si une donnée gardée change (nouvelle
//  table, nouvelle source, durée de conservation…), mettre cette page à jour.
// ============================================================================
import { h } from '../utils.js';
import * as config from '../config.js';
import { surServeur } from '../serveur.js';
import { backLink } from '../ui/cards.js';

/** Date de la dernière mise à jour des textes. */
export const LEGAL_UPDATED = '23 décembre 2026';
export const LEGAL_PAGES = [['conditions', 'Conditions d’utilisation'], ['vie-privee', 'Vie privée'], ['mentions-legales', 'Mentions légales']];

const ext = (href, text) => h('a', { class: 'link', href, target: '_blank', rel: 'noopener noreferrer' }, text);
const p = (...parts) => h('p', {}, ...parts);
const list = (items) => h('ul', { class: 'legal__list' }, items.map((item) => h('li', {}, ...(Array.isArray(item) ? item : [item]))));
const section = (title, ...content) => h('section', { class: 'legal__section' }, h('h2', { class: 'legal__h2' }, title), ...content);

/** Comment joindre le propriétaire : l'adresse de js/config.js, sinon directement. */
function contact() {
  const email = typeof config.CONTACT_EMAIL === 'string' ? config.CONTACT_EMAIL.trim() : '';
  return email
    ? [h('a', { class: 'link', href: `mailto:${email}` }, email)]
    : ['directement le propriétaire du site (le site est réservé à ses proches : tu sais comment le joindre)'];
}

function mentions() {
  return [
    section('Éditeur',
      p('MaCinéthèque est un site personnel, gratuit et sans publicité, tenu par un particulier (non professionnel) et réservé à ses proches (amis et famille). Il n’a aucun but commercial.'),
      p('Comme la loi pour la confiance dans l’économie numérique (LCEN) le permet à un particulier, l’éditeur garde l’anonymat : son identité est connue de l’hébergeur. Directeur de la publication : le propriétaire du site.'),
      p('Contact (question, demande sur tes données, contenu à signaler) : ', ...contact(), '.')),
    section('Hébergement',
      list([
        ['Site (pages et code) : GitHub Pages, GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis — ', ext('https://github.com', 'github.com'), '.'],
        ['Comptes et données : Supabase Pte. Ltd. — ', ext('https://supabase.com', 'supabase.com'), '. Les données sont stockées dans l’Union européenne (Stockholm, Suède).'],
      ])),
    section('Propriété intellectuelle',
      p(`© ${new Date().getFullYear()} MaCinéthèque. Le code, le design, les textes et les icônes du site sont protégés par le droit d’auteur : tous droits réservés. Toute copie, reproduction ou réutilisation, même partielle, est interdite sans l’accord écrit du propriétaire.`),
      p('Les titres, affiches, résumés et logos des films, des séries et des plateformes appartiennent à leurs auteurs et ayants droit. Ils sont affichés à titre d’information, à partir des sources ci-dessous.')),
    section('Sources et licences',
      list([
        ['TMDB (thèmes, notes du public, suggestions, affiches) : This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. ', ext('https://www.themoviedb.org', 'themoviedb.org')],
        ['« Où regarder » : données JustWatch, fournies par TMDB. ', ext('https://www.justwatch.com', 'justwatch.com')],
        ['Séries : TVMaze, données sous licence CC BY-SA. ', ext('https://www.tvmaze.com', 'tvmaze.com')],
        ['Films : Wikidata (données libres CC0) et Wikipédia (textes sous licence CC BY-SA). ', ext('https://www.wikidata.org', 'wikidata.org')],
        ['Images de Wikimedia Commons : chacune sous sa propre licence libre, auteur indiqué sur sa page Commons. ', ext('https://commons.wikimedia.org', 'commons.wikimedia.org')],
        'Affiches et films : iTunes Search API (Apple).',
        ['Animes : MyAnimeList, via l’API Jikan. ', ext('https://jikan.moe', 'jikan.moe')],
        ['Traduction des résumés : MyMemory. ', ext('https://mymemory.translated.net', 'mymemory.translated.net')],
      ])),
  ];
}

function privacy() {
  return [
    p('Cette page explique, simplement, ce que MaCinéthèque garde sur toi, pourquoi, qui peut le voir, et comment tout effacer. Elle suit le Règlement général sur la protection des données (RGPD).'),
    section('Qui est responsable ?',
      p('Le propriétaire du site, un particulier (voir les mentions légales). Contact : ', ...contact(), '.')),
    section('Ce qui est gardé',
      list([
        'Ton compte : ton adresse email et ton mot de passe (chiffré : personne ne peut le lire, même pas l’administrateur).',
        'Ton profil : pseudo et ce que tu choisis d’y montrer.',
        'Ce que tu enregistres : films et séries, notes, dates de visionnage, commentaires, listes, objectifs, badges, réglages. Si tu le remplis : avec qui et où tu as vu une œuvre (visible par toi seul).',
        'Tes amis : demandes, amitiés, blocages, et les notifications liées.',
        'Entre amis, si tu t’en sers : les œuvres que tu recommandes (avec ton petit mot), et les soirées ciné (films proposés, invités, votes), effacées 30 jours après la soirée.',
        'Les notifications : si tu les actives, l’adresse technique de ton téléphone ou de ton ordinateur pour les recevoir, et son fuseau horaire (pour ne rien t’envoyer la nuit).',
        'Des sauvegardes automatiques de tes données (les 8 dernières), pour pouvoir les restaurer.',
        'Des compteurs : nombre de visites par jour et par compte, et des totaux du site (visites, connexions, notes ajoutées).',
        'Des erreurs techniques ANONYMES (page, message d’erreur, navigateur), sans lien avec ton compte.',
      ]),
      p('Jamais : publicité, revente, traceurs publicitaires, mesure d’audience par une autre entreprise. Ton adresse IP n’est pas enregistrée par le site, sauf dans un seul cas de sécurité : si quelqu’un essaie de forcer l’entrée du site ou de se servir d’une copie de son code (voir plus bas). Utiliser le site normalement ne déclenche jamais cela.')),
    section('Pourquoi',
      list([
        'Faire marcher le service que tu as demandé en créant ton compte (base légale : l’exécution du service, article 6.1.b du RGPD).',
        'La sécurité du site : captcha anti-robots, limites anti-abus, erreurs techniques, protection contre les copies du site, qui peut bloquer pour un temps l’adresse IP d’une personne sans compte (base légale : l’intérêt légitime de protéger le site, article 6.1.f).',
      ])),
    section('Qui voit quoi',
      list([
        'Toi : tout.',
        'Tes amis : seulement ce que tu choisis dans Profil → « Ce que tes amis voient ». Les autres utilisateurs ne voient rien de toi, à part ton pseudo s’ils te cherchent pour t’ajouter.',
        'Une recommandation : seulement l’ami à qui tu l’envoies. Une soirée ciné : seulement les invités, qui voient qui a voté, et le nombre de votes par film à la fin, jamais le choix de chacun.',
        'L’administrateur du site : ton email, ton pseudo, ta date d’inscription, ta dernière visite, le nombre de tes visites, d’œuvres et de notes, et où tu en es de la visite de départ. Jamais le détail de ce que tu regardes ou notes. Il voit aussi la liste des titres ajoutés récemment sur le site, sans savoir qui les a ajoutés.',
      ])),
    section('Prestataires et pays',
      list([
        'Supabase (base de données et comptes) : données stockées dans l’Union européenne (Suède).',
        'GitHub (hébergement des pages du site) : États-Unis.',
        'Cloudflare Turnstile (captcha anti-robots, à la connexion et à l’inscription) : États-Unis.',
        `Les sources de films (${surServeur ? '' : 'TMDB, '}Wikidata et Wikipédia, TVMaze, iTunes, Jikan, MyMemory) : ton navigateur les interroge directement quand tu cherches ou ouvres une fiche. Elles reçoivent ta recherche et ton adresse IP, comme n’importe quel site, mais rien de ton compte.`,
        ...(surServeur ? ['TMDB : c’est le serveur du site (Supabase) qui l’interroge à ta place. TMDB ne reçoit donc ni ton adresse IP, ni rien de ton compte. Les images, elles, sont chargées directement.'] : []),
        'Les bandes-annonces : le lecteur YouTube (Google, États-Unis), en mode sans cookie, chargé seulement quand tu touches « Bande-annonce ». Google reçoit alors ton adresse IP et la vidéo demandée.',
        'Les notifications passent par le service de ton appareil (Apple, Google ou Mozilla).',
      ]),
      p('Les transferts hors de l’Union européenne sont encadrés par les garanties prévues par le RGPD (cadre « Data Privacy Framework » ou clauses contractuelles types de la Commission européenne).')),
    section('Combien de temps',
      list([
        'Ton compte et tout ce qu’il contient : tant que tu le gardes. « Supprimer mon compte » efface tout, tout de suite (sauvegardes comprises).',
        'Notifications : 30 jours. Historique des envois : 60 jours.',
        'Compteurs de visites et erreurs techniques : 12 mois.',
        'Protection contre les copies (date, adresse IP et navigateur de la personne qui a essayé, adresse internet de la copie) : 90 jours.',
      ])),
    section('Sur ton appareil',
      p('Le site range sur ton appareil ta connexion, tes réglages, une copie de ta collection (pour s’ouvrir vite et marcher hors ligne) et les notes en attente d’envoi. Tout cela est strictement nécessaire au service que tu demandes : la loi n’exige donc pas de bandeau « cookies » (lignes directrices de la CNIL). Aucun cookie publicitaire ni de mesure d’audience.')),
    section('Tes droits',
      list([
        'Voir et récupérer tes données : Réglages → Mes données → Exporter (fichier JSON ou CSV).',
        'Les corriger : directement dans le site.',
        'Tout effacer : Réglages → Mes données → Supprimer mon compte.',
        ['Pour le reste (opposition, limitation, question) : contacte ', ...contact(), '.'],
        ['Tu peux aussi faire une réclamation auprès de la CNIL : ', ext('https://www.cnil.fr/fr/plaintes', 'cnil.fr'), '.'],
      ])),
    section('Moins de 15 ans',
      p('En France, avant 15 ans, il faut l’accord d’un parent pour s’inscrire à un service en ligne comme celui-ci. Si tu as moins de 15 ans, montre cette page à un parent avant de créer ton compte.')),
  ];
}

function terms() {
  return [
    p('En créant un compte ou en utilisant MaCinéthèque, tu acceptes ces conditions. Elles sont courtes : lis-les.'),
    section('Le service',
      p('MaCinéthèque est un site personnel, gratuit et sans publicité, pour noter ses films et ses séries entre proches. Il est réservé aux amis et à la famille de son propriétaire. Il est fourni tel quel, sans garantie : il peut changer, être en panne ou s’arrêter. Pense à exporter tes données de temps en temps (Réglages → Mes données).')),
    section('Ton compte',
      list([
        'Un compte par personne, avec ta vraie adresse email.',
        'Ton mot de passe est secret : ne le partage pas.',
        'Moins de 15 ans : seulement avec l’accord d’un parent.',
        'Tu peux supprimer ton compte à tout moment.',
      ])),
    section('Les règles',
      list([
        'Pseudos, commentaires et listes : respectueux. Rien d’illégal, d’insultant, de haineux, de harcelant, ni d’informations personnelles sur quelqu’un d’autre.',
        'Pas de robots, pas d’envoi en masse, pas de tentative d’entrer dans le compte de quelqu’un d’autre ou de contourner les protections du site.',
        'Interdit de copier le site, son code ou son design (tous droits réservés).',
      ]),
      p('En cas de problème, l’administrateur peut supprimer un contenu, suspendre ou supprimer un compte.')),
    section('Tes contenus',
      p('Tes notes, commentaires et listes restent à toi. En les publiant, tu acceptes qu’ils soient montrés à tes amis, selon tes réglages de partage. Pour signaler un contenu : contacte ', ...contact(), '.')),
    section('Les informations sur les films',
      p('Titres, affiches, résumés et « où regarder » viennent de sources extérieures (voir les mentions légales). Ils peuvent être incomplets ou faux : vérifie avant de t’abonner à une plateforme.')),
    section('Droit applicable',
      p('Ces conditions suivent le droit français. Elles peuvent évoluer : la date de mise à jour est indiquée en bas de page.')),
  ];
}

const BUILDERS = { 'mentions-legales': mentions, 'vie-privee': privacy, conditions: terms };

/** Le contenu d'une page juridique (titre, texte, liens vers les deux autres). */
function body(id, goTo) {
  const [, title] = LEGAL_PAGES.find(([key]) => key === id) || LEGAL_PAGES[0];
  const others = LEGAL_PAGES.filter(([key]) => key !== id);
  return h('article', { class: 'legal' },
    h('h1', { class: 'page-title' }, title),
    ...(BUILDERS[id] || terms)(),
    h('p', { class: 'muted legal__updated' }, `Mise à jour : ${LEGAL_UPDATED}.`),
    h('nav', { class: 'legal__more', 'aria-label': 'Autres pages juridiques' },
      others.map(([key, label]) => (goTo
        ? h('button', { class: 'link', type: 'button', onClick: () => goTo(key) }, label)
        : h('a', { class: 'link', href: `#/${key}` }, label)))));
}

/** Page du site (connecté) : #/mentions-legales, #/vie-privee, #/conditions. */
export function renderLegal(root, id) {
  root.replaceChildren(h('div', { class: 'settings settings--page' }, backLink('#/reglages/apropos', 'À propos'), body(id)));
  window.scrollTo(0, 0);
}

/** Écran de connexion : la page juridique à la place du formulaire, avec un bouton retour. */
export function renderLegalStandalone(root, id, onBack) {
  const show = (key) => {
    root.replaceChildren(h('main', { class: 'auth auth--legal' }, h('div', { class: 'auth__card legal__card' },
      h('button', { class: 'link legal__back', type: 'button', onClick: onBack }, '‹ Retour'),
      body(key, show))));
    window.scrollTo(0, 0);
  };
  show(id);
}

/** Liens « Conditions · Vie privée · Mentions légales » (bas de l'écran de connexion, À propos). */
export function legalLinks(open) {
  return h('nav', { class: 'legal__links', 'aria-label': 'Informations juridiques' },
    LEGAL_PAGES.map(([key, label]) => (open
      ? h('button', { class: 'link', type: 'button', onClick: () => open(key) }, label)
      : h('a', { class: 'link', href: `#/${key}` }, label))));
}
