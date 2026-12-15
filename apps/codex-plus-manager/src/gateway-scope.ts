import { blankBinding, type GatewayPayload, type GatewayPoolEntry, type PoolScope } from "./gateway-model.ts";

export function agentScope(id: string): PoolScope {
  return id === "codex" ? "codex" : id === "claude" || id === "claude-desktop" ? "claude" : "other";
}

export function providerScope(entry: GatewayPoolEntry): PoolScope {
  if (entry.poolScope) return entry.poolScope;
  if (entry.source === "native:external" || entry.source?.startsWith("codex:")) return "codex";
  if (entry.source?.startsWith("claude:")) return "claude";
  return "other";
}

// 仅投影当前页面的数据，订阅缓存和命令响应始终保留完整网关快照。
export function scopedGateway(data: GatewayPayload | null, scope: PoolScope): GatewayPayload | null {
  if (!data) return null;
  const agents = data.agents.filter(({ agent }) => agentScope(agent) === scope);
  const pool = data.pool.filter((entry) => {
    if (providerScope(entry) === scope) return true;
    // 旧共享池里已接入的绑定仍可管理原有供应商。
    return !entry.poolScope && providerScope(entry) === "other" && scope !== "other" && agents.some(({ agent, enabled }) =>
      enabled && !data.gateway.bindings[agent]?.poolExclude?.includes(entry.id));
  });
  const ids = new Set(pool.map((entry) => entry.id));
  const hidden = new Set(data.pool.filter((item) => !ids.has(item.id)).map((item) => item.id));
  const bindings = { ...data.gateway.bindings };
  for (const { agent } of agents) {
    const previous = bindings[agent] ?? blankBinding();
    bindings[agent] = { ...previous, poolExclude: [...new Set([...(previous.poolExclude ?? []), ...hidden])] };
  }
  const visibleMembers = <T extends GatewayPayload["groups"][number]>(groups: T[]) =>
    groups.map((group) => ({ ...group, members: group.members.filter(({ model }) =>
      !model.includes("/") || !hidden.has(model.split("/")[0])) })).filter((group) => group.members.length);
  return {
    ...data, poolScope: scope, agents, pool,
    gateway: { ...data.gateway, bindings },
    groups: visibleMembers(data.groups),
    autoGroups: visibleMembers(data.autoGroups ?? []),
    imageOptions: data.imageOptions?.filter((item) => ids.has(item.providerId)),
    imageAuto: data.imageAuto && ids.has(data.imageAuto.providerId) ? data.imageAuto : null,
    codexProviders: scope === "codex" ? data.codexProviders : [],
    codexAggregates: scope === "codex" ? data.codexAggregates : [],
    codexOfficial: scope === "codex" ? data.codexOfficial : [],
    claudeProviders: scope === "claude" ? data.claudeProviders : [],
    grokProfiles: scope === "other" ? data.grokProfiles : [],
    opencodeKeys: scope === "other" ? data.opencodeKeys : [],
  };
}
