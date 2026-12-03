<p align="center">
  <img src="public/logo.svg" width="120" alt="Regista logo: a football pitch whose centre circle is a play button">
</p>

<h1 align="center">Regista</h1>

<p align="center">
  Football video analysis that runs in your browser.<br>
  Tag a match as you watch, draw on any frame, and export highlight reels for your team.
</p>

<p align="center">
  <a href="https://bmkoscak.github.io/regista/"><b>Open Regista</b></a>
  &nbsp;|&nbsp;
  <a href="https://bmkoscak.github.io/regista/?demo">Try the demo match</a>
  &nbsp;|&nbsp;
  <a href="#run-it-yourself">Run it yourself</a>
</p>

<p align="center">
  <img src="docs/regista-demo.gif" alt="Playing the demo match: playback holds on a drawn frame with a pass arrow, a run and a spotlight, then a goal is tagged with one key and the match sheet updates to 1-1" width="880">
</p>

Your video never leaves your computer. There is no account, no upload and no server. Regista reads the file with the browser's own video decoder, keeps your tags in local storage, and builds reels on your machine.

The name comes from the *regista*, the deep-lying playmaker who reads the game and directs it. In Italian the word also means film director.

## What you can do with it

- Tag the match as it plays. Every tag has one key: `s` tags a shot for the home team and `Shift`+`S` tags one for the away team. Type a shirt number straight after and the player is attached. Each tag keeps a few seconds before and after the moment you pressed it, and you can change those per tag.
- Find any moment again. Clips sit on a timeline with one lane per tag, home clips on top and away clips underneath, so the shape of the match is visible at a glance. Filter the clip list by tag, team, player, half or a word from your notes, then play the result back as a playlist.
- Draw on the frame. Pass arrows, dashed run arrows (bend either by dragging its middle), broadcast-style spotlights, shaded zones, lines linking players, freehand and labels. During playback Regista holds on a drawn frame while the drawings animate in, which works well on a projector in the dressing room.
- Export highlight reels. Pick clips with filters or ticks and Regista renders one MP4 with a title card, a caption on each clip (tag, team, player, minute and your note) and every drawn frame held and animated. Encoding uses WebCodecs, so it runs on your own computer, often faster than real time.
- Read the match sheet. Team comparison per tag, a match-flow chart in five-minute blocks, the goals, and per-player counts for both squads. Download the events as CSV or a 1080 × 1350 match card image for the team chat.
- Open links as well as files. Paste a YouTube link or a direct link to a video file. YouTube projects support everything except reel export (see [Links and YouTube](#links-and-youtube)).
- Keep and share work. Projects save themselves in the browser and reopen from the start screen. Chrome and Edge also remember the video file. Save a `.regista.json` project file to hand your tags, squads and drawings to another coach.

## Screenshots

| Analyse | Match sheet |
| --- | --- |
| ![The analyse view: clip list, video with a telestration, tag pad and timeline](docs/analyse.png) | ![The match sheet: score, team comparison bars, match flow, goals and player tables](docs/match-sheet.png) |
| **Export** | **Match card** |
| ![The export dialog with reel options](docs/export.png) | ![A portrait match card image with score and team comparison](docs/match-card.png) |

## Why it exists

Video is how football is coached now, from academies down to Sunday league. The tagging tools clubs use, such as Hudl and Nacsport, are paid. Kinovea is free and very good, but it only runs on Windows and focuses on technique analysis. Most grassroots coaches end up scrubbing through a phone video and screenshotting frames to draw on.

Regista is meant for them: open a match, tag it in real time, and send the team a reel the same evening, for free, on any laptop.

## How to use it

1. Open [Regista](https://bmkoscak.github.io/regista/) and drop a match video on the centre spot, paste a link, or start with the demo match.
2. Click **Set kick-off** under the video when the referee starts each half. Clips then show the match minute and the match sheet can split by half.
3. Add both squads under **Squads**. Pasting a team sheet with one `7 Name` per line is the quickest way.
4. Play the match and press tag keys as things happen. Type the shirt number right after a tag if you want the player on it.
5. Pause on a moment worth explaining, click **Draw on frame**, and draw.
6. Filter the clips you want and click **Export reel**.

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
| `?` | Show all shortcuts |

Tag keys, colours and clip lengths are editable under **Edit tags**. There are templates for match analysis, training sessions and single-player highlight reels.

## Links and YouTube

Paste a link on the start screen, or open `https://bmkoscak.github.io/regista/?video=<link>` to send someone straight into a match.

YouTube links (watch, `youtu.be`, Shorts, live and embed links) plays inside Regista through YouTube's embedded player. Tagging, drawing, playlists, squads and the match sheet all work, and the project reopens from the link. Reel export does not: YouTube does not allow other sites to read its video frames, and downloading videos breaks YouTube's terms. For YouTube projects the export dialog gives you two options instead. You can copy the clips as timestamped YouTube links for a team chat, or open your own copy of the match file and export from that, keeping all your tags. Frame stepping on YouTube is approximate and the fastest speed is 2×.

Direct video links (a `.mp4` or `.webm` on a server, Dropbox share links) behave like local files. Reel export needs the server to allow cross-origin reads (CORS). When it does not, the video still plays and tags fine, and Regista tells you export is unavailable for that link.

## Browser support

| | Tag and draw | Export reels | Reopen the last video automatically |
| --- | --- | --- | --- |
| Chrome, Edge (desktop) | Yes | Yes | Yes |
| Firefox 130+ | Yes | Yes | No, pick the file again |
| Safari 17+ | Yes | Depends on the version's WebCodecs support | No |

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

React and Vite for the interface, [Mediabunny](https://mediabunny.dev) for reading and writing video through WebCodecs, and canvas for the timeline, telestrator and reel graphics. There is no backend.

```
src/
  components/     views and panels (tag pad, timeline, telestrator, dialogs)
  lib/
    actions.ts    every change to a project goes through here
    player.ts     frame stepping, playlists, holding on drawings
    youtube.ts    YouTube embed wrapped to behave like a <video> element
    draw.ts       drawing renderer shared by the editor and the exporter
    export.ts     reel export: decode clips, draw captions and drawings, encode
    stats.ts      match sheet numbers and CSV
tools/demo-match/ the generated demo match (simulation, renderer, audio)
```

### The demo match

The demo footage is generated, so it carries no copyright or privacy issues. `tools/demo-match` scripts a passage of play in two halves, simulates 22 players, renders a broadcast-style camera with canvas, synthesises crowd and whistle audio, and writes the video plus the events and drawings the demo opens with. To render it again you need Python Playwright, Chrome or Chromium, and ffmpeg:

```bash
npm run demo:render
```

## Ideas that would fit

Vimeo links, two camera angles side by side, tagging live from a phone on the touchline, sharing a read-only review link, and optional player tracking for automatic spotlights. Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT, see [LICENSE](LICENSE). The Barlow typefaces are by Jeremy Tribby and licensed under the SIL Open Font License.

Made by [BMKoscak](https://github.com/BMKoscak).
