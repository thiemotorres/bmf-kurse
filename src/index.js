const portal = new URL("https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/umsatzsteuer-umrechnungskurse.html");
const datasetPath = new URL("datensaetze/", portal).pathname;
const firstYear = 2010;
const berlinMonth = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
});

function headers(cacheControl, extra = {}) {
  return { "Cache-Control": cacheControl, "Access-Control-Allow-Origin": "*", ...extra };
}

function error(status, code, extra) {
  return Response.json({ error: code }, { status, headers: headers("no-store", extra) });
}

async function fetchBmf(url, maxBytes) {
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body) {
    throw new Error(`BMF HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const buffer = new Uint8Array(maxBytes);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return buffer.subarray(0, length);
    if (length + value.byteLength > maxBytes) {
      await reader.cancel();
      throw new Error("BMF response exceeded size limit");
    }
    buffer.set(value, length);
    length += value.byteLength;
  }
}

export function parseRates(bytes) {
  let csv;
  try {
    csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    csv = new TextDecoder("windows-1252").decode(bytes);
  }

  // Older exports put the amount and its currency on separate lines in one quoted field.
  const rows = csv.replace(/"(?:[^"]|"")*"/g, (field) => field.replace(/\r?\n/g, " ")).split(/\r?\n/);
  const fields = (row) => row.split(";").map((field) => field.trim().replace(/^"|"$/g, ""));
  const monthNames = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const header = fields(rows.find((row) => /^"?Land"?;/.test(row)) ?? "");
  if (!monthNames.every((month, index) => header[index + 2]?.startsWith(month))) {
    throw new Error("Unexpected BMF month columns");
  }

  const usdRow = rows.find((row) => /^"?(?:USA|Vereinigte Staaten(?: von Amerika)?)"?;/i.test(row.trim()));
  if (!usdRow) {
    if (rows.some((row) => /\bUSD\b/.test(row))) throw new Error("Unexpected BMF USD row");
    return [];
  }
  const cells = fields(usdRow);
  if (cells[1] !== "1 Euro" || cells.length < 14) throw new Error("Invalid BMF USD row");
  return cells.slice(2, 14).map((cell) => {
    if (!cell) return null;
    const match = /^(\d+,\d+)\s+USD$/.exec(cell);
    if (!match || Number(match[1].replace(",", ".")) <= 0) throw new Error("Invalid BMF USD rate");
    return match[1].replace(",", ".");
  });
}

async function ratesForYear(year, origin, ctx) {
  const cache = caches.default;
  const key = new Request(`${origin}/__bmf-cache/v1/${year}`);
  const cached = await cache.match(key);
  if (cached) return cached.json();

  const catalog = new TextDecoder().decode(await fetchBmf(portal, 512 * 1024));
  const filename = `uu-kurse-${year}-csv.csv`;
  const link = [...catalog.matchAll(/href="([^"]+\.csv(?:\?[^"]*)?)"/g)]
    .map(([, href]) => new URL(href.replaceAll("&amp;", "&"), portal))
    .find((url) => url.origin === portal.origin && url.pathname === datasetPath + filename);
  if (!link) return null;

  const rates = parseRates(await fetchBmf(link, 64 * 1024));
  const annual = { rates, source: link.href };
  ctx.waitUntil(cache.put(key, Response.json(annual, {
    headers: { "Cache-Control": "public, max-age=3600" },
  })).catch((cause) => console.warn("BMF cache write failed", String(cause))));
  return annual;
}

function result(month, annual) {
  const rate = annual?.rates[Number(month.slice(5)) - 1];
  if (!rate) return error(404, "rate_unavailable");
  return Response.json({
    month, base: "EUR", quote: "USD", rate,
    source: annual.source,
    attribution: "Bundesministerium der Finanzen (BMF)",
    license: "https://www.govdata.de/dl-de/by-2-0",
  }, { headers: headers("no-store") });
}

export default {
  async fetch(request, env, ctx) {
    try {
      const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
      const { success: allowedIp } = await env.PER_IP.limit({ key: ip });
      if (!allowedIp) return error(429, "rate_limit_exceeded", { "Retry-After": "60" });
      const { success: allowedLocation } = await env.PER_LOCATION.limit({ key: "all" });
      if (!allowedLocation) return error(429, "rate_limit_exceeded", { "Retry-After": "60" });

      const url = new URL(request.url);
      const route = /^\/v1\/eur-usd\/(latest|\d{4}-(?:0[1-9]|1[0-2]))$/.exec(url.pathname);
      if (!route) return error(404, "not_found");
      if (request.method !== "GET") return error(405, "method_not_allowed", { Allow: "GET" });

      const period = route[1];
      const currentMonth = berlinMonth.format(new Date());
      if (period !== "latest") {
        const year = Number(period.slice(0, 4));
        if (year < firstYear || period >= currentMonth) return error(404, "rate_unavailable");
        return result(period, await ratesForYear(year, url.origin, ctx));
      }

      const year = Number(currentMonth.slice(0, 4));
      for (const candidateYear of [year, year - 1]) {
        if (candidateYear === year && currentMonth.endsWith("-01")) continue;
        const annual = await ratesForYear(candidateYear, url.origin, ctx);
        const monthIndex = annual?.rates.findLastIndex((rate, index) =>
          rate && `${candidateYear}-${String(index + 1).padStart(2, "0")}` < currentMonth);
        if (monthIndex >= 0) {
          return result(`${candidateYear}-${String(monthIndex + 1).padStart(2, "0")}`, annual);
        }
      }
      return error(404, "rate_unavailable");
    } catch (cause) {
      console.error("BMF API request failed", String(cause));
      return error(503, "temporarily_unavailable", { "Retry-After": "300" });
    }
  },
};
