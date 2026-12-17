# Security checklist

**Read when:** touching auth, uploads, queries, prompts, logging or config. **Owns:** security requirements. Details for each flow are in that flow's doc.

- [ ] Passwords hashed with argon2id; never logged or returned.
- [ ] Every protected route uses `requireAuth`; every query is scoped by `req.auth.workspaceId` (and `userId` for conversations).
- [ ] Ownership failures return 404.
- [ ] Session cookie httpOnly, SameSite=Lax, Secure in production; only the token hash is stored.
- [ ] Non-GET requests with a foreign `Origin` are rejected (403).
- [ ] Login/register rate-limited.
- [ ] Uploads: size limit, extension + MIME + signature checks; stored outside any public directory under a generated key (never the user's file name).
- [ ] Processing treats files as hostile: extracted text capped, PDF page cap, DOCX entry count and size checked before mammoth unpacks it: declared sizes, then each entry unpacked with a capped output so the real total is ≤ 50 MB (D-40). A crafted DOCX can't make the worker unpack more than that. Accepted MVP risk: pdf.js unpacks compressed PDF streams with no size cap, so a crafted PDF can still use a lot of memory; the real fix is extracting in a child process with a memory limit (post-MVP).
- [ ] Document text treated as untrusted: delimited in prompts, flagged as data in the system prompt; the model has no tools in MVP.
- [ ] Citations validated server-side; the model can't invent sources.
- [ ] Raw SQL only through parameterized tagged templates.
- [ ] Secrets only in `.env` (git-ignored); `.env.example` has no real values.
- [ ] Errors shown to users contain no stack traces, file contents or secrets.
- [ ] Only public or synthetic documents go to third-party AI services; check the Gemini data terms before accepting public uploads on the demo.
- [ ] `helmet` stays enabled; JSON body limit stays small (1 MB); uploads use their own limit.
