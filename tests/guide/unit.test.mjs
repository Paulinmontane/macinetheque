// V8 mission 5, sans navigateur : règles des astuces, réunion de deux appareils, découvertes, nouveautés, « Aller à ».
//   node tests/guide/unit.test.mjs
const memory = new Map();
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
globalThis.window ||= globalThis;
globalThis.addEventListener ||= () => {};
const element = () => ({ style: {}, dataset: {}, children: [], childNodes: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, removeAttribute() {}, append() {}, prepend() {}, replaceChildren() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document ||= { ...element(), body: element(), head: element(), documentElement: element(), visibilityState: 'visible', createElement: element, createElementNS: element, createTextNode: element, createDocumentFragment: element };
globalThis.Node ||= class {};
globalThis.location ||= { hash: '', hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
// faux client Supabase : aucune requête ne part
const nothing = new Proxy(() => nothing, { get: (_, key) => (key === 'then' ? (done) => done({ data: null, error: { message: 'test sans base' } }) : nothing), apply: () => nothing });
globalThis.window.supabase = { createClient: () => nothing };

let pass = 0; let fail = 0;
const check = (name, ok, extra = '') => { if (ok) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };
const { state } = await import('../../js/store.js');
const { merge, readGuide } = await import('../../js/guide.js');
const { TIPS, weeklyCap, eligible } = await import('../../js/tips.js');
const { GROUPS, toTry } = await import('../../js/discoveries.js');
const { NEWS, newsLines, newsAll } = await import('../../js/news.js');
const { findPages } = await import('../../js/pages.js');
const text = (tip) => (typeof tip.text === 'function' ? tip.text() : tip.text);

state.user = { id: 'moi' };
console.log('— astuces');
check('17 astuces, noms uniques', TIPS.length === 17 && new Set(TIPS.map((t) => t.id)).size === 17, TIPS.length);
check('140 caractères au plus', TIPS.every((t) => text(t).length <= 140), TIPS.filter((t) => text(t).length > 140).map((t) => t.id).join());
check('trois formats', TIPS.every((t) => ['bulle', 'carte', 'bandeau'].includes(t.format)));
check('plafond : 5, 3, 2, 2, puis 1', [0, 1, 2, 3, 4, 5, 8].map((w) => weeklyCap(w)).join() === '5,3,2,2,1,1,1');
check('« Moins » : moitié', [0, 1, 2, 3, 4, 5, 6].map((w) => weeklyCap(w, 'moins')).join() === '2,1,1,1,1,0,1');
check('« Aucune » : zéro', [0, 1, 5].every((w) => weeklyCap(w, 'aucune') === 0));
check('rien sur les fonctions encore cachées', !TIPS.some((t) => /recommander|soirée ciné|avec qui/i.test(text(t))));

const tip = { id: 'essai', from: 2, limit: 6, ready: () => false, used: () => false };
const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const past = (value) => { readGuide().tips.essai = value; };
check('avant son jour : non ; déclencheur absent : non', !eligible({ ...tip, ready: () => true }, 1) && !eligible(tip, 3));
check('déclencheur, ou date limite atteinte : oui', eligible({ ...tip, ready: () => true }, 2) && eligible(tip, 6));
check('fonction déjà utilisée : jamais', !eligible({ ...tip, used: () => true }, 10));
past({ n: 1, last: day(4), state: '' }); check('ignorée : pas avant 5 jours', !eligible(tip, 10));
past({ n: 1, last: day(5.1), state: '' }); check('ignorée : revient après 5 jours', eligible(tip, 10));
past({ n: 2, last: day(30), state: '' }); check('… une seule fois', !eligible(tip, 60));
past({ n: 1, last: day(13), state: 'non' }); check('refusée : pas avant 14 jours', !eligible(tip, 20));
past({ n: 1, last: day(14.1), state: 'non' }); check('refusée : possible après 14 jours', eligible(tip, 20));
past({ n: 1, last: day(60), state: 'ok' }); check('suivie : plus jamais', !eligible(tip, 90));

console.log('— deux appareils');
const a = { start: day(5), visit: { 1: 'passe', 2: 'fait' }, tips: { x: { n: 1, last: day(3), state: 'non' } }, log: [day(3)], done: { a: 1 }, open: { fiche: 2 }, mode: { value: 'moins', at: day(4) }, news: { v8: 1 } };
const c = { start: day(2), visit: { 1: 'fait', 3: 'passe', fin: day(1) }, tips: { x: { n: 2, last: day(1), state: '' }, y: { n: 1, last: day(1), state: 'ok' } }, log: [day(1)], done: { b: 1 }, open: { fiche: 1 }, mode: { value: 'normal', at: day(1) }, noSubs: true };
const m = merge(a, c); const m2 = merge(c, a);
check('réunion : rien n’est perdu, dans les deux sens', [m, m2].every((g) => g.start === a.start && g.visit[1] === 'fait' && g.visit[2] === 'fait' && g.visit.fin && g.tips.x.n === 2 && g.tips.y.state === 'ok' && g.log.length === 2 && g.done.a && g.done.b && g.open.fiche === 2 && g.mode.value === 'normal' && g.news.v8 && g.noSubs));
check('état abîmé : jamais d’erreur', ['x', null, 3, [], { tips: 4, log: 'a', visit: null }].every((bad) => Array.isArray(merge(bad, {}).log)));

console.log('— découvertes et nouveautés');
const all = GROUPS.flatMap(([, list]) => list);
check('26 découvertes en 5 groupes (6, 7, 4, 4, 5)', all.length === 26 && GROUPS.map(([, l]) => l.length).join() === '6,7,4,4,5');
check('noms uniques, chacune mène quelque part', new Set(all.map((e) => e.id)).size === 26 && all.every((e) => e.href && e.title && e.done));
check('« À essayer » connaît les 26 et en montre 3', toTry(all.map((e) => ({ ...e, isDone: false })), 99).length === 26 && toTry(all.map((e) => ({ ...e, isDone: false }))).length === 3);
state.potes = false;
check('nouveautés : 3 lignes au plus, rien de caché', NEWS.every((n) => newsLines(n).length <= 3) && !newsAll(NEWS[0]).some((l) => /Recommander|Soirée/.test(l.title)));
state.potes = true;
check('… et elles apparaissent quand la base est prête', newsAll(NEWS[0]).filter((l) => /Recommander|Soirée/.test(l.title)).length === 2);
state.potes = false;

console.log('— « Aller à »');
state.social = true;
const first = (q) => findPages(q)[0]?.title || null;
for (const [q, title] of [['badge', 'Badges'], ['BADGES', 'Badges'], ['a voir', 'À voir'], ['netflix', null], ['mot de passe', 'Mot de passe'], ['couleur', 'Apparence'], ['idées écartées', 'Idées écartées'], ['aide', 'Aide'], ['stat', 'Statistiques']]) {
  const got = first(q);
  check(`« ${q} » → ${title || 'une page'}`, title ? got === title : !!got, got);
}
check('un titre de film ne propose pas de page', ['inception', 'interstellar', 'dune', 'le parrain'].every((q) => !findPages(q).length), ['inception', 'interstellar', 'dune', 'le parrain'].map(first).join());
check('3 pages au plus', findPages('mes').length <= 3);
console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
