// Relais Cloudflare Worker pour LAVERO PREDICTOR
// La clé API-Football reste secrète : variable "API_KEY" (Settings → Variables and Secrets)
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
    if (!['/fixtures', '/teams/statistics', '/predictions', '/standings'].includes(u.pathname))
      return new Response('{"error":"not allowed"}', { status: 404, headers: cors });
    const ttl = u.pathname === '/fixtures' ? 3 * 3600 : 12 * 3600; // cache : économise le quota
    const up = await fetch('https://v3.football.api-sports.io' + u.pathname + u.search, {
      headers: { 'x-apisports-key': env.API_KEY },
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': ttl, '400-599': 0 } }
    });
    return new Response(await up.text(), { status: up.status, headers: cors });
  }
};
