import request from "supertest";
import { describe, expect, it } from "vitest";
import { chunk } from "../../testing/chat-fakes.ts";
import { createTestContext, TEST_ORIGIN, type TestContext, type TestContextOptions } from "../../testing/fakes.ts";

interface Account {
  cookie: string;
  workspaceId: string;
}

async function signUp(ctx: TestContext, email: string): Promise<Account> {
  const res = await request(ctx.app).post("/auth/register").send({ email, password: "a-long-password", name: "Test" });
  const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("dm_session="))?.split(";")[0];
  const workspaceId = ctx.repo.workspaces.find((w) => w.createdBy === res.body.user.id)?.id;
  if (!cookie || !workspaceId) throw new Error("sign-up failed");
  return { cookie, workspaceId };
}

async function setup(options: TestContextOptions = {}) {
  const ctx = createTestContext(options);
  const ada = await signUp(ctx, "ada@example.com");
  const bob = await signUp(ctx, "bob@example.com");
  ctx.chat.retrieval.chunks.push({ ...chunk({ content: "Revenue grew 12%." }), workspaceId: ada.workspaceId, embeddingModel: ctx.chat.embeddings.model });
  return { ctx, ada, bob };
}

async function newConversation(ctx: TestContext, account: Account): Promise<string> {
  const res = await request(ctx.app).post("/conversations").set("Cookie", account.cookie).send({});
  expect(res.status).toBe(201);
  return res.body.conversation.id as string;
}

/** Reads the raw SSE body as a list of events. */
function ask(ctx: TestContext, account: Account, conversationId: string, body: unknown) {
  return request(ctx.app)
    .post(`/conversations/${conversationId}/messages`)
    .set("Cookie", account.cookie)
    .send(body as object)
    .buffer(true)
    .parse((res, callback) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (part: string) => (text += part));
      res.on("end", () => callback(null, text));
    });
}

function events(raw: string): { event: string; data: unknown }[] {
  return raw
    .split("\n\n")
    .filter((block) => block.startsWith("event: "))
    .map((block) => {
      const [eventLine, dataLine] = block.split("\n");
      return { event: eventLine!.slice(7), data: JSON.parse(dataLine!.slice(6)) };
    });
}

describe("authentication", () => {
  it("requires a session for every conversations route", async () => {
    const { ctx } = await setup();
    const id = "00000000-0000-4000-8000-000000000000";
    expect((await request(ctx.app).get("/conversations")).status).toBe(401);
    expect((await request(ctx.app).post("/conversations").send({})).status).toBe(401);
    expect((await request(ctx.app).get(`/conversations/${id}`)).status).toBe(401);
    expect((await request(ctx.app).delete(`/conversations/${id}`)).status).toBe(401);
    expect((await request(ctx.app).post(`/conversations/${id}/messages`).send({ content: "q" })).status).toBe(401);
  });

  it("rejects a question from a foreign Origin", async () => {
    const { ctx, ada } = await setup();
    const id = await newConversation(ctx, ada);
    const res = await ask(ctx, ada, id, { content: "q" }).set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(ctx.chat.repo.messages).toEqual([]);
  });
});

describe("conversations CRUD", () => {
  it("creates, lists newest activity first, reads and deletes", async () => {
    const { ctx, ada } = await setup();
    const titled = await request(ctx.app).post("/conversations").set("Cookie", ada.cookie).set("Origin", TEST_ORIGIN).send({ title: "  Budget  " });
    expect(titled.status).toBe(201);
    expect(titled.body.conversation).toMatchObject({ title: "Budget" });
    const untitled = await newConversation(ctx, ada);
    await ask(ctx, ada, titled.body.conversation.id, { content: "q" });

    const list = await request(ctx.app).get("/conversations").set("Cookie", ada.cookie);
    expect(list.body.conversations.map((c: { id: string }) => c.id)).toEqual([titled.body.conversation.id, untitled]);

    const read = await request(ctx.app).get(`/conversations/${titled.body.conversation.id}`).set("Cookie", ada.cookie);
    expect(read.status).toBe(200);
    expect(read.body.messages.map((m: { role: string }) => m.role)).toEqual(["USER", "ASSISTANT"]);

    expect((await request(ctx.app).delete(`/conversations/${untitled}`).set("Cookie", ada.cookie)).status).toBe(204);
    expect((await request(ctx.app).get(`/conversations/${untitled}`).set("Cookie", ada.cookie)).status).toBe(404);
  });

  it("rejects unknown fields and titles over 80 characters, and keeps a title it accepts as sent", async () => {
    const { ctx, ada } = await setup();
    expect((await request(ctx.app).post("/conversations").set("Cookie", ada.cookie).send({ title: "x".repeat(81) })).status).toBe(400);
    const ok = await request(ctx.app).post("/conversations").set("Cookie", ada.cookie).send({ title: "y".repeat(80) });
    expect(ok.body.conversation.title).toBe("y".repeat(80));
    expect((await request(ctx.app).post("/conversations").set("Cookie", ada.cookie).send({ workspaceId: ada.workspaceId })).status).toBe(400);
  });

  it("hides other users' conversations behind 404", async () => {
    const { ctx, ada, bob } = await setup();
    const id = await newConversation(ctx, ada);
    expect((await request(ctx.app).get(`/conversations/${id}`).set("Cookie", bob.cookie)).status).toBe(404);
    expect((await request(ctx.app).delete(`/conversations/${id}`).set("Cookie", bob.cookie)).status).toBe(404);
    expect((await ask(ctx, bob, id, { content: "q" })).status).toBe(404);
    expect((await request(ctx.app).get("/conversations").set("Cookie", bob.cookie)).body.conversations).toEqual([]);
    expect((await request(ctx.app).get("/conversations/not-a-uuid").set("Cookie", ada.cookie)).status).toBe(404);
    expect(ctx.chat.repo.messages).toEqual([]);
  });
});

