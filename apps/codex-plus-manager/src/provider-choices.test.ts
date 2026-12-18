import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../../../assets/inject/renderer-inject/71-model-picker-groups.js", import.meta.url), "utf8");
const body = source.match(/^  function codexPlusModelPickerProviderChoices\([^]*?^  \}/m)![0];

class Node {
  children: Node[] = [];
  dataset: Record<string, string> = {};
  listeners: Record<string, Function> = {};
  attrs: Record<string, string> = {};
  parent: Node | null = null;
  textContent = "";
  disabled = false;
  tag: string;
  className: string;
  constructor(tag: string, className = "") { this.tag = tag; this.className = className; }
  setAttribute(key: string, value: string) { this.attrs[key] = value; }
  addEventListener(type: string, fn: Function) { this.listeners[type] = fn; }
  appendChild(node: Node) { this.children.push(node); node.parent = this; }
  insertBefore(node: Node) { this.children.unshift(node); node.parent = this; }
  remove() { this.parent!.children = this.parent!.children.filter(node => node !== this); }
  querySelectorAll(selector: string): Node[] {
    return this.children.flatMap(node => [
      ...(selector === node.tag || selector === `.${node.className}` ? [node] : []),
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
  let respond: (value: unknown) => void = () => {};
  let refreshes = 0;
  const state = { signature: "old" };
  const render = new Function(
    "codexModelCatalog", "codexPlusModelPickerElement", "codexPlusModelPickerText", "postJson",
    "loadBackendSettings", "loadCodexModelCatalog", "codexPlusModelPickerGroupsState", "codexPlusModelPickerSchedule",
    `${body}\nreturn codexPlusModelPickerProviderChoices;`,
  )(catalog, (tag: string, className: string) => {
    const node = new Node(tag, className);
    node.setAttribute("data-codex-plus-ext", "builtin-model-picker-groups");
    return node;
  }, () => ({ providers: "供应商" }), (path: string, payload: unknown) => {
    calls.push([path, payload]);
    return new Promise(resolve => { respond = resolve; });
  }, async () => { refreshes++; }, async () => { refreshes++; }, state, () => { refreshes++; });
  const list = new Node("div");
  return { render: () => render(list), list, catalog, calls, state,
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

test("各供应商和额度通道模型独立展示，重复扫描保留展开状态，目录更新后重建", () => {
  const h = harness();
  h.render();
  const section = h.list.children[0];
  const previews = section.querySelectorAll(".codex-plus-direct-provider-models");
  assert.deepEqual(previews.map(node => node.textContent), ["shared · api-only", "shared · official-only", "other-only"]);
  assert.equal(section.querySelectorAll("button").length, 2);
  for (const node of section.querySelectorAll("details")) assert.equal(node.attrs["data-codex-plus-ext"], "builtin-model-picker-groups");
  h.render();
  assert.equal(h.list.children[0], section);
  h.catalog.providerChoices[2].models = ["new-model"];
  h.render();
  assert.notEqual(h.list.children[0], section);
  h.catalog.providerChoices = [];
  h.render();
  assert.equal(h.list.children.length, 0);
});

test("切换仅提交供应商身份和通道，阻止重复提交，失败不刷新成功状态", async () => {
  const h = harness();
  h.render();
  const section = h.list.children[0];
  const button = section.querySelectorAll("button")[0];
  const pending = click(button);
  assert.equal(button.disabled, true);
  await click(button);
  assert.deepEqual(h.calls, [["/relay-profile/select", { profileId: "a", channel: "official" }]]);
  h.render();
  assert.equal(h.list.children[0], section);
  h.respond({ status: "failed", message: "切换已回滚" });
  await pending;
  assert.equal(h.refreshes(), 0);
  assert.equal(h.state.signature, "old");
  assert.equal(section.querySelector(".codex-plus-direct-provider-status")!.textContent, "切换已回滚");
  assert.equal(button.disabled, false);
  const retry = click(button);
  h.respond({ status: "ok" });
  await retry;
  assert.equal(h.refreshes(), 3);
  assert.equal(h.state.signature, "");
});
