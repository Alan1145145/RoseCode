import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const runtimeSource = readFileSync(
  new URL("../../../assets/inject/renderer-inject/91-extension-runtime.js", import.meta.url), "utf8");
const source = runtimeSource.slice(runtimeSource.indexOf("  function installCodexThreadContextObserver()"),
  runtimeSource.indexOf("  /** 把 append"));

function appServerFixture() {
  const body = runtimeSource.slice(runtimeSource.indexOf("  let codexPlusManagerAtom"),
    runtimeSource.indexOf("  function installCodexThreadContextObserver()"));
  const client = { sendRequest() {} };
  const atom = {};
  const manager = { forHost: (hostId: string) => {
    assert.equal(hostId, "local");
    return client;
  } };
  function scope() {
    return { node: {}, get: (value: unknown) => value === atom ? manager : null };
  }
  const state = { anchors: [] as object[], current: true, afterWait: () => {} };
  const window = { __codexRoot: { _internalRoot: { current: null as object | null } } };
  const waits: number[] = [];
  const api = new Function("document", "window", "codexPlusInjectionStillCurrent", "setTimeout",
    "codexAppAssetCandidateUrls", "loadOptionalCodexAppModule", "sendCodexPlusDiagnostic",
    `${body}\nreturn { find: codexPlusFindAppScope, connect: codexPlusAppServerClient };`)(
    { querySelectorAll: () => state.anchors }, window, () => state.current,
    (done: () => void, delay: number) => { waits.push(delay); state.afterWait(); done(); },
    () => [], async () => ({ atom }), () => {},
  );
  return { ...api, client, scope, state, waits, root: window.__codexRoot._internalRoot };
}

describe("app-server scope discovery", () => {
  it("finds useMemo scopes on deep React ancestors and still accepts legacy refs", () => {
    const env = appServerFixture();
    const scope = env.scope();
    for (const memoizedState of [[scope, []], { current: scope }]) {
      let fiber: object = { memoizedState: { memoizedState } };
      for (let i = 0; i < 60; i++) fiber = { return: fiber };
      env.state.anchors = [{ __reactFiber$fixture: fiber }];
      assert.equal(env.find(), scope);
    }
  });

  it("finds a scope in a sibling subtree when the composer has no scope", async () => {
    const env = appServerFixture();
    const scope = env.scope();
    const composer = { sibling: { memoizedState: { memoizedState: [scope, []] } } };
    env.root.current = { child: composer };
    env.state.anchors = [{ __reactFiber$fixture: composer }];
    assert.equal(await env.connect(), env.client);
  });

  it("reuses a valid scope during a rebuild and retries when the cache goes stale", async () => {
    const env = appServerFixture();
    const previous = env.scope();
    const anchor = (scope: object) => ({ __reactFiber$fixture: { memoizedState: { memoizedState: [scope, []] } } });
    env.state.anchors = [anchor(previous)];
    assert.equal(await env.connect(), env.client);
    env.state.anchors = [];
    assert.equal(await env.connect(), env.client);
    assert.deepEqual(env.waits, []);

    previous.get = () => { throw new Error("stale scope"); };
    env.state.afterWait = () => { env.state.anchors = [anchor(env.scope())]; };
    assert.equal(await env.connect(), env.client);
    assert.deepEqual(env.waits, [250]);
  });

  it("bounds discovery retries and stops after reinjection", async () => {
    const missing = appServerFixture();
    await assert.rejects(missing.connect(), /Codex 界面还没准备好/);
    assert.deepEqual(missing.waits, Array(8).fill(250));

    const replaced = appServerFixture();
    replaced.state.afterWait = () => { replaced.state.current = false; };
    await assert.rejects(replaced.connect(), /Codex 界面还没准备好/);
    assert.deepEqual(replaced.waits, [250]);
  });
});

