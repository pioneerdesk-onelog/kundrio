# Anlage zum AVV: Technische und organisatorische Maßnahmen (Art. 32 DSGVO)

Technische und organisatorische Maßnahmen der Pioneerdesk GmbH für den Betrieb von Kundrio (app.kundrio.de).

Stand: 30.11.2026

## 1. Zutrittskontrolle

- Der Dienst läuft ausschließlich in Rechenzentren der STACKIT in Deutschland (Region EU01). Der Anbieter betreibt keine eigenen Serverräume.
- Den physischen Zutrittsschutz der Rechenzentren (Zugangskontrolle, Bewachung, Protokollierung) verantwortet STACKIT. STACKIT weist ein BSI-C5-Testat und eine Zertifizierung nach ISO 27001 aus.

## 2. Zugangskontrolle (Systeme)

- Administration der Server per SSH mit Schlüssel. Port 22 ist in der Firewall nur für festgelegte Administrator-Adressen bzw. über einen VPN-Zugang erreichbar; von außen sind nur die Ports geöffnet, die Website, Anwendung, E-Mail und Videokonferenzen benötigen.
- Der Server für die Videoerstellung hat keine öffentliche IP-Adresse. Er holt Aufträge über eine eigene, mit Schlüssel geschützte Schnittstelle ab.
- Geheimnisse (Zugänge zu Datenbank, Speicher und KI-Dienst) liegen im STACKIT Secrets Manager mit Adressbeschränkung. Der Server lädt sie beim Start in einen flüchtigen Speicher; sie stehen nicht im Code, nicht im Repository und nicht auf der Festplatte.
- Automatisierte Verwaltungszugänge laufen über ein eigenes Servicekonto mit Rechten nur für das Kundrio-Projekt und befristetem Schlüssel.
- Die Datenbank nimmt Verbindungen nur vom Anwendungsserver an (Zugriffsliste).
- Anmeldung an Kundrio: Passwörter mit mindestens 12 Zeichen, gespeichert nur als scrypt-Hash; Mengenbegrenzung für Anmeldeversuche je Netzwerkadresse und je Konto; Sitzungen über ein Cookie, das nur der Server lesen kann (höchstens 14 Tage); Links zum Zurücksetzen des Passworts gelten eine Stunde und nur einmal, danach enden alle Sitzungen des Kontos.
- Eine Zwei-Faktor-Anmeldung für Benutzer bietet Kundrio derzeit nicht an.

## 3. Zugriffskontrolle (Berechtigungen)

- Rollen- und Rechtekonzept je Sub-Account (Vorlagen unter anderem Admin, Teamleitung, Vertrieb, Service, Marketing, Buchhaltung, Nur lesen) mit Reichweite eigene, Team- oder alle Datensätze; Vier-Augen-Prinzip je Sub-Account wählbar.
- Jede Registrierung erhält ein eigenes Kundenkonto. Rollen gelten nur innerhalb dieses Kontos.
- Der Anbieter sieht in seiner Verwaltung der Kundenkonten nur Verwaltungsdaten, keine Inhalte. Support-Zugriff auf Inhalte nur nach befristeter Freigabe durch den Kunden, mit Protokoll (siehe AVV Ziffer 3).
- Aktionen mit Außenwirkung (Versand, Veröffentlichung von Beiträgen, Aktionen externer KI-Assistenten über die Schnittstellen) werden erst nach Freigabe durch einen Menschen ausgeführt; Prozesse laufen nur in der vom Kunden aktivierten Fassung.
- Programmierschnittstellen nur mit eigenen, widerrufbaren Schlüsseln mit festgelegtem Umfang bzw. über OAuth.

## 4. Weitergabekontrolle

- Verbindungen zu Website, Anwendung, Videokonferenzen und Schnittstellen sind per TLS verschlüsselt. Ausgehende E-Mails überträgt der eigene Mailserver verschlüsselt, sofern der empfangende Server dies unterstützt; sie werden mit DKIM signiert.
- Die zusätzlichen täglichen Datenbank-Sicherungen des Anbieters sind mit age verschlüsselt. Der private Schlüssel liegt nicht bei STACKIT, sondern offline beim Anbieter.
- Zugangsdaten zu Diensten, die der Kunde verbindet (Postfächer, Kalender, Social-Media-Konten, Zahlungs- und Buchhaltungsdienste), speichert der Dienst verschlüsselt (AES-256-GCM). Schlüssel für DNS-Anbieter, die der Kunde bei der Einrichtung eingibt, werden nur einmalig verwendet und nicht gespeichert.
- Fotos gehen zur Bildbeschreibung nur verkleinert (höchstens 1024 Pixel) und ohne Metadaten an das KI-Modell. Fertige Videos enthalten keine EXIF- oder GPS-Daten. Zwischendateien der Videoerstellung werden nach jedem Auftrag gelöscht.
- Für Abrufe öffentlicher Quellen (Websites, DNS, Suchdienste) übermittelt der Dienst nur Adressen, Domainnamen und Suchbegriffe, keine Inhalte aus dem CRM.
- Der Datenexport enthält keine Zugangsdaten, Geheimnisse oder Passwort-Hashes.

## 5. Eingabekontrolle

