// node tests/test_worker.mjs
import assert from "assert";
import { webcrypto as wc } from "crypto";
const src = await import("../cloudflare/worker.js"), worker = src.default;
const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const good = await wc.subtle.generateKey(alg, true, ["sign", "verify"]), evil = await wc.subtle.generateKey(alg, true, ["sign", "verify"]);
const enc = x => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url"), now = Math.floor(Date.now() / 1000), sha = "b".repeat(40);
const jwt = async (over = {}, key = good, head = {}) => { const t = `${enc({ alg: "RS256", kid: "k1", ...head })}.${enc({ aud: ["AUD"], iss: "https://me.cloudflareaccess.com", email: "me@x.no", exp: now + 600, ...over })}`; return `${t}.${Buffer.from(await wc.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, Buffer.from(t))).toString("base64url")}`; };
const env = { TEAM_DOMAIN: "me.cloudflareaccess.com", POLICY_AUD: "AUD", OWNER_EMAIL: "Me@x.no", REPO: "a/b", GITHUB_TOKEN: "SECRET", ASSETS: { fetch: async () => new Response("page") } };
const calls = [], pub = { ...await wc.subtle.exportKey("jwk", good.publicKey), kid: "k1" };
globalThis.fetch = async (u, o) => { calls.push([u, o]); if (u.includes("/certs")) return Response.json({ keys: [pub] }); if (u.endsWith("commits/data")) return new Response(sha + "\n"); if (u.includes("contents/quotes.json")) return new Response("{}"); return new Response("secret detail", { status: u.includes("missing") ? 404 : 500 }); };
const hit = (path, token, e = env, method = "GET") => worker.fetch(new Request("https://minutt.example" + path, { method, headers: token ? { "cf-access-jwt-assertion": token } : {} }), e);
const ok = await jwt();
for (const [why, t, e] of [["no login", null], ["forged key", await jwt({}, evil)], ["expired", await jwt({ exp: now - 5 })], ["other app", await jwt({ aud: ["X"] })], ["other team", await jwt({ iss: "https://evil.cloudflareaccess.com" })], ["other person", await jwt({ email: "you@x.no" })], ["no email", await jwt({ email: undefined })], ["alg none", await jwt({}, good, { alg: "none" })], ["rubbish", "a.b.c"], ["not set up", ok, { ...env, POLICY_AUD: "" }], ["owner missing", ok, { ...env, OWNER_EMAIL: undefined }]])
  for (const p of ["/", "/config.js", "/data/head/data", `/data/at/${sha}/quotes.json`]) assert.equal((await hit(p, t, e)).status, 403, `${why} ${p}`);
assert(!calls.some(c => c[0].includes("github")), "GitHub is never asked without a login");
assert.equal(await (await hit("/", ok)).text(), "page"); assert.match(await (await hit("/config.js", ok)).text(), /proxy: true/);
assert.equal(await (await hit("/data/head/data", ok)).text(), sha); assert.equal(await (await hit(`/data/at/${sha}/quotes.json`, ok)).text(), "{}");
assert.equal(calls.at(-1)[1].headers.authorization, "Bearer SECRET");
const n = calls.length; for (const p of ["/data/head/main", `/data/at/${sha}/../x.json`, `/data/at/main/quotes.json`, `/data/at/${sha}/collector/store.py`]) assert.equal((await hit(p, ok)).status, 404, p); assert.equal(calls.length, n);
assert.equal((await hit(`/data/at/${sha}/missing.csv`, ok)).status, 404); const bad = await hit(`/data/at/${sha}/broken.csv`, ok); assert.equal(bad.status, 502); assert(!/secret/i.test(await bad.text())); assert.equal((await hit("/", ok, env, "POST")).status, 405);
console.log("all login and proxy checks pass");
