// ============================================================================
//  Réglages > Appli (V7, mission 2) : installer MaCinéthèque sur l'écran
//  d'accueil (plein écran, icône, écran de démarrage, gestes de l'iPhone),
//  et choisir les animations (automatiques, complètes ou légères).
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { isStandalone, isIOS, motionPreference, setMotionPreference, prefersReducedMotion } from '../ui/motion.js';
import { canPromptInstall, promptInstall } from '../ui/gestures.js';

const isAndroid = () => /Android/i.test(navigator.userAgent);

/** Les étapes à suivre, selon l'appareil. */
function howTo(repaint) {
  if (isStandalone()) {
    return [h('p', { class: 'install__done' }, icon('check', 18), h('span', {}, 'C’est fait : tu utilises l’appli installée.'))];
  }
  if (isIOS()) {
    return [
      h('ol', { class: 'install__steps' },
        h('li', {}, h('span', { class: 'install__num' }, '1'), h('span', {}, 'Dans Safari, touche ', h('strong', {}, 'Partager'), ' ', h('span', { class: 'install__icon' }, icon('share', 16)), ' (en bas, parfois dans le menu ', h('strong', {}, '•••'), ').')),
        h('li', {}, h('span', { class: 'install__num' }, '2'), h('span', {}, 'Choisis ', h('strong', {}, 'Sur l’écran d’accueil'), '.')),
        h('li', {}, h('span', { class: 'install__num' }, '3'), h('span', {}, 'Laisse ', h('strong', {}, 'Ouvrir comme app web'), ' activé, puis touche ', h('strong', {}, 'Ajouter'), '.'))),
      h('p', { class: 'muted settings__hint' }, 'Ensuite, ouvre MaCinéthèque depuis son icône (pas depuis Safari).'),
    ];
  }
  if (canPromptInstall()) {
    const button = h('button', { class: 'btn btn--primary', type: 'button' }, icon('download', 16), 'Installer l’appli');
    button.addEventListener('click', async () => {
      button.disabled = true;
      const ok = await promptInstall();
      toast(ok ? 'Appli installée : retrouve-la sur ton écran d’accueil' : 'Installation annulée');
      repaint();
    });
    return [button];
  }
  return [h('p', { class: 'muted' }, isAndroid()
    ? 'Dans Chrome, ouvre le menu (les trois points en haut à droite), puis choisis « Ajouter à l’écran d’accueil » ou « Installer l’application ».'
    : 'Dans Chrome ou Edge, clique sur l’icône d’installation à droite de la barre d’adresse (ou menu > « Installer MaCinéthèque »). Sur iPhone, ouvre le site dans Safari.')];
}

export function appSection() {
  const steps = h('div', { class: 'install__how' });
  const paintSteps = () => steps.replaceChildren(...howTo(paintSteps));
  paintSteps();

  // animations : automatiques (allégées sur un téléphone lent), complètes, ou légères (simples fondus)
  const choices = [['auto', 'Automatiques'], ['complet', 'Complètes'], ['leger', 'Légères']];
  const buttons = choices.map(([value, label]) => h('button', { class: 'segmented__btn', type: 'button', dataset: { motion: value }, 'aria-pressed': String(motionPreference() === value) }, label));
  for (const button of buttons) {
    button.addEventListener('click', () => {
      setMotionPreference(button.dataset.motion);
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
      toast(button.dataset.motion === 'leger' ? 'Animations légères : de simples fondus' : 'Animations réglées');
    });
  }
  return [
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Appli sur l’écran d’accueil'),
      h('p', { class: 'muted settings__hint' }, 'Installée, MaCinéthèque s’ouvre comme une vraie appli : plein écran sans la barre du navigateur, son icône, son écran de démarrage, et le retour en glissant depuis le bord gauche de l’écran.'),
      steps),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Animations'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Animations' }, buttons),
      h('p', { class: 'muted settings__hint' }, prefersReducedMotion()
        ? 'Ton téléphone demande de réduire les animations : MaCinéthèque utilise de simples fondus.'
        : 'Automatiques : pages qui glissent, affiche qui s’agrandit en fiche… et de simples fondus si le téléphone a du mal à suivre.')),
  ];
}
