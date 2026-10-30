# Teacher guide (PDF + narrated video)

Regenerates the pilot guide from the real app. All names are fictional.
`content.js` is the single script used by both the PDF and the video narration.

Run from `app/` (Electron comes from `app/node_modules`):

1. Screenshots: `TOUR_OUT=../docs/guide node --test ../docs/guide/tour.test.js` → `shots/*.png`, `shots.json`
2. PDF: `./node_modules/.bin/electron ../docs/guide/build-guide.js "../docs/guide/Classroom Quest - Teacher Guide.pdf"`
3. Narration (Windows text-to-speech, voice Zira): write `narration.json` from `content.js`
   (`[{ file: 'audio/00.wav', text }]`), then `powershell -File ../docs/guide/speak.ps1 -dir ../docs/guide`
4. Video (records in real time, ~7½ min, MP4 H.264/AAC): `./node_modules/.bin/electron ../docs/guide/record.js "../docs/guide/Classroom Quest - Video Guide.mp4"`

Uses the app's own icon (`app/build/icon.png`), fonts (Fredoka, Nunito) and colours.
Generated files are git-ignored.
