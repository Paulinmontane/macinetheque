// ============================================================================
//  Tableau « avant / après » à partir des fichiers de mesure (V6, mission 2).
//    node tests/perf/tableau.mjs [plein|vide] [avant] [apres]
//  Lit /tmp/perf-<étiquette>-<profil>-<compte>.json (écrits par mesure.mjs).
//  Colonne « prêt » = la page n'a plus de rond qui tourne et affiche son contenu ;
//  « Ko » = octets téléchargés (compressés) pendant l'action ; « req » = requêtes.
// ============================================================================
import fs from 'node:fs';
const compte = process.argv[2] || 'plein';
const avant = process.argv[3] || 'avant';
const apres = process.argv[4] || 'apres';
const load = (etiq, profil) => {
  const f = `/tmp/perf-${etiq}-${profil}-${compte}.json`;
  if (!fs.existsSync(f)) return null;
  return Object.fromEntries(JSON.parse(fs.readFileSync(f, 'utf8')).resultats.map((r) => [r.id, r]));
};
const data = { iphone: [load(avant, 'iphone'), load(apres, 'iphone')], ordinateur: [load(avant, 'ordinateur'), load(apres, 'ordinateur')] };
const ids = [];
for (const [a, b] of Object.values(data)) for (const m of [a, b]) for (const id of Object.keys(m || {})) if (!ids.includes(id)) ids.push(id);
const sec = (ms) => (ms == null ? '–' : ms >= 10000 ? `${Math.round(ms / 1000)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${Math.round(ms)} ms`);
const ko = (o) => (o == null ? '–' : o >= 1048576 ? `${(o / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.round(o / 1024)} Ko`);
const cell = (a, b, key = 'pret') => {
  const x = a?.[key]; const y = b?.[key];
  if (x == null && y == null) return '–';
  const gain = x && y && x > y * 1.2 ? ` (÷${(x / y).toFixed(x / y >= 10 ? 0 : 1).replace('.', ',')})` : '';
  return `${sec(x)} → ${sec(y)}${gain}`;
};
const names = {};
for (const [a, b] of Object.values(data)) for (const m of [a, b]) for (const r of Object.values(m || {})) names[r.id] = r.nom;
const rows = ids.map((id) => {
  const [pa, pb] = data.iphone; const [oa, ob] = data.ordinateur;
  return `| ${names[id]} | ${cell(pa?.[id], pb?.[id])} | ${cell(oa?.[id], ob?.[id])} | ${pa?.[id] ? `${pa[id].requetes} → ${pb?.[id]?.requetes ?? '–'}` : '–'} | ${pa?.[id] ? `${ko(pa[id].octets)} → ${ko(pb?.[id]?.octets)}` : '–'} |`;
});
console.log(`| Fonctionnalité (compte ${compte}) | iPhone 4G lent : prêt avant → après | Ordinateur : prêt avant → après | Requêtes (iPhone) | Données (iPhone) |`);
console.log('|---|---|---|---|---|');
console.log(rows.join('\n'));
