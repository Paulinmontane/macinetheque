// ============================================================================
//  V8 mission 4 (4A) : la soirée ciné. Un bonus, rangé tout en bas de « Ce soir »
//  et seulement en mode « Entre potes » : un ami propose 3 films et une heure,
//  chacun a un vote (modifiable jusqu'à la fin), puis tout le monde voit le
//  film gagnant. En cas d'égalité, c'est l'organisateur qui tranche.
//  Les votes des autres ne sont jamais montrés avant le résultat.
// ============================================================================
import { h, icon, toast, debounce, isAbort } from '../utils.js';
import { state, ratingsOf } from '../store.js';
import { poster, itemUrl } from '../ui/cards.js';
import { openSheet, sheetRow, friendPicker, noFriends } from '../ui/sheet.js';
import { searchAll, thumbnail, remember } from '../catalog.js';
import { myFriends, myNights, createNight, voteNight, decideNight, cancelNight, nightTimes, whenText, hourText, names } from '../potes.js';

const keyOf = (work) => `${work.source}:${work.source_id}`;
const initial = (pseudo) => (pseudo[0] || '?').toLocaleUpperCase('fr');

// ---------------------------------------------------------------------------
//  Nouvelle soirée
// ---------------------------------------------------------------------------
/** `present` : amis déjà cochés dans « Qui est là ce soir ? » ; `onDone(id)` après l'invitation. */
export async function openNewNight({ friends = null, present = new Set(), onDone = () => {} } = {}) {
  const sheet = openSheet({ label: 'Nouvelle soirée ciné', cls: 'sheet--night' });
  const top = { title: 'Nouvelle soirée ciné' };
  if (!friends) {
    sheet.set(top, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
    try { friends = await myFriends(); } catch { sheet.set(top, h('p', { class: 'muted' }, 'Tes amis ne peuvent pas être chargés pour le moment.')); return; }
    if (sheet.isClosed()) return;
  }
  if (!friends.length) { sheet.set(top, ...noFriends()); return; }

  const chosen = new Set(friends.filter((f) => present.has(f.id)).map((f) => f.id));
  if (friends.length === 1) chosen.add(friends[0].id);
  const films = [null, null, null];
  const times = nightTimes();
  let at = times[0].at;
  let custom = false;

  const invite = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Inviter');
  const hint = h('p', { class: 'muted sheet__hint', 'aria-live': 'polite' });
  const slots = h('div', { class: 'night-films' });
  const sync = () => {
    const missing = [...(chosen.size ? [] : ['un ami']), ...(films.every(Boolean) ? [] : [`${films.filter((f) => !f).length} film${films.filter((f) => !f).length > 1 ? 's' : ''}`])];
    invite.disabled = missing.length > 0 || chosen.size > 10;
    hint.textContent = chosen.size > 10 ? '10 amis au plus.' : missing.length ? `Il manque ${names(missing)}.` : '';
  };

  function paintSlots() {
    slots.replaceChildren(...films.map((film, i) => (film
      ? h('div', { class: 'night-film' },
        h('button', { class: 'night-film__btn', type: 'button', 'aria-label': `Retirer ${film.title}`, onClick: () => { films[i] = null; paintSlots(); sync(); } },
          poster(film), h('span', { class: 'night-film__x', 'aria-hidden': 'true' }, icon('close', 14))),
        h('span', { class: 'night-film__title' }, film.title))
      : h('button', { class: 'night-slot', type: 'button', 'aria-label': `Choisir le film ${i + 1}`, onClick: () => pick(i) }, icon('plus', 22)))));
  }

  // ---- quand : 2 ou 3 raccourcis, ou une autre date (le champ du téléphone, posé par-dessus le bouton)
  const native = h('input', { class: 'chipbtn__native', type: 'datetime-local', 'aria-label': 'Choisir une autre date', step: 900 });
  const customText = h('span', {}, 'Autre date…');
  const customBtn = h('button', { class: 'chipbtn', type: 'button', 'aria-pressed': 'false', tabindex: '-1' }, icon('calendar', 15), customText);
  const chips = times.map((t) => h('button', { class: 'chipbtn', type: 'button', 'aria-pressed': 'false', onClick: () => { at = t.at; custom = false; paintWhen(); } }, t.label));
  function paintWhen() {
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(!custom && times[i].at.getTime() === at.getTime())));
    customBtn.setAttribute('aria-pressed', String(custom));
    customText.textContent = custom ? whenText(at) : 'Autre date…';
  }
  native.addEventListener('click', () => { try { native.showPicker(); } catch { /* le navigateur l'ouvre déjà */ } });
  native.addEventListener('change', () => {
    const picked = native.value ? new Date(native.value) : null;
    if (!picked || Number.isNaN(picked.getTime())) return;
    if (picked - Date.now() < 30 * 60000) { toast('Choisis une heure un peu plus tard.', 'error'); return; }
    if (picked - Date.now() > 59 * 86400000) { toast('Choisis une date dans les 2 mois.', 'error'); return; }
    at = picked; custom = true; paintWhen();
  });

  invite.addEventListener('click', async () => {
    invite.disabled = true;
    invite.textContent = 'Envoi…';
    try {
      const id = await createNight([...chosen], films, at);
      const who = friends.filter((f) => chosen.has(f.id)).map((f) => f.pseudo);
      toast(who.length <= 3 ? `Invitation envoyée à ${names(who)}` : `Invitation envoyée à ${who.length} amis`);
      sheet.close();
      onDone(id);
    } catch (error) { toast(error.message, 'error'); invite.textContent = 'Inviter'; sync(); }
  });

  const form = () => {
    sheet.set(top,
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Avec'), friendPicker(friends, chosen, sync)),
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, '3 films (depuis ta liste ou une recherche)'), slots),
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Quand'), h('div', { class: 'datepick' }, chips, h('span', { class: 'chipbtn__wrap' }, customBtn, native))),
      hint, invite);
    paintSlots(); paintWhen(); sync();
  };

  // ---- choisir un film : ma liste « À voir », ou une recherche
  function pick(index) {
    const taken = new Set(films.filter(Boolean).map(keyOf));
    const mine = [...state.watchlist.entries()].sort((a, b) => String(b[1]).localeCompare(String(a[1])))
      .map(([id]) => state.items.get(id)).filter((item) => item && item.type === 'film' && !taken.has(keyOf(item)));
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Chercher un film', 'aria-label': 'Chercher un film', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
    const label = h('p', { class: 'field__label' });
    const list = h('div', { class: 'night-pick' });
    let search = null;
    const choose = (film) => { search?.abort(); films[index] = film; form(); };
    const tile = (film) => {
      const image = h('span', { class: 'night-pick__poster' }, poster(film));
      if (!film.poster_url) thumbnail(film, sheet.signal).then((url) => { if (url && image.isConnected) { film.poster_url = url; image.replaceChildren(poster(film)); } }).catch(() => {});
      return h('button', { class: 'night-pick__item', type: 'button', onClick: () => choose(film) }, image, h('span', { class: 'night-pick__title' }, film.title), ...(film.year ? [h('span', { class: 'night-pick__year' }, String(film.year))] : []));
    };
    const show = (text, items, empty) => {
      label.textContent = text;
      list.replaceChildren(...(items.length ? items.map(tile) : [h('p', { class: 'muted night-pick__empty' }, empty)]));
    };
    const showMine = () => show('Dans ta liste « À voir »', mine.slice(0, 30), 'Aucun film dans ta liste : cherche un titre au-dessus.');
    const run = debounce(async () => {
      search?.abort();
      const text = input.value.trim();
      if (text.length < 2) { showMine(); return; }
      const mineNow = search = new AbortController();
      const paint = ({ results, pending }) => {
        if (mineNow.signal.aborted || sheet.isClosed()) return;
        const found = results.filter((r) => r.type === 'film' && !taken.has(keyOf(r))).slice(0, 12);
        if (found.length || !pending) show('Résultats', found, 'Aucun film trouvé avec ce titre.');
      };
      label.textContent = 'Recherche…';
      try { paint(await searchAll(text, mineNow.signal, paint)); } catch (error) { if (!isAbort(error)) show('Résultats', [], 'La recherche ne répond pas pour le moment.'); }
    }, 300);
    input.addEventListener('input', run);
    sheet.set({ title: `Film ${index + 1} sur 3`, back: () => { search?.abort(); form(); } }, input, label, list);
    showMine();
  }
  form();
}

