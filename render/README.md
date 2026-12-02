# Render-Paket (Shorts-Studio, Stufe 1)

Erzeugt aus einem Storyboard (JSON) und echten Fotos ein Hochkant-Video (1080×1920, 30 fps, H.264).
Das Paket wurde neu für Kundrio geschrieben. Bewegt werden nur die Originalfotos (Ken Burns, Schwenk,
2.5D-Parallax, Überblendung, Text), es gibt kein generatives Video. Bauplan: `docs/architecture/BAUPLAN_SHORTS_STUDIO.md`.

**Das Paket läuft nie auf der App-VM.** Es läuft lokal oder später auf einer eigenen Render-VM.
Playwright und ffmpeg gehören nicht ins App-Image.

## Prinzip
- Die Seite stellt mit `window.seek(t)` jede Szene deterministisch auf Zeit t. Es gibt keine Uhr und keine CSS-Animation.
- Je Frame entsteht ein JPEG-Screenshot. Er geht per Pipe an ffmpeg (`image2pipe` mjpeg → libx264 CRF 18, yuv420p BT.709 TV-Range, `+faststart`).
- Alle Anfragen der Seite werden lokal bedient (`page.route`), Netzanfragen sind gesperrt.
- Schriften liegen selbst gehostet in `fonts/` (Inter, Newsreader, OFL, Lizenzdateien daneben).

## Parallax (2.5D)
- Je Foto schätzt **Depth-Anything-V2 small** (Apache-2.0, ONNX fp32, 99 MB) eine Tiefenkarte auf der CPU
  (`onnxruntime-node`, `src/depth.mjs`). Das Modell kommt aus einer festen Hugging-Face-Revision und wird per SHA-256
  geprüft (`npm run modell`, landet in `models/`, nicht im Repo).
- Die Pixel zeichnet der Browser aus dem Originalfoto, damit die EXIF-Drehung genauso gilt wie im Video. Modellauflösung
  wie im DPT-Preprocessor: kurze Seite 518, Vielfache von 14 (4032×3024 → 686×518). Die Karte wird leicht weichgezeichnet
  (gegen Risse an Kanten) und auf die Perzentile 2–98 normiert.
- Zwischenspeicher `.cache/tiefe/` (Schlüssel: Prüfsumme des Fotos + Modell + Auflösung), ein zweiter Lauf rechnet nicht neu.
- Im Video zeichnet ein WebGL2-Shader je Szene das Foto: Für jedes Ausgabepixel sucht er per Fixpunkt-Iteration die
  Quelle, deren Inhalt nach der tiefenabhängigen Verschiebung dort landet. Nahes bewegt sich stärker als Fernes, die
  mittlere Tiefe (0,5) bleibt stehen. Überstand 0,7 × `strength`, damit kein Rand sichtbar wird.
- WebGL läuft über SwiftShader (Software), also auf dem Mac genauso wie auf einer VM ohne GPU.

## Benutzen
```
npm install                                  # playwright-core 1.64.1 (fest)
npx playwright-core install --only-shell chromium
npm run testbilder                           # synthetische Testbilder, keine echten Fotos
npm run probe                                # beispiel/storyboard.json → beispiel/out/probe.mp4
npm run modell                               # Tiefenmodell laden + prüfen (nur für Parallax)
npm run probe:parallax                       # beispiel/parallax.json → beispiel/out/parallax.mp4
```
Auf einer VM kann `CHROMIUM_PATH` auf ein vorhandenes Chromium zeigen.

## Storyboard
| Feld | Bedeutung |
|---|---|
| `format` | `width`, `height`, `fps` (Standard 1080×1920, 30) |
| `brand` | `primary`, `accent`, `text`, `fontHeading`, `fontBody`. Nur Schriften aus `fonts/` |
| `hook` | Text der ersten Szene (größer) |
| `hint` | optionaler Hinweis, z. B. „Animiert aus Originalfotos“ |
| `transition.duration` | Überblendung in s (Standard 0,4) |
| `scenes[]` | 1–12 Szenen: `image` (relativ zur JSON), `duration` 1–8 s, `motion` (`zoom-in`, `zoom-out`, `pan-left`, `pan-right`, `pan-up`, `pan-down`, `still`, `parallax-in`, `parallax-left`, `parallax-right`, `parallax-up`), `focus` [x,y] 0..1, `strength` (Standard 0,12), `text` |

Gesamtdauer höchstens 20 s. Der Text steht in der unteren Safe Area (etwa y 1250–1600 von 1920, rechts 140 px frei).

