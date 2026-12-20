# Source provenance

This is an independent public edition of the entrant's browser sound challenge. It is not a publication of the earlier event application or its private history.

The challenge, practice, shuffled-round generation, shared ranking, audience page, sound check and completed-round review were implemented with Junie CLI during the hackathon preparation period. The final pre-publication gameplay source snapshot is `968e1d60efcf3fc4c41905b23a77a904ce20e7dd` in the entrant's separate development repository. That identifier is a provenance reference, not a claim that this new repository contains that private Git history.

`public/js/audio-engine.js` is the entrant's earlier Web Audio utility, reused without changes. The challenge initializes an empty sample map and uses its synthesized, no-sample path. No third-party song, character image, recording, original event question set, player record, account credential or backend data is included.

For this public edition, Codex changed publication wording, supplied standalone package metadata and a static build that converts root-relative asset URLs to project-relative URLs. The gameplay modules and original synthetic fixtures are otherwise preserved from the completed development snapshot. Public code is distributed under the MIT license in this repository.

The build manifest records content digests for the exact files served to judges. Generated `docs/` content can be rebuilt with `npm run build`; only that folder is used as the Pages publication source.
