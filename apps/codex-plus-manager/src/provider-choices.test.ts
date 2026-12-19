import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../../../assets/inject/renderer-inject/71-model-picker-groups.js", import.meta.url), "utf8");
const body = source.match(/^  function codexPlusModelPickerProviderChoices\([^]*?^  \}/m)![0];
const helpers = ["codexPlusModelPickerSelection", "codexPlusModelPickerSelectProvider", "codexPlusModelPickerOfficialModels"]
  .map(name => source.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  \\}`, "m"))![0]).join("\n");

class Node {
  children: Node[] = [];
  dataset: Record<string, string> = {};
  listeners: Record<string, Function> = {};
  attrs: Record<string, string> = {};
  parent: Node | null = null;
  textContent = "";
  disabled = false;
  open = false;
  isConnected = true;
  tag: string;
  className: string;
  constructor(tag: string, className = "") { this.tag = tag; this.className = className; }
  setAttribute(key: string, value: string) { this.attrs[key] = value; }
  addEventListener(type: string, fn: Function) { this.listeners[type] = fn; }
  appendChild(node: Node) { this.children.push(node); node.parent = this; }
  insertBefore(node: Node, anchor?: Node) {
    const index = anchor ? this.children.indexOf(anchor) : 0;
    this.children.splice(Math.max(0, index), 0, node); node.parent = this;
  }
  remove() { this.parent!.children = this.parent!.children.filter(node => node !== this); }
  querySelectorAll(selector: string): Node[] {
    return this.children.flatMap(node => [
      ...(selector === node.tag || selector === `.${node.className}` || (selector === "details[open]" && node.tag === "details" && node.open) ? [node] : []),
      ...node.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] || null; }
}

function harness() {
  const catalog = { providerChoices: [
    { id: "a-api", profileId: "a", channel: "api", name: "A · API 额度", models: ["shared", "api-only"], active: true },
    { id: "a-official", profileId: "a", channel: "official", name: "A · 官方额度", models: ["shared", "official-only"] },
    { id: "b-api", profileId: "b", channel: "api", name: "B", models: ["other-only"] },
  ] };
  const calls: unknown[] = [];
  const selections: unknown[] = [];
  const props = { models: [], hostId: "local", conversationId: "thread-a", onSelectModel: (model: string) => { selections.push(model); } };
  let respond: (value: unknown) => void = () => {};
  let refreshes = 0;
  let settingsLoaded = true;
  const state = { signature: "old" };
  const render = new Function(
    "codexModelCatalog", "codexPlusModelPickerElement", "codexPlusModelPickerText", "postJson",
    "loadBackendSettings", "loadCodexModelCatalog", "codexPlusModelPickerGroupsState", "codexPlusModelPickerSchedule",
    "codexPlusModelPickerHeading",
    `${helpers}\n${body}\nreturn codexPlusModelPickerProviderChoices;`,
  )(catalog, (tag: string, className: string) => {
    const node = new Node(tag, className);
    node.setAttribute("data-codex-plus-ext", "builtin-model-picker-groups");
    return node;
  }, () => ({ providers: "供应商" }), (path: string, payload: unknown) => {
    calls.push([path, payload]);
    return new Promise(resolve => { respond = resolve; });
  }, async () => { refreshes++; return settingsLoaded; }, async () => { refreshes++; return { status: "ok" }; }, state, () => { refreshes++; }, () => null);
  const list = new Node("div");
  const row = new Node("native-radio");
  (row as any).__reactFiber$test = { memoizedProps: props };
  const query = list.querySelectorAll.bind(list);
  list.querySelectorAll = (selector: string) => selector === '[role="menuitemradio"]' ? [row] : query(selector);
  return { render: () => render(list), list, catalog, calls, state, props, selections,
    failSettingsRefresh: () => { settingsLoaded = false; },
    respond: (value: unknown) => respond(value), refreshes: () => refreshes };
}
const click = (node: Node) => node.listeners.click({ preventDefault() {}, stopPropagation() {} });

test("官方与混合 API 的额度策略随通道切换恢复，兼容旧 mixedApi 配置", () => {
  const usage = readFileSync(new URL("../../../assets/inject/renderer-inject/95-conversation-view.js", import.meta.url), "utf8");
  const policy = usage.match(/^  function officialUsagePolicy\([^]*?^  \}/m)![0];
  let profile: Record<string, unknown> = { relayMode: "official", officialMixApiKey: true };
  const evaluate = new Function("codexPlusBackendSettingsLoaded", "officialUsageRuntime",
    "codexRemoteSessionActiveProfile", "officialUsageAggregateMixed", `${policy}\nreturn officialUsagePolicy;`,
  )(true, {}, () => profile, () => false);
  assert.deepEqual(evaluate(), { official: true, hideAlerts: true, unlockSend: true });
  profile = { relayMode: "official", officialMixApiKey: false };
  assert.deepEqual(evaluate(), { official: true, hideAlerts: false, unlockSend: false });
  profile = { relayMode: "mixedApi" };
  assert.deepEqual(evaluate(), { official: true, hideAlerts: true, unlockSend: true });
});

test("供应商连接快照保持内部路由，不开放给第三方拓展", () => {
  const api = readFileSync(new URL("../../../assets/inject/renderer-inject/91-extension-api.js", import.meta.url), "utf8");
  const routes = api.match(/const codexPlusExtensionRoutes = new Set\(\[([^]*?)\]\)/)![1];
  assert.equal(routes.includes('"/relay-profile/connection"'), false);
  assert.equal(routes.includes('"/relay-profile/select"'), false);
});

test("各供应商和额度通道模型独立展示，重复扫描保留展开状态，目录更新后重建", () => {
  const h = harness();
  h.render();
  const section = h.list.children[0];
  const previews = section.querySelectorAll(".codex-plus-direct-provider-models");
  assert.deepEqual(previews.map(node => node.textContent), ["shared · api-only", "shared · official-only", "other-only"]);
  assert.equal(section.querySelectorAll("button").length, 3);
  for (const button of section.querySelectorAll("button")) {
    assert.equal(button.parent?.tag, "div", "切换按钮不能藏在折叠模型预览里");
    assert.equal(button.className, "codex-plus-direct-provider-select");
  }
  for (const node of section.querySelectorAll("details")) assert.equal(node.attrs["data-codex-plus-ext"], "builtin-model-picker-groups");
  section.querySelectorAll("details")[1].open = true;
  section.querySelectorAll("details")[1].listeners.toggle();
  h.render();
  assert.equal(h.list.children[0], section);
  h.catalog.providerChoices[2].models = ["new-model"];
  h.render();
  assert.notEqual(h.list.children[0], section);
  assert.equal(h.list.querySelectorAll("details")[1].open, true);
  h.catalog.providerChoices = [];
  h.render();
  assert.equal(h.list.children.length, 0);
});

test("官方通道模型可直接选择，同名 API 模型不串通道，pending 禁止重复提交", async () => {
  const h = harness();
  h.render();
  const official = h.list.querySelector(".codex-plus-official-model-choices")!;
  const buttons = official.querySelectorAll("button");
  assert.deepEqual(buttons.map(node => node.textContent), ["shared", "official-only"]);
  const pending = click(buttons[0]);
  await click(buttons[1]);
  assert.deepEqual(h.calls, [["/relay-profile/select", { profileId: "a", channel: "official", model: "shared" }]]);
  assert.equal(h.list.querySelectorAll("button").every(node => node.disabled), true);
  h.respond({ status: "ok", activeRelayId: "a-official" });
  await pending;
  assert.deepEqual(h.selections, ["shared"]);
  assert.equal(h.list.querySelectorAll("button").every(node => !node.disabled), true);
});

test("官方模型切换失败和等待期间会话改变都不改写原生模型", async () => {
  for (const changed of [false, true]) {
    const h = harness();
    h.render();
    const button = h.list.querySelector(".codex-plus-official-model-choices")!.querySelectorAll("button")[1];
    const pending = click(button);
    if (changed) h.props.conversationId = "thread-b";
    h.respond(changed ? { status: "ok", activeRelayId: "a-official" } : { status: "failed", message: "fixture failure" });
    await pending;
    assert.deepEqual(h.selections, []);
    assert.match(h.list.querySelector(".codex-plus-direct-provider-status")!.textContent, changed ? /会话或菜单已变化/ : /fixture failure/);
  }
});

test("切换仅提交供应商身份和通道，阻止重复提交，失败不刷新成功状态", async () => {
  const h = harness();
  h.render();
  const section = h.list.children[0];
  const button = section.querySelectorAll("button")[1];
  const pending = click(button);
  assert.equal(h.list.querySelectorAll("button").every(node => node.disabled), true);
  await click(button);
  assert.deepEqual(h.calls, [["/relay-profile/select", { profileId: "a", channel: "official" }]]);
  h.render();
  assert.equal(h.list.children[0].attrs["aria-busy"], "true");
  // 模拟目录刷新、菜单 DOM 重建后，单飞状态仍在。
  h.list.children[0].remove();
  h.render();
  await click(h.list.querySelectorAll("button")[2]);
  assert.equal(h.calls.length, 1);
  h.respond({ status: "failed", message: "切换已回滚" });
  await pending;
  assert.equal(h.refreshes(), 1); // 失败后也要重扫菜单，恢复按钮。
  assert.equal(h.state.signature, "old");
  assert.equal(h.list.querySelector(".codex-plus-direct-provider-status")!.textContent, "切换已回滚");
  assert.equal(h.list.querySelectorAll("button").every(node => !node.disabled), true);
  const retry = click(h.list.querySelectorAll("button")[1]);
  h.respond({ status: "ok", activeRelayId: "a-official" });
  await retry;
  assert.equal(h.refreshes(), 4);
  assert.equal(h.state.signature, "");
});

test("后端已切换但设置读取失败时不误报已刷新成功，按钮仍可重试", async () => {
  const h = harness();
  h.render();
  h.failSettingsRefresh();
  const pending = click(h.list.querySelectorAll("button")[1]);
  h.respond({ status: "ok", activeRelayId: "a-official" });
  await pending;
  assert.match(h.list.querySelector(".codex-plus-direct-provider-status")!.textContent, /配置已切换.*设置刷新失败/);
  assert.equal(h.list.children[0].attrs["aria-busy"], "false");
});
