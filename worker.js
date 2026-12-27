// Relais Cloudflare Worker — LAVERO PREDICTOR
// Variables : API_KEY, CODES, ADMIN_KEY, VAPID_PUBLIC, VAPID_PRIVATE (secrets) + liaison KV nommée "KV"
const b64u = s => btoa(s).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const unb64u = s => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
const dayNow = () => new Date().toISOString().slice(0, 10); // jour UTC (= Abidjan)

async function vapidJwt(env, aud) {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = o => b64u(JSON.stringify(o));
  const head = enc({ typ: 'JWT', alg: 'ES256' });
  const body = enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUB || 'mailto:contact@lavero.app' });
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head + '.' + body)));
  return head + '.' + body + '.' + b64u(String.fromCharCode(...sig));
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url), p = u.pathname, q = u.searchParams, kv = env.KV;
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'x-cache', 'Content-Type': 'application/json' };
    const J = (o, st = 200, x = {}) => new Response(JSON.stringify(o), { status: st, headers: { ...cors, 'Cache-Control': 'no-store', ...x } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
    const body = async () => { try { return JSON.parse(await req.text()); } catch (e) { return {}; } };

    // ---- coupons du jour : identiques pour tout le monde ----
    if (p === '/coupons') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      const raw = await kv.get('coupons:' + dayNow());
      return J({ published: !!raw, day: dayNow(), free: raw ? JSON.parse(raw) : null });
    }
    // ---- 2 coupons cote 5 : uniquement avec un code valide (1 code = 1 appareil = 1 jour) ----
    if (p === '/paid') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      const code = (q.get('code') || '').trim().toUpperCase(), dev = (q.get('dev') || '').slice(0, 64), day = dayNow();
      const list = (env.CODES || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
      if (!code || !list.includes(code)) return J({ ok: false, reason: 'invalid' });
      let rec = await kv.get('used:' + code, 'json');
      if (!rec) { rec = { day, dev }; await kv.put('used:' + code, JSON.stringify(rec)); }
      else if (rec.day !== day) return J({ ok: false, reason: 'expired' });
      else if (rec.dev !== dev) return J({ ok: false, reason: 'device' });
      const raw = await kv.get('paid:' + day);
      return J({ ok: true, paid: raw ? JSON.parse(raw) : null });
    }
    // ---- abonnement aux notifications ----
    if (p === '/subscribe' && req.method === 'POST') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      const s = await body();
      if (!s.endpoint || !/^https:\/\//.test(s.endpoint)) return J({ ok: false }, 400);
      await kv.put('sub:' + b64u(s.endpoint), '1');
      return J({ ok: true });
    }
    // ---- admin : publier (une seule fois par jour) ----
    if (p === '/admin/publish' && req.method === 'POST') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      const b = await body();
      if (!env.ADMIN_KEY || b.key !== env.ADMIN_KEY) return J({ ok: false, reason: 'clé admin incorrecte' }, 403);
      const day = dayNow();
      if (!b.force && await kv.get('coupons:' + day)) return J({ ok: false, reason: 'déjà publié aujourd\'hui' }, 409);
      if (!b.free || !Array.isArray(b.paid) || b.paid.length < 2) return J({ ok: false, reason: 'données incomplètes' }, 400);
      const ttl = { expirationTtl: 3 * 86400 };
      await kv.put('coupons:' + day, JSON.stringify(b.free), ttl);
      await kv.put('paid:' + day, JSON.stringify(b.paid), ttl);
      return J({ ok: true, day, replaced: !!b.force });
    }
    // ---- admin : voir les 2 coupons cote 5 sans code ----
    if (p === '/admin/paid' && req.method === 'POST') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      const b = await body();
      if (!env.ADMIN_KEY || b.key !== env.ADMIN_KEY) return J({ ok: false, reason: 'clé admin incorrecte' }, 403);
      const raw = await kv.get('paid:' + dayNow());
      return J({ ok: true, paid: raw ? JSON.parse(raw) : null });
    }
    // ---- admin : ajouter les codes coupon du bookmaker + cotes réelles (après publication) ----
    if (p === '/admin/codes' && req.method === 'POST') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      const b = await body();
      if (!env.ADMIN_KEY || b.key !== env.ADMIN_KEY) return J({ ok: false, reason: 'clé admin incorrecte' }, 403);
      const day = dayNow(), ttl = { expirationTtl: 3 * 86400 };
      const free = await kv.get('coupons:' + day, 'json'), paid = await kv.get('paid:' + day, 'json');
      if (!free || !paid) return J({ ok: false, reason: 'publie d\'abord les coupons' }, 409);
      const clean = o => ({ code: String((o && o.code) || '').slice(0, 40).replace(/[<>"'`]/g, ''), real: Number(o && o.real) > 1 ? Number(o.real) : null });
      const f = clean(b.free); free.code = f.code || free.code; free.real = f.real || free.real;
      (b.paid || []).slice(0, 2).forEach((o, i) => { const c = clean(o); if (paid[i]) { paid[i].code = c.code || paid[i].code; paid[i].real = c.real || paid[i].real; } });
      await kv.put('coupons:' + day, JSON.stringify(free), ttl);
      await kv.put('paid:' + day, JSON.stringify(paid), ttl);
      return J({ ok: true });
    }
    // ---- admin : envoyer les notifications par paquets ----
    if (p === '/admin/notify') {
      if (!kv) return J({ error: 'KV non configuré' }, 500);
      if (!env.ADMIN_KEY || q.get('key') !== env.ADMIN_KEY) return J({ ok: false }, 403);
      if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return J({ ok: false, reason: 'VAPID manquant', sent: 0, next: null });
      const skip = parseInt(q.get('skip') || '0', 10), STEP = 35;
      const names = (await kv.list({ prefix: 'sub:', limit: 1000 })).keys.map(k => k.name);
      const jwts = {};
      let sent = 0, dead = 0;
      for (const name of names.slice(skip, skip + STEP)) {
        const endpoint = unb64u(name.slice(4)), aud = new URL(endpoint).origin;
        try {
          jwts[aud] = jwts[aud] || await vapidJwt(env, aud);
          const r = await fetch(endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${jwts[aud]}, k=${env.VAPID_PUBLIC}` } });
          if (r.status === 404 || r.status === 410) { if (dead < 8) { await kv.delete(name); dead++; } } else if (r.ok) sent++;
        } catch (e) {}
      }
      return J({ ok: true, sent, next: skip + STEP < names.length ? skip + STEP : null });
    }
    // ---- relais API-Football (avec cache) ----
    if (!['/fixtures', '/teams/statistics', '/predictions', '/standings'].includes(p))
      return new Response('{"error":"not allowed"}', { status: 404, headers: cors });
    const ttl = p === '/fixtures' ? 3 * 3600 : 12 * 3600;
    const up = await fetch('https://v3.football.api-sports.io' + p + u.search, {
      headers: { 'x-apisports-key': env.API_KEY },
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': ttl, '400-599': 0 } }
    });
    return new Response(await up.text(), { status: up.status, headers: { ...cors, 'Cache-Control': 'no-store', 'x-cache': up.headers.get('cf-cache-status') || '' } });
  }
};
