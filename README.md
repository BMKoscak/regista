<p align="center">
  <img src="public/logo.svg" width="120" alt="Regista logo: a football pitch whose centre circle is a play button">
</p>

<h1 align="center">Regista</h1>

<p align="center">
  Football video analysis that runs in your browser or as a desktop app.<br>
  It watches the match, suggests what to tag, films it again with an AI camera and writes up what it found.
</p>

<p align="center">
  <a href="https://thebenn.me/regista/"><b>Open Regista</b></a>
  &nbsp;|&nbsp;
  <a href="https://thebenn.me/regista/?demo=camera">See the AI camera</a>
  &nbsp;|&nbsp;
  <a href="https://thebenn.me/regista/?demo=scan">Watch it analyse the demo</a>
  &nbsp;|&nbsp;
  <a href="https://thebenn.me/regista/?demo">Open the tagged demo</a>
  &nbsp;|&nbsp;
  <a href="#desktop-app">Desktop app</a>
</p>

<p align="center">
  <img src="docs/regista-analyse.gif" alt="The untagged demo match is scanned in a few seconds. Ten suggested moments appear with a reason and a confidence each, three are added with the Enter key, the second-half kick-off goes on the match clock, and the Analyst page shows the momentum chart and findings" width="880">
</p>

Your video never leaves your computer. There is no account, no upload and no server. Regista reads the file with the browser's own video decoder, finds the players with a trained detector on your machine, keeps your tags in local storage, and builds reels locally. The language model that writes match reports runs on your computer too.

