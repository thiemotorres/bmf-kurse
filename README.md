# BMF-Umsatzsteuerkurse als JSON

> **Inoffizielles, privates Projekt.** Es ist kein Angebot des Bundesministeriums der Finanzen und steht in keiner Verbindung zu ihm. Maßgeblich sind allein die Veröffentlichungen des BMF. Alle Angaben ohne Gewähr.

Die API liefert die Umsatzsteuer-Umrechnungskurse aller im BMF-Datenportal veröffentlichten Währungen als JSON. Jeder Kurs gibt an, wie viele Einheiten der Zielwährung einem Euro entsprechen. Für einen Betrag in Euro teilst du den Fremdwährungsbetrag durch den Kurs.

| Anfrage | Ergebnis |
| --- | --- |
| `GET https://kurse.thiemo.dev/v1/rates/latest` | Alle Kurse des zuletzt veröffentlichten Monats |
| `GET https://kurse.thiemo.dev/v1/rates/2026-11` | Alle Kurse für November 2026 |
| `GET https://kurse.thiemo.dev/v1/eur-chf/2026-11` | CHF-Kurs für November 2026 |
| `GET https://kurse.thiemo.dev/v1/eur-usd/latest` | USD-Kurs des zuletzt veröffentlichten Monats |

Für die Buchhaltung empfiehlt sich die Abfrage mit dem konkreten Monat. Die Sammelabfrage liefert ein Objekt `rates` mit Währungskürzeln als Schlüsseln. Bei einer Einzelabfrage stehen stattdessen `quote` und `rate` in der Antwort. Alle Kurse sind Dezimalstrings mit der veröffentlichten Genauigkeit. Beide Antworten enthalten `month`, `base` und den Quellenvermerk: `source` (Adresse der CSV beim BMF), `attribution`, `license` und `notice` (Hinweis auf die Änderungen an den Daten).

Die Zusammensetzung hängt vom Monat ab. Ein Monat ohne Einträge liefert `404 rate_unavailable`, ebenso eine Einzelabfrage für eine Währung, die in dem Monat fehlt. Die Sammelabfrage enthält die Einträge des gewählten Monats.

Anfragen lesen die Kurse aus Workers KV und rufen das BMF nie selbst ab. Ein Cron Trigger lädt die Jahres-CSV des zuletzt abgeschlossenen Monats neu: vom 1. bis 7. eines Monats stündlich, danach einmal täglich. Das ist ein einzelner Abruf je Lauf, direkt über den Download-Link, den das BMF für die maschinelle Weiterverarbeitung vorsieht. Der Abruf nennt dieses Repository im `User-Agent`. Schlägt der Abruf fehl oder ist die CSV nicht lesbar, bleibt der letzte gültige Stand erhalten. Korrekturen des BMF an älteren Jahren übernimmt der Cron nicht.

## Limits

Die Cloudflare-WAF drosselt auf **eine Anfrage je IP in zehn Sekunden pro Cloudflare-Standort** und blockiert andere Pfade und Methoden auf dem API-Host. Drosselungen an der Edge liefern `429` vor dem Aufruf des Workers. [Cloudflare-WAF-Dokumentation](https://developers.cloudflare.com/waf/rate-limiting-rules/)

Der Worker begrenzt zusätzlich auf ungefähr **drei Anfragen je IP und Minute**. Seine `429`-Antwort enthält `Retry-After: 60`. Cloudflare aktualisiert die Zähler asynchron. [Cloudflare-Workers-Dokumentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

Die Edge-Regeln liegen in der Zone `thiemo.dev` unter **Security rules**. Die Rate-Limiting-Regel **BMF rates: limit requests before the Worker** erfasst die Pfadpräfixe `/v1/rates/` und `/v1/eur-`. Die Custom Rules mit Präfix **BMF rates:** begrenzen die Regel auf den API-Host und blockieren dort Anfragen außerhalb der GET-API.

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

Quelle: [Bundesministerium der Finanzen, Umsatzsteuer-Umrechnungskurse](https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/umsatzsteuer-umrechnungskurse.html), [Datenlizenz Deutschland – Namensnennung – Version 2.0](https://www.govdata.de/dl-de/by-2-0) (dl-de/by-2-0). Die Daten wurden geändert: Die API wandelt die CSV in JSON um, schreibt Zahlen mit Dezimalpunkt und ohne Tausendertrennzeichen und korrigiert drei Währungskürzel.

Drei historische Schreibfehler in den CSV-Kürzeln werden korrigiert. Für Ungarn im Juli 2015 steht der Code `HUF` gemäß der [Bundesbank-Devisenkursstatistik](https://www.bundesbank.de/resource/blob/695964/b333671744e02ceecbcf44492f977c71/472B63F073F071307366337C94F8C870/2015-12-devisenkursstatistik-data.pdf#page=12). Für Südkorea im Februar 2021 und Dezember 2022 steht `KRW` gemäß den BMF-Gesamtübersichten für [2021](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Umrechnungskurse/2022-02-02-umsatzsteuer-umrechnungskurse-2021.pdf?__blob=publicationFile&v=2#page=4) und [2022](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Umrechnungskurse/2023-02-02-umsatzsteuer-umrechnungskurse-2022.pdf?__blob=publicationFile&v=2#page=4). Die Zahlenwerte stammen aus der CSV.

## Lizenz und Haftung

Der Code steht unter der [MIT-Lizenz](LICENSE). Die Kursdaten bleiben Daten des BMF unter der Datenlizenz Deutschland – Namensnennung – Version 2.0. Wer sie weitergibt, übernimmt den Quellenvermerk aus der Antwort.

Die API ist ein privates Angebot ohne zugesicherte Verfügbarkeit und ohne Gewähr für Richtigkeit, Vollständigkeit und Aktualität. Prüfe steuerlich relevante Werte gegen die Veröffentlichung des BMF.

Anbieter und Kontakt: [Impressum](https://thiemo.dev/imprint).
