# Cloud9 Sound Challenge

A short browser rhythm game for event booths: listen to a synthesized cue, match its sound-and-pause pattern, and compare an anonymous local score.

**[Play the public demo](https://snivy1827.github.io/cloud9-sound-challenge/)** · **[Audience leaderboard](https://snivy1827.github.io/cloud9-sound-challenge/leaderboard.html)**

No account, installation, microphone, paid API, or external music is needed to play. Use a current desktop Chrome or Edge browser with sound enabled. Narrow-screen layouts are supported; physical mobile and event-device validation is still pending.

## Judge quick start

1. Open the public demo. Optionally expand **Sound check** and play the four-pulse test, or try **Practice** without ranking.
2. Press **Enable sound & start 90-second challenge**. Listen and choose a pattern with the pointer or keys **1–4**. A filled square is a sound; an empty square is a pause.
3. Play six 15-second slots. A correct answer earns 100 points; a wrong or missing answer earns zero. Each new round shuffles the question and option order, with a maximum of 600 points.
4. On completion, expand **Review this round** to compare your chosen and matching patterns. Replay any rhythm or use the sticky **Stop review sound** control. Review never changes your score.
5. Use **Next player** to return to a silent ready screen, or **Play again** for another attempt. An interrupted attempt is not ranked and has no completed-round review.

For a separate audience view, open the leaderboard **before** starting a game and move it into another visible window. Putting an active game tab in the background interrupts it. Updates work in the same browser profile and site origin, with one game writer and read-only audience views; this is not a shared online or cross-device leaderboard. CSV export contains only rank and score.

## Privacy and operation

Scores use browser-local storage and contain only anonymous run IDs and scores. No account details, recordings, or answers are uploaded. Review is memory-only and disappears on handoff or page reload. Storage failure permits a session-only fallback. Browser storage and this device's leaderboard are separate from every other visitor's.

All cues are synthesized with Web Audio. There are no tracking scripts, remote fonts, sample downloads, model calls, or gameplay backend. The site must initially load over the internet or a local server; it is not an installed PWA and offline reload is not guaranteed. Browser timing is not a measurement of hearing ability or calibrated physical reaction time.

## Run and verify locally

Node.js 18 or newer is required for development; there are no package dependencies.

```sh
npm ci
npm test
npm start
```

Open `http://127.0.0.1:31920/booth.html`. This command runs a loopback-only static preview, not the previous event application's server.

```sh
npm run build
node tools/preview-public.cjs
```

The second preview uses `http://127.0.0.1:31921/cloud9-sound-challenge/` to test the same project-subpath URLs as GitHub Pages. `docs/` is the reproducible, explicit publication output. GitHub Pages publishes `main:/docs`; it does not serve the rest of this repository. Rebuild and commit `docs/` after changing the source.

## Approach and AI workflow

The project targets Category 3, Event Mini Game, in the Cloud9 x JetBrains hackathon. GRID data and esports-specific knowledge are not needed for this rhythm mechanic.

- [Methodology](METHODOLOGY.md): gameplay, timing, ranking and review design.
- [AI workflow story](AI_SHOWCASE.md): actual Junie CLI implementation and Codex review roles.
- [Source provenance](PROVENANCE.md): independent public edition and inherited audio utility.
- [Validation](VALIDATION.md): test scope and practical limitations.

The gameplay UI is English. The public edition contains only the sound challenge, its original cues, tests, and static publication tools. The previous event's content, data, login system and media are not included.

## License

[MIT](LICENSE). Cloud9 and JetBrains names identify the hackathon context; no sponsor artwork or third-party game/music assets are bundled.
