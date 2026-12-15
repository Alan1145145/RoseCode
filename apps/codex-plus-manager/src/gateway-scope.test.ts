import assert from "node:assert/strict";
import test from "node:test";
import { scopedGateway } from "./gateway-scope.ts";
import { defaultProviderAgents, importCandidates, type GatewayPayload } from "./gateway-model.ts";

const snapshot = {
  agents: ["codex", "claude", "claude-desktop", "grok", "opencode"].map(agent => ({ agent, enabled: false })),
  pool: [
    { id: "a", source: "codex:1" }, { id: "b", source: "claude:2" },
    { id: "c", poolScope: "codex" }, { id: "d", poolScope: "other" },
    { id: "e", poolScope: "claude" }, { id: "legacy", source: "custom" },
  ],
  gateway: { bindings: {} },
  groups: [{ members: [{ model: "c/m" }] }],
  codexProviders: [{ id: "1" }], claudeProviders: [{ id: "2" }], grokProfiles: [{ id: "3" }],
} as unknown as GatewayPayload;

test("外层只显示其他 Agent、供应商和导入来源", () => {
  const other = scopedGateway(snapshot, "other")!;
  assert.deepEqual(other.agents.map(a => a.agent), ["grok", "opencode"]);
  assert.deepEqual(other.pool.map(p => p.id), ["d", "legacy"]);
  assert.deepEqual(importCandidates(other).map(c => c.source), ["grok"]);
  assert.equal(other.groups.length, 0);
  assert.equal(snapshot.pool.length, 6);
});

test("专属池按来源兼容旧导入，Claude Code 与 Desktop 共用", () => {
  const codex = scopedGateway(snapshot, "codex")!;
  const claude = scopedGateway(snapshot, "claude")!;
  assert.deepEqual(codex.pool.map(p => p.id), ["a", "c"]);
  assert.deepEqual(claude.pool.map(p => p.id), ["b", "e"]);
  assert.deepEqual(defaultProviderAgents(codex), ["codex"]);
  assert.deepEqual(defaultProviderAgents(claude), ["claude", "claude-desktop"]);
  assert.deepEqual(claude.agents.map(a => a.agent), ["claude", "claude-desktop"]);
  assert.equal(codex.groups.length, 1);
  assert.deepEqual(codex.gateway.bindings.codex?.poolExclude, ["b", "d", "e", "legacy"]);
  assert.deepEqual(snapshot.gateway.bindings, {});
});

test("原有共享连接保留可用的旧供应商，不加入其他专属池", () => {
  const active = { ...snapshot, agents: snapshot.agents.map(a => ({ ...a, enabled: true })) };
  const claude = scopedGateway(active, "claude")!;
  assert.deepEqual(claude.pool.map(p => p.id), ["b", "e", "legacy"]);
});
