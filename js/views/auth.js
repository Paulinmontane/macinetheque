// ============================================================================
//  Écrans de compte : connexion, inscription, mot de passe oublié,
//  choix d'un nouveau mot de passe (après clic sur le lien reçu par email).
// ============================================================================
import { h, icon } from '../utils.js';
import { sb, SITE_URL } from '../supabase.js';
import { brand } from '../ui/logo.js';
import { passwordField, linkConfirmation, NEW_PASSWORD_MIN } from '../ui/password.js';
import { captchaBox } from '../ui/captcha.js';

/** Traduit les messages d'erreur de Supabase (en anglais) en français clair. */
export function authMessage(error) {
  const text = String(error?.message || error || '');
  const code = error?.code || '';
  if (code === 'user_banned' || /user is banned|banned/i.test(text)) return 'Ton compte a été suspendu.';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(text)) return 'Email ou mot de passe incorrect.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(text)) return 'Ton adresse email n’est pas encore confirmée. Clique sur le lien reçu par email.';
  if (code === 'user_already_exists' || /already registered|already been registered/i.test(text)) return 'Un compte existe déjà avec cette adresse email.';
  if (code === 'weak_password' || /password should be|weak password/i.test(text)) return `Mot de passe trop court : au moins ${NEW_PASSWORD_MIN} caractères.`;
  if (code === 'current_password_invalid' || code === 'current_password_required' || /current password/i.test(text)) return 'Mot de passe actuel incorrect.';
  if (code === 'captcha_failed' || /captcha/i.test(text)) return 'La vérification anti-robot a échoué. Réessaie dans un instant.';
  if (code === 'same_password' || /different from the old/i.test(text)) return 'Le nouveau mot de passe doit être différent de l’ancien.';
  if (/rate limit|only request this after|too many requests/i.test(text) || error?.status === 429) return 'Trop de tentatives. Patiente une minute avant de réessayer (les emails gratuits sont limités).';
  if (/not authorized|email address .* invalid|invalid.*email/i.test(text)) return 'Cette adresse email n’est pas acceptée. Vérifie-la (voir le README, partie « emails »).';
  // Supabase répond la même chose pour un code faux et un code périmé
  if (code === 'otp_expired' || /expired or is invalid|token has expired|expired/i.test(text)) return 'Code incorrect ou expiré (il est valable 15 minutes). Vérifie les 6 chiffres, ou touche « Renvoyer un code ».';
  if (/invalid.*(token|otp)|token.*invalid|otp/i.test(text)) return 'Code incorrect. Vérifie les 6 chiffres reçus par email.';
  if (/invalid.*link/i.test(text)) return 'Ce lien n’est plus valable. Redemande un email.';
  if (/failed to fetch|network|load failed/i.test(text)) return 'Connexion impossible. Vérifie ta connexion internet.';
  if (/signups? not allowed|disabled/i.test(text)) return 'Les inscriptions sont désactivées sur ce site.';
  return text || 'Une erreur est survenue. Réessaie.';
}

// ---------------------------------------------------------------------------
//  Adresses email déjà utilisées pour se connecter SUR CET APPAREIL.
//  Elles restent dans ce navigateur (jamais envoyées nulle part) et servent à
//  pré-remplir la connexion et à aider en cas d'« email oublié ».
// ---------------------------------------------------------------------------
const EMAILS_KEY = 'macinetheque:emails';

/**
 * Réinitialisation par code en cours : pendant ce temps, app.js n'ouvre pas
 * le site (la vérification du code connecte déjà le compte, mais le nouveau
 * mot de passe n'est pas encore choisi). `done` est appelée à la fin.
 */
export const codeReset = { active: false, done: null };

export function knownEmails() {
  try { return JSON.parse(localStorage.getItem(EMAILS_KEY) || '[]').filter((e) => typeof e === 'string'); } catch { return []; }
}
/** Retient une adresse (la plus récente en premier, 3 au maximum). */
export function rememberEmail(address) {
  if (!address) return;
  try { localStorage.setItem(EMAILS_KEY, JSON.stringify([address, ...knownEmails().filter((e) => e !== address)].slice(0, 3))); } catch { /* navigation privée : tant pis */ }
}
function forgetEmail(address) {
  try { localStorage.setItem(EMAILS_KEY, JSON.stringify(knownEmails().filter((e) => e !== address))); } catch { /* sans gravité */ }
}

