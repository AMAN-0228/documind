---
description: Start an MVP implementation step with only the docs it needs
argument-hint: <step number, e.g. 2>
---
Start implementation step $ARGUMENTS of DocuMind.

1. Read `docs/status.md`.
2. Read `docs/plan/step-0$ARGUMENTS-*.md` and only the docs it lists under "Read first". Do not read other docs unless you hit a question they answer.
3. If the step depends on an item in `docs/open-questions.md`, stop and ask me about it, with your recommendation.
4. Give me a short plan: files to create or change, tests to write, anything you think is wrong in the plan. Wait for my OK before writing code.
