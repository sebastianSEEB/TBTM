// Private Minutt on Cloudflare: serves the site and reads prices from the private GitHub repo.
// Every request must carry a valid Cloudflare Access login for OWNER_EMAIL. If anything is
// missing or wrong the answer is 403, also on the workers.dev address.
const BRANCHES = ["data", "data-europe"], DAY = 86400000;
let keys = null, keysAt = 0;

const b64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(b64(s)));
const plain = (status, text) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

async function certs(team, force) {
  if (!keys || force || Date.now() - keysAt > DAY / 24) {
    const r = await fetch(`https://${team}/cdn-cgi/access/certs`); if (!r.ok) throw Error("certs");
    keys = (await r.json()).keys; keysAt = Date.now();
  }
  return keys;
}
export async function allowed(request, env) {
  const { TEAM_DOMAIN: team, POLICY_AUD: aud, OWNER_EMAIL: owner } = env, token = request.headers.get("cf-access-jwt-assertion");
  if (!team || !aud || !owner || !token) return false;
  try {
    const [h, p, s] = token.split("."), head = part(h), body = part(p), now = Date.now() / 1000;
    if (head.alg !== "RS256" || !(body.exp > now) || (body.nbf ?? 0) > now + 60 || body.iss !== `https://${team}`) return false;
    if (![].concat(body.aud).includes(aud) || String(body.email).toLowerCase() !== owner.toLowerCase()) return false;
    const pick = list => list.find(k => k.kid === head.kid), jwk = pick(await certs(team)) || pick(await certs(team, true)); if (!jwk) return false;
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64(s), new TextEncoder().encode(`${h}.${p}`));
  } catch { return false; }
}

const github = (env, path, accept) => fetch(`https://api.github.com/repos/${env.REPO}/${path}`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept, "user-agent": "minutt-private", "x-github-api-version": "2022-11-28" } });
async function data(path, env) {
  let m = path.match(/^\/data\/head\/([a-z-]+)$/);
  if (m) {
    if (!BRANCHES.includes(m[1])) return plain(404, "");
    const r = await github(env, `commits/${m[1]}`, "application/vnd.github.sha"); return r.ok ? plain(200, (await r.text()).trim()) : plain(502, `GitHub answered ${r.status}`);
  }
  // Only price files at an exact commit. Those never change, so the browser may keep them.
  m = path.match(/^\/data\/at\/([0-9a-f]{40})\/([A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.(?:csv|json))$/);
  if (!m) return plain(404, "");
  const r = await github(env, `contents/${m[2]}?ref=${m[1]}`, "application/vnd.github.raw+json");
  if (r.status === 404) return plain(404, ""); if (!r.ok) return plain(502, `GitHub answered ${r.status}`);
  return new Response(r.body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, max-age=604800, immutable" } });
}

export default {
  async fetch(request, env) {
    if (!await allowed(request, env)) return plain(403, "Private. Log in through Cloudflare Access.");
    const { pathname } = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "");
    if (pathname === "/config.js") return new Response("window.MINUTT = { proxy: true, refreshSeconds: 60 };", { headers: { "content-type": "text/javascript", "cache-control": "no-store" } });
    if (pathname.startsWith("/data/")) return data(pathname, env);
    const r = await env.ASSETS.fetch(request), out = new Response(r.body, r);
    out.headers.set("cache-control", "private, no-cache"); out.headers.set("x-robots-tag", "noindex"); return out;
  },
};