describe("POST /conversations/:id/messages", () => {
  it("streams the answer as server-sent events", async () => {
    const { ctx, ada } = await setup();
    const id = await newConversation(ctx, ada);
    const res = await ask(ctx, ada, id, { content: "  How did revenue change?  " });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
    expect(res.headers["cache-control"]).toMatch(/no-cache/);
    expect(res.headers["x-accel-buffering"]).toBe("no");

    const stream = events(res.body as string);
    expect(stream.map((e) => e.event)).toEqual(["message", "token", "token", "citations", "done"]);
    expect(stream[1]!.data).toEqual({ text: "Revenue grew 12% " });
    expect((stream[3]!.data as { label: string }[]).map((c) => c.label)).toEqual(["S1"]);
    expect(ctx.chat.repo.messages[0]!.content).toBe("How did revenue change?");
  });

  it("sends a provider failure as an error event", async () => {
    const { ctx, ada } = await setup();
    const { LlmError } = await import("./llm-provider.ts");
    ctx.chat.llm.failAfter = { count: 0, error: new LlmError("429", "LLM_BUSY") };
    const id = await newConversation(ctx, ada);
    const stream = events((await ask(ctx, ada, id, { content: "q" })).body as string);
    expect(stream.map((e) => e.event)).toEqual(["message", "error"]);
    expect(stream[1]!.data).toMatchObject({ code: "LLM_BUSY" });
  });

  it("validates the question before streaming", async () => {
    const { ctx, ada } = await setup();
    const id = await newConversation(ctx, ada);
    for (const body of [{}, { content: "   " }, { content: "x".repeat(2_001) }, { content: 5 }, { content: "q", extra: 1 }]) {
      const res = await ask(ctx, ada, id, body);
      expect(res.status).toBe(400);
      expect(res.headers["content-type"]).toMatch(/json/);
    }
    expect(ctx.chat.repo.messages).toEqual([]);
  });

  it("doesn't count malformed questions or unknown conversations against the limit", async () => {
    const { ctx, ada } = await setup({ questionsPerMinute: 1 });
    const id = await newConversation(ctx, ada);
    expect((await ask(ctx, ada, id, { content: "" })).status).toBe(400);
    expect((await ask(ctx, ada, "not-a-uuid", { content: "q" })).status).toBe(404);
    expect((await ask(ctx, ada, "00000000-0000-4000-8000-000000000000", { content: "q" })).status).toBe(404);
    expect((await ask(ctx, ada, id, { content: "q" })).status).toBe(200);
    expect((await ask(ctx, ada, id, { content: "q" })).status).toBe(429);
  });

  it("still answers when the rate limiter (Redis) is down", async () => {
    const { ctx, ada } = await setup();
    ctx.limiter.hit = async () => {
      throw new Error("Connection is closed.");
    };
    const id = await newConversation(ctx, ada);
    const res = await ask(ctx, ada, id, { content: "q" });
    expect(res.status).toBe(200);
    expect(events(res.body as string).at(-1)!.event).toBe("done");
  });

  it("limits questions per user per minute", async () => {
    const { ctx, ada, bob } = await setup({ questionsPerMinute: 2 });
    const id = await newConversation(ctx, ada);
    expect((await ask(ctx, ada, id, { content: "1" })).status).toBe(200);
    expect((await ask(ctx, ada, id, { content: "2" })).status).toBe(200);
    const limited = await ask(ctx, ada, id, { content: "3" });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    // Another user has their own allowance.
    const bobId = await newConversation(ctx, bob);
    expect((await ask(ctx, bob, bobId, { content: "1" })).status).toBe(200);
  });
});

describe("client disconnect", () => {
  it("stops generation and saves the partial answer as FAILED when the client goes away", async () => {
    const { ctx, ada } = await setup();
    ctx.chat.llm.waitForAbort = true;
    const id = await newConversation(ctx, ada);
    const server = ctx.app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const controller = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/conversations/${id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ada.cookie, Origin: TEST_ORIGIN },
        body: JSON.stringify({ content: "q" }),
        signal: controller.signal,
      });
      const reader = res.body!.getReader();
      let text = "";
      while (!text.includes("[S1]")) text += new TextDecoder().decode((await reader.read()).value);
      controller.abort();

      const deadline = Date.now() + 2_000;
      while (ctx.chat.repo.messages.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
      expect(ctx.chat.repo.messages[1]).toMatchObject({ role: "ASSISTANT", status: "FAILED", content: "Revenue grew 12% [S1]." });
      expect(ctx.chat.llm.requests[0]!.signal.aborted).toBe(true);
    } finally {
      server.close();
    }
  });
});
