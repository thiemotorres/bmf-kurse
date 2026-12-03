# BMF-Umsatzsteuerkurse als JSON

Die API liefert die amtlichen EUR/USD-Monatskurse aus der CSV des Bundesministeriums der Finanzen. Darin steht, wie viele US-Dollar einem Euro entsprechen. Für einen USD-Betrag in EUR teilst du den Betrag durch den Kurs.

| Anfrage | Ergebnis |
| --- | --- |
| `GET https://kurse.thiemo.dev/v1/eur-usd/latest` | Zuletzt veröffentlichter Monatskurs |
| `GET https://kurse.thiemo.dev/v1/eur-usd/2026-11` | Kurs für November 2026 |

Für die Buchhaltung empfiehlt sich die Abfrage mit dem konkreten Monat. Der Wert `rate` ist ein Dezimalstring und erhält die veröffentlichte Genauigkeit. Die Antwort enthält außerdem `month`, `base`, `quote`, `source`, `attribution` und `license`.

Ein gültiger Monat ohne verfügbaren USD-Kurs liefert `404 rate_unavailable`. Bei einer Störung der Quelle liefert die API `503`. Die Daten werden pro Jahr bis zu einer Stunde am Cloudflare-Standort zwischengespeichert.

## Limits

Der öffentliche Worker erlaubt ungefähr **3 Anfragen je IP und Minute** und insgesamt **30 Anfragen je Minute pro Cloudflare-Standort**. Bei einer Drosselung antwortet er mit `429` und `Retry-After: 60`. Die Cloudflare-Zähler sind standortbezogen und werden asynchron aktualisiert. [Cloudflare-Dokumentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Betrieb

```sh
npm ci
npm test
npm run dev
npm run deploy -- --dry-run
npm run deploy
```

Der letzte Befehl veröffentlicht den Worker auf der in `cloudflare.config.ts` konfigurierten Custom Domain. Die Bereitstellung benötigt eine Cloudflare-Anmeldung (`npx cf auth login`) mit Zugriff auf das Workers-Konto und die Domain. Der laufende Worker braucht keine API-Schlüssel.

## Datenquelle

[Bundesministerium der Finanzen, Umsatzsteuer-Umrechnungskurse seit 2010](https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/umsatzsteuer-umrechnungskurse.html), [Datenlizenz Deutschland – Namensnennung – Version 2.0](https://www.govdata.de/dl-de/by-2-0). Die API extrahiert den USD-Kurs und wandelt ihn von CSV in JSON um.