**Download the desktop app:** [Windows](https://github.com/BMKoscak/regista/releases/latest/download/Regista-Setup.exe) | [macOS (Apple silicon)](https://github.com/BMKoscak/regista/releases/latest/download/Regista-mac.dmg) | [Linux](https://github.com/BMKoscak/regista/releases/latest/download/Regista-linux.AppImage). It is the same app with room for language models more than ten times bigger than the browser can hold, run on your graphics card. See [Desktop app](#desktop-app).

The name comes from the *regista*, the deep-lying playmaker who reads the game and directs it. In Italian the word also means film director.

## The AI camera

Most clubs film a match the cheap way: one camera on a tripod on the stand, wide enough to see the whole pitch. The players come out small, nothing follows the ball, and the video is tiring to watch and useless on a phone. The AI camera films that recording again. After **Analyse match** Regista knows where the players are in every picture, and it moves a virtual camera inside the frame: it pans with the play, zooms in when the play is tight and out when it opens up, starts moving a moment before the play does, and never pans faster than a camera operator would.

<p align="center">
  <img src="docs/ai-camera.webp" alt="The wide demo match from one fixed camera on the stand, with the AI camera's crop drawn on it as a lime box that pans and zooms with the play. Below, the zoomed landscape picture it produces; on the right, the vertical 9:16 version for phones" width="880">
</p>

- Switch it on under the video. The camera button shows the landscape view, and the phone button shows how a vertical reel will look.
- Export reels in landscape, vertical (9:16) or square (1:1). With the AI camera on, the export first looks at every clip five times a second for a closer camera path, then crops each frame. Your drawings, followed players and captions are placed to match.
- It needs a video file it can read, so not YouTube. It does most on a wide, fixed shot. On footage where a camera operator already follows the play, it zooms in a little and frames vertical reels.

How well it follows, on a version of the demo match filmed from one fixed camera, where the true position of the ball is known in every frame. This is the share of time the ball stays in the picture:

| Reel shape | AI camera | Fixed crop in the centre |
| --- | --- | --- |
| Landscape, zoomed in about 1.9 times | 99% | 48% |
| Square | 95% | 51% |
| Vertical | 71 to 76% | 31% |

The camera works from the players, because in a full-pitch shot the ball is a few pixels wide and the detector cannot find it. Vertical is the hard case: a 9:16 slice of a wide shot is narrow, so when the ball is switched quickly from one wing to the other the camera arrives late. Real club footage has not been measured yet; if you can share some, open an issue.

[See the AI camera on the demo](https://thebenn.me/regista/?demo=camera).

## What it works out on its own

Click **Analyse match** and Regista goes through the whole video in a background thread. A full match takes a few minutes with a graphics card and longer on the processor alone. You choose how closely it looks:

- **Players.** [YOLOX-Nano](https://github.com/Megvii-BaseDetection/YOLOX), a 3.7 MB detector trained on everyday photos, finds every person in the picture. Regista keeps the ones standing on the pitch and learns the two shirt colours from them. It runs on any computer.
- **Players and the ball.** YOLOX-S, a network twelve times bigger, run on the frame cut into six tiles at full resolution so the ball (often ten pixels wide) is big enough to see. This needs a graphics card the browser can use (WebGPU), which Chrome, Edge and the desktop app have. It follows the ball, which adds shots from the ball's flight and a possession share from who is nearest the ball. The ball finds the most help from a fixed, high camera, and it is the least tested part so far.

Then:

- It listens. Crowd noise is measured against a slowly moving baseline, so a roar stands out whether the stadium is full or half empty. A long, high roar with close-ups and replays after it is a goal. A short rise is a chance. The referee's whistle is picked out by the narrow band of pitch it sits in, and a whistle followed by stopped play becomes a foul and then a free kick.
- It watches. Grass is measured in every frame so a green shirt is not mistaken for the pitch. Camera movement plus players sprinting shows fast breaks, and both teams standing still in their own halves is a kick-off.
- It works without a crowd. In a Sunday league match nobody roars, so goals are found from the kick-off that follows them: a line-up with live play before it, long before half-time is due, means someone scored, and the side kicking off is the side that conceded.
- It suggests rather than decides. Each suggestion has a confidence and a plain reason ("Crowd roar 16 dB above normal for 3 s, followed by replays and a restart whistle"). Arrow keys move through them, `Enter` adds one as a clip for the team Regista picked, `Shift`+`Enter` adds it for the other team and `Delete` skips it. Suggestions that match a clip you already tagged are left out. They also show on the timeline as dashed outlines, with the crowd noise drawn along the ruler.
- It works out which team is which. Shirt colours are matched to your team colours, and the kick-off line-up tells it which way each team attacks, so most suggestions arrive with the right team already picked. If it gets the shirts the wrong way round, one click swaps them.
- It marks players. The players button under the video rings every player it can see on the paused frame in their team's colour.
- It follows a player. Pick **Follow player** in the drawing tools and click a player's feet. Regista follows them to the end of the clip, keeping to the shirt colour it saw first and stopping at a camera cut. The ring, a fading trail and the player's name show during playback and in exported reels.

How well it does, measured on what was available:

- The generated demo match, with sound: both goals, all four shots, the foul, the free kick, a fast break and the second-half kick-off, every one with the right team and nothing wrong in the list.
- The same match with the sound removed, as an amateur recording would be: the second goal is found from the restart, with the right scorer. The first goal is followed straight away by half-time, so there is no restart to give it away.
- Three 30-second clips from a fixed tactical camera at professional matches, with no goals in them: no false suggestions, and both teams' shirts told apart every time, including a neon green kit on a green pitch.

That is a small test set. Treat the suggestions as a quick first pass that you check, not a finished analysis. Corners, saves and anything that happens quietly are often missed. If you can share a match video with known events (your own, or one you have the rights to), open an issue: real footage is what makes the rules better.

### The analyst

The **Analyst** tab turns your clips (hand tagged or accepted from the scan) into findings, each linked to the clips behind it: how each goal came about, finishing, what followed winning the ball, how often the press worked, fast breaks, set pieces, costly losses of the ball and fouls, the best spell of each side, the most involved player, territory and the loudest moments. A momentum chart shows each team's attacking moments across the match with the crowd noise under it. Click a bar or a finding to watch those clips.

A local language model can then write a match report and answer questions such as "How did Northgate create their chances?". It only gets the findings and the clip log, and it cites findings by number, so every claim can be checked against the video. There are three ways to run it:

- In the [desktop app](#desktop-app), with [llama.cpp](https://github.com/ggml-org/llama.cpp) on your graphics card. This is the strong option: models from 4B to 35B, picked to fit your graphics memory and downloaded with one click.
- In the browser with [WebLLM](https://github.com/mlc-ai/web-llm). Needs WebGPU (Chrome or Edge). The default model, Qwen 2.5 1.5B, is about a 1 GB download the first time and is then kept by the browser. Llama 3.2 1B and 3B are offered as lighter and stronger options.
- With [Ollama](https://ollama.com) on the same computer. Start it with the page allowed as an origin, then pick any model you have pulled:

  ```bash
  OLLAMA_ORIGINS=https://thebenn.me ollama serve
  ```

  On Windows, run `setx OLLAMA_ORIGINS https://thebenn.me` and restart Ollama.

Small models make mistakes, which is why the findings are worked out by rules first and the model only writes them up.

## Desktop app

The desktop app is the website plus things a web page cannot do: it runs language models through llama.cpp on your graphics card (NVIDIA, AMD and Intel through Vulkan, Apple through Metal), and uses the strong detector whenever there is a graphics card.

1. Download the installer: [Windows](https://github.com/BMKoscak/regista/releases/latest/download/Regista-Setup.exe), [macOS (Apple silicon)](https://github.com/BMKoscak/regista/releases/latest/download/Regista-mac.dmg) or [Linux](https://github.com/BMKoscak/regista/releases/latest/download/Regista-linux.AppImage).
2. Open it. On Windows the installer puts Regista on the Start menu and the desktop and starts it; there is nothing to choose. On macOS drag it to Applications. On Linux make the file executable and run it.
3. In the Analyst tab, pick a model and click **Download**. Regista checks your graphics memory and marks the one that fits.

<p align="center">
  <img src="docs/desktop-models.png" alt="The desktop app's match report panel listing four models with their download size, what hardware they need and a Download button, with the one that fits this computer marked" width="360">
</p>

| Model | Download | Fits |
| --- | --- | --- |
| Qwen 3.5 9B | about 5.7 GB | a graphics card with 8 GB, or 16 GB of memory |
| Gemma 4 12B | about 7.4 GB | a graphics card with 10 to 12 GB |
| Qwen 3.6 35B A3B | about 21 GB | a 24 GB graphics card, or 32 GB of memory |
| Qwen 3.5 4B | about 2.7 GB | any computer with 8 GB of memory |

"Let it think first" lets these reasoning models plan before they write: slower, and usually a sharper report.

The installers are not signed yet. The first time, Windows says it protected your PC (click **More info**, then **Run anyway**) and macOS asks you to right-click the app and choose **Open**.

## What you can do with it

- Tag the match as it plays. Every tag has one key: `s` tags a shot for the home team and `Shift`+`S` tags one for the away team. Type a shirt number straight after and the player is attached. Each tag keeps a few seconds before and after the moment you pressed it, and you can change those per tag.
- Find any moment again. Clips sit on a timeline with one lane per tag, home clips on top and away clips underneath, so the shape of the match is visible at a glance. Filter the clip list by tag, team, player, half or a word from your notes, then play the result back as a playlist.
- Let the scan do the first pass, then fix and add to what it found.
- Draw on the frame. Pass arrows, dashed run arrows (bend either by dragging its middle), broadcast-style spotlights, shaded zones, lines linking players, freehand and labels. During playback Regista holds on a drawn frame while the drawings animate in, which works well on a projector in the dressing room.
- Export highlight reels. Pick clips with filters or ticks and Regista renders one MP4 with a title card, a caption on each clip (tag, team, player, minute and your note) and every drawn frame held and animated. Encoding uses WebCodecs, so it runs on your own computer, often faster than real time.
- Read the match sheet. Team comparison per tag, a match-flow chart in five-minute blocks, the goals, and per-player counts for both squads. Download the events as CSV or a 1080 × 1350 match card image for the team chat.
- Open links as well as files. Paste a YouTube link or a direct link to a video file. YouTube projects support everything except reel export (see [Links and YouTube](#links-and-youtube)).
- Keep and share work. Projects save themselves in the browser and reopen from the start screen. Chrome and Edge also remember the video file. Save a `.regista.json` project file to hand your tags, squads and drawings to another coach.

## Screenshots

| Suggestions | Analyst |
| --- | --- |
| ![The suggested tab: moments found by the scan with confidence, reason and add or skip buttons, and dashed outlines on the timeline](docs/suggestions.png) | ![The analyst page: momentum chart, numbered findings with watch buttons, and the match report panel](docs/analyst.png) |
| **Following a player** | **Analyse** |
| ![A followed player with a ring and name label while every other player is ringed in their team colour](docs/follow.png) | ![The analyse view: clip list, video with a telestration, tag pad and timeline](docs/analyse.png) |
| **Match sheet** | **Export** |
| ![The match sheet: score, team comparison bars, match flow, goals and player tables](docs/match-sheet.png) | ![The export dialog with reel options](docs/export.png) |
| **Walkthrough** | **Command menu** |
| ![The walkthrough card on the demo match with two of nine steps done, pointing at the Analyse match button](docs/walkthrough.png) | ![The command menu after typing goal: both goals as clips with minute and scorer, then the Analyse match command](docs/command-menu.png) |

Tagging and drawing by hand still works the way it always did:

<p align="center">
  <img src="docs/regista-demo.gif" alt="Playing the demo match: playback holds on a drawn frame with a pass arrow, a run and a spotlight, then a goal is tagged with one key and the match sheet updates to 1-1" width="720">
</p>

## Why it exists

Video is how football is coached now, from academies down to Sunday league. The tagging tools clubs use, such as Hudl and Nacsport, are paid. Kinovea is free and very good, but it only runs on Windows and focuses on technique analysis. Most grassroots coaches end up scrubbing through a phone video and screenshotting frames to draw on.

Regista is meant for them: open a match, tag it in real time, and send the team a reel the same evening, for free, on any laptop.

## How to use it

The quickest way in is **Learn with the demo match** on the start screen. It opens an untagged match with a short checklist (play, tag, scan, keep a suggestion, switch on the AI camera, draw, follow a player, read the Analyst, export a reel) that ticks itself off as you do each one. **Show me** points at the control for the current step. You can reopen the checklist any time from the help button in the top bar.

1. Open [Regista](https://thebenn.me/regista/) and drop a match video on the centre spot, paste a link, or start with the demo match.
2. Set both team colours under **Squads** so the scan can tell the shirts apart, and add the players. Pasting a team sheet with one `7 Name` per line is the quickest way.
3. Click **Analyse match**. While it runs you can keep working. When it finishes, review the **Suggested** tab and put any kick-off it found on the match clock. Without a scan, click **Set kick-off** under the video when the referee starts each half.
4. Play the match and tag what the scan missed. Type the shirt number right after a tag if you want the player on it.
5. Pause on a moment worth explaining, click **Draw on frame**, and draw or follow a player.
6. Read the **Analyst** tab, filter the clips you want and click **Export reel**. Pick vertical or square with the AI camera for a reel to post from a phone.

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Space` | Play or pause |
| `←` `→` | Previous or next frame |
| `Shift` + `←` `→` | Jump 5 seconds |
| `[` `]` | Slower or faster |
| a tag's key | Tag it for the home team |
| `Shift` + a tag's key | Tag it for the away team |
| `0` to `9` after tagging | Attach the player with that shirt number |
| `Delete` | Delete the selected clip or drawing |
| `Esc` | Stop the playlist, clear the selection, or leave drawing mode |
| `Ctrl` + `Z` | Undo (`Ctrl` + `Shift` + `Z` to redo) |
| `Ctrl` + `S` | Save the project file |
| `↑` `↓` in the Suggested tab | Previous or next suggestion |
| `Enter` / `Shift` + `Enter` | Add the suggestion for the picked team / the other team |
| `Delete` in the Suggested tab | Skip the suggestion |
| `Ctrl` + `K` | Command menu: search clips by tag, team, player or note, and run any action |
| `?` | Show all shortcuts |

Tag keys, colours and clip lengths are editable under **Edit tags**. There are templates for match analysis, training sessions and single-player highlight reels.

## Links and YouTube

Paste a link on the start screen, or open `https://thebenn.me/regista/?video=<link>` to send someone straight into a match.

YouTube links (watch, `youtu.be`, Shorts, live and embed links) play inside Regista through YouTube's embedded player. Tagging, drawing, playlists, squads, the match sheet and the Analyst tab all work, and the project reopens from the link. Reel export, the match scan and player tracking do not: YouTube does not allow other sites to read its video frames, and downloading videos breaks YouTube's terms. For YouTube projects the export dialog gives you two options instead. You can copy the clips as timestamped YouTube links for a team chat, or open your own copy of the match file and export from that, keeping all your tags. Frame stepping on YouTube is approximate and the fastest speed is 2×.

Direct video links (a `.mp4` or `.webm` on a server, Dropbox share links) behave like local files. Reel export needs the server to allow cross-origin reads (CORS). When it does not, the video still plays and tags fine, and Regista tells you export is unavailable for that link.

## Browser support

| | Tag and draw | Match scan and export | Model in the browser | Reopen the last video automatically |
| --- | --- | --- | --- | --- |
| Chrome, Edge (desktop) | Yes | Yes | Yes | Yes |
| Firefox 130+ | Yes | Yes | Only where WebGPU is on | No, pick the file again |
| Safari 17+ | Yes | Depends on the version's WebCodecs support | Safari 26 and later | No |

Ollama works from any of them.

Reels are H.264 MP4 when the browser can encode it, with WebM as the fallback. Chrome on Linux cannot encode AAC audio, so reels made there carry Opus audio inside the MP4. They play in browsers, VLC and most phones.

## Run it yourself

You need Node 20 or newer.

```bash
git clone https://github.com/BMKoscak/regista.git
cd regista
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. Any static host works: GitHub Pages, Netlify, a Raspberry Pi with nginx, or a USB stick opened with `npx vite preview`.

### How it is built

React and Vite for the interface, [Mediabunny](https://mediabunny.dev) for reading and writing video through WebCodecs, and canvas for the timeline, telestrator and reel graphics. The match scan runs in Web Workers: YOLOX through [ONNX Runtime Web](https://onnxruntime.ai) (WebGPU, or WebAssembly on the processor) finds people and the ball, and hand-written signal processing does the rest (an FFT for sound, grass masks, k-means on shirt colours, block matching for camera pan). The desktop app wraps the same build in Electron and adds [node-llama-cpp](https://github.com/withcatai/node-llama-cpp). There is no backend.

```
src/
  analysis/
    detector.ts     YOLOX player and ball detector, tiled, on WebGPU or WebAssembly
    scan.worker.ts  decodes the whole match in a worker: sound features, then pictures
    dsp.ts          FFT, crowd loudness, whistle detection
    vision.ts       grass, player shapes, shirt-colour teams, camera pan, cuts
    detect.ts       turns the signals into suggestions, each with a reason
    track.worker.ts follows one player through a clip
    limits.ts       sizes shared by the workers and the page
  components/     views and panels (tag pad, timeline, telestrator, suggestions, analyst)
  lib/
    analysis.ts   running the scan and accepting or skipping suggestions
    insights.ts   the rule-based analyst and the brief given to the language model
    llm.ts        WebLLM and Ollama, both local
    actions.ts    every change to a project goes through here
    player.ts     frame stepping, playlists, holding on drawings
    youtube.ts    YouTube embed wrapped to behave like a <video> element
    camera.ts     the AI camera: a smooth camera path from player positions, and the crop for each shape
    draw.ts       drawing renderer shared by the editor and the exporter
    export.ts     reel export: decode clips, crop with the AI camera, draw captions and drawings, encode
    stats.ts      match sheet numbers and CSV
desktop/          Electron main process, the model list and the preload bridge
scripts/          downloads the detector models after npm install
tools/demo-match/ the generated demo match (simulation, renderer, audio)
tools/ai-camera/  a viewer that plays a video with the AI camera's crops drawn on it
```

`npm run desktop` starts the desktop app from source. `npm run dist:desktop` builds the installer for the system you are on. Raising "version" in package.json and pushing builds all three on GitHub Actions and publishes them as a release.

### The demo match

The demo footage is generated, so it carries no copyright or privacy issues. `tools/demo-match` scripts a passage of play in two halves, simulates 22 players, renders a broadcast-style camera with canvas, synthesises crowd and whistle audio, and writes the video plus the events and drawings the demo opens with. Those events double as the answer key for testing the match scan. To render it again you need Python Playwright, Chrome or Chromium, and ffmpeg:

```bash
npm run demo:render
```

The same match is also rendered from one fixed camera on the stand, in 1080p like a club camera, for the AI camera demo. That render writes the true position of the ball and every player five times a second to `tools/demo-match/out/demo-wide-truth.json`, which is how the numbers in [The AI camera](#the-ai-camera) were measured:

```bash
npm run demo:render -- --wide
```

The analysis the wide demo opens with is Regista's own scan of that video, saved with it so the AI camera works straight away. With the dev server running, open `/tools/ai-camera/` to watch the camera's crops drawn on the wide shot.

## Ideas that would fit

A reel for each player with your notes on their clips, tagging by voice, reading and writing Sportscode and Nacsport timelines, a season view across matches, translations, Vimeo links, two camera angles side by side, sharing a read-only review link, a detector fine-tuned on football footage (it would let the AI camera follow the ball itself on wide shots), and a pitch map that turns camera position into real pitch coordinates. Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT, see [LICENSE](LICENSE). The Barlow typefaces are by Jeremy Tribby and licensed under the SIL Open Font License. YOLOX and its trained weights are by Megvii and licensed under Apache 2.0. ONNX Runtime, node-llama-cpp and llama.cpp are MIT licensed. The language models are downloaded from Hugging Face under their own licences (Apache 2.0 for Qwen, the Gemma terms for Gemma).

Made by [BMKoscak](https://github.com/BMKoscak).
