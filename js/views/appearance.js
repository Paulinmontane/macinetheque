// ============================================================================
//  Réglages > Apparence : l'écran « Personnaliser » (V8), rangé comme les
//  Réglages de l'iPhone : Aperçu, Apparence (auto / clair / sombre), Couleur
//  (Noir et blanc, 8 couleurs Apple ou « Ma couleur ») et Icône (4 dessins qui
//  suivent la couleur).
//
//  On ESSAIE d'abord (le site change de couleur sans rien enregistrer), puis
//  « Enregistrer » (ou « OK ») garde le choix ; « Annuler », un retour ou un
//  autre onglet remettent le thème d'avant. Le choix est gardé dans ce
//  navigateur et dans Supabase (même thème sur tous les appareils).
// ============================================================================
import { h, svg, icon, toast, navTrail, canGoBack, did } from '../utils.js';
import { state, saveSettings } from '../store.js';
import { logo } from '../ui/logo.js';
import { isIOS, vanish } from '../ui/motion.js';

// essai en cours, gardé quand la page est seulement redessinée sur place (actualisation automatique)
let pending = null;

const isAndroid = () => /Android/i.test(navigator.userAgent);
const STAR = 'M12 2l3.1 6.6 7.2.7-5.4 4.8 1.6 7.1L12 17.5l-6.5 3.7 1.4-7.1-5.2-4.8 7.2-.7z';
const BELL = 'M6 17V11a6 6 0 0112 0v6l1.5 2h-15z M10 21h4';
const TABS = [
  ['Collection', 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z'],
  ['Pour toi', 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'],
  ['Amis', 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7z M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6 M16 4.5a3.5 3.5 0 010 6.6 M18 14.3c2.2.6 3.5 2.6 3.5 5.7'],
  ['Stats', 'M4 20V10 M10 20V4 M16 20v-8 M3 20h18'],
  ['Moi', 'M12 12a4 4 0 100-8 4 4 0 000 8z M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7'],
];

const line = (d, size = 20) => svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d }));
const stars = (n) => h('span', { class: 'mini__stars' }, [1, 2, 3, 4, 5].map((i) =>
  svg('svg', { viewBox: '0 0 24 24', width: 15, height: 15, class: i <= n ? 'is-on' : null }, svg('path', { d: STAR }))));

/** Petit écran « Collection » dessiné avec les variables du thème : il suit l'essai en direct. */
function miniScreen() {
  const card = (title, meta, note, tone, extra) => h('div', { class: 'mini__card' },
    h('span', { class: `mini__poster mini__poster--${tone}` }),
    h('div', { class: 'mini__body' }, h('strong', {}, title), h('small', {}, meta), stars(note), extra));
  return h('div', { class: 'mini' },
    h('div', { class: 'mini__top' }, h('span', { class: 'mini__logo' }, logo(22)), h('span', { class: 'mini__search' }, 'Film ou série…'),
      h('span', { class: 'mini__bell' }, line(BELL), h('b', {}, '3'))),
    h('div', { class: 'mini__main' },
      h('div', { class: 'mini__head' }, h('strong', {}, 'Collection'), h('small', {}, '128 titres')),
      h('div', { class: 'mini__seg' }, h('span', { class: 'is-on' }, 'Films'), h('span', {}, 'Séries'), h('span', {}, 'À voir')),
      card('Inception', '2010 · Science-fiction', 4, 'a', h('span', { class: 'mini__row' }, h('span', { class: 'mini__btn' }, 'Noter'), h('span', { class: 'mini__link' }, 'Voir la fiche'))),
      card('Parasite', '2019 · Thriller', 3, 'b', h('span', { class: 'mini__row' }, h('span', { class: 'mini__chip' }, 'Vu ce soir'))),
      h('div', { class: 'mini__goal' }, h('span', {}, h('span', {}, `Objectif ${new Date().getFullYear()}`), h('em', {}, '41 / 52 films')), h('i', {}, h('i', {})))),
    h('div', { class: 'mini__tabs' }, TABS.map(([label, d], i) => h('span', { class: i === 0 ? 'is-on' : null }, line(d), h('small', {}, label)))));
}

/** Choix multiples façon iPhone : renvoie { node, set(value) }. */
function segmented(label, choices, onPick, name) {
  const buttons = choices.map(([value, text]) => h('button', { class: 'segmented__btn', type: 'button', dataset: { [name]: value }, 'aria-pressed': 'false', onClick: () => onPick(value) }, text));
  return {
    node: h('div', { class: 'segmented perso__seg', role: 'group', 'aria-label': label }, buttons),
    set(value) { for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset[name] === value)); },
  };
}

