import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { parseRates } from "./index.js";

const header = "Land;Währung;Januar[1];Februar [2];März [3];April [4];Mai [5];Juni [6];Juli [7];August [8];September [9];Oktober [10];November [11];Dezember [12]";
const csv = [
  header,
  'USA;1 Euro;"1,1700\nUSD";1,1824 USD;;;;;;;;;;',
  "Japan;1 Euro;183,40 JPY;;;;;;;;;;;",
  "Indonesien;1 Euro;19.757,02 IDR;19.896,39IDR;;;;;;;;;;",
  "Russland;1 Euro;;;;;;;;;;;;",
].join("\r\n");

test("preserves decimals, parses grouped amounts and omits missing rates", () => {
  const latin1 = Uint8Array.from(csv, (char) => char.charCodeAt(0));
  const rates = parseRates(latin1);
  assert.deepEqual(rates[0], { USD: "1.1700", JPY: "183.40", IDR: "19757.02" });
  assert.deepEqual(rates[1], { USD: "1.1824", IDR: "19896.39" });
  assert.deepEqual(rates[2], {});
  assert.deepEqual(parseRates(new TextEncoder().encode(csv)), rates);
});

test("accepts abbreviated month headers and normalizes verified historic code typos", () => {
  const source = [
    "Land;Währung;Jan 01;Feb 02;Mrz 03;Apr 04;Mai 05;Jun 06;Jul 07;Aug 08;Sep 09;Okt 10;Nov 11;Dez 12",
    "Korea, Republik;1 Euro;1.338,64 KRW;1.345,06 RW;;;;;;;;;;",
    "Ungarn;1 Euro;316,50 HUF;;;;;;311,53 TRY;;;;;",
    "Türkei;1 Euro;2,7153 TRY;;;;;;2,9705 TRY;;;;;",
  ].join("\n");
  const rates = parseRates(new TextEncoder().encode(source));
  assert.equal(rates[1].KRW, "1345.06");
  assert.deepEqual(rates[6], { HUF: "311.53", TRY: "2.9705" });
});

test("rejects reordered month columns, invalid currency codes and duplicate quotes", () => {
  const encode = (input) => new TextEncoder().encode(input);
  assert.throws(() => parseRates(encode(csv.replace("Januar", "Februar"))), /month columns/);
  assert.throws(() => parseRates(encode(csv.replace("1,1824 USD", "1,1824 CAD"))), /Inconsistent/);
  assert.throws(() => parseRates(encode(csv.replace("183,40 JPY", "183,40 USD"))), /Inconsistent/);
  assert.throws(() => parseRates(encode(csv.replace("1,1824 USD", "1.182 USD"))), /Invalid/);
});

test("serves the requested month and the latest published month across a year change", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-31T23:10:00Z") });
  const fetched = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    fetched.push([url, init.headers["User-Agent"]]);
    return new Response(csv);
  });
  const entries = new Map();
  const env = {
    PER_IP: { limit: async () => ({ success: true }) },
    RATES: {
      get: async (key) => JSON.parse(entries.get(key) ?? "null"),
      put: async (key, value) => entries.set(key, value),
    },
  };
  assert.equal((await worker.fetch(new Request("https://kurse.thiemo.dev/v1/eur-usd/latest"), env)).status, 404);
  t.mock.timers.setTime(Date.parse("2027-01-15T10:00:00Z"));
  await worker.scheduled({}, env);
  t.mock.timers.setTime(Date.parse("2027-01-31T23:10:00Z"));
  assert.deepEqual([...entries.keys()], ["year:2026"]);
  assert.equal(fetched.length, 1);
  assert.match(fetched[0][0], /\/datensaetze\/uu-kurse-2026-csv\.csv\?__blob=publicationFile$/);
  assert.match(fetched[0][1], /^bmf-kurse /);
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
  t.mock.timers.setTime(Date.parse("2027-02-01T10:00:00Z"));
  await worker.scheduled({}, env);
  assert.deepEqual([...entries.keys()], ["year:2026"]);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("requests must not reach the BMF"); });

  const request = (period, path = "eur-usd") => new Request(`https://kurse.thiemo.dev/v1/${path}/${period}`);
  const result = await worker.fetch(request("latest"), env);
  assert.equal(result.status, 200);
  const latest = await result.json();
  assert.equal(latest.month, "2026-02");
  assert.equal(latest.rate, "1.1824");
  assert.equal(latest.source, fetched[0][0]);
  assert.match(latest.notice, /kein Angebot des BMF.*Daten geändert/);

  const exact = await worker.fetch(request("2026-01"), env);
  assert.equal((await exact.json()).rate, "1.1700");
  assert.equal(latest.quote, "USD");
  const yen = await worker.fetch(request("2026-01", "eur-JPY"), env);
  assert.equal((await yen.json()).rate, "183.40");
  const bulk = await worker.fetch(request("2026-01", "rates"), env);
  assert.deepEqual((await bulk.json()).rates, { USD: "1.1700", JPY: "183.40", IDR: "19757.02" });
  const bulkLatest = await worker.fetch(request("latest", "rates"), env);
  assert.equal((await bulkLatest.json()).month, "2026-02");
  assert.equal((await worker.fetch(request("latest", "eur-jpy"), env)).status, 404);
  assert.equal((await worker.fetch(request("2026-03"), env)).status, 404);
  assert.equal((await worker.fetch(request("2027-02"), env)).status, 404);
});

test("applies the per-IP limit before serving rates", async () => {
  const request = new Request("https://kurse.thiemo.dev/v1/eur-usd/latest", {
    headers: { "CF-Connecting-IP": "192.0.2.1" },
  });
  const seen = [];
  const limited = await worker.fetch(request, {
    PER_IP: { limit: async ({ key }) => { seen.push(key); return { success: false }; } },
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.deepEqual(seen, ["192.0.2.1"]);
});