// ---------------------------------------------------------------------------
//  Une soirée : vote, égalité, résultat
// ---------------------------------------------------------------------------
function whoLine(night) {
  const label = (m) => (m.me ? 'toi' : m.pseudo);
  const last = (list) => [...list].sort((a, b) => a.me - b.me); // « toi » à la fin
  const voted = last(night.members.filter((m) => m.voted));
  const waiting = last(night.members.filter((m) => !m.voted));
  const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  if (!waiting.length) return 'Tout le monde a voté';
  if (!voted.length) return 'Personne n’a encore voté';
  // « Léo et Inès ont voté, on attend Sami et toi »
  const verb = voted.length > 1 ? (voted.some((m) => m.me) ? 'avez voté' : 'ont voté') : voted[0].me ? 'as voté' : 'a voté';
  const subject = voted.length === 1 && voted[0].me ? 'Tu' : cap(names(voted.map(label)));
  return `${subject} ${verb}, on attend ${names(waiting.map(label))}`;
}

/** Une affiche de la soirée. */
const nightPoster = (film) => { remember({ ...film, genres: [] }); return poster(film); };

export function openNight(night, { onChange = () => {}, stale = true } = {}) {
  const sheet = openSheet({ label: `Soirée ciné de ${night.mine ? 'toi' : night.owner}`, cls: 'sheet--night' });
  const title = night.mine ? 'Ta soirée ciné' : `Soirée ciné de ${night.owner}`;
  let picked = night.my_choice;

  /** Relit la soirée (après un vote, une décision). */
  async function refresh() {
    try {
      const fresh = (await myNights()).find((n) => n.id === night.id);
      if (sheet.isClosed()) return;
      if (!fresh) sheet.close();
      else if (JSON.stringify(fresh) !== JSON.stringify(night)) {
        const touched = picked !== night.my_choice; // un film choisi mais pas encore validé reste choisi
        if (!touched || fresh.status !== 'open' || fresh.my_choice === picked) picked = fresh.my_choice;
        night = fresh;
        draw();
      }
    } catch { /* l'écran reste comme il est */ }
    onChange();
  }

  const cancel = () => {
    const button = h('button', { class: 'link sheet__more', type: 'button' }, 'Annuler la soirée');
    button.addEventListener('click', async () => {
      if (!window.confirm('Annuler cette soirée ? Tes invités seront prévenus.')) return;
      button.disabled = true;
      try { await cancelNight(night.id); toast('Soirée annulée'); sheet.close(); onChange(); } catch (error) { toast(error.message, 'error'); button.disabled = false; }
    });
    return button;
  };

  /** Les 3 affiches à toucher (`allowed` : numéros possibles) et le bouton qui valide. */
  function chooser(allowed, action, label) {
    const send = h('button', { class: 'btn btn--primary btn--block', type: 'button' });
    const options = night.films.map((film, i) => {
      const button = h('button', { class: 'night-vote', type: 'button', 'aria-pressed': 'false', disabled: !allowed.includes(i), 'aria-label': film.title },
        nightPoster(film), h('span', { class: 'night-film__title' }, film.title));
      button.addEventListener('click', () => { picked = i; paint(); });
      return button;
    });
    function paint() {
      options.forEach((button, i) => button.setAttribute('aria-pressed', String(i === picked)));
      const same = night.status === 'open' && picked != null && picked === night.my_choice;
      send.disabled = picked == null || same;
      send.textContent = picked == null ? 'Choisis un film' : same ? `Tu as voté pour ${night.films[picked].title}` : `${label} ${night.films[picked].title}`;
    }
    send.addEventListener('click', async () => {
      send.disabled = true;
      try { await action(picked); } catch (error) { toast(error.message, 'error'); }
      await refresh();
      if (send.isConnected) paint(); // rien n'a changé (panne) : le bouton se rallume
    });
    paint();
    return [h('div', { class: 'night-films', role: 'group', 'aria-label': 'Les 3 films' }, options), send];
  }

  const avatars = () => h('div', { class: 'night-who' },
    h('span', { class: 'night-who__avs', 'aria-hidden': 'true' }, night.members.slice(0, 5).map((m) => h('span', { class: `night-av${m.voted ? ' is-in' : ''}` }, initial(m.pseudo)))),
    h('span', { class: 'muted' }, whoLine(night)));
  const bars = () => {
    const max = Math.max(1, ...(night.counts || []));
    return h('ul', { class: 'night-bars' }, night.films.map((film, i) => ({ film, n: night.counts?.[i] || 0, i })).sort((a, b) => (b.i === night.winner) - (a.i === night.winner) || b.n - a.n)
      .map(({ film, n }) => h('li', { class: 'night-bar' },
        h('span', { class: 'night-bar__name' }, film.title), h('span', { class: 'night-bar__n' }, `${n} vote${n > 1 ? 's' : ''}`),
        h('span', { class: 'night-bar__track', 'aria-hidden': 'true' }, h('i', { style: { width: `${(n / max) * 100}%` } })))));
  };
  const rule = () => h('p', { class: 'muted sheet__hint' }, 'En cas d’égalité, c’est l’organisateur qui tranche.');

  function draw() {
    const when = whenText(night.starts_at);
    if (night.status === 'done') {
      const film = night.films[night.winner];
      const others = night.members.filter((m) => !m.me).map((m) => m.pseudo);
      sheet.set({ title },
        h('div', { class: 'night-win' },
          h('span', { class: 'night-win__cup' }, icon('trophy', 30)),
          h('a', { class: 'night-win__poster', href: itemUrl(film), 'aria-label': `Voir la fiche de ${film.title}` }, nightPoster(film)),
          h('p', { class: 'night-win__title' }, `${film.title} gagne`),
          h('p', { class: 'muted' }, `${when}${others.length ? `, avec ${names(others)}` : ''}`)),
        bars(), rule(), ...(night.mine && new Date(night.starts_at) > new Date() ? [cancel()] : []));
      return;
    }
    if (night.status === 'tie') {
      const top = Math.max(...night.counts);
      const best = [0, 1, 2].filter((i) => night.counts[i] === top);
      if (night.mine) {
        if (!best.includes(picked)) picked = null;
        sheet.set({ title: 'Égalité : à toi de trancher', sub: when }, ...chooser(best, (i) => decideNight(night.id, i), 'Choisir'), bars(), cancel());
      } else sheet.set({ title, sub: when }, h('p', {}, `Égalité : ${night.owner} va choisir.`), bars());
      return;
    }
    const until = new Date(night.vote_until);
    const sameDay = until.toDateString() === new Date(night.starts_at).toDateString();
    sheet.set({ title, sub: `${when} · vote ouvert jusqu’à ${sameDay ? hourText(until) : whenText(until).toLowerCase()}` },
      ...chooser([0, 1, 2], (i) => voteNight(night.id, i), 'Voter pour'),
      avatars(),
      ...(night.my_choice != null ? [h('p', { class: 'muted sheet__hint' }, 'Tu peux changer d’avis jusqu’à la fin du vote.')] : []),
      ...(night.mine ? [cancel()] : []));
  }
  draw();
  if (stale) refresh(); // la ligne de « Ce soir » date peut-être de plusieurs minutes : on relit les votes
}

