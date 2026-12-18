# Step 8: Hardening and MVP acceptance

**Read first:** `../product/scope.md` (acceptance flow), `../conventions/testing.md`, `../conventions/security.md`.

## Scope

- Fill in missing integration tests from the coverage table; CI runs unit and integration tests.
- Walk through the security checklist and fix gaps.
- README: pitch, screenshots/GIF, architecture diagram, setup, "Design decisions and trade-offs" (link to `docs/decisions.md`), known limitations.
- Add 3–5 public sample documents to `samples/` (with their source and license noted).
- Run the acceptance flow end to end on a clean clone and record the result in `docs/status.md`.

## Done when

The acceptance flow passes on a fresh clone following only the README. Then Phase 2 starts (`../product/roadmap.md`).

## As built (18 Dec 2026)

- **Samples:** fictional instead of public documents. They are written for the repo (CC0) and so are safe for Gemini's free tier (D-42). Known-answer questions are in `samples/README.md`.
- **Acceptance:** `apps/backend/src/acceptance.int.test.ts` runs the flow in CI with fake AI providers. A manual run on a fresh clone with real Ollama and Gemini passed (see `status.md`).
- **Security pass:** every item in `conventions/security.md` checked. Added page security headers; CSP stays a known limitation (it needs Next.js nonces).
- **Screenshots** are in `docs/images/` (taken with the sample documents). No GIF.
