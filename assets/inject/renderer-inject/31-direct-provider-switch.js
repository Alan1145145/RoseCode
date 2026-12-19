  // 仅菜单明确切换后启用；普通启动、网关和远端会话沿用原有行为。
  function markCodexDirectProviderSwitch(profileId) {
    window.__codexPlusDirectProviderSwitch = { profileId, threads: new Map(), pending: new Set(), newMessages: new Set() };
  }

  function codexDirectProviderTurnRequired() {
    return !!window.__codexPlusDirectProviderSwitch
      || (typeof codexPlusModelPickerGroupsState !== "undefined"
        && codexPlusModelPickerGroupsState.providerSelection?.pending === true);
  }

  function codexDirectProviderTarget() {
    if (codexPlusBackendSettings.activeRelayCodexProvider) return codexPlusBackendSettings.activeRelayCodexProvider;
    const profile = (codexPlusBackendSettings.relayProfiles || [])
      .find((entry) => entry?.id === codexPlusBackendSettings.activeRelayId);
    // 官方配置可省略 model_provider，Codex 原生默认就是 openai。
    return profile?.relayMode === "official" && !profile.officialMixApiKey ? "openai" : "";
  }

  async function codexDirectProviderConnection(state) {
    if (state.connection) return state.connection;
    if (!state.connectionPromise) {
      state.connectionPromise = (async () => {
        const result = await postJson("/relay-profile/connection", { profileId: state.profileId });
        assertCodexDirectProviderTurnReady(state);
        if (result?.status !== "ok" || result.profileId !== state.profileId
            || !result.provider || result.provider !== codexDirectProviderTarget()
            || !result.config || typeof result.config !== "object" || Array.isArray(result.config)) {
          throw new Error("读取当前供应商连接失败，请刷新后重试");
        }
        state.connection = result;
        return result;
      })().finally(() => { state.connectionPromise = null; });
    }
    return state.connectionPromise;
  }

  function codexDirectProviderConfig(config, connection) {
    const next = { ...(config || {}) };
    for (const key of Object.keys(next)) {
      if (["model_provider", "model_providers", "openai_base_url", "chatgpt_base_url"].includes(key)
          || key.startsWith("model_providers.")) delete next[key];
    }
    return { ...next, ...connection.config };
  }

  async function prepareCodexDirectProviderStart(method, params, hostId) {
    if (hostId === "local" && method === "send-cli-request-for-host" && params?.method) {
      if ([params.hostId, params.host_id].some((host) => typeof host === "string" && host !== "local")) return params;
      const host = JSON.stringify([params.hostId, params.host_id, params.method]);
      const inner = params.params;
      const next = await prepareCodexDirectProviderStart(String(params.method), inner, hostId);
      if (host !== JSON.stringify([params.hostId, params.host_id, params.method]) || inner !== params.params) {
        throw new Error("会话主机已变化，请重新打开会话");
      }
      return next === inner ? params : { ...params, params: next };
    }
    if (hostId !== "local" || !["thread/start", "thread/fork"].includes(method)
        || !params || !codexDirectProviderTurnRequired()) return params;
    if ([params.hostId, params.host_id].some((host) => typeof host === "string" && host !== "local")) return params;
    const state = window.__codexPlusDirectProviderSwitch || null;
    assertCodexDirectProviderTurnReady(state);
    if (!state) return params;
    state.newMessages ||= new Set();
    if (codexPlusBackendSettings.activeRelayId !== state.profileId
        && !await loadBackendSettingsState(codexAppServerPreparationTimeoutMs)) {
      throw new Error("供应商设置读取失败，请刷新后重试");
    }
    assertCodexDirectProviderTurnReady(state);
    if (!codexPlusBackendSettings.relayProfilesEnabled || codexPlusBackendSettings.activeRelayId !== state.profileId) {
      throw new Error("供应商配置已变化，请重新选择供应商");
    }
    const target = codexDirectProviderTarget();
    if (!target) throw new Error("当前供应商连接不可用，请刷新后重新选择");
    const profile = (codexPlusBackendSettings.relayProfiles || []).find((entry) => entry?.id === state.profileId);
    if (profile?.relayMode === "aggregate") return params;
    if (method === "thread/fork" && params.experimentalPredictionMode === true) return params;
    const connection = await codexDirectProviderConnection(state);
    assertCodexDirectProviderTurnReady(state);
    const next = { ...params, modelProvider: connection.provider, config: codexDirectProviderConfig(params.config, connection) };
    delete next.model_provider;
    if (typeof params.clientUserMessageId === "string" && params.clientUserMessageId) {
      state.newMessages.add(params.clientUserMessageId);
      if (state.newMessages.size > 256) state.newMessages.delete(state.newMessages.values().next().value);
    }
    return next;
  }

  function assertCodexDirectProviderTurnReady(state) {
    if (state !== (window.__codexPlusDirectProviderSwitch || null)
        || (typeof codexPlusModelPickerGroupsState !== "undefined"
          && codexPlusModelPickerGroupsState.providerSelection?.pending)) {
      throw new Error("供应商正在切换，请切换完成后重新发送");
    }
  }

  function noteCodexDirectProviderStart(method, params, result, hostId, state) {
    if (!state || state !== window.__codexPlusDirectProviderSwitch || hostId !== "local") return;
    if (method === "send-cli-request-for-host" && params?.method) {
      if ([params.hostId, params.host_id].some((host) => typeof host === "string" && host !== "local")) return;
      return noteCodexDirectProviderStart(String(params.method), params.params, result, hostId, state);
    }
    // 已加载 resume 的回包不能证明它重建过连接；只信新建会话。
    if (method !== "thread/start" || !result?.thread?.id
        || codexPlusBackendSettings.activeRelayId !== state.profileId
        || result.modelProvider !== codexDirectProviderTarget()) return;
    state.threads.set(result.thread.id, true);
    if (state.threads.size > 256) state.threads.delete(state.threads.keys().next().value);
  }

  async function prepareCodexDirectProviderTurn(client, sendRequest, method, params, options) {
    if (client.hostId !== "local") return undefined;
    if ([params?.hostId, params?.host_id].some((host) => typeof host === "string" && host !== "local")) return undefined;
    if (method === "send-cli-request-for-host" && params?.method) {
      const before = JSON.stringify([params.hostId, params.host_id, params.method]);
      const inner = params.params;
      const checkEnvelope = () => {
        if (before !== JSON.stringify([params.hostId, params.host_id, params.method]) || inner !== params.params) {
          throw new Error("会话主机已变化，请重新打开会话");
        }
      };
      const result = await prepareCodexDirectProviderTurn(client,
        (nestedMethod, nestedParams, nestedOptions) => {
          checkEnvelope();
          return sendRequest(method, { ...params, method: nestedMethod, params: nestedParams }, nestedOptions);
        },
        String(params.method), params.params, options);
      checkEnvelope();
      return result;
    }
    if (method !== "turn/start") return undefined;
    const state = window.__codexPlusDirectProviderSwitch || null;
    assertCodexDirectProviderTurnReady(state);
    if (!state || !params?.threadId) return state;
    state.newMessages ||= new Set();
    if (codexPlusBackendSettings.activeRelayId !== state.profileId) {
      if (!await loadBackendSettingsState(codexAppServerPreparationTimeoutMs)) {
        throw new Error("供应商设置读取失败，请刷新后重新发送");
      }
    }
    assertCodexDirectProviderTurnReady(state);
    if (!codexPlusBackendSettings.relayProfilesEnabled || codexPlusBackendSettings.activeRelayId !== state.profileId) {
      throw new Error("供应商配置已变化，请重新选择供应商");
    }
    const activeProfile = (codexPlusBackendSettings.relayProfiles || [])
      .find((profile) => profile?.id === codexPlusBackendSettings.activeRelayId);
    // aggregate 有专用的受管连接恢复流程，不能和直连会话恢复叠加。
    if (activeProfile?.relayMode === "aggregate") return state;
    if (state.threads.has(params.threadId)) return state;
    if (state.pending.has(params.threadId) || window.__codexPlusConnectionRecoveryPending?.has(params.threadId)
        || window.__codexPlusContextRefreshPending?.has(params.threadId)) {
      throw new Error("此会话正在检查连接，请稍后重新发送");
    }
    const threadId = params.threadId;
    const requestKey = () => JSON.stringify([params.threadId, params.hostId, params.host_id, params.model,
      params.collaborationMode, params.effort, params.serviceTier]);
    const before = requestKey();
    const check = () => {
      assertCodexDirectProviderTurnReady(state);
      if (before !== requestKey()) throw new Error("会话设置已变化，请重新发送");
    };
    state.pending.add(threadId);
    try {
      const recoveryOptions = codexManagedSessionRecoveryOptions(options);
      const connection = await codexDirectProviderConnection(state);
      check();
      const target = connection.provider;
      if (!target) throw new Error("当前供应商连接不可用，请刷新后重新选择");
      const read = await sendRequest("thread/read", { threadId, includeTurns: false }, recoveryOptions);
      check();
      if (!["idle", "notLoaded"].includes(read?.thread?.status?.type)) {
        throw new Error("请先停止当前回复，再切换此会话的供应商");
      }
      if (read.thread.ephemeral === true) throw new Error("此临时会话不能恢复连接，请新建会话使用所选供应商");
      const turns = await sendRequest("thread/turns/list",
        { threadId, limit: 1, itemsView: "notLoaded" }, recoveryOptions);
      check();
      if (!turns?.data?.length) {
        if (state.newMessages.has(params.clientUserMessageId) && read.thread.modelProvider === target) {
          state.threads.set(threadId, true);
          if (state.threads.size > 256) state.threads.delete(state.threads.keys().next().value);
          return state;
        }
        throw new Error("此空白会话仍保留旧连接，请新建会话使用所选供应商");
      }
      const current = read.thread.status.type === "idle"
        ? await sendRequest("thread/resume", { threadId, excludeTurns: true }, recoveryOptions) : null;
      check();
      if (current && current.thread?.status?.type !== "idle") throw new Error("请先停止当前回复，再切换此会话的供应商");
      // 历史恢复会保留旧连接快照，必须显式传入所选通道当前生效的 provider 表。
      // 仅内部路由提供连接字段；保留当前权限、工作目录与用户选择的模型。
      const resume = codexThreadReloadParams(threadId, current, params);
      resume.modelProvider = target;
      resume.config = codexDirectProviderConfig(resume.config, connection);
      await sendRequest("thread/unsubscribe", { threadId }, recoveryOptions);
      check();
      // 新版 Codex 取消订阅后仍保留连接约 30 分钟；resume 的 provider 字符串
      // 即使相同也不能证明 URL/Key 已更换。只有确实卸载后才允许恢复并发送。
      const unloaded = await sendRequest("thread/read", { threadId, includeTurns: false }, recoveryOptions);
      check();
      if (unloaded?.thread?.status?.type !== "notLoaded") {
        throw new Error("当前 Codex 仍保留此会话的旧连接；请新建会话使用所选通道，消息尚未发送");
      }
      const result = await sendRequest("thread/resume", resume, recoveryOptions);
      check();
      if (result?.modelProvider !== target || result?.thread?.status?.type !== "idle") {
        throw new Error("会话尚未采用所选供应商，请重新打开会话后重试");
      }
      state.threads.set(threadId, true);
      if (state.threads.size > 256) state.threads.delete(state.threads.keys().next().value);
      return state;
    } finally {
      state.pending.delete(threadId);
    }
  }