/**
 * Écran « Email oublié ? ». Le site ne peut pas dire si une adresse possède
 * un compte (sinon n'importe qui pourrait tester des adresses) : il aide
 * plutôt à la retrouver.
 */
function renderForgotEmail(root, { onPick }) {
  const list = h('div', { class: 'known-emails' });
  const paint = () => {
    const emails = knownEmails();
    list.replaceChildren(...(emails.length
      ? [h('p', { class: 'field__label' }, emails.length > 1 ? 'Adresses déjà utilisées sur cet appareil' : 'Adresse déjà utilisée sur cet appareil'),
        ...emails.map((address) => h('div', { class: 'known-email' },
          h('button', { class: 'btn btn--block known-email__use', type: 'button', onClick: () => onPick(address) }, address),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Oublier ${address} sur cet appareil`, title: 'Oublier cette adresse sur cet appareil', onClick: () => { forgetEmail(address); paint(); } }, icon('close', 16))))]
      : [h('p', { class: 'form__message' }, 'Aucune connexion n’a encore eu lieu sur cet appareil, depuis ce navigateur.')]));
  };
  paint();
  root.replaceChildren(h('main', { class: 'auth' },
    h('div', { class: 'auth__card' },
      brand({ big: true }),
      h('h1', { class: 'auth__title' }, 'Email oublié'),
      h('p', { class: 'auth__sub' }, 'Ton compte, c’est ton adresse email. Voici comment la retrouver.'),
      list,
      h('ol', { class: 'tips' },
        h('li', {}, h('strong', {}, 'Cherche l’email de confirmation. '), 'Dans chacune de tes boîtes mail (y compris les indésirables), cherche « Supabase » : c’est l’expéditeur du message reçu à l’inscription. La boîte qui l’a reçu est la bonne.'),
        h('li', {}, h('strong', {}, 'Regarde les mots de passe enregistrés. '), 'Sur iPhone : Réglages → Mots de passe (ou l’app Mots de passe), puis cherche « github.io ». Sur ordinateur : le gestionnaire de mots de passe de ton navigateur.'),
        h('li', {}, h('strong', {}, 'Demande au propriétaire du site. '), 'Il voit la liste des comptes dans Supabase (Authentication → Users).')),
      h('p', { class: 'muted' }, 'Ensuite, si tu as aussi oublié ton mot de passe, utilise « Mot de passe oublié ? » avec la bonne adresse.'),
      h('div', { class: 'auth__links' },
        h('button', { class: 'link', type: 'button', onClick: () => renderAuth(root, { mode: 'login' }) }, 'Retour à la connexion'),
        h('button', { class: 'link', type: 'button', onClick: () => renderAuth(root, { mode: 'forgot' }) }, 'Mot de passe oublié ?')))));
}

/**
 * Affiche l'écran de compte dans `root`.
 *   mode  : 'login' | 'signup' | 'forgot' | 'reset' | 'email' (email oublié)
 *   notice: message d'information à afficher en haut (facultatif)
 */
export function renderAuth(root, { mode = 'login', notice = null, onRecovered = null, email: prefill = null, autoSend = false } = {}) {
  if (mode === 'email') {
    renderForgotEmail(root, { onPick: (address) => renderAuth(root, { mode: 'login', email: address }) });
    return;
  }
  const titles = {
    login: ['Connexion', 'Retrouve ta collection de films et de séries.'],
    signup: ['Créer un compte', 'Quelques secondes suffisent pour commencer à noter.'],
    forgot: ['Mot de passe oublié', 'Tu reçois un code à 6 chiffres par email, tu le tapes ici avec ton nouveau mot de passe, et c’est fini.'],
    reset: ['Nouveau mot de passe', 'Choisis ton nouveau mot de passe.'],
  };
  const [title, subtitle] = titles[mode];

  const message = h('p', { class: 'form__message', role: 'alert', hidden: !notice }, notice?.text || '');
  if (notice) message.classList.add(`form__message--${notice.kind || 'info'}`);
  const show = (text, kind = 'error') => {
    message.hidden = false;
    message.textContent = text;
    message.className = `form__message form__message--${kind}`;
  };

  const email = h('input', { class: 'input', type: 'email', name: 'email', id: 'auth-email', required: true, autocomplete: 'email', placeholder: 'prenom@exemple.fr', inputmode: 'email', autocapitalize: 'off' });
  // pré-rempli : adresse choisie dans « Email oublié », ou dernière adresse utilisée ici
  email.value = prefill || (mode === 'login' || mode === 'forgot' ? knownEmails()[0] || '' : '');
  // Mot de passe : icône œil pour l'afficher ; à l'inscription et après un
  // « mot de passe oublié », un second champ de confirmation.
  const needsConfirm = mode === 'signup' || mode === 'reset';
  const pass = passwordField({
    id: 'auth-password', label: mode === 'reset' ? 'Nouveau mot de passe' : 'Mot de passe',
    autocomplete: mode === 'login' ? 'current-password' : 'new-password',
    placeholder: mode === 'login' ? 'Ton mot de passe' : `${NEW_PASSWORD_MIN} caractères minimum`,
  });
  const password = pass.input;
  const confirm = needsConfirm
    ? passwordField({ id: 'auth-password-confirm', label: 'Confirmer le mot de passe', autocomplete: 'new-password', placeholder: 'Le même mot de passe' })
    : null;
  // captcha anti-robots : connexion, inscription et « mot de passe oublié »
  const captcha = mode === 'reset' ? null : captchaBox();
  const submitLabels = { login: 'Se connecter', signup: 'Créer mon compte', forgot: 'Recevoir le code', reset: 'Enregistrer le mot de passe' };
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, submitLabels[mode]);
  // Le bouton reste désactivé tant que les deux mots de passe ne sont pas identiques.
  const passwordsMatch = needsConfirm
    ? linkConfirmation({ password, confirm: confirm.input, hint: confirm.hint, submit })
    : () => true;

  // « Mot de passe incorrect — Réinitialiser en 30 secondes », sous le champ
  const wrong = h('p', { class: 'auth__wrong', hidden: true, role: 'alert' }, 'Mot de passe incorrect — ',
    h('button', { class: 'link', type: 'button', onClick: () => renderAuth(root, { mode: 'forgot', email: email.value.trim(), autoSend: true }) }, 'Réinitialiser en 30 secondes'));
  password.addEventListener('input', () => { wrong.hidden = true; });

  /** Envoie le code et passe à l'écran « code + nouveau mot de passe ». */
  async function sendCode(address) {
    if (!address) { show('Indique ton adresse email.'); return; }
    const { error } = await sb.auth.resetPasswordForEmail(address, { redirectTo: SITE_URL, captchaToken: await captcha.token() });
    if (error) throw error;
    renderCodeStep(root, address);
  }

  const form = h('form', { class: 'form', novalidate: false },
    message,
    mode !== 'reset' && h('label', { class: 'field', for: 'auth-email' }, h('span', { class: 'field__label' }, 'Email'), email),
    mode !== 'forgot' && pass.field,
    mode === 'login' && wrong,
    confirm && confirm.field,
    captcha && captcha.el,
    submit);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!passwordsMatch()) return;
    submit.disabled = true;
    submit.classList.add('is-loading');
    message.hidden = true;
    try {
      if (mode === 'login') {
        // un ancien mot de passe plus court que le nouveau minimum reste accepté :
        // Supabase le signale (weakPassword) mais on n'oblige personne à le changer
        const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value, options: { captchaToken: await captcha.token() } });
        if (error) {
          // mauvais mot de passe : le raccourci vers la réinitialisation, juste sous le champ
          if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) {
            message.hidden = true;
            wrong.hidden = false;
            password.select();
            return;
          }
          throw error;
        }
        // la suite (chargement des données) est déclenchée par onAuthStateChange dans app.js
      } else if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({
          email: email.value.trim(), password: password.value, options: { emailRedirectTo: SITE_URL, captchaToken: await captcha.token() },
        });
        if (error) throw error;
        if (data.user && data.user.identities && data.user.identities.length === 0) {
          show('Un compte existe déjà avec cette adresse email. Connecte-toi, ou utilise « Mot de passe oublié ».');
        } else if (!data.session) {
          form.replaceChildren(h('p', { class: 'form__message form__message--success' },
            `Presque fini ! Un email de confirmation vient d’être envoyé à ${email.value.trim()}. Clique sur le lien qu’il contient pour activer ton compte (pense à regarder dans les indésirables).`));
        }
      } else if (mode === 'forgot') {
        await sendCode(email.value.trim());
      } else if (mode === 'reset') {
        const { error } = await sb.auth.updateUser({ password: password.value });
        if (error) throw error;
        onRecovered?.();
      }
    } catch (error) {
      show(authMessage(error));
    } finally {
      captcha?.reset(); // un jeton ne sert qu'une fois
      submit.disabled = false;
      submit.classList.remove('is-loading');
      passwordsMatch(); // remet le bouton dans l'état qui correspond aux champs
    }
  });

  // l'adresse déjà tapée suit quand on passe d'un écran à l'autre
  const link = (label, target) => h('button', { class: 'link', type: 'button', onClick: () => renderAuth(root, { mode: target, email: email.value.trim() || null }) }, label);
  const links = {
    login: [link('Créer un compte', 'signup'), link('Mot de passe oublié ?', 'forgot'), link('Email oublié ?', 'email')],
    signup: [link('J’ai déjà un compte', 'login')],
    forgot: [link('Retour à la connexion', 'login'), link('Email oublié ?', 'email')],
    reset: [],
  }[mode];

  // V7 (juridique) : conditions et vie privée, ouvertes à la place du formulaire (bouton « Retour »)
  const back = () => renderAuth(root, { mode, email: email.value.trim() || null });
  const openLegal = (id) => import('./legal.js').then((m) => m.renderLegalStandalone(root, id, back));
  const legalLink = (id, label) => h('button', { class: 'link', type: 'button', onClick: () => openLegal(id) }, label);
  const consent = mode === 'signup'
    ? [h('p', { class: 'auth__consent' }, 'En créant un compte, tu acceptes les ', legalLink('conditions', 'conditions d’utilisation'), ' et la ', legalLink('vie-privee', 'politique de vie privée'), '. Moins de 15 ans : avec l’accord d’un parent.')]
    : [];
  const footer = mode === 'login' || mode === 'signup'
    ? [h('nav', { class: 'legal__links auth__legal', 'aria-label': 'Informations juridiques' },
      legalLink('conditions', 'Conditions'), legalLink('vie-privee', 'Vie privée'), legalLink('mentions-legales', 'Mentions légales'))]
    : [];
  if (consent.length) form.insertBefore(consent[0], submit);

  root.replaceChildren(h('main', { class: 'auth' },
    h('div', { class: 'auth__card' },
      brand({ big: true }),
      h('h1', { class: 'auth__title' }, title),
      h('p', { class: 'auth__sub' }, subtitle),
      form,
      ...(links.length ? [h('div', { class: 'auth__links' }, links)] : []),
      ...footer)));

  (mode === 'reset' || (mode === 'login' && email.value) ? password : email).focus({ preventScroll: true });
  // venu de « Réinitialiser en 30 secondes » avec l'email déjà tapé : le code part tout de suite
  if (mode === 'forgot' && autoSend && email.value) form.requestSubmit();
}

/**
 * Écran unique : code à 6 chiffres reçu par email → nouveau mot de passe +
 * confirmation → connecté automatiquement. Le lien de l'email marche aussi.
 */
function renderCodeStep(root, address) {
  let wrongCodes = 0;
  let lockedUntil = 0;
  let accepted = null; // code déjà accepté par le serveur : il ne sert qu'une fois, on ne le renvoie pas
  const message = h('p', { class: 'form__message form__message--success', role: 'alert' },
    `Email envoyé à ${address} (regarde aussi dans les indésirables). Il contient un code à 6 chiffres à taper ci-dessous, ou un lien : clique simplement dessus pour choisir ton nouveau mot de passe.`);
  const show = (text, kind = 'error') => { message.hidden = false; message.textContent = text; message.className = `form__message form__message--${kind}`; };
  const code = h('input', { class: 'input auth__code', id: 'auth-code', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, pattern: '[0-9]{6}', placeholder: '123456', required: true, 'aria-label': 'Code à 6 chiffres reçu par email' });
  code.addEventListener('input', () => { code.value = code.value.replace(/\D/g, '').slice(0, 6); });
  const pass = passwordField({ id: 'auth-password', label: 'Nouveau mot de passe', autocomplete: 'new-password', placeholder: `${NEW_PASSWORD_MIN} caractères minimum` });
  const confirm = passwordField({ id: 'auth-password-confirm', label: 'Confirmer le mot de passe', autocomplete: 'new-password', placeholder: 'Le même mot de passe' });
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, 'Changer et me connecter');
  const captcha = captchaBox(); // seulement pour « Renvoyer un code »
  const passwordsMatch = linkConfirmation({ password: pass.input, confirm: confirm.input, hint: confirm.hint, submit });

  // renvoyer un code : au plus une fois par minute
  const resend = h('button', { class: 'link', type: 'button' }, 'Renvoyer un code');
  let wait = 60;
  const tick = setInterval(() => {
    wait -= 1;
    resend.disabled = wait > 0;
    resend.textContent = wait > 0 ? `Renvoyer un code (${wait} s)` : 'Renvoyer un code';
    if (wait <= 0) clearInterval(tick);
  }, 1000);
  resend.disabled = true;
  resend.addEventListener('click', async () => {
    resend.disabled = true;
    let error = null;
    try {
      ({ error } = await sb.auth.resetPasswordForEmail(address, { redirectTo: SITE_URL, captchaToken: await captcha.token() }));
    } catch (failure) { error = failure; }
    captcha.reset();
    if (error) { show(authMessage(error)); resend.disabled = false; return; }
    wrongCodes = 0;
    accepted = null;
    show('Nouveau code envoyé.', 'success');
    wait = 60;
    const again = setInterval(() => { wait -= 1; resend.disabled = wait > 0; resend.textContent = wait > 0 ? `Renvoyer un code (${wait} s)` : 'Renvoyer un code'; if (wait <= 0) clearInterval(again); }, 1000);
  });

  const form = h('form', { class: 'form' },
    message,
    h('label', { class: 'field', for: 'auth-code' }, h('span', { class: 'field__label' }, 'Code reçu par email'), code),
    pass.field, confirm.field, submit, captcha.el);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!passwordsMatch()) return;
    if (!/^\d{6}$/.test(code.value)) { show('Le code fait 6 chiffres.'); code.focus(); return; }
    if (Date.now() < lockedUntil) { show(`Trop d’essais : patiente ${Math.ceil((lockedUntil - Date.now()) / 1000)} s ou demande un nouveau code.`); return; }
    submit.disabled = true;
    submit.classList.add('is-loading');
    codeReset.active = true; // la vérification connecte le compte : app.js attend la fin
    try {
      if (accepted !== code.value) {
        const { error } = await sb.auth.verifyOtp({ email: address, token: code.value, type: 'recovery' });
        if (error) {
          wrongCodes += 1;
          if (wrongCodes >= 5) lockedUntil = Date.now() + 60000; // limite anti-abus (la base limite aussi)
          throw error;
        }
        accepted = code.value;
      }
      const { error: updateError } = await sb.auth.updateUser({ password: pass.input.value });
      if (updateError && !/different from the old/i.test(updateError.message)) throw updateError;
      clearInterval(tick);
      rememberEmail(address);
      codeReset.active = false;
      codeReset.done?.();
    } catch (error) {
      codeReset.active = !!accepted; // code accepté mais mot de passe pas encore changé : on reste sur cet écran
      show(authMessage(error));
    } finally {
      submit.disabled = false;
      submit.classList.remove('is-loading');
      passwordsMatch();
    }
  });
  /** Retour à la connexion : si le code avait déjà connecté le compte, on referme cette connexion. */
  const giveUp = async () => {
    clearInterval(tick);
    if (accepted) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    codeReset.active = false;
    renderAuth(root, { mode: 'login', email: address });
  };

  root.replaceChildren(h('main', { class: 'auth' },
    h('div', { class: 'auth__card' },
      brand({ big: true }),
      h('h1', { class: 'auth__title' }, 'Nouveau mot de passe'),
      h('p', { class: 'auth__sub' }, 'Tape le code à 6 chiffres reçu par email, puis choisis ton nouveau mot de passe.'),
      form,
      h('div', { class: 'auth__links' }, resend,
        h('button', { class: 'link', type: 'button', onClick: giveUp }, 'Retour à la connexion')))));
  code.focus({ preventScroll: true });
}
