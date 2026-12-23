// ============================================================================
//  Ouverture de l'appli (V7, mission 2) : tout petit fichier chargé au démarrage.
//   - le logo de l'écran de démarrage s'efface en grandissant un peu, la page
//     apparaît dessous (moins d'une demi-seconde, rien à attendre) ;
//   - la proposition « Installer l'appli » du navigateur (Android, ordinateur)
//     est gardée dès le début pour le bouton de Réglages > Appli.
//  Les transitions entre les pages et les gestes (js/ui/transitions.js,
//  js/ui/gestures.js, bien plus gros) arrivent juste après le premier affichage
//  (voir startMotion dans js/app.js) : ils ne retardent pas le démarrage.
// ============================================================================
import { h, did } from '../utils.js';
import { play, release, prefersReducedMotion, frameMeter, EASE_OUT, EASE_IN } from './motion.js';

// Android / Chrome / ordinateur : la proposition « Installer l'appli » du navigateur est gardée pour le
// bouton de Réglages > Appli (sans bandeau imposé en bas de l'écran). Écoutée dès le démarrage :
// le navigateur peut la faire très tôt.
let installEvent = null;
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installEvent = event; });
window.addEventListener('appinstalled', () => { installEvent = null; });
export const canPromptInstall = () => !!installEvent;
/** Ouvre la fenêtre d'installation du navigateur ; renvoie true si la personne a accepté. */
export async function promptInstall() {
  const event = installEvent;
  if (!event) return false;
  installEvent = null;
  event.prompt();
  try { const ok = (await event.userChoice).outcome === 'accepted'; if (ok) did('installe'); return ok; } catch { return false; }
}

/** L'écran de démarrage (logo) s'efface en douceur sur la page déjà dessinée dessous. */
export function revealApp(splash) {
  if (!splash) return;
  const layer = h('div', { class: 'launch', 'aria-hidden': 'true' }, splash);
  document.body.append(layer);
  const done = () => layer.remove();
  if (prefersReducedMotion()) { play(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: EASE_OUT }).then(done, done); return; }
  const logo = splash.querySelector('.brand') || splash;
  const meter = frameMeter('ouverture');
  Promise.all([
    play(logo, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.12)', opacity: 0 }], { duration: 300, easing: EASE_IN }),
    play(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, delay: 120, easing: EASE_OUT }),
  ]).then(done, done).then(() => meter.stop());
  const view = document.getElementById('view');
  if (view) play(view, [{ transform: 'translate3d(0,14px,0) scale(0.985)' }, { transform: 'translate3d(0,0,0) scale(1)' }], { duration: 380, delay: 60, easing: EASE_OUT }).then(() => release(view), () => release(view));
}