## Messung 10.11.2026 (MacBook M4 Max, 16 Kerne)
- 14-s-Short, 6 Szenen, 420 Frames: **18,2 s** (43 ms/Frame, Faktor 1,3 zur Echtzeit), etwa 54 CPU-Sekunden.
- 2 parallel: 19 s, 4 parallel: 20 s Wandzeit. Der Lauf hängt am Screenshot-Takt, nicht an der CPU.
- Die Bewegung ist gleichmäßig: Im Schlitzbild über den Schwenk liegen gerade Diagonalen, ohne Stufen.
- Dateigröße ~22 MB bei CRF 18 (synthetisches Rauschen). Plattformen kodieren ohnehin neu.

## Messung 14.11.2026 Parallax (MacBook M4 Max)
- 13,6-s-Short, 5 Szenen, davon 4 Parallax, 408 Frames: **29 s** (65 ms/Frame, Faktor 2,1 zur Echtzeit). Ohne Parallax unverändert 43 ms/Frame.
- Tiefe: erstes Foto ~1 s (inkl. Modell laden), weitere ~0,2 s; aus dem Zwischenspeicher 0,1 s je Foto.
- Zwei Läufe ergeben identische Frames (framemd5 408/408 gleich).
- An Tiefenkanten (Schrank vor Wand) keine Risse, Bodenfugen scheren wie bei einer echten Kamerafahrt. Bewertet nur an
  synthetischen Testbildern; die Qualität an echten Fotos (Pflanzen, Glas, Personen) ist noch offen.

## Offen
- Parallax an echten Fotos bewerten (eigene Fotos, keine Kundenfotos)
- Anbindung an die Job-Queue (`shorts.render`) und den Bucket
- Musik aus lizenzierter Bibliothek (Auswahl)

## Reel aus Fotos (ADR-029 P2, `src/reel/`)
Bauplan: `docs/architecture/BAUPLAN_REEL_AUS_FOTOS.md`. Anders als der Shorts-Renderer oben macht Chrome hier **keinen Screenshot je Frame**, sondern nur wenige Standbilder:
- **Grundbild je Foto** in 2× Auflösung (`REEL_BASE_SCALE`). Chrome wendet dabei die EXIF-Drehung an, das JPEG hat keine Metadaten. Hochformat wird zugeschnitten, Querformat steht ganz vor einem unscharfen Hintergrund aus demselben Bild.
- **Ein transparentes PNG je Untertitel-Stück** an der Position des Plattform-Profils (`zone`), dazu die **Schlusskarte**.

ffmpeg übernimmt den Rest:
- `zoompan` mit Zoom 1,00 → 1,12, linear aus der Framenummer gerechnet
- `xfade` fade 0,4 s
- `overlay` mit `enable=between(t,…)`
- Musik zweistufig auf −18 LUFS (Ein- und Ausblenden 0,6 bzw. 1,5 s), Stimme auf −14 LUFS mit Absenkung der Musik; ohne Ton eine stumme Spur
- H.264 High, yuv420p TV-Range, 30 fps, CRF 18, geschlossene GOP, `+faststart`, ohne Metadaten

`--preview` liefert einen Vorschau-Clip: 540×960, die ersten 8 s, CRF 28.

```
npm run testton             # synthetischer Testton (keine Musik mit Lizenz)
npm run probe:reel          # beispiel/reel/fassung.json → beispiel/out/reel.mp4
npm run probe:reel-vorschau # Vorschau-Clip
```

**Fassung (JSON):**
- `brand`: `primary`, `accent`, `text`, `font`
- `zone`: `top`, `bottom`, `left`, `right` in px
- `scenes[]`: `image`, `duration`, `zoom` `in`/`out`, `focus`, `fit` `auto`/`cover`/`contain`, `cues[]` mit `start`, `end`, `text`, `hook`
- `endCard`: `title`, `subtitle`, `duration`
- `music.file`, `voice[]` mit `file`, `start`

### Messung 24.11.2026 (MacBook M4 Max, 16 Kerne, synthetische Testbilder)
- 18,8-s-Reel, 5 Fotos, 6 Untertitel, Schlusskarte, Musik: **10,0 s** Wandzeit (Standbilder 3,1 s, ffmpeg 6,9 s), etwa 46 CPU-Sekunden, höchstens 1,6 GB RAM.
- Mit 4× statt 2× Grundbild: 50 s (Faktor 5). Die Voreinstellung bleibt 2×. Ob 2× auf echten Fotos ruckelfrei genug ist, entscheidet die Sichtprüfung.
- Vorschau-Clip (8 s, 540×960): 6,4 s.
- Lautheit Musik gemessen −18,1 LUFS. Format geprüft mit ffprobe: H.264 High, 1080×1920, yuv420p/tv, 30 fps, AAC 48 kHz Stereo.
