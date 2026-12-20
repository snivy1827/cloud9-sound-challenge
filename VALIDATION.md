# Validation

The final development gameplay regression suite contains 63 tests. It covers shuffled answer remapping, deadline timing, interrupted attempts, persistence failures, read-only audience updates/CSV, sound-check and review cancellation, clean handoff, and completed-round projection across deterministic shuffled rounds.

The public edition adds project-subpath HTTP and publication-boundary checks in `tests/public-release.test.cjs`. Run `npm test` for the current result and `npm run build` to regenerate the exact static output. Test clocks, DOM and audio replacements cover asynchronous failure and race cases; they do not replace physical listening or device validation.

Prior independent browser acceptance completed natural 90-second rounds and checked practice, manual interruptions, CSV readback, handoff, review accuracy and desktop/narrow-screen DOM bounds. These are development acceptance records, not measurements of attendee performance or learning improvement.

## Public release acceptance — 20 December 2026

- `npm test`: **65 passed, 0 failed, 0 skipped** (63 gameplay regressions and 2 publication checks).
- The exact 15 gameplay assets and the build manifest were fetched from the public GitHub Pages URL without authentication. All 16 responses returned HTTP 200 and matched the local build; script, style, HTML and JSON MIME types were correct. The public repository and MIT license were independently readable without authentication.
- The real public game ran in the Codex in-app browser without a sign-in screen. Optional practice supported an incorrect answer, retry and a correct answer. Audio used the real browser engine path, although audible output was not independently heard.
- A normal, unaccelerated six-slot challenge completed in an observed 90,158ms from the start action. Fixed QA choices were 1, 2, unanswered, 4, 1, unanswered; the resulting 0/600 was a test input outcome, not a participant performance claim. All six chosen-pattern review rows matched the recorded choices, and both unanswered slots were distinct.
- Explicit review playback/stop, completed handoff, another manually interrupted attempt and reload persistence worked. The audience tab automatically changed from empty to the single completed QA score without reloading. This record exists only in the validation browser's local storage; other visitors have separate boards.
- Review cleared on handoff and reload. The interrupted attempt added no score. Both pages reported no console errors or warnings, and the game returned to a silent ready state.
- The public game reported client/scroll widths of 1265/1265px, with no horizontal overflow. Previous development acceptance tested 390px layouts; this public release does not claim a new physical-phone test.

Publication initially exposed a newline-normalization mismatch between three local HTML digests and Git's stored bytes. The build now emits LF text and includes a regression assertion; all 15 generated asset digests also match their Git blobs. No gameplay rule changed for this correction.

## Remaining practical limits

- Physical phone touch, projector/second-monitor use and actual booth sound levels need device testing.
- Auditory quality and device latency are not calibrated or independently certified.
- True browser visibility changes and audio failure races have simulated regression coverage; the development browser did not reproduce every physical background/suspension scenario.
- The score board is local to a browser profile and origin, not a shared online ranking or multi-writer service.
- Initial network delivery is required; offline reload is not guaranteed.
- No clinical, hearing-assessment or educational-outcome claim is made.
