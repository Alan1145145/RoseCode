  // 仅菜单明确切换后启用；普通启动、网关和远端会话沿用原有行为。
  function markCodexDirectProviderSwitch(profileId) {
    window.__codexPlusDirectProviderSwitch = { profileId, threads: new Map(), pending: new Set() };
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
        || result.modelProvider !== codexPlusBackendSettings.activeRelayCodexProvider) return;
    state.threads.set(result.thread.id, true);
    if (state.threads.size > 256) state.threads.delete(state.threads.keys().next().value);
  }

  async function prepareCodexDirectProviderTurn(client, sendRequest, method, params, options) {
    if (client.hostId !== "local") return undefined;
    if ([params?.hostId, params?.host_id].some((host) => typeof host === "string" && host !== "local")) return undefined;
    if (method === "send-cli-request-for-host" && params?.method) {
      return prepareCodexDirectProviderTurn(client,
        (nestedMethod, nestedParams, nestedOptions) => sendRequest(method,
          { ...params, method: nestedMethod, params: nestedParams }, nestedOptions),
        String(params.method), params.params, options);
    }
    if (method !== "turn/start") return undefined;
    const state = window.__codexPlusDirectProviderSwitch || null;
    assertCodexDirectProviderTurnReady(state);
    if (!state || !params?.threadId) return state;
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
    state.pending.add(params.threadId);
    try {
      const recoveryOptions = codexManagedSessionRecoveryOptions(options);
      const target = codexPlusBackendSettings.activeRelayCodexProvider;
      if (!target) throw new Error("当前供应商连接不可用，请刷新后重新选择");
      const read = await sendRequest("thread/read", { threadId: params.threadId, includeTurns: false }, recoveryOptions);
      assertCodexDirectProviderTurnReady(state);
      if (!["idle", "notLoaded"].includes(read?.thread?.status?.type)) {
        throw new Error("请先停止当前回复，再切换此会话的供应商");
      }
      if (read.thread.ephemeral === true) throw new Error("此临时会话不能恢复连接，请新建会话使用所选供应商");
      const turns = await sendRequest("thread/turns/list",
        { threadId: params.threadId, limit: 1, itemsView: "notLoaded" }, recoveryOptions);
      assertCodexDirectProviderTurnReady(state);
      if (!turns?.data?.length) throw new Error("此空白会话仍保留旧连接，请新建会话使用所选供应商");
      const current = await sendRequest("thread/resume", { threadId: params.threadId, excludeTurns: true }, recoveryOptions);
      assertCodexDirectProviderTurnReady(state);
      if (current?.thread?.status?.type !== "idle") throw new Error("请先停止当前回复，再切换此会话的供应商");
      // app-server 新建/恢复会话会重读当前配置，避免给 renderer 增加凭据副本。
      // 保留当前权限、工作目录与用户选择的模型，只替换连接身份。
      const resume = codexThreadReloadParams(params.threadId, current, params);
      resume.modelProvider = target;
      await sendRequest("thread/unsubscribe", { threadId: params.threadId }, recoveryOptions);
      assertCodexDirectProviderTurnReady(state);
      const result = await sendRequest("thread/resume", resume, recoveryOptions);
      assertCodexDirectProviderTurnReady(state);
      if (result?.modelProvider !== target || result?.thread?.status?.type !== "idle") {
        throw new Error("会话尚未采用所选供应商，请重新打开会话后重试");
      }
      state.threads.set(params.threadId, true);
      if (state.threads.size > 256) state.threads.delete(state.threads.keys().next().value);
      return state;
    } finally {
      state.pending.delete(params.threadId);
    }
  }
