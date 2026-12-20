# Methodology

## Problem and audience

Event visitors need a short activity that can be understood quickly, played on a booth computer, and handed to the next person without erasing a shared local score board. This entry uses rhythm-pattern recognition rather than knowledge of a specific esports title.

## Playable loop

The optional unranked practice introduces filled sound cells and empty pauses. A challenge has six 15-second slots, taking 90 seconds after audio preparation. Each round uses every original fixture once and independently shuffles its four options with Fisher–Yates, remapping the matching answer. The round remains fixed during playback, answering and replay.

The session uses a monotonic deadline so a late callback advances to the current slot rather than extending the game. One answer is accepted per slot, worth 100 or zero points. Only a completed run can add one anonymous Top10 row; manual stops and visibility interruptions cannot rank.

## Sound and clean transitions

The Web Audio engine renders original note sequences without external samples. Explicit user action enables sound. Separate generation guards and source cleanup prevent outdated asynchronous practice, sound-check or review operations from affecting a newer operation. Stop, handoff, replay and navigation invalidate pending work and dispose of obsolete sources.

## Ranking and post-round review

The game and audience page share deterministic Top10 interpretation: valid scores, duplicate handling, stable ties and a ten-row limit. The audience page only reads storage and can export rank/score CSV. It never resets or repairs saved data.

Completed-round review projects the actual shuffled round and recorded answers into six read-only rows. It distinguishes correct, incorrect and unanswered slots. Replaying a cue does not accept another answer or change a score. Review is discarded on handoff or reload; no full attempt history is stored.

## Boundaries

This is a single-device game with browser-local ranking, not a networked tournament service. It does not process recordings, calibrate device latency, diagnose hearing, or demonstrate learning improvement. Public hosting provides initial static asset delivery; the gameplay makes no model/API calls.
