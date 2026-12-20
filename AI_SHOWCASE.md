# AI-powered workflow: Junie implementation, Codex acceptance

## Tools actually used

The entrant used **Junie CLI 26.12.2 (4327.8)** through an existing JetBrains AI Ultimate subscription. Junie implemented the five gameplay tasks and their development tests. Codex specified boundaries, inspected changes, requested corrections and independently ran tests and real-browser acceptance. This work did not use a JetBrains IDE or Air; the CLI record should not be described as IDE development.

| Task | Junie implementation | Development snapshot |
| --- | --- | --- |
| 1 | 90-second challenge, scoring, local ranking and static preview | 14 tests |
| 2 | Optional unranked practice and correctly remapped shuffled rounds | 30 tests |
| 3 | Separate read-only live audience board and local CSV | 39 tests |
| 4 | Explicit sound check and silent next-player handoff | 51 tests |
| 5 | Completed-round review, cancellable replay and sticky stop controls | 63 tests |

These counts identify historical task snapshots, not repeated claims of fresh testing. The public repository retains the final gameplay regression tests. Current public-release checks are documented separately in VALIDATION.md.

## What review changed

Codex requested fixes for pending preparation cancellation, visible recoverable audio failures, and preserving previous results after a failed replay start. During task 5, full regressions caught error messages being overwritten by a later render. Junie changed the rendering boundary and retained the regressions. Codex also requested that review stop/status controls remain reachable while scrolling six rows.

Independent browser checks included natural 90-second play, manual interruptions, score persistence, audience updates, CSV readback, completed/interrupted handoff and a review round with deliberately missing answers. Chosen pattern text matched the rendered review; synthetic test choices were never described as attendee performance or evidence of learning.

## Public release work

Codex assembled this new, independent repository, English documentation, license, reproducible static build and GitHub Pages publishing setup. Original event data, unrelated pages, media, private account information and development transcripts were excluded. The public release packaging and deployment are Codex work, not additional Junie implementation.

JetBrains credits were used for development assistance. The published game itself does not consume JetBrains or other model/API credits.