function runtime() {
  const window = {} as any;
  const calls: any[] = [];
  const diagnostics: any[] = [];
  const state = {
    enabled: true, now: 10000, failure: "", pendingClient: null as Promise<any> | null,
    listener: null as ((notification: any) => void) | null,
    broken: null as (() => void) | null,
    disposals: 0,
  };
  const handle = {
    onRpcBroken(callback: () => void) { state.broken = callback; },
    [Symbol.dispose]() { state.disposals++; },
  };
  const client = {
    subscribe(params: any) {
      calls.push({ method: "subscribe", params });
      state.listener = params.listener;
      return Object.assign(Promise.resolve(handle), { [Symbol.dispose]() { state.disposals++; } });
    },
  };
  const create = () => new Function("window", "codexPerModelContextEnabled", "codexPlusAppServerClient",
    "sendCodexPlusDiagnostic", "Date", `${source}\nreturn installCodexThreadContextObserver;`)(
    window, () => state.enabled, async (hostId: string) => {
      calls.push({ method: "client", hostId });
      if (state.failure) throw new Error(state.failure);
      return state.pendingClient ?? client;
    }, (event: string, detail: any) => diagnostics.push({ event, detail }), { now: () => state.now },
  );
  return { window, calls, diagnostics, state, client, create, install: create() };
}

describe("local runtime context observer", () => {
  it("subscribes once with the real host notification shape across scans and reinjections", async () => {
    const env = runtime();
    const pending = env.install();
    assert.equal(env.install(), pending);
    await pending;
    await env.install();
    await env.create()();
    assert.deepEqual(env.calls.map((call) => call.method), ["client", "subscribe"]);
    const params = env.calls[1].params;
    assert.equal(params.type, "notification");
    assert.deepEqual(params.key, { hostId: "local" });
    assert.deepEqual(params.methods, ["thread/tokenUsage/updated"]);
    assert.equal(env.window.__codexPlusThreadContextObserver.handle !== null, true);
  });

  it("does not request a client or subscribe when context support is disabled", async () => {
    const env = runtime();
    env.state.enabled = false;
    await env.install();
    assert.equal(env.calls.length, 0);
    assert.equal(env.window.__codexPlusThreadContextObserver, undefined);
  });

  it("checks activation again if the selected provider changes during client discovery", async () => {
    const env = runtime();
    let resolve!: (client: any) => void;
    env.state.pendingClient = new Promise((done) => { resolve = done; });
    const pending = env.install();
    env.state.enabled = false;
    resolve(env.client);
    await pending;
    assert.deepEqual(env.calls.map((call) => call.method), ["client"]);
  });

  it("records actual windows without estimating model-specific percentages and bounds storage", async () => {
    const env = runtime();
    await env.install();
    for (let index = 0; index < 300; index++) {
      env.state.listener!({ method: "thread/tokenUsage/updated",
        params: { threadId: `thread-${index}`, tokenUsage: { modelContextWindow: 123456 + index } } });
    }
    const observed = env.window.__codexPlusObservedContextWindows;
    assert.equal(observed.size, 256);
    assert.equal(observed.get("thread-299"), 123755);
    assert.equal(observed.has("thread-0"), false);
    env.state.listener!({ params: { threadId: "bad", tokenUsage: { modelContextWindow: null } } });
    assert.equal(observed.has("bad"), false);
  });

  it("logs discovery failures once per cooldown and retries after the scope is ready", async () => {
    const env = runtime();
    env.state.failure = "scope unavailable";
    await env.install();
    for (let index = 0; index < 30; index++) await env.install();
    assert.equal(env.calls.length, 1);
    assert.equal(env.diagnostics.length, 1);
    assert.equal(env.diagnostics[0].event, "thread_context_observer_failed");
    assert.equal(env.diagnostics[0].detail.errorMessage, "scope unavailable");
    env.state.now += 5000;
    env.state.failure = "";
    await env.install();
    assert.deepEqual(env.calls.map((call) => call.method), ["client", "client", "subscribe"]);
  });

  it("releases a broken connection and discovers a replacement after cooldown", async () => {
    const env = runtime();
    await env.install();
    env.state.broken!();
    assert.equal(env.state.disposals, 2);
    assert.equal(env.window.__codexPlusThreadContextObserver.handle, null);
    assert.equal(env.diagnostics[0].event, "thread_context_observer_disconnected");
    await env.install();
    assert.equal(env.calls.length, 2);
    env.state.now += 5000;
    await env.install();
    assert.equal(env.calls.filter((call) => call.method === "subscribe").length, 2);
  });
});