- Protokoll, wer was getan hat (Benutzer, Schnittstellen-Schlüssel, Prozess), einschließlich Freigaben, Exporten und Einstellungsänderungen.
- KI-Aufrufe werden mit Zweck und Modell protokolliert.
- Fachliche Änderungen erzeugen Ereignisse in derselben Datenbank-Transaktion, damit Abläufe nachvollziehbar bleiben.
- Beim Hochladen von Medien wird die Bestätigung der Rechte festgehalten.

## 6. Auftragskontrolle

- Verarbeitung nur nach Weisung (siehe AVV); keine Nutzung der Kundendaten zu eigenen Zwecken des Anbieters und kein Training von KI-Modellen mit Kundendaten.
- Unterauftragsverarbeiter nur mit Vertrag nach Art. 28 DSGVO (derzeit nur STACKIT).
- E-Mail-Versand selbst registrierter Kunden erst nach Freigabe durch den Anbieter und nur von einer verifizierten eigenen Domain; Versandgrenzen je Sub-Account.
- Veröffentlichungen auf Social-Media-Plattformen nur nach Freigabe durch eine berechtigte Person des Kunden.

## 7. Verfügbarkeitskontrolle

- Tägliche Sicherung der Datenbank durch STACKIT (Aufbewahrung 32 Tage, Wiederherstellung auf einen Zeitpunkt) und zusätzlich eine eigene, verschlüsselte tägliche Sicherung in einem getrennten Speicherbereich (14 tägliche, 8 wöchentliche und 3 monatliche Stände).
- Das Verfahren zur Wiederherstellung ist dokumentiert.
- Zustandsprüfung von Datenbank, Migrationen, Hintergrund-Jobs und Ereignissen; Überwachung des Mailversands (Warteschlange, Rückläufer- und Beschwerdequoten).
- Aktualisierungen ohne Ausfall: Der neue Stand wird gebaut, während der alte weiterläuft.
- Begrenzung der Protokollgröße auf den Servern.

## 8. Trennungskontrolle

- Mandantentrennung: Jeder Kunde hat ein eigenes Kundenkonto mit eigenen Sub-Accounts. Jede fachliche Tabelle trägt die Kennung des Sub-Accounts, und jeder Zugriff wird gegen sie geprüft.
- Die öffentliche Demo läuft mit eigener Datenbank und eigenen Zugängen und wird jede Nacht neu aufgebaut.
- Videos werden auf einem eigenen Server erstellt, getrennt vom Anwendungsserver; er erhält nur die Dateien des jeweiligen Auftrags.

## 9. Datenschutz durch Technikgestaltung und Voreinstellungen

- Website-Statistik ohne Cookies, ohne Zugriff auf das Endgerät und ohne Speicherung von IP-Adressen; automatische Löschung nach 13 Monaten.
- Newsletter nur mit Double-Opt-in; Abmeldelink und Abmeldung mit einem Klick (List-Unsubscribe) in jeder Werbe-E-Mail; die Sperrliste bleibt auch nach Löschungen erhalten.
- Kein Öffnungs- oder Klick-Tracking in E-Mails, solange es nicht ausdrücklich eingeschaltet ist (Standard: aus).
- Die Bildbeschreibung beschreibt keine Gesichter, kein Alter, kein Geschlecht und keine Herkunft; sind Menschen zu sehen, weist der Dienst auf die erforderliche Einwilligung hin.
- Die Prüfung eingehender E-Mails bewertet nur Technik und Firma des Absenders, keine Recherche zu Personen.
- Daten einzelner Social-Media-Mitglieder werden nicht als Kontakte übernommen; Speicherfristen für Schnittstellendaten von LinkedIn (12 Monate) und Meta (24 Monate) werden automatisch durchgesetzt.
- Unbestätigte Registrierungen werden automatisch gelöscht.
- Auskunft, Export und Löschung je Kontakt sind eingebaute Funktionen.
- Protokolle der Anwendung maskieren E-Mail-Adressen.

## 10. Regelmäßige Überprüfung

- Automatisierte Tests (Unit- und End-to-End-Tests) vor Änderungen am Produktivsystem.
- Dynamische Sicherheitsprüfung der Anwendung (DAST); gefundene Schwachstellen werden behoben.
- Überprüfung und Anpassung dieser Maßnahmen bei wesentlichen Änderungen des Dienstes.

## 11. Änderungen dieser Anlage

- 30.11.2026: Die eigenen verschlüsselten Datenbank-Sicherungen behalten 3 statt 12 monatliche Stände (Ziffer 7). Damit sind Sicherungen höchstens drei Monate alt, und Löschungen wirken früher auch in den Sicherungen. Die Verfügbarkeit bleibt durch die Sicherungen des Datenbankdienstes (32 Tage, Wiederherstellung auf einen Zeitpunkt) und die 14 täglichen und 8 wöchentlichen Stände gewahrt. Neu überwacht ein Wächter, ob die Sicherung täglich läuft und das Aufräumen gelingt, und meldet Ausfälle. Löschungen, Abmeldungen und Sperren werden zusätzlich außerhalb der Datenbank vermerkt und nach einer Wiederherstellung erneut angewendet. Das Schutzniveau sinkt dadurch nicht (Ziffer 4 des AVV).
