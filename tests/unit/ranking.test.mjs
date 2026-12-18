// V7 mission 6 (sans navigateur ni réseau) : « Affiner mon classement » — dichotomie (3 questions au plus),
// rangement d'une case, œuvres pas encore classées, départage du tri par note.   node tests/unit/ranking.test.mjs
const R = await import('../../js/ranking.js');

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };

const entry = (id, rating, { type = 'film', basis = 'direct', last = '2026-01-01' } = {}) => ({ item: { source: 'wikidata', source_id: `Q${id}`, type, title: `Œuvre ${id}` }, rating, basis, lastWatched: last });

// ---------------------------------------------------------------- dichotomie
// ordre « vrai » des goûts : plus le numéro est petit, plus l'œuvre est aimée
const truth = (key) => Number(key.slice(1));
function place(key, others) {
  let st = R.startRefine(key, others);
  let asked = 0;
  for (let q = R.nextQuestion(st); q; q = R.nextQuestion(st)) { asked += 1; st = R.answer(st, truth(key) < truth(q)); }
  return { list: R.placed(st), asked };
}
const seven = ['a1', 'a3', 'a5', 'a7', 'a9', 'a11', 'a13'].map((k) => `Q${k.slice(1)}`);
for (const n of [0, 2, 4, 6, 8, 10, 12, 14]) {
  const { list, asked } = place(`Q${n}`, seven);
  const sorted = [...list].sort((x, y) => truth(x) - truth(y));
  check(`7 œuvres classées : la nouvelle (${n}) trouve sa place exacte en ${asked} question(s)`, asked <= 3 && list.join() === sorted.join(), list.join());
}
check('1 seule autre œuvre : 1 question', place('Q2', ['Q1']).asked === 1);
check('aucune autre œuvre : aucune question', R.nextQuestion(R.startRefine('Q1', [])) === null);
{
  const many = Array.from({ length: 40 }, (_, i) => `Q${i * 2 + 1}`);
  const { list, asked } = place('Q40', many);
  const at = list.indexOf('Q40');
  check('40 œuvres : jamais plus de 3 questions', asked === 3);
  check('… placée au bon endroit à quelques rangs près', Math.abs(at - 20) <= 5, String(at));
}
check('la clé déjà présente n’est jamais en double', R.placed(R.startRefine('Q2', ['Q1', 'Q2', 'Q3'])).filter((k) => k === 'Q2').length === 1);

// ---------------------------------------------------------------- cases et départage
const col = [entry(1, 4.5, { last: '2026-03-01' }), entry(2, 4.5, { last: '2026-05-01' }), entry(3, 4.5, { last: '2026-04-01' }),
  entry(4, 4), entry(5, 4.5, { type: 'serie' }), entry(6, 4.5, { basis: 'episodes' })];
let classement = {};
check('pas encore classées : la plus récente d’abord', R.bucketEntries(col, 'film', 4.5, classement).map((e) => e.item.source_id).join() === 'Q2,Q3,Q1');
check('une case ne mêle ni séries ni moyennes d’épisodes', R.bucketEntries(col, 'film', 4.5, classement).length === 3);
check('sans rien de classé, on compare à toutes les autres', R.refineCandidates(R.bucketEntries(col, 'film', 4.5, classement), classement, 'film', 4.5, 'wikidata:Q1').length === 2);
classement = R.withBucket(classement, 'film', 4.5, ['wikidata:Q1', 'wikidata:Q3']);
check('classées d’abord (dans l’ordre choisi), puis les autres', R.bucketEntries(col, 'film', 4.5, classement).map((e) => e.item.source_id).join() === 'Q1,Q3,Q2');
check('une fois une case classée, on ne compare qu’aux classées', R.refineCandidates(R.bucketEntries(col, 'film', 4.5, classement), classement, 'film', 4.5, 'wikidata:Q2').join() === 'wikidata:Q1,wikidata:Q3');
check('rang de départage : Q1 avant Q3, Q2 non classée', R.tieRank(classement, col[0]) === 0 && R.tieRank(classement, col[2]) === 1 && R.tieRank(classement, col[1]) === Infinity);
check('note changée : l’ancienne place est ignorée', R.tieRank(classement, { ...col[0], rating: 4 }) === Infinity);
check('moyenne d’épisodes : jamais classée', R.tieRank(classement, col[5]) === Infinity);
check('retirer une œuvre de toutes les cases', JSON.stringify(R.withoutWork(classement, 'wikidata:Q1')) === JSON.stringify({ 'film|4.5': ['wikidata:Q3'] }));
check('case vide retirée', Object.keys(R.withBucket(classement, 'film', 4.5, [])).length === 0);
check('classement abîmé → objet vide', JSON.stringify(R.readClassement({ classement: [1, 2] })) === '{}' && JSON.stringify(R.readClassement(null)) === '{}');
check('proposé par défaut, désactivable', R.refineEnabled({}) === true && R.refineEnabled({ refine_off: true }) === false);

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
