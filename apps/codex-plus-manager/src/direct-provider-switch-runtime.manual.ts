import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { test } from "node:test";

// 仅调用本机合成 Responses 上游，不读用户 CODEX_HOME，不发真实收费请求。
test("原生 app-server 切换后拦截旧连接，并在新会话中使用所选通道", {
  skip: !process.env.ROSECODE_TEST_CODEX_BINARY, timeout: 120000,
}, async () => {
  await mkdir("../../target/provider-menu", { recursive: true });
  const home = await mkdtemp(resolve("../../target/provider-menu/native-"));
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.method === "POST" && request.url?.endsWith("/responses")) {
      for await (const _chunk of request) {}
      requests.push(request.url);
      response.writeHead(200, { "content-type": "text/event-stream" });
      const completed = { id: `fixture-${requests.length}`, object: "response", status: "completed",
        output: [{ id: "fixture-message", type: "message", role: "assistant", status: "completed",
          content: [{ type: "output_text", text: "fixture", annotations: [] }] }],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
      response.end(`event: response.created\ndata: ${JSON.stringify({ type: "response.created", response: { ...completed, status: "in_progress", output: [] } })}\n\nevent: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: completed })}\n\n`);
    } else {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "gpt-5.1-codex", object: "model" }] }));
    }
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const root = `http://127.0.0.1:${address.port}`;
  async function config(provider: string, route: string) {
    await writeFile(resolve(home, "config.toml"), `model="gpt-5.1-codex"\nmodel_provider="${provider}"\nopenai_base_url="${root}/${route}/v1"\n[model_providers.custom]\nname="Fixture"\nbase_url="${root}/${route}/v1"\nwire_api="responses"\nexperimental_bearer_token="fixture-key"\nrequires_openai_auth=false\nsupports_websockets=false\n`);
  }
  await config("custom", "api-a");
  await writeFile(resolve(home, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "fixture-key" }));
  const child = spawn(process.env.ROSECODE_TEST_CODEX_BINARY!, ["app-server"], {
    env: { ...process.env, CODEX_HOME: home, OPENAI_API_KEY: "fixture-key" }, stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr.resume();
  let nextId = 0;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  const completed = new Map<string, (value: any) => void>();
  const finished = new Map<string, any>();
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    let value: any;
    try { value = JSON.parse(line); } catch { return; }
    const task = pending.get(value.id);
    if (task) {
      pending.delete(value.id);
      value.error ? task.reject(new Error(JSON.stringify(value.error))) : task.resolve(value.result);
    }
    if (value.method === "turn/completed") {
      finished.set(value.params.turn.id, value.params.turn);
      completed.get(value.params.turn.id)?.(value.params.turn);
    }
  });
  async function rpc(method: string, params: unknown) {
    const id = ++nextId;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timeout`)); }, 30000);
      pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); } });
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  async function turn(threadId: string) {
    const started = await rpc("turn/start", { threadId, input: [{ type: "text", text: "fixture" }] });
    const turnId = started.turn.id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = finished.get(turnId) || await new Promise<any>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("turn completion timeout")), 30000);
        completed.set(turnId, resolve);
      });
      assert.equal(result.status, "completed", JSON.stringify(result.error));
    } finally { clearTimeout(timer); completed.delete(turnId); }
  }
  const direct = await readFile(new URL("../../../assets/inject/renderer-inject/31-direct-provider-switch.js", import.meta.url), "utf8");
  const connection = await readFile(new URL("../../../assets/inject/renderer-inject/30-service-tier.js", import.meta.url), "utf8");
  const reload = connection.match(/^  function codexThreadReloadParams\([^]*?^  \}/m)![0];
  const runtimeWindow: any = {};
  const settings = { relayProfilesEnabled: true, activeRelayId: "a", activeRelayCodexProvider: "custom", relayProfiles: [] };
  let selectedRoute = "api-a";
  const api = new Function("window", "codexPlusBackendSettings", "codexPlusModelPickerGroupsState", "postJson",
    "codexManagedSessionRecoveryOptions", `${direct}\n${reload}\nreturn { mark: markCodexDirectProviderSwitch,
      prepare: prepareCodexDirectProviderTurn, start: prepareCodexDirectProviderStart, note: noteCodexDirectProviderStart };`)(
    runtimeWindow, settings, { providerSelection: { pending: false } }, async () => ({
      status: "ok", profileId: settings.activeRelayId, provider: settings.activeRelayCodexProvider, config: {
        model_provider: settings.activeRelayCodexProvider, openai_base_url: `${root}/${selectedRoute}/v1`,
        ...(settings.activeRelayCodexProvider !== "openai" ? { "model_providers.custom": { name: "Fixture",
          base_url: `${root}/${selectedRoute}/v1`, wire_api: "responses", experimental_bearer_token: "fixture-key",
          requires_openai_auth: false, supports_websockets: false } } : {}),
      },
    }), () => ({}));
  try {
    await rpc("initialize", { clientInfo: { name: "rosecode_fixture", version: "1.0.0" }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const start = await rpc("thread/start", { model: "gpt-5.1-codex", approvalPolicy: "never", sandbox: "read-only", cwd: home });
    let threadId = start.thread.id;
    await turn(threadId);
    assert.equal(requests.at(-1), "/api-a/v1/responses");
    for (const [provider, route] of [["custom", "api-b"], ["openai", "official-fixture"], ["custom", "api-a"]]) {
      await config(provider, route);
      settings.activeRelayId = route;
      settings.activeRelayCodexProvider = provider;
      selectedRoute = route;
      api.mark(route);
      const count = requests.length;
      await assert.rejects(api.prepare({ hostId: "local" }, rpc, "turn/start", { threadId, model: "gpt-5.1-codex" }), /旧连接/);
      assert.equal(requests.length, count, "旧通道不发送消息");
      const params = await api.start("thread/start", {
        model: "gpt-5.1-codex", approvalPolicy: "never", sandbox: "read-only", cwd: home }, "local");
      const resumed = await rpc("thread/start", params);
      assert.equal(resumed.modelProvider, provider);
      threadId = resumed.thread.id;
      api.note("thread/start", params, resumed, "local", runtimeWindow.__codexPlusDirectProviderSwitch);
      await api.prepare({ hostId: "local" }, rpc, "turn/start", { threadId });
      await turn(threadId);
      assert.equal(requests.at(-1), `/${route}/v1/responses`);
    }
    assert.equal(requests.length, 4, "每条消息仅向一个上游发送一次");
  } finally {
    lines.close();
    child.kill();
    await new Promise<void>(done => child.once("close", () => done()));
    server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
  }
});
