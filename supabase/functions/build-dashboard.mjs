// Fabrique, pour chaque Edge Function, UN SEUL fichier « dashboard.ts » à coller
// dans Supabase (Edge Functions → Deploy a new function → Via Editor) :
// les fichiers communs (_shared) et le code de la fonction sont mis bout à bout.
// Lancer après toute modification : node supabase/functions/build-dashboard.mjs
import fs from 'node:fs';
import path from 'node:path';
const dir = path.dirname(new URL(import.meta.url).pathname);
const strip = (code) => code
  .replace(/^import .*?;\s*$/gm, '') // les imports deviennent inutiles : tout est dans le même fichier
  .replace(/^export default async function handler/m, 'async function handler')
  .replace(/^export (async function|function|const|let)/gm, '$1');
for (const name of ['health-check', 'send-notifications']) {
  const handler = fs.readFileSync(path.join(dir, name, 'handler.js'), 'utf8');
  const shared = [...new Set([...handler.matchAll(/from '\.\.\/_shared\/([a-z]+)\.js'/g)].map((m) => m[1]))];
  const parts = [
    `// Edge Function « ${name} » de MaCinéthèque — fichier unique généré par build-dashboard.mjs.`,
    '// À coller tel quel dans Supabase (Edge Functions → Deploy a new function → Via Editor).',
    '// @ts-nocheck',
    ...shared.map((s) => `// ---- _shared/${s}.js\n${strip(fs.readFileSync(path.join(dir, '_shared', `${s}.js`), 'utf8'))}`),
    `// ---- ${name}/handler.js\n${strip(handler)}`,
    'Deno.serve((req) => handler(req, Deno.env.toObject()));',
  ];
  fs.writeFileSync(path.join(dir, name, 'dashboard.ts'), parts.join('\n\n'));
  console.log(`${name}/dashboard.ts`, fs.statSync(path.join(dir, name, 'dashboard.ts')).size, 'octets');
}