/** Message « ton icône a changé » (iPhone / Android) : reste affiché jusqu'à « Compris ». */
function iconMessage() {
  const ok = h('button', { class: 'btn btn--primary', type: 'button' }, 'Compris');
  const steps = isIOS()
    ? ['Sur ton écran d’accueil, appuie longtemps sur l’icône MaCinéthèque puis supprime-la.', 'Ouvre le site dans Safari et connecte-toi.', 'Touche « Partager » puis « Sur l’écran d’accueil ».']
    : ['Désinstalle l’appli MaCinéthèque (ou retire son icône).', 'Ouvre le site dans Chrome, puis « Ajouter à l’écran d’accueil ».'];
  const node = h('div', { class: 'confirm perso-msg', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Ton icône a changé' },
    h('div', { class: 'confirm__box panel' },
      h('h2', { class: 'panel__title' }, 'Ton icône a changé'),
      h('p', {}, isIOS()
        ? 'L’iPhone garde l’ancienne : pour voir la nouvelle, retire le site de l’écran d’accueil, puis remets-le.'
        : 'Android la met souvent à jour tout seul, après quelques jours. Pour l’avoir tout de suite :'),
      h('ol', { class: 'perso-msg__steps' }, steps.map((t) => h('li', {}, t))),
      h('p', { class: 'muted' }, 'Rien n’est perdu : tes films et tes notes sont dans ton compte.'),
      ok));
  const close = () => { vanish(node); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  ok.addEventListener('click', close);
  node.addEventListener('click', (event) => { if (event.target === node) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(node);
  requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-visible')));
  ok.focus({ preventScroll: true });
}

export function renderAppearance(root) {
  const T = window.MCTheme;
  const Icon = window.MCIcon;
  const APPLE = T.PRESETS.filter((p) => p.id !== 'sobre');
  const saved = T.get();
  const resume = pending;
  pending = null;
  let draft = resume?.draft || saved;
  let lastApple = resume?.lastApple || (APPLE.some((p) => p.id === saved.preset) ? saved.preset : 'bleu');
  let customHex = resume?.customHex || (saved.preset === 'custom' ? saved.accent : T.DEFAULT_CUSTOM);
  let done = false;

  const change = (patch) => {
    draft = T.normalize({ ...draft, ...patch, v: 8 });
    T.preview(draft);
    sync();
  };
  const pickColor = (kind) => change(kind === 'sobre' ? { preset: 'sobre' } : kind === 'apple' ? { preset: lastApple } : { preset: 'custom', accent: customHex });

  const mode = segmented('Apparence', [['auto', 'Auto'], ['light', 'Clair'], ['dark', 'Sombre']], (value) => change({ mode: value }), 'mode');
  const kind = segmented('Type de couleur', [['sobre', 'Noir et blanc'], ['apple', 'Apple'], ['custom', 'Ma couleur']], pickColor, 'kind');

  // ---- couleurs Apple
  const swatches = APPLE.map((p) => h('button', {
    class: 'perso__swatch', type: 'button', role: 'radio', 'aria-label': p.name, dataset: { preset: p.id },
    onClick: () => { lastApple = p.id; change({ preset: p.id }); },
  }));
  const appleName = h('p', { class: 'muted perso__name', 'aria-live': 'polite' });
  const appleBlock = h('div', { class: 'perso__apple' }, h('div', { class: 'perso__swatches', role: 'radiogroup', 'aria-label': 'Couleurs Apple' }, swatches), appleName);

  // ---- ma couleur : teinte, clair / foncé, roue et code
  const hue = h('input', { class: 'perso__range', type: 'range', min: 0, max: 360, id: 'perso-hue' });
  const lit = h('input', { class: 'perso__range', type: 'range', min: 25, max: 80, id: 'perso-lit' });
  const wheel = h('input', { class: 'perso__wheel', type: 'color', id: 'perso-wheel' });
  const hex = h('input', { class: 'input perso__hex', type: 'text', id: 'perso-hex', maxlength: 7, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  const adjusted = h('p', { class: 'muted perso__name' }, 'Un peu ajustée pour rester bien lisible.');
  hue.style.background = `linear-gradient(90deg, ${[0, 60, 120, 180, 240, 300, 360].map((v) => T.hslHex(v, 0.85, 0.55)).join(', ')})`;
  let sliders = null; // { h, l } : garde la position des curseurs tant qu'on les bouge (la couleur arrondie la décalerait)
  const fromHex = (value) => { const [hh, , ll] = T.hslOf(value); return { h: Math.round(hh), l: Math.min(80, Math.max(25, Math.round(ll * 100))) }; };

  // appliqué au plus une fois par image (les curseurs et la roue envoient des dizaines d'événements par seconde)
  let wanted = null;
  let frame = 0;
  let calm = 0;
  function live(value) {
    wanted = value;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (done) return;
      document.documentElement.classList.add('is-live-color'); // pas de fondu pendant le glissement
      customHex = wanted;
      change({ preset: 'custom', accent: wanted });
      clearTimeout(calm);
      calm = setTimeout(() => document.documentElement.classList.remove('is-live-color'), 300);
    });
  }
  const fromSliders = () => { sliders = { h: Number(hue.value), l: Number(lit.value) }; live(T.hslHex(sliders.h, 0.85, sliders.l / 100)); };
  hue.addEventListener('input', fromSliders);
  lit.addEventListener('input', fromSliders);
  const fromWheel = () => { sliders = null; live(wheel.value.toUpperCase()); };
  wheel.addEventListener('input', fromWheel);
  wheel.addEventListener('change', fromWheel);
  hex.addEventListener('input', () => {
    const value = hex.value.trim().replace(/^([0-9a-f])/i, '#$1');
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) { sliders = null; live(value); }
  });
  const field = (label, control) => h('label', { class: 'perso__field', for: control.id }, h('span', {}, label), control);
  const customBlock = h('div', { class: 'perso__custom' },
    field('Teinte', hue), field('Plus clair ou plus foncé', lit),
    h('div', { class: 'perso__pick' }, field('Roue', wheel), field('Code', hex)), adjusted);

  const sobreText = h('p', { class: 'muted perso__name' }, 'Noir, blanc et gris : aucune couleur ajoutée.');
  const colorCard = h('div', { class: 'perso__card' }, kind.node, sobreText, appleBlock, customBlock);

  // ---- icône
  const designName = h('span', { class: 'muted' });
  const designs = Icon.DESIGNS.map((d) => h('button', {
    class: 'perso__design', type: 'button', role: 'radio', 'aria-label': d.name, title: d.desc, dataset: { design: d.key },
    onClick: () => change({ icon: d.key }),
  }));
  const followInput = h('input', { type: 'checkbox', class: 'switch__input', id: 'perso-follow' });
  followInput.addEventListener('change', () => change({ follow: followInput.checked }));
  const iconCard = h('div', { class: 'perso__card perso__card--icon' },
    h('div', { class: 'perso__iconhead' }, h('strong', {}, 'Dessin'), designName),
    h('div', { class: 'perso__designs', role: 'radiogroup', 'aria-label': 'Dessin de l’icône' }, designs),
    h('label', { class: 'switch perso__follow', for: 'perso-follow' }, h('span', { class: 'switch__label' }, h('strong', {}, 'L’icône suit la couleur')),
      followInput, h('span', { class: 'switch__track', 'aria-hidden': 'true' })));

  let drawnIcons = '';
  function sync() {
    const current = draft;
    const sheetMode = T.resolvedMode(current);
    mode.set(current.mode);
    const group = current.preset === 'sobre' ? 'sobre' : current.preset === 'custom' ? 'custom' : 'apple';
    kind.set(group);
    sobreText.hidden = group !== 'sobre';
    appleBlock.hidden = group !== 'apple';
    customBlock.hidden = group !== 'custom';
    for (const node of swatches) {
      const preset = node.dataset.preset;
      node.style.setProperty('--swatch', T.palette(T.normalize({ preset, v: 8 }), sheetMode).accent);
      node.setAttribute('aria-checked', String(current.preset === preset));
    }
    appleName.textContent = APPLE.find((p) => p.id === current.preset)?.name || '';
    if (group === 'custom') {
      const at = sliders || fromHex(current.accent);
      if (document.activeElement !== hue) hue.value = at.h;
      if (document.activeElement !== lit) lit.value = at.l;
      lit.style.background = `linear-gradient(90deg, ${[0.25, 0.55, 0.8].map((l) => T.hslHex(at.h, 0.85, l)).join(', ')})`;
      if (document.activeElement !== wheel) wheel.value = current.accent.toLowerCase();
      if (document.activeElement !== hex) hex.value = current.accent;
      const shown = T.palette(current, sheetMode);
      adjusted.hidden = shown.accent.toUpperCase() === current.accent && shown['accent-text'] === shown.accent;
    }
    const chosen = T.iconFor(current);
    designName.textContent = Icon.design(current.icon).name;
    followInput.checked = current.follow;
    // les dessins ne sont refaits que si la couleur change
    if (drawnIcons !== chosen.fg) {
      drawnIcons = chosen.fg;
      for (const node of designs) {
        const drawing = new DOMParser().parseFromString(Icon.svg(node.dataset.design, chosen.fg, 52), 'image/svg+xml').documentElement;
        drawing.setAttribute('aria-hidden', 'true');
        node.replaceChildren(document.importNode(drawing, true));
      }
    }
    for (const node of designs) node.setAttribute('aria-checked', String(node.dataset.design === current.icon));
  }

  // ---- enregistrer / annuler
  const leave = () => {
    if (navTrail.prev && navTrail.prev.split('?')[0] === '#/reglages' && canGoBack()) history.back();
    else location.hash = '#/reglages';
  };
  async function save() {
    if (done) return;
    done = true;
    did('couleurs');
    const before = T.iconFor(saved);
    const theme = T.set(draft);
    T.preview(null);
    const after = T.iconFor(theme);
    const changed = before.design !== after.design || before.fg !== after.fg;
    // tant qu'elle n'est pas enregistrée en ligne, on le note : sinon l'ancienne apparence du compte reviendrait à la prochaine ouverture (js/app.js)
    if (state.v3) try { localStorage.setItem(T.WAITING_KEY, JSON.stringify({ user: state.user?.id, theme })); } catch { /* navigation privée */ }
    const online = state.v3 ? saveSettings(theme).then(() => true, (error) => { console.warn('[Apparence] non enregistrée en ligne :', error.message); return false; }) : Promise.resolve(true);
    leave();
    const ok = await online;
    if (ok) try { localStorage.removeItem(T.WAITING_KEY); } catch { /* navigation privée */ }
    if (!ok) toast('Thème gardé sur cet appareil ; pas encore enregistré en ligne (connexion ?).', 'error');
    if (changed && (isIOS() || isAndroid())) iconMessage();
    else if (ok) toast('Apparence enregistrée');
  }
  function cancel() {
    if (done) return;
    done = true;
    T.preview(null);
    leave();
  }

  const iosNote = isIOS() ? 'Sur iPhone : pour voir la nouvelle icône, retire le site de l’écran d’accueil, puis remets-le.'
    : isAndroid() ? 'Sur Android : la nouvelle icône peut mettre quelques jours à apparaître sur l’écran d’accueil.' : null;
  const label = (text) => h('p', { class: 'perso__label' }, text);
  const preview = h('div', { class: 'perso__preview', 'aria-hidden': 'true' }, h('span', { class: 'perso__badge' }, 'Aperçu en direct'),
    h('div', { class: 'perso__frame' }, miniScreen()));

  root.replaceChildren(h('div', { class: 'settings settings--page perso', id: 'reglages-apparence' },
    h('div', { class: 'perso__head' },
      h('button', { class: 'perso__link', type: 'button', onClick: cancel }, 'Annuler'),
      h('h1', { class: 'perso__title' }, 'Personnaliser'),
      h('button', { class: 'perso__link perso__link--ok', type: 'button', onClick: save }, 'OK')),
    preview,
    label('Apparence'), mode.node,
    label('Couleur'), colorCard,
    label('Icône'), iconCard,
    ...(iosNote ? [h('p', { class: 'perso__note' }, iosNote)] : []),
    ...(state.v3 ? [] : [h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'Choix gardé sur cet appareil seulement.')),
      h('p', {}, 'Pour le retrouver sur tous tes appareils, colle le fichier supabase/migration_v3.sql dans Supabase (voir le README).'))]),
    h('button', { class: 'btn btn--primary perso__save', type: 'button', onClick: save }, 'Enregistrer')));

  T.preview(draft);
  sync();

  return () => {
    cancelAnimationFrame(frame);
    document.documentElement.classList.remove('is-live-color');
    if (done) return;
    // la page est peut-être seulement redessinée : l'essai est repris tout de suite après, sinon oublié
    pending = { draft, lastApple, customHex };
    setTimeout(() => { pending = null; }, 0);
    T.preview(null);
  };
}
