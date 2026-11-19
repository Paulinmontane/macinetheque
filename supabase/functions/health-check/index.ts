// Point d'entrée Deno de l'Edge Function « health-check » (voir handler.js).
import handler from './handler.js';
Deno.serve((req: Request) => handler(req, Deno.env.toObject()));