/** Ouvre une soirée depuis son adresse (notification touchée). */
export async function openNightById(id, options) {
  try {
    const night = (await myNights()).find((n) => n.id === id);
    if (night) openNight(night, { ...options, stale: false }); else toast('Cette soirée est terminée ou annulée.');
  } catch (error) { toast(error.message, 'error'); }
}

// ---------------------------------------------------------------------------
//  La petite ligne tout en bas de « Ce soir » (mode « Entre potes »)
// ---------------------------------------------------------------------------
/** Contenu de la ligne : mes soirées en cours, puis « Soirée ciné ». */
export function nightRows(nights, { onOpen, onNew }) {
  const text = (n) => {
    const when = whenText(n.starts_at);
    if (n.status === 'done') return `${n.films[n.winner].title} gagne · ${when}`;
    if (n.status === 'tie') return n.mine ? `Égalité : à toi de trancher · ${when}` : `Égalité · ${when}`;
    return `${n.my_choice == null ? 'À toi de voter' : 'Vote en cours'} · ${when}`;
  };
  return h('div', { class: 'prows prows--card night-line' },
    nights.map((n) => sheetRow({ iconName: n.status === 'done' ? 'trophy' : 'popcorn', title: n.mine ? 'Ta soirée ciné' : `Soirée ciné de ${n.owner}`, text: text(n), onClick: () => onOpen(n) })),
    sheetRow({ iconName: nights.length ? 'plus' : 'popcorn', title: nights.length ? 'Nouvelle soirée' : 'Soirée ciné', text: 'Faire voter tes potes', onClick: onNew }));
}
