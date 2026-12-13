# db/seed

Seeds (JSON only) live here. The stage-1 mock API and the stage-2 server seed (`--with-samples`) import the same files (H-38).

- `scenarios/{gabriel,noah,jiwoo,hajun,seoyeon}.json` — the five sample scenarios, `ScenarioInput` shape (both language editions). Gabriel, Noah, Jiwoo and Hajun are the mockup `SEED` + `EN`; Seoyeon is the mockup wizard `EXAMPLE` + `EN.seoyeon` and is the source of "Fill with example". Hajun has no classification criteria (analysis skipped). Each edition carries its two brief pictures (`problem_drawing`, `solution_drawing`, reviewed by the owner, #214); after changing a `problem` or `student_solution`, replace the pictures made from it.
- `classification.json` — the default classification set, `{ko, en}`, each `{leverage, object}`.
- `emoji-presets.json` — student 5 and mentor 1, human faces only, each `{emoji, ko, en}` (D-22, #131). Scenarios already in a database keep the emojis they were saved with.

The mock starts with one admin plus these five samples published; no teachers, groups or sessions. `providers.json` is not a seed: it lives in `shared/` (ticket 18).

When `0001_init.sql` moves from `prototype/db-migration` in stage 2:

- drop `sessions.summary` (ticket 14 — the analysis sentence lives only in `SessionReport.summary`);
- drop `audit_log.updated_at` and its trigger (ticket 20 — audit rows are append-only).
