// Point d'entrée Deno de l'Edge Function « send-notifications » (voir handler.js).
import handler from './handler.js';
Deno.serve((req: Request) => handler(req, Deno.env.toObject()));
