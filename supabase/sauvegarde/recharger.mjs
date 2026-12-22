// Base perdue : transforme le fichier exporté (CSV ou JSON téléchargé depuis le
// SQL Editor) en SQL qui recrée la copie « sauvegarde_<nom> ».
// Usage : node recharger.mjs fichier.csv > recharger.sql   (ne pas mettre ces fichiers dans le dépôt)
// Ensuite : schema.sql, outils.sql, recharger.sql, puis recreer_comptes et restaurer (voir RETOUR.md).
import fs from 'node:fs';

let text = fs.readFileSync(process.argv[2], 'utf8').replace(/^﻿/, '').trim();
if (text.startsWith('sauvegarde')) { // CSV : une colonne, une seule valeur entre guillemets
  text = text.slice(text.indexOf('\n') + 1).trim().replace(/^"|"$/g, '').replaceAll('""', '"');
}
let data = JSON.parse(text);
if (Array.isArray(data)) data = data[0].sauvegarde;
if (typeof data === 'string') data = JSON.parse(data);

const schema = `sauvegarde_${data.copie}`;
if (!/^[a-z0-9_]+$/.test(schema)) throw new Error('Nom de copie inattendu.');
const ident = (name) => `"${name.replaceAll('"', '""')}"`;
const sql = [`begin;`, `create schema ${schema};`, `revoke all on schema ${schema} from public, anon, authenticated;`];
for (const [table, rows] of Object.entries(data.tables)) {
  const source = table === '_comptes' ? 'auth.users' : table === '_identites' ? 'auth.identities' : `public.${ident(table)}`;
  const target = `${schema}.${ident(table)}`;
  sql.push(`create table ${target} (like ${source});`, `alter table ${target} enable row level security;`);
  if (!rows.length) continue;
  const json = JSON.stringify(rows);
  let tag = '$d$';
  for (let i = 0; json.includes(tag); i++) tag = `$d${i}$`;
  sql.push(`insert into ${target} select * from jsonb_populate_recordset(null::${source}, ${tag}${json}${tag});`);
  // colonnes apparues après la copie : retirées, elles prendront leur valeur par défaut
  sql.push(`do $c$ declare c text; begin for c in select attname from pg_attribute where attrelid = '${target.replaceAll("'", "''")}'::regclass and attnum > 0 and not attisdropped and attname <> all (array[${Object.keys(rows[0]).map((k) => `'${k.replaceAll("'", "''")}'`)}]) loop execute format('alter table %s drop column %I', '${target.replaceAll("'", "''")}', c); end loop; end $c$;`);
}
sql.push('commit;');
console.log(sql.join('\n'));
