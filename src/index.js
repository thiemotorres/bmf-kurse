// The BMF data portal names these download links as the stable addresses for machine processing.
const datasets = "https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/datensaetze/";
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

// Returns null while the BMF has not published the file yet.
async function fetchBmf(url, maxBytes) {
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    // Lets the BMF see who is asking and where to complain.
    headers: { "User-Agent": "bmf-kurse (+https://github.com/thiemotorres/bmf-kurse)" },
  });
  if (response.status === 404) return null;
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

// Historical CSV misprints verified against the BMF year-end PDFs and the Bundesbank.
const correctedCodes = new Map([
  ["Ungarn:311,53:TRY", "HUF"],
  ["Korea, Republik:1.345,06:RW", "KRW"],
  ["Korea, Republik:1.370,59:RW", "KRW"],
]);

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
  if (!monthNames.every((month, index) => {
    const label = header[index + 2] ?? "";
    const abbreviation = month === "März" ? "Mrz" : month.slice(0, 3);
    return label.startsWith(month) || label.startsWith(abbreviation + " ");
  })) {
    throw new Error("Unexpected BMF month columns");
  }

  const months = Array.from({ length: 12 }, () => ({}));
  for (const row of rows) {
    const [country, unit, ...cells] = fields(row);
    if (unit !== "1 Euro") continue;
    if (cells.length < months.length) throw new Error(`Incomplete BMF row for ${country}`);

    let rowCurrency;
    for (const [index, cell] of cells.slice(0, months.length).entries()) {
      if (!cell) continue;
      // A grouped amount needs its decimal comma, so a misprinted "1.085 USD" is rejected, not read as 1085.
      const match = /^(\d{1,3}(?:\.\d{3})+,\d+|\d+(?:,\d+)?)\s*([A-Z]{2,3})$/.exec(cell);
      if (!match) throw new Error(`Invalid BMF rate for ${country}`);

      const [, amount, publishedCode] = match;
      const quote = correctedCodes.get(`${country}:${amount}:${publishedCode}`) ?? publishedCode;
      const rate = amount.replaceAll(".", "").replace(",", ".");
      if (quote.length !== 3 || (rowCurrency && quote !== rowCurrency) || Number(rate) <= 0 ||
          Object.hasOwn(months[index], quote)) {
        throw new Error(`Inconsistent BMF rate for ${country}`);
      }
      rowCurrency = quote;
      months[index][quote] = rate;
    }
  }
  return months;
}

// One request per run: the BMF robots.txt asks for 180 seconds between requests.
export async function loadYear(year) {
  const source = `${datasets}uu-kurse-${year}-csv.csv?__blob=publicationFile`;
  const bytes = await fetchBmf(source, 64 * 1024);
  return bytes && { rates: parseRates(bytes), source };
}

// Requests only read KV; the cron below is the only caller of the BMF portal.
const ratesForYear = (year, env) => env.RATES.get(`year:${year}`, "json");

function result(month, annual, quote) {
  const rates = annual?.rates[Number(month.slice(5)) - 1];
  if (!rates || (quote ? !Object.hasOwn(rates, quote) : Object.keys(rates).length === 0)) {
    return error(404, "rate_unavailable");
  }
  return Response.json({
    month,
    base: "EUR",
    ...(quote ? { quote, rate: rates[quote] } : { rates }),
    source: annual.source,
    attribution: "Bundesministerium der Finanzen (BMF)",
    license: "https://www.govdata.de/dl-de/by-2-0",
    // dl-de/by-2-0 requires saying that the data was changed; the rest keeps anyone from taking this for the BMF.
    notice: "Inoffizielle Aufbereitung, kein Angebot des BMF. Daten geändert: aus CSV in JSON umgewandelt, " +
      "Zahlen in Punktschreibweise, drei historische Währungskürzel korrigiert. Ohne Gewähr, maßgeblich ist die Veröffentlichung des BMF.",
  }, { headers: headers("no-store") });
}

export default {
  async fetch(request, env) {
    try {
      const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
      const { success: allowedIp } = await env.PER_IP.limit({ key: ip });
      if (!allowedIp) return error(429, "rate_limit_exceeded", { "Retry-After": "60" });

      const url = new URL(request.url);
      const route = /^\/v1\/(?:rates|eur-([a-zA-Z]{3}))\/(latest|\d{4}-(?:0[1-9]|1[0-2]))$/.exec(url.pathname);
      if (!route) return error(404, "not_found");
      if (request.method !== "GET") return error(405, "method_not_allowed", { Allow: "GET" });

      const [, currency, period] = route;
      const quote = currency?.toUpperCase();
      const currentMonth = berlinMonth.format(new Date());
      if (period !== "latest") {
        const year = Number(period.slice(0, 4));
        if (year < firstYear || period >= currentMonth) return error(404, "rate_unavailable");
        return result(period, await ratesForYear(year, env), quote);
      }

      const year = Number(currentMonth.slice(0, 4));
      for (const candidateYear of [year, year - 1]) {
        if (candidateYear === year && currentMonth.endsWith("-01")) continue;
        const annual = await ratesForYear(candidateYear, env);
        const monthIndex = annual?.rates.findLastIndex((rates, index) =>
          Object.keys(rates).length > 0 &&
          `${candidateYear}-${String(index + 1).padStart(2, "0")}` < currentMonth);
        if (monthIndex >= 0) {
          return result(`${candidateYear}-${String(monthIndex + 1).padStart(2, "0")}`, annual, quote);
        }
      }
      return error(404, "rate_unavailable");
    } catch (cause) {
      console.error("BMF API request failed", String(cause));
      return error(503, "temporarily_unavailable", { "Retry-After": "300" });
    }
  },

  // A failed fetch or parse throws before the put, so the last good year stays in KV.
  async scheduled(controller, env) {
    const [year, month] = berlinMonth.format(new Date()).split("-").map(Number);
    const target = month === 1 ? year - 1 : year; // BMF publishes a month after it ends
    const annual = await loadYear(target);
    if (annual) await env.RATES.put(`year:${target}`, JSON.stringify(annual));
  },
};
