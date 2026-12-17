# Open questions

**Read when:** a step needs a choice that isn't made yet. **Owns:** unresolved choices only. Remove an item once decided (and record it in `decisions.md`). Never invent an answer: propose and ask.

| # | Question | Needed by | Current proposal |
|---|---|---|---|
| Q1 | Exact Gemini generation model; current free-tier limits; data terms | Step 5 | Check the current Gemini model list and terms at that step |
| Q2 | Chunking parameters | Step 4 | ~500 tokens, ~75 overlap, split on paragraphs, don't merge across PDF pages unless a paragraph continues; tune in Phase 2 |
| Q3 | Upload limits | Step 3 | 20 MB per file, 50 documents per user (already in `.env.example`) |
| Q4 | Hosted demo target (web, API, worker, Postgres, Redis) | Phase 2 step 5 | Decide later; confirm it doesn't change earlier choices |
| Q5 | Purge delay after soft delete | Step 6 | Purge immediately via cleanup job; no recycle bin |
| Q6 | Token counting method for chunk sizes | Step 4 | Approximate (chars / 4) in MVP; exact tokenizer only if the evaluation shows it matters |
