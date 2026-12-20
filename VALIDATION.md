# Validation

The final development gameplay regression suite contains 63 tests. It covers shuffled answer remapping, deadline timing, interrupted attempts, persistence failures, read-only audience updates/CSV, sound-check and review cancellation, clean handoff, and completed-round projection across deterministic shuffled rounds.

The public edition adds project-subpath HTTP and publication-boundary checks in `tests/public-release.test.cjs`. Run `npm test` for the current result and `npm run build` to regenerate the exact static output. Test clocks, DOM and audio replacements cover asynchronous failure and race cases; they do not replace physical listening or device validation.

Prior independent browser acceptance completed natural 90-second rounds and checked practice, manual interruptions, CSV readback, handoff, review accuracy and desktop/narrow-screen DOM bounds. These are development acceptance records, not measurements of attendee performance or learning improvement.

Public deployment acceptance must verify the published files against the generated build and run the real game without authentication. Deployment-specific results are recorded after publication.

## Remaining practical limits

- Physical phone touch, projector/second-monitor use and actual booth sound levels need device testing.
- Auditory quality and device latency are not calibrated or independently certified.
- True browser visibility changes and audio failure races have simulated regression coverage; the development browser did not reproduce every physical background/suspension scenario.
- The score board is local to a browser profile and origin, not a shared online ranking or multi-writer service.
- Initial network delivery is required; offline reload is not guaranteed.
- No clinical, hearing-assessment or educational-outcome claim is made.
