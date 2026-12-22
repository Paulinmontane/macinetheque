// V8 mission 3 : découpage en phrases, choix de la bande-annonce, note d'ami (sans navigateur).
//   node tests/fiches/unit.test.mjs
import { sentences, twoSentences, pickTrailer, bestFriendNote } from '../../js/reco/pitch.js';

let pass = 0; let fail = 0;
const check = (name, ok, extra = '') => { if (ok) pass++; else { fail++; console.log(`❌ ${name} ${extra}`); } };
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `→ ${JSON.stringify(got)}`);

eq('deux phrases sur trois', twoSentences('Une linguiste arrive. Elle apprend leur langue. Le monde panique.'), 'Une linguiste arrive. Elle apprend leur langue.');
eq('une seule phrase', twoSentences('Une phrase sans point'), 'Une phrase sans point');
eq('« M. » ne coupe pas', sentences('M. Fox vit ici. Il part.'), ['M. Fox vit ici.', 'Il part.']);
eq('initiale J. ne coupe pas', sentences('Le film de J. K. Rowling sort. Il plaît.'), ['Le film de J. K. Rowling sort.', 'Il plaît.']);
eq('point puis minuscule', sentences('Il est à St. etienne. Fin.'), ['Il est à St. etienne.', 'Fin.']);
eq('? ! … ', sentences('Qui est là ? Personne ! Silence… Puis rien.'), ['Qui est là ?', 'Personne !', 'Silence…', 'Puis rien.']);
eq('guillemet fermant', sentences('Il dit « partons. » Puis il reste.'), ['Il dit « partons. »', 'Puis il reste.']);
eq('vide', twoSentences(''), '');
eq('null', twoSentences(null), '');
const long = `${'mot '.repeat(90)}fin. Deux.`;
check('phrase trop longue : coupée avec …', twoSentences(long).length <= 321 && twoSentences(long).endsWith('…'), twoSentences(long).length);
check('première phrase seule si les deux sont trop longues', twoSentences(`${'a'.repeat(200)}. ${'B'.repeat(200)}.`) === `${'a'.repeat(200)}.`);

const v = (key, lang, extra = {}) => ({ site: 'YouTube', key, iso_639_1: lang, type: 'Trailer', official: true, published_at: '2020-01-01', ...extra });
eq('français d’abord', pickTrailer([v('en000001', 'en'), v('fr000001', 'fr')], 'en'), { key: 'fr000001', french: true });
eq('teaser français avant bande-annonce anglaise', pickTrailer([v('en000001', 'en'), v('fr000002', 'fr', { type: 'Teaser' })], 'en'), { key: 'fr000002', french: true });
eq('sinon langue originale', pickTrailer([v('en000001', 'en'), v('ja000001', 'ja')], 'ja'), { key: 'ja000001', french: false });
eq('sinon anglais', pickTrailer([v('de000001', 'de'), v('en000001', 'en')], 'ko'), { key: 'en000001', french: false });
eq('bande-annonce avant teaser', pickTrailer([v('te000001', 'fr', { type: 'Teaser' }), v('tr000001', 'fr')]), { key: 'tr000001', french: true });
eq('officielle d’abord', pickTrailer([v('no000001', 'fr', { official: false, published_at: '2019-01-01' }), v('of000001', 'fr')]), { key: 'of000001', french: true });
eq('la plus ancienne (série : pas de spoiler)', pickTrailer([v('s3000001', 'fr', { published_at: '2022-01-01' }), v('s1000001', 'fr', { published_at: '2018-01-01' })]), { key: 's1000001', french: true });
eq('ni extrait ni coulisses', pickTrailer([v('cl000001', 'fr', { type: 'Clip' }), v('bts00001', 'fr', { type: 'Behind the Scenes' })]), null);
eq('seulement YouTube', pickTrailer([{ ...v('vi000001', 'fr'), site: 'Vimeo' }]), null);
eq('clé suspecte refusée', pickTrailer([v('a"/><script>', 'fr')]), null);
eq('rien', pickTrailer(undefined), null);

eq('meilleur ami ≥ 4', bestFriendNote([{ pseudo: 'Léo', rating: 4.5 }, { pseudo: 'Ana', rating: 4 }]).pseudo, 'Léo');
eq('note trop basse ignorée', bestFriendNote([{ pseudo: 'Léo', rating: 3.5 }]), null);
eq('sans pseudo ignoré', bestFriendNote([{ rating: 5 }]), null);
eq('rien', bestFriendNote([]), null);

console.log(`${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
