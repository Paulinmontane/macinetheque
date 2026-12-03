// ============================================================================
//  Captcha anti-robots et mots de passe (décembre 2026) — pile LOCALE lancée
//  avec les réglages du site en ligne :
//    PASSWORD_MIN=8 CAPTCHA=1 REQUIRE_CURRENT=1 bash up.sh <dépôt>
//  (clé de TEST Cloudflare : le captcha s'affiche et passe toujours).
//   1. sans jeton de captcha, Supabase refuse inscription, connexion, code oublié ;
//   2. nouveaux mots de passe : 8 caractères minimum, mais un ancien compte à
//      6 caractères se connecte toujours sans être obligé de changer ;
//   3. changer son mot de passe demande l'ancien ; « mot de passe oublié » non ;
//   4. dans le navigateur (ordinateur sombre, iPhone clair) : les écrans
//      envoient bien le jeton, aucune erreur, aucun blocage CSP.
//  Lancer : KEYS_FILE=<pile>/keys.env PGPASSWORD=postgres node tests/security/captcha.ui.test.mjs
// ============================================================================
import { execFileSync } from 'node:child_process';
import { env, check, done, CAPTCHA } from '../social/lib.mjs';
import { browser, open, badText, SITE } from '../social/ui.lib.mjs';

const API = 'http://localhost:54321/auth/v1';
const H = { apikey: env.ANON, 'content-type': 'application/json' };
const run = Date.now().toString(36).slice(-5);
const call = async (path, body, headers = H, method = 'POST') => {
  const r = await fetch(`${API}${path}`, { method, headers, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const psql = (sql) => execFileSync('psql', ['-h', '127.0.0.1', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-tAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } }).toString().trim();

// ---------------------------------------------------------------- 1. côté serveur
console.log('— 1. Supabase exige le captcha —');
const email = `captcha-${run}@test.local`;
check('inscription sans captcha : refusée', (await call('/signup', { email, password: 'motdepasse123' })).body.error_code === 'captcha_failed');
check('connexion sans captcha : refusée', (await call('/token?grant_type=password', { email, password: 'motdepasse123' })).body.error_code === 'captcha_failed');
check('« mot de passe oublié » sans captcha : refusé', (await call('/recover', { email })).body.error_code === 'captcha_failed');

console.log('\n— 2. Mots de passe —');
const seven = await call('/signup', { email, password: 'abcdefg', ...CAPTCHA });
check('nouveau compte avec 7 caractères : refusé', seven.status === 422 && seven.body.error_code === 'weak_password', JSON.stringify(seven.body));
const su = await call('/signup', { email, password: 'motdepasse123', ...CAPTCHA });
check('nouveau compte avec 8 caractères ou plus et captcha : accepté', !!su.body.access_token, JSON.stringify(su.body).slice(0, 200));
// compte « d'avant » : mot de passe de 6 caractères, créé directement dans la base
const old = { email: `ancien-${run}@test.local`, password: 'abc123' };
old.id = psql(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', '${old.email}', extensions.crypt('${old.password}', extensions.gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', '', '', '', '') returning id`).split('\n')[0];
psql(`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values ('${old.id}', '${old.id}', '{"sub":"${old.id}","email":"${old.email}","email_verified":true}', 'email', now(), now(), now())`);
const oldLogin = await call('/token?grant_type=password', { email: old.email, password: old.password, ...CAPTCHA });
check('ancien compte à 6 caractères : se connecte toujours', !!oldLogin.body.access_token, JSON.stringify(oldLogin.body).slice(0, 200));

console.log('\n— 3. Changer son mot de passe —');
const T = { ...H, authorization: `Bearer ${su.body.access_token}` };
check('sans l’ancien mot de passe : refusé', (await call('/user', { password: 'nouveau-mdp-123' }, T, 'PUT')).body.error_code === 'current_password_required');
check('avec un faux ancien mot de passe : refusé', (await call('/user', { password: 'nouveau-mdp-123', current_password: 'faux-mdp-123' }, T, 'PUT')).body.error_code === 'current_password_invalid');
check('avec le bon ancien mot de passe : accepté', (await call('/user', { password: 'nouveau-mdp-123', current_password: 'motdepasse123' }, T, 'PUT')).status === 200);
const S = { apikey: env.SERVICE, authorization: `Bearer ${env.SERVICE}`, 'content-type': 'application/json' };
const link = await call('/admin/generate_link', { type: 'recovery', email }, S); // = le code reçu par email
const verified = await call('/verify', { type: 'recovery', email, token: link.body.email_otp || link.body.properties?.email_otp });
check('mot de passe oublié : le code suffit, l’ancien n’est pas demandé', verified.body.access_token
  && (await call('/user', { password: 'recupere-mdp-123' }, { ...H, authorization: `Bearer ${verified.body.access_token}` }, 'PUT')).status === 200);
const relog = await call('/token?grant_type=password', { email, password: 'recupere-mdp-123', ...CAPTCHA });
check('connexion avec le mot de passe récupéré', !!relog.body.access_token);

// ---------------------------------------------------------------- 4. navigateur
const b = await browser();
for (const conf of [{ name: 'ordinateur sombre' }, { name: 'iPhone clair', phone: true, light: true }]) {
  const tag = `[${conf.name}]`;
  const page = await open(b, conf);
  await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  // corps des requêtes envoyées à Supabase (pour vérifier le jeton de captcha)
  const sent = [];
  page.on('request', (r) => { if (r.url().includes('/auth/v1/')) sent.push({ url: r.url(), body: r.postData() || '' }); });
  const tokenSent = (part) => sent.some((r) => r.url.includes(part) && /captcha_token":"[^"]+/.test(r.body));

  // inscription : 7 caractères → bouton grisé avec l'explication, puis 8+ → compte créé
  await page.goto(SITE);
  await page.click('text=Créer un compte');
  const mail = `ecran-${conf.phone ? 'tel' : 'pc'}-${run}@test.local`;
  await page.fill('#auth-email', mail);
  await page.fill('#auth-password', 'abcdefg');
  await page.fill('#auth-password-confirm', 'abcdefg');
  check(`${tag} inscription : 7 caractères → bouton grisé et « Au moins 8 caractères »`, await page.locator('button[type=submit]').isDisabled() && /Au moins 8 caractères/.test(await page.locator('.field__hint').last().innerText()));
  check(`${tag} inscription : « 8 caractères minimum » indiqué dans le champ`, (await page.getAttribute('#auth-password', 'placeholder')) === '8 caractères minimum');
  await page.fill('#auth-password', 'motdepasse123');
  await page.fill('#auth-password-confirm', 'motdepasse123');
  await page.waitForTimeout(2500); // laisse le captcha de test se résoudre (visible avec cette clé)
  await page.screenshot({ path: `/tmp/claude-0/captcha-${conf.phone ? 'iphone' : 'pc'}.png` });
  await page.click('button[type=submit]');
  await page.waitForSelector('.topbar, .onboarding, .form__message--success', { timeout: 30000 }).catch(() => {});
  check(`${tag} inscription avec captcha : compte créé`, tokenSent('/signup') && psql(`select count(*) from auth.users where email = '${mail}'`) === '1', JSON.stringify(sent.map((r) => r.url)));

  // l'ancien compte à 6 caractères : connexion normale, rien d'imposé
  const page2 = await open(b, conf);
  const sent2 = [];
  page2.on('request', (r) => { if (r.url().includes('/auth/v1/token')) sent2.push(r.postData() || ''); });
  await page2.goto(SITE);
  await page2.fill('#auth-email', old.email);
  await page2.fill('#auth-password', old.password);
  await page2.click('button[type=submit]');
  const opened = await page2.waitForSelector('.topbar', { timeout: 30000 }).then(() => true).catch(() => false);
  check(`${tag} ancien compte (6 caractères) : connecté sans devoir changer de mot de passe`, opened && sent2.some((p) => /captcha_token":"[^"]+/.test(p)) && !/mot de passe trop/i.test(await page2.evaluate(() => document.body.innerText)));

  // Compte → changer le mot de passe : l'ancien est demandé et vérifié
  await page2.evaluate(() => { location.hash = '#/compte'; });
  await page2.waitForSelector('#account-current-password', { timeout: 15000 });
  await page2.fill('#account-current-password', 'mauvais1');
  await page2.fill('#account-password', 'nouveau-mdp-456');
  await page2.fill('#account-password-confirm', 'nouveau-mdp-456');
  await page2.click('text=Changer le mot de passe');
  await page2.waitForTimeout(1500);
  check(`${tag} compte : mauvais mot de passe actuel → « Mot de passe actuel incorrect »`, /Mot de passe actuel incorrect/.test(await page2.evaluate(() => document.body.innerText)));
  await page2.fill('#account-current-password', old.password);
  await page2.click('text=Changer le mot de passe');
  await page2.waitForTimeout(1500);
  check(`${tag} compte : bon mot de passe actuel → « Mot de passe modifié »`, /Mot de passe modifié/.test(await page2.evaluate(() => document.body.innerText)));
  old.password = 'nouveau-mdp-456';
  check(`${tag} le nouveau mot de passe marche`, !!(await call('/token?grant_type=password', { email: old.email, password: old.password, ...CAPTCHA })).body.access_token);
  // on remet un mot de passe court « d'avant » pour le tour suivant
  psql(`update auth.users set encrypted_password = extensions.crypt('abc123', extensions.gen_salt('bf')) where id = '${old.id}'`);
  old.password = 'abc123';
  check(`${tag} compte : aucun null/undefined, aucune erreur`, (await badText(page2)).length === 0 && page2.errors.length === 0, page2.errors.join(' | '));
  await page2.context().close();

  // mot de passe oublié : la demande de code part avec le jeton
  const page3 = await open(b, conf);
  const sent3 = [];
  page3.on('request', (r) => { if (r.url().includes('/auth/v1/recover')) sent3.push(r.postData() || ''); });
  await page3.goto(SITE);
  await page3.click('text=Mot de passe oublié ?');
  await page3.fill('#auth-email', old.email);
  await page3.click('button[type=submit]');
  await page3.waitForTimeout(4000);
  check(`${tag} « mot de passe oublié » : la demande part avec le jeton de captcha`, sent3.some((p) => /captcha_token":"[^"]+/.test(p)), sent3.join(' | ').slice(0, 200));
  await page3.context().close();

  // page d'administration : connexion avec captcha (compte normal → « pas administrateur »)
  const adm = await open(b, conf);
  await adm.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  await adm.goto(`${SITE}admin.html`);
  await adm.waitForSelector('#admin-email', { timeout: 15000 });
  await adm.fill('#admin-email', old.email);
  await adm.fill('#admin-password', old.password);
  await adm.click('button[type=submit]');
  const admText = await adm.waitForFunction(() => /n’est pas administrateur/.test(document.body.innerText), null, { timeout: 30000 }).then(() => true).catch(() => false);
  check(`${tag} admin.html : connexion avec captcha, compte normal refusé`, admText);
  check(`${tag} admin.html : aucune violation CSP ni erreur`, (await adm.evaluate(() => window.__csp)).length === 0 && adm.errors.length === 0, `${await adm.evaluate(() => window.__csp.join(' | '))} ${adm.errors.join(' | ')}`);
  await adm.context().close();

  check(`${tag} écrans de compte : aucune violation CSP`, (await page.evaluate(() => window.__csp || [])).length === 0, await page.evaluate(() => (window.__csp || []).join(' | ')));
  check(`${tag} écrans de compte : aucune erreur JavaScript`, page.errors.length === 0, page.errors.join(' | ').slice(0, 300));
  check(`${tag} pas de défilement horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.context().close();
}
await b.close();
done();
