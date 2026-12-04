# Contributing to Regista

Thanks for helping. Regista is a static web app with no backend, so getting started takes a minute:

```bash
npm install
npm run dev
```

Open the printed URL and click **Try the demo match** to get a project with clips, squads and drawings to work against.

## Before you open a pull request

- Run `npm run build`. It type-checks and builds.
- Try the change with the demo match in Chrome, and in Firefox if it touches playback or export.
- Keep the video on the user's machine. Features that upload video or call a server will not be merged. That includes language models: they run in the browser or through a local Ollama.
- If you change the match scan, run it on the demo match and compare with its events (`public/demo/demo-match.json`). A rule that finds more on the demo but suggests nonsense on real footage is not an improvement.
- Match the interface voice: short sentences, plain verbs, buttons that say what they do ("Export reel", "Save project").

## Good first issues

- Vimeo links, following the pattern in `src/lib/youtube.ts`.
- More tag templates for other sports in `src/lib/templates.ts`.
- Translations of the interface text.
- New detection rules in `src/analysis/detect.ts`, for example saves (a chance with no roar, then a goal kick or corner).

## Reporting a bug

Include the browser and version, the operating system, the video format (container and codec if you know it), and the steps to reproduce. If export fails, the browser console usually has the real error.
