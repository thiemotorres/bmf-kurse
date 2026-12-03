import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { parseRates } from "./index.js";

const header = "Land;Währung;Januar[1];Februar [2];März [3];April [4];Mai [5];Juni [6];Juli [7];August [8];September [9];Oktober [10];November [11];Dezember [12]";
const csv = `${header}\r\nUSA;1 Euro;"1,1700\nUSD";1,1824 USD;;;;;;;;;;`;

test("keeps the original decimal precision and recognizes missing months", () => {
  const latin1 = Uint8Array.from(csv, (char) => char.charCodeAt(0));
  assert.deepEqual(parseRates(latin1), ["1.1700", "1.1824", ...Array(10).fill(null)]);
  assert.deepEqual(parseRates(new TextEncoder().encode(csv)), parseRates(latin1));
});

test("rejects reordered month columns and invalid USD cells", () => {
  const encode = (input) => new TextEncoder().encode(input);
  assert.throws(() => parseRates(encode(csv.replace("Januar", "Februar"))), /month columns/);
  assert.throws(() => parseRates(encode(csv.replace("1,1824 USD", "1,1824 CAD"))), /USD rate/);
});

test("serves the requested month and the latest published month across a year change", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-31T23:10:00Z") });
  const catalog = '<a href="datensaetze/uu-kurse-2026-csv.csv?__blob=publicationFile&amp;v=17">CSV</a>';
  const entries = new Map();
  t.mock.method(globalThis, "fetch", async (url) => new Response(
    url.pathname.endsWith(".csv") ? csv : catalog,
  ));
  globalThis.caches = { default: {
    match: async (request) => entries.get(request.url)?.clone(),
    put: async (request, response) => entries.set(request.url, response),
  } };
  t.after(() => { delete globalThis.caches; });

  const allow = { limit: async () => ({ success: true }) };
  const env = { PER_IP: allow, PER_LOCATION: allow };
  const ctx = { waitUntil: (promise) => promise };
  const request = (period) => new Request(`https://kurse.thiemo.dev/v1/eur-usd/${period}`);
  const result = await worker.fetch(request("latest"), env, ctx);
  assert.equal(result.status, 200);
  const latest = await result.json();
  assert.equal(latest.month, "2026-02");
  assert.equal(latest.rate, "1.1824");
  assert.match(latest.source, /publicationFile&v=17$/);

  const exact = await worker.fetch(request("2026-01"), env, ctx);
  assert.equal((await exact.json()).rate, "1.1700");
  assert.equal((await worker.fetch(request("2026-03"), env, ctx)).status, 404);
  assert.equal((await worker.fetch(request("2027-02"), env, ctx)).status, 404);
});

test("applies both limits before serving rates", async () => {
  const seen = [];
  const limiter = (success) => ({ limit: async ({ key }) => { seen.push(key); return { success }; } });
  const request = new Request("https://kurse.thiemo.dev/v1/eur-usd/latest", {
    headers: { "CF-Connecting-IP": "192.0.2.1" },
  });
  const perIp = await worker.fetch(request, { PER_IP: limiter(false), PER_LOCATION: limiter(true) });
  assert.equal(perIp.status, 429);
  assert.deepEqual(seen, ["192.0.2.1"]);
  seen.length = 0;
  const perLocation = await worker.fetch(request, { PER_IP: limiter(true), PER_LOCATION: limiter(false) });
  assert.equal(perLocation.status, 429);
  assert.equal(perLocation.headers.get("Retry-After"), "60");
  assert.deepEqual(seen, ["192.0.2.1", "all"]);
});
