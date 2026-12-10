/** 本地网关 · 智能体：每个 Agent 一行，接入后供应商池里的模型都出现在它自己的模型列表里，也可以在这里直接选。 */
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, FolderOpen, List, Loader2, Play, RotateCcw, Search, Shuffle, Square, Star, Waypoints, X } from "lucide-react";
import { t, tf } from "./i18n";
import { appConfirm } from "./app-dialog";
import { modelSlugFromRowName } from "./model-metadata";
import { AgentDisconnectDialog } from "./AgentDisconnectDialog";
import { agentDiagnosticPresentation, canReconnectAgent, diagnosticErrorLabel, diagnosticEvidenceLabel } from "./gateway-agent-safety";
import {
  agentModels,
  agentPoolProviders,
  GROUP_MODEL_PREFIX,
  bindingFromDraft,
  disabledGroup,
  draftFromBinding,
  modelDisplay,
  ownPickerSection,
  parseContextWindow,
  visibleOwnModels,
  pickerSections,
  providerEnabled,
  qualifiedProvider,
  servingProviders,
  validateDraft,
  type BindingDraft,
  type DefaultModelSelection,
  type GatewayAgentId,
  type GatewayAgentView,
  type GatewayPayload,
  type PickerItem,
  type PickerSection,
  maskAccountName,
  relativeTime,
  type ImageOption,
  imageModelLabel,
  isFavoriteModel,
  toggleFavoriteModel,
  type GatewayResult,
  type OwnModels,
} from "./gateway-model";
import { AppSelect } from "./AppSelect";
import { shortProviderName } from "./GatewayModelMatrix";
import { GatewayNavContext, publishGatewayPayload } from "./gateway-store";
import { useEscapeLayer } from "./use-escape-layer";
import { isTriggerVisible, resolvePopoverLayout } from "./popover-layer";
import { singleAgent, visibleAgents } from "./agent-focus-model";
import { useAgentFocus } from "./agent-focus-store";
import { CxBadge, CxCard, CxEmpty, CxSection, CxStatusIcon } from "./cx-layout";
import { GROK_BUILD_AGENT, grokBuildPublicBaseUrl } from "./grok-build-gateway";
import { AGENT_ICONS, AutoTag, Avatar, ModelViewGlyph, Switch, avatarOf, loadFavorites, saveFavorites, type Notify, type Run, AgentIcon } from "./gateway-ui";

/** Codex 行的启动 / 停止：和侧栏 `cx-side-run` 用的同一份 App 状态（`App` 里只建一份，两处共用）。 */
export type CodexRunControls = {
  running: boolean;
  busy: boolean;
  unavailableReason: string | null;
  onStart: () => void;
  onStop: () => void;
};

/**
 * `claude_local_status` / `claude_local_action` 的返回：`CommandResult` 把状态字段 flatten 到顶层，
 * 失败时只有 `{ status, message }`，所以每个字段都可能缺。
 */
type ClaudeLocalRunStatus = {
  status: string;
  message?: string;
  running?: boolean;
  localProcess?: boolean;
  supported?: boolean;
  claudeRunning?: boolean;
  nodeAvailable?: boolean;
  config?: { enabled?: boolean };
};

export function AgentsView({
  payload,
  busy,
  run,
  notify,
  onManage,
  onOpenCodexProviderSettings,
  codexRun,
  loadFailed = false,
  onRetry,
}: {
  payload: GatewayPayload | null;
  busy: string | null;
  run: Run;
  notify: Notify;
  onManage: () => void;
  onOpenCodexProviderSettings?: () => void;
  /** Codex 行的启动 / 停止：不传（比如总览里的接入弹窗）就不显示那个键。 */
  codexRun?: CodexRunControls;
  loadFailed?: boolean;
  onRetry?: () => void;
}) {
  // 没勾选的 Agent 不列；它们已经接入的话照常工作，到设置里「我用的 Agent」重新勾选就能再管理。
  const focus = useAgentFocus();
  const solo = singleAgent(focus);
  const agents = visibleAgents(focus, payload?.agents ?? []).filter((agent) => agent.agent !== "reasonix");
  const [expanded, setExpanded] = useState<string | null>(solo);
  const connected = agents.filter((agent) => agent.enabled);
  const others = agents.filter((agent) => !agent.enabled);
  const [othersOpen, setOthersOpen] = useState<boolean | null>(null);
  const othersShown = othersOpen ?? true;
  const row = (agent: GatewayAgentView) => agent.available === false ? (
    <div className="cx-row gw-agent-row">
      <div className="cx-row-main">
        <span className="cx-row-icon gw-agent-icon-box"><AgentIcon agent={agent.agent} className="gw-agent-icon" /></span>
        <div className="cx-row-copy">
          <strong className="cx-row-title">{agent.name}</strong>
          <span className="cx-row-detail">{t("未检测到")}</span>
        </div>
      </div>
      {agent.agent === "antigravity" ? <AntigravityHansButton busy={busy !== null} run={run} /> : null}
    </div>
  ) : (
    <AgentRow
      agent={agent}
      busy={busy}
      codexRun={codexRun}
      expanded={expanded === agent.agent}
      key={agent.agent}
      notify={notify}
      onManage={onManage}
      onOpenCodexProviderSettings={onOpenCodexProviderSettings}
      onToggleExpand={() => setExpanded(expanded === agent.agent ? null : agent.agent)}
      payload={payload}
      run={run}
    />
  );
  // 参照 Cursor 的 Customize：「已接入」「未接入」两节，每个 Agent 一行；选模型 + 打开开关就算接入，详情在行下展开。
  // 单 Agent 模式只有一行，不分节，直接展开它的设置。
  const list = (items: GatewayAgentView[]) => <div className="rose-access-grid">{items.map((agent) => <CxCard className="gw-agent-card" key={agent.agent}>{row(agent)}</CxCard>)}</div>;
  return (
    <div className="gw-agents cx-page">
      <div className="rose-access-summary"><div><strong>{t("连接与模型")}</strong>{payload ? <span>{tf("已接入 {0} / {1} 个 Agent", [connected.length, agents.length])}</span> : null}</div><button className="gw-soft-button" onClick={onManage} type="button">{t("管理供应商")}</button></div>
      {!payload ? (
        <CxCard>
          <CxEmpty title={t(loadFailed ? "读取失败" : "正在读取…")}>
            {loadFailed && onRetry ? <button className="gw-soft-button" disabled={busy !== null} onClick={onRetry} type="button">{t("重试")}</button> : null}
          </CxEmpty>
        </CxCard>
      ) : null}
      {solo && agents.length ? list(agents) : null}
      {!solo && connected.length ? <CxSection count={connected.length} title={t("已接入")}>{list(connected)}</CxSection> : null}
      {/* 未接入也直接列出，用户可在名称旁决定是否接入；仍可按组收起。 */}
      {!solo && others.length ? (
        <CxSection
          className="gw-agents-others"
          title={(
            <button aria-expanded={othersShown} className="cx-section-toggle" onClick={() => setOthersOpen(!othersShown)} type="button">
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
              {t("未接入")}
              <span className="cx-section-count">{others.length}</span>
            </button>
          )}
        >
          {othersShown ? list(others) : null}
        </CxSection>
      ) : null}
    </div>
  );
}

/** 在别的页面（总览）里直接接入 Agent：弹窗里就是「Agent 接入」的列表，不用跳页。
 * 列表的样式挂在 `.shell` 下，所以弹窗就地渲染（固定定位），不挂到 body。 */
export function AgentConnectDialog({
  payload,
  busy,
  run,
  notify,
  onManage,
  onOpenCodexProviderSettings,
  onClose,
}: {
  payload: GatewayPayload | null;
  busy: string | null;
  run: Run;
  notify: Notify;
  onManage: () => void;
  onOpenCodexProviderSettings?: () => void;
  onClose: () => void;
}) {
  // Esc 栈：里面的下拉、确认框开着时 Esc 先关它们，不会连带关掉这个弹窗。
  useEscapeLayer(true, onClose);
  return (
    <div className="gw-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div aria-label={t("接入 Agent")} className="gw-modal gw-agent-modal" role="dialog">
        <header>
          <strong>{t("接入 Agent")}</strong>
          <button aria-label={t("关闭")} className="gw-icon-button" onClick={onClose} type="button"><X className="h-4 w-4" /></button>
        </header>
        <div className="gw-modal-body gw-agent-modal-body">
          <AgentsView busy={busy} notify={notify} onManage={onManage} onOpenCodexProviderSettings={onOpenCodexProviderSettings} payload={payload} run={run} />
        </div>
      </div>
    </div>
  );
}

function AntigravityHansButton({ busy, run }: { busy: boolean; run: Run }) {
  const title = t("启用中文");
  const enable = async () => {
    const confirmed = await appConfirm(
      t("启用中文时可能会重启 Antigravity。请先保存当前工作。"),
      { title, confirmText: title },
    );
    if (confirmed) await run("launch:antigravity-hans", "launch_antigravity_hans", undefined, title);
  };
  return <button className="gw-soft-button" disabled={busy} onClick={() => void enable()} type="button">{title}</button>;
}

function AgentRow({
  agent,
  payload,
  busy,
  expanded,
  onToggleExpand,
  onManage,
  onOpenCodexProviderSettings,
  run,
  notify,
  codexRun,
}: {
  agent: GatewayAgentView;
  payload: GatewayPayload | null;
  busy: string | null;
  codexRun?: CodexRunControls;
  expanded: boolean;
  onToggleExpand: () => void;
  onManage: () => void;
  onOpenCodexProviderSettings?: () => void;
  run: Run;
  notify: Notify;
}) {
  const binding = payload?.gateway.bindings[agent.agent as GatewayAgentId];
  const [draft, setDraft] = useState<BindingDraft>(() => draftFromBinding(binding));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<PickerItem | "disconnect" | null>(null);
  // 后端保存后（或别处改动后）用最新绑定重置表单。
  const bindingKey = JSON.stringify(binding ?? null);
  useEffect(() => {
    setDraft(draftFromBinding(binding));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindingKey]);
  useEffect(() => {
    if (busy !== null) setPickerOpen(false);
  }, [busy]);

  // 「Agent 接入」页里 Claude Desktop 的绑定 id 是 `claude-desktop`；`claude` 是 Claude Code（命令行），
  // 两行都要能展开档位，但只有前者有本地启动器。
  const isClaude = agent.agent === "claude" || agent.agent === "claude-desktop";
  /** 只有「Claude Desktop」这一行有本地启动器；`claude` 是 Claude Code（命令行），不在这里启动。 */
  const canLaunchClaudeDesktop = agent.agent === "claude-desktop";
  const isCodex = agent.agent === "codex";
  const connected = agent.enabled;
  /**
   * Claude Desktop 有本地启动器：行上给一个启动 / 停止键（Codex 的启动入口在侧栏和总览，这里不重复）。
   * 状态读一次 `claude_local_status`（要查进程和钥匙串，不轮询），动作完成后再读一次。
   */
  const [claudeRun, setClaudeRun] = useState<{ running: boolean; unavailableReason: string | null } | null>(null);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const refreshClaudeRun = async () => {
    try {
      const result = await invoke<ClaudeLocalRunStatus>("claude_local_status");
      if (result.status !== "ok") return;
      // 代理活着、或 Claude 还挂在我们的代理端口上，都算「在跑」：按钮该给停止，点了就能收尾。
      const attached = Boolean(result.running || result.localProcess);
      setClaudeRun({
        running: attached,
        unavailableReason: !result.supported
          ? t("未检测到支持的 Claude Desktop")
          : result.claudeRunning && !attached
            ? t("Claude 正在运行，请先完全退出，再从 RoseCode 启动")
            : result.config?.enabled && !result.nodeAvailable
              ? t("缺少 Node.js，无法启动本地服务")
              : null,
      });
    } catch {
      // 读不到状态（比如非 macOS）：不显示启动键，比显示一个点了必失败的键好。
    }
  };
  useEffect(() => {
    if (canLaunchClaudeDesktop) void refreshClaudeRun();
    // 只在 Claude 那一行探测一次；动作后自己会刷新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClaude]);
  const claudeAction = async (action: "launch" | "stop") => {
    if (claudeBusy) return;
    setClaudeBusy(true);
    try {
      const result = await invoke<ClaudeLocalRunStatus>("claude_local_action", { action });
      if (result.status !== "ok") await notify(t("Claude 本地模式"), result.message ?? t("操作失败"), "failed");
    } catch (error) {
      await notify(t("Claude 本地模式"), String(error), "failed");
    } finally {
      setClaudeBusy(false);
      await refreshClaudeRun();
    }
  };
  const save = async (next: BindingDraft, updateDraft = true, item?: PickerItem) => {
    if (busy !== null) return false;
    const error = validateDraft(next, payload, connected ? binding?.model : undefined, connected && !item ? binding?.defaultModelSelection : null);
    if (error) {
      void notify(t("还不能接入"), t(error), "warning");
      return false;
    }
    if (updateDraft) setDraft(next);
    const saved = await run(`save:${agent.agent}`, "save_gateway_binding", { agent: agent.agent, binding: bindingFromDraft(next, binding, item) }, t("保存网关绑定"), connected);
    if (!saved && updateDraft) setDraft(draft);
    return saved;
  };
  const disconnect = () => setDisconnectTarget("disconnect");
  // 在选择器里选模型：已接入时直接改默认模型，未接入时选完即接入。
  const pick = (item: PickerItem) => {
    setPickerOpen(false);
    void save({ ...draft, model: item.providerModel ?? item.model }, false, item);
  };
  // 已接入时先预览还原差异，确认后才断开并选择直连模型。
  const pickOwn = async (item: PickerItem) => {
    setPickerOpen(false);
    if (connected || agent.requiresDisconnectPreview) {
      setDisconnectTarget(item);
      return;
    }
    await run(`own:${agent.agent}`, "use_gateway_own_model", { agent: agent.agent, model: item.model }, t("切换模型"));
  };
  const toggle = () => {
    if (connected) {
      void disconnect();
      return;
    }
    const error = validateDraft(draft, payload);
    if (error) {
      setPickerOpen(true);
      void notify(t("还不能接入"), t(error), "warning");
      return;
    }
    void save(draft);
  };

  const running = Boolean(payload?.helperRunning);
  const drift = connected ? agent.drift ?? null : null;
  const diagnostic = agentDiagnosticPresentation(agent, running);
  const modelCount = agentModels(payload, draft.poolExclude).length;
  const reconnectAllowed = canReconnectAgent(agent, payload?.relayProfilesEnabled);
  const reconnect = () =>
    run(`save:${agent.agent}`, "save_gateway_binding", { agent: agent.agent, binding: bindingFromDraft(draft, binding) }, t("重新接入"));
  const note = diagnostic.reconnect
    ? drift?.by ? tf("配置被 {0} 改了", [drift.by]) : t("当前文件与接入配置不一致")
    : connected && isClaude
    ? "opus · sonnet · haiku"
    : agent.agent === GROK_BUILD_AGENT && !connected
      ? t("使用 HTTPS 网关接入桌面版")
    : agent.agent === "antigravity" && !connected
      ? t(agent.hint ?? "")
      : "";

  return (
    <div className="gw-agent" data-expanded={expanded}>
      {/* 已接入时整行点击展开详情，模型下拉和开关各管各的。 */}
      <div
        className="gw-agent-row cx-row"
        data-clickable={connected}
        onClick={(event) => {
          if (!connected || !event.currentTarget.contains(event.target as HTMLElement) || (event.target as HTMLElement).closest("button, a, input")) return;
          onToggleExpand();
        }}
      >
        <div className="cx-row-main">
          <span className="cx-row-icon gw-agent-icon-box">
            <CxStatusIcon tone={!connected ? undefined : diagnostic.tone === "error" ? "danger" : "ok"}>
              {/* 包一层：CxStatusIcon 把直接子级的 <i> 当状态点，Claude / Grok 的遮罩图标正是 <i>。 */}
              <span className="gw-agent-glyph"><AgentIcon agent={agent.agent} className="gw-agent-icon" /></span>
            </CxStatusIcon>
          </span>
          <span className="cx-row-copy">
            <span className="cx-row-title">
              <strong>{agent.name}</strong>
              {agent.version ? <CxBadge>{agent.version}</CxBadge> : null}
            </span>
            <span className="cx-row-detail gw-agent-meta" title={drift?.endpoint ? tf("现在连的是 {0}", [drift.endpoint]) : undefined}>
              {/* 「等待请求验证」读起来像出了问题：还没见到请求只是还没用过，写「还没收到请求」。 */}
              <span className="gw-agent-badge" data-tone={diagnostic.tone}>{agentStatusText(agent, diagnostic.badge, diagnostic.tone)}</span>
              {connected && !diagnostic.reconnect ? <span>{tf("{0} 个模型", [modelCount])}</span> : null}
              {note ? <span>{note}</span> : null}
              {diagnostic.reconnect ? (
                reconnectAllowed ? (
                  <button className="gw-link gw-drift-reconnect" disabled={busy !== null} onClick={() => void reconnect()} type="button">
                    {t("重新接入")}
                  </button>
                ) : (
                  <>
                    <span>{t("供应商配置切换已关闭，在供应商配置页打开后才能切换")}</span>
                    {onOpenCodexProviderSettings ? (
                      <button className="gw-link gw-drift-reconnect" onClick={onOpenCodexProviderSettings} type="button">
                        {t("打开供应商页")}
                      </button>
                    ) : null}
                  </>
                )
              ) : null}
            </span>
          </span>
        </div>
        <div className="rose-agent-access-toggle"><span data-connected={connected} aria-hidden="true">{connected ? t("已接入") : t("未接入")}</span><Switch optimistic={false} pending={busy !== null} label={tf("{0} 接入 RoseCode", [agent.name])} on={connected} onToggle={toggle} /></div>
        <div className="cx-row-controls rose-agent-connection-controls">
          <div className="rose-agent-default-model">
          <ModelPicker
            agent={agent}
            connected={connected}
            disabled={busy !== null}
            draft={draft}
            onDisconnect={() => {
              setPickerOpen(false);
              if (connected || agent.requiresDisconnectPreview) void disconnect();
            }}
            onOpenChange={setPickerOpen}
            onPick={pick}
            onPickOwn={(item) => void pickOwn(item)}
            open={pickerOpen}
            payload={payload}
          />
          </div>
          <div className="rose-agent-tools">
          {agent.agent === "antigravity" ? <AntigravityHansButton busy={busy !== null} run={run} /> : null}
          {isCodex && codexRun ? (
            <button
              aria-label={codexRun.running ? t("停止 Codex") : t("启动 Codex")}
              className="gw-icon-button gw-agent-run"
              data-running={codexRun.running}
              data-unavailable={!codexRun.running && Boolean(codexRun.unavailableReason)}
              disabled={codexRun.busy || (!codexRun.running && Boolean(codexRun.unavailableReason))}
              onClick={(event) => {
                event.stopPropagation();
                (codexRun.running ? codexRun.onStop : codexRun.onStart)();
              }}
              title={codexRun.busy ? t("处理中…") : codexRun.running ? t("停止 Codex") : codexRun.unavailableReason ?? t("启动 Codex")}
              type="button"
            >
              {codexRun.busy
                ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                : codexRun.running
                  ? <Square aria-hidden="true" className="h-4 w-4" />
                  : <Play aria-hidden="true" className="h-4 w-4" />}
            </button>
          ) : null}
          {canLaunchClaudeDesktop && claudeRun ? (
            <button
              aria-label={claudeRun.running ? t("停止本地服务") : t("启动 Claude")}
              className="gw-icon-button gw-agent-run"
              data-running={claudeRun.running}
              disabled={claudeBusy || (!claudeRun.running && Boolean(claudeRun.unavailableReason))}
              onClick={(event) => {
                event.stopPropagation();
                void claudeAction(claudeRun.running ? "stop" : "launch");
              }}
              title={claudeBusy ? t("处理中…") : claudeRun.running ? t("停止本地服务") : claudeRun.unavailableReason ?? t("启动 Claude")}
              type="button"
            >
              {claudeBusy
                ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                : claudeRun.running
                  ? <Square aria-hidden="true" className="h-4 w-4" />
                  : <Play aria-hidden="true" className="h-4 w-4" />}
            </button>
          ) : null}
          {binding ? <ResetModelSelections agent={agent} busy={busy !== null} run={run} /> : null}
          <button
            aria-expanded={expanded && connected}
            className="rose-agent-configure"
            data-open={expanded && connected}
            disabled={!connected}
            onClick={onToggleExpand}
            type="button"
          >
            {expanded && connected ? t("收起配置") : t("配置连接")}
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
          </div>
        </div>
      </div>
      {expanded && connected ? (
        <AgentDetail agent={agent} busy={busy} draft={draft} onDisconnect={() => void disconnect()} onManage={onManage} onSave={save} payload={payload} run={run} />
      ) : null}
      {disconnectTarget ? (
        <AgentDisconnectDialog
          agent={agent}
          busy={busy !== null}
          onApply={(previewToken) => disconnectTarget === "disconnect"
            ? run(`disable:${agent.agent}`, "disable_gateway_binding", { agent: agent.agent, previewToken }, t(agent.agent === GROK_BUILD_AGENT ? "断开网关" : "断开并还原"))
            : run(`own:${agent.agent}`, "use_gateway_own_model", { agent: agent.agent, model: disconnectTarget.model, previewToken }, t("断开并直连"))}
          onFullSwitch={(previewToken) => run(`disable:${agent.agent}`, "disable_gateway_binding_full_switch", { agent: agent.agent, previewToken }, t("断开并还原"))}
          onClose={() => setDisconnectTarget(null)}
          ownModel={disconnectTarget === "disconnect" ? null : disconnectTarget}
        />
      ) : null}
    </div>
  );
}

function ResetModelSelections({ agent, busy, run }: { agent: GatewayAgentView; busy: boolean; run: Run }) {
  const reset = async () => {
    const accepted = await appConfirm(
      t("重置后，历史会话可能按当前路由规则选择供应商。有效的当前默认模型供应商身份会保留；失效的当前默认选择会清除。是否继续？"),
      { title: tf("重置 {0} 的历史模型选择", [agent.name]), confirmText: t("重置"), danger: true },
    );
    if (!accepted) return;
    await run(`reset-model-selections:${agent.agent}`, "reset_gateway_model_selections", { agent: agent.agent }, t("重置历史模型选择"));
  };
  return (
    <button aria-label={t("重置历史模型选择")} className="gw-icon-button" disabled={busy} onClick={() => void reset()} title={t("重置历史模型选择")} type="button">
      <RotateCcw aria-hidden="true" className="h-4 w-4" />
    </button>
  );
}

/**
 * 展开的详情（行下展开，不跳页）：接入状态、用哪些供应商、Claude 档位，常用的就这几行；
 * 起名 / 审批 / 生图模型、未知模型名、默认窗口这些默认值大多数人不用改，收进「高级」。底部是改动的文件、查看差异、断开并还原。
 */
function AgentDetail({
  agent,
  payload,
  draft,
  busy,
  run,
  onSave,
  onDisconnect,
  onManage,
}: {
  agent: GatewayAgentView;
  payload: GatewayPayload | null;
  draft: BindingDraft;
  busy: string | null;
  run: Run;
  onSave: (next: BindingDraft) => Promise<boolean>;
  onDisconnect: () => void;
  /** 去供应商池（弹窗里是关掉弹窗再去）。 */
  onManage: () => void;
}) {
  // 「Agent 接入」页里 Claude Desktop 的绑定 id 是 `claude-desktop`；`claude` 是 Claude Code（命令行），
  // 两行都要能展开档位，但只有前者有本地启动器。
  const isClaude = agent.agent === "claude" || agent.agent === "claude-desktop";
  const [selecting, setSelecting] = useState(false);
  const [windowText, setWindowText] = useState(draft.contextWindow);
  const [windowTouched, setWindowTouched] = useState(false);
  const windowErrorId = useId();
  const windowValue = parseContextWindow(windowText);
  const validWindow = windowValue === null || (Number.isFinite(windowValue) && windowValue >= 1000);
  const windowInvalid = windowTouched && !validWindow;
  // 通用 Agent 有的只能在自己界面里填 Key（如 Zed 存在钥匙串里）：给出地址和本 Agent 的网关 token 一键复制。
  const [copied, setCopied] = useState<"url" | "token" | "model" | null>(null);
  const token = payload?.gateway.bindings[agent.agent as GatewayAgentId]?.token ?? "";
  const copy = (kind: "url" | "token" | "model", text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(kind);
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 1500);
    }).catch(() => undefined);
  };
  const selectRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setWindowText(draft.contextWindow);
    setWindowTouched(false);
  }, [draft.contextWindow]);
  const providers = (payload?.pool ?? []).filter(providerEnabled);
  const used = agentPoolProviders(payload, draft.poolExclude);
  const groups = (payload?.groups ?? []).filter((group) => !group.disabled && group.members.length);
  const tiers: Array<[keyof BindingDraft, string]> = [
    ["opus", "Opus"],
    ["sonnet", "Sonnet"],
    ["haiku", t("小模型")],
    ["subagent", t("子代理")],
  ];

  const usedModels = used.reduce((sum, entry) => sum + entry.models.length, 0);
  const usedNames = used.map((entry) => maskAccountName(shortProviderName(entry.name)));
  const providerHint = used.length
    ? [
      tf("{0} 家 · {1} 个模型", [String(used.length), String(usedModels)]),
      groups.length ? tf("{0} 个模型组", [String(groups.length)]) : "",
    ].filter(Boolean).join(" · ")
    : t("没有可用的供应商");

  // 每行一样的排法（参照设置页）：左边名字 + 一行说明，右边一个控件；开关一律用开关，下拉一律同宽。
  return (
    <div className="gw-agent-detail">
      {/* 接入诊断只在出问题时出现（配置被改、读不到、网关没运行、上游报错），并自动展开详情；
          正常时 Agent 名字下面那行状态就够了，不单独占一行。 */}
      {agentDiagnosticPresentation(agent, Boolean(payload?.helperRunning)).tone === "error" ? (
        <AgentDiagnostics agent={agent} helperRunning={Boolean(payload?.helperRunning)} />
      ) : null}
      {agent.agent === GROK_BUILD_AGENT ? (
        <GrokBuildGatewayFields agent={agent} copied={copied} copy={copy} token={token} />
      ) : agent.hint ? (
        <SetLine hint={t(agent.hint)} title={tf("在 {0} 里", [agent.name])}>
          {agent.enabled ? (
            <>
              <button className="gw-text-button" onClick={() => copy("url", `${agent.baseUrl}/v1`)} type="button">
                {copied === "url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {t("复制地址")}
              </button>
              {token ? (
                <button className="gw-text-button" onClick={() => copy("token", token)} type="button">
                  {copied === "token" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {t("复制 token")}
                </button>
              ) : null}
            </>
          ) : null}
        </SetLine>
      ) : null}
      {/* 供应商不再一家一个长标签铺三行：一排头像 + 「几家 · 几个模型」，名字在悬停提示里，点「挑选」改。 */}
      <SetLine hint={providerHint} title={t("用哪些供应商")} tooltip={usedNames.join("、")}>
        {used.length ? (
          <span className="gw-avatar-stack gw-set-line-avatars">
            {used.slice(0, 5).map((entry) => <Avatar baseUrl={entry.baseUrl} key={entry.id} name={entry.name} size="sm" />)}
            {used.length > 5 ? <span className="gw-avatar gw-avatar-more" data-size="sm">+{used.length - 5}</span> : null}
          </span>
        ) : null}
        <button aria-expanded={selecting} className="gw-secondary-button gw-set-line-button" disabled={busy !== null} onClick={() => setSelecting(!selecting)} ref={selectRef} type="button">
          {t("挑选")}
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        <Floating anchorRef={selectRef} minHeight={180} onClose={() => setSelecting(false)} open={selecting} width={300}>
          <div className="gw-select-list" data-gw-popover-scroll>
            <div className="gw-popover-heading">{t("给这个 Agent 用的供应商")}</div>
            {providers.map((entry) => {
              const on = !draft.poolExclude.includes(entry.id);
              return (
                <label className="gw-select-item" key={entry.id}>
                  <input
                    checked={on}
                    disabled={busy !== null}
                    onChange={() => onSave({ ...draft, poolExclude: on ? [...draft.poolExclude, entry.id] : draft.poolExclude.filter((id) => id !== entry.id) })}
                    type="checkbox"
                  />
                  <Avatar baseUrl={entry.baseUrl} name={entry.name} size="sm" />
                  <span>{maskAccountName(entry.name)}</span>
                  <em>{entry.models.length}</em>
                </label>
              );
            })}
            {providers.length === 0 ? <div className="gw-empty">{t("供应商池是空的")}</div> : null}
            <button className="gw-text-button gw-select-manage" onClick={() => { setSelecting(false); onManage(); }} type="button">
              <List className="h-3.5 w-3.5" />
              {t("管理供应商池")}
            </button>
          </div>
        </Floating>
      </SetLine>
      {/* 只有 Claude Code 的档位切换需要说明，放在悬停提示里；其它 Agent 在自己的模型列表里直接选。 */}
      {isClaude ? (
        <SetLine
          className="gw-set-line-tiers"
          hint={t("在 /model 里切换的几档")}
          title={t("档位")}
          tooltip={`${t("在 Claude Code 的")} /model ${t("里切换 opus · sonnet · haiku 档，各档用的模型在下面设置。")}`}
        >
          {tiers.map(([key, label]) => (
            <TierPicker
              key={key}
              disabled={busy !== null}
              label={label}
              onPick={(model) => onSave({ ...draft, [key]: model })}
              payload={payload}
              exclude={draft.poolExclude}
              value={String(draft[key])}
            />
          ))}
        </SetLine>
      ) : null}
      <details className="gw-detail-advanced">
        <summary>
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          {t("高级")}
        </summary>
        {agent.ownModels ? <OwnModelsRow agent={agent} busy={busy} payload={payload} run={run} /> : null}
        {/* 目前只有 Codex 自己会发生图请求；别的 Agent 有了生图工具再显示。 */}
        {agent.agent === "codex" ? <ImageModelRow agent={agent.agent} busy={busy} payload={payload} run={run} /> : null}
        {/* Codex 给会话起名时另开临时线程（首次用内置轻量模型，重新起名用会话当前模型），默认照原模型路由，可单独指定。 */}
        {agent.agent === "codex" ? (
          <SetLine hint={t("给会话起名用；不指定时跟 Codex 自己选的一样")} title={t("起名模型")} tooltip={t("Codex 给会话起名、重新起名的请求发给这个模型；不指定时照 Codex 自己选的模型路由")}>
            <TierPicker
              disabled={busy !== null}
              emptyLabel={t("不单独指定")}
              exclude={draft.poolExclude}
              inactiveBlocksRequest
              label=""
              onPick={(model) => onSave({ ...draft, titleModel: model })}
              payload={payload}
              value={draft.titleModel}
            />
          </SetLine>
        ) : null}
        {/* Codex「替我审批」固定请求 codex-auto-review：默认改写成主模型，可单独指定，避免落到 ChatGPT 订阅额度上（#2703）。 */}
        {agent.agent === "codex" ? (
          <SetLine hint={t("「替我审批」的请求发给它")} title={t("审批模型")} tooltip={t("Codex「替我审批」的请求（codex-auto-review）发给这个模型；同默认模型时按「未知模型名」规则处理")}>
            <TierPicker
              disabled={busy !== null}
              exclude={draft.poolExclude}
              inactiveBlocksRequest
              label=""
              onPick={(model) => onSave({ ...draft, autoReviewModel: model })}
              payload={payload}
              value={draft.autoReviewModel}
            />
          </SetLine>
        ) : null}
        <SetLine hint={t("池里没有的模型名怎么处理")} title={t("未知模型名")}>
          <AppSelect
            disabled={busy !== null}
            label={t("未知模型名")}
            menuWidth={240}
            onChange={(next) => onSave({ ...draft, unknownModel: next as BindingDraft["unknownModel"] })}
            options={[
              { value: "mapToDefault", label: t("改写成默认模型"), hint: t("池里没有的模型名换成主模型") },
              { value: "passthrough", label: t("原样转发"), hint: t("按客户端给的名字发给上游") },
            ]}
            value={draft.unknownModel}
          />
        </SetLine>
        {/* 窗口按模型在供应商池里填；这里只给池里没写窗口的模型兜底。 */}
        <SetLine hint={t("供应商池里没写窗口的模型用这个")} title={t("默认窗口")} tooltip={t("供应商池里没写窗口的模型用这个；按模型的窗口在供应商池的详情里填")}>
          <div className="gw-context-window-field">
            <input
              aria-describedby={windowInvalid ? windowErrorId : undefined}
              aria-invalid={windowInvalid || undefined}
              aria-label={t("默认窗口")}
              className="gw-inline-input"
              disabled={busy !== null}
              onBlur={() => {
                setWindowTouched(true);
                if (windowText !== draft.contextWindow && validWindow) {
                  void onSave({ ...draft, contextWindow: windowText }).then((saved) => {
                    if (!saved) setWindowText((current) => current === windowText ? draft.contextWindow : current);
                  });
                }
              }}
              onChange={(event) => setWindowText(event.currentTarget.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }}
              placeholder={t("例如 200k")}
              value={windowText}
            />
            {windowInvalid ? <small id={windowErrorId} role="alert">{t("上下文窗口格式不对，例如 200000、200k 或 1M")}</small> : null}
          </div>
        </SetLine>
        {isClaude ? (
          <SetLine hint={t("非 claude-* 模型名时也照常发送 effort")} title={t("强制启用推理强度")} tooltip={t("非 claude-* 模型名时 Claude Code 默认不发 effort，打开后照常发送。")}>
            <Switch pending={busy !== null} label={t("强制启用推理强度")} on={draft.claudeEnableEffort} onToggle={() => onSave({ ...draft, claudeEnableEffort: !draft.claudeEnableEffort })} />
          </SetLine>
        ) : null}
        <SetLine hint={t("新加的供应商默认给这个 Agent 用")} title={t("添加供应商时自动加入")} tooltip={t("关掉后，新添加的供应商默认不给这个 Agent 用；添加时仍可手动勾选。")}>
          <Switch pending={busy !== null} label={t("添加供应商时自动加入")} on={draft.autoJoinProviders} onToggle={() => onSave({ ...draft, autoJoinProviders: !draft.autoJoinProviders })} />
        </SetLine>
      </details>
      <div className="gw-detail-row gw-detail-foot">
        {agent.configPath ? (
          <span className="gw-detail-label gw-detail-file" title={agent.configPath}>
            {t("改动了")} <code>{agent.configPath}</code>
          </span>
        ) : <span />}
        <div className="gw-detail-value">
          {agent.configPath ? (
            <button aria-label={t("在文件管理器中显示配置文件")} className="gw-icon-button" disabled={busy !== null} onClick={() => void run(`reveal:${agent.agent}`, "reveal_gateway_agent_config", { agent: agent.agent }, t("查看"), true)} title={t("在文件管理器中显示配置文件")} type="button">
              <FolderOpen aria-hidden="true" className="h-4 w-4" />
            </button>
          ) : null}
          <button className="gw-danger-link" disabled={busy !== null} onClick={onDisconnect} type="button">{t(agent.agent === GROK_BUILD_AGENT ? "断开网关" : "断开并还原")}</button>
        </div>
      </div>
    </div>
  );
}

const GROK_BUILD_GATEWAY_ROOT_KEY = "rosecode.grok-build.gateway-root";

function GrokBuildGatewayFields({ agent, token, copied, copy }: {
  agent: GatewayAgentView;
  token: string;
  copied: "url" | "token" | "model" | null;
  copy: (kind: "url" | "token" | "model", text: string) => void;
}) {
  const [root, setRoot] = useState(() => {
    try { return localStorage.getItem(GROK_BUILD_GATEWAY_ROOT_KEY) ?? ""; } catch { return ""; }
  });
  const baseUrl = grokBuildPublicBaseUrl(root, agent.baseUrl);
  const model = agent.defaultModel || agent.models[0] || "";
  const title = t("HTTPS 网关地址");
  return (
    <>
      <SetLine hint={tf("反代目标：{0}", [`${agent.baseUrl}/v1`])} title={title} tooltip={t("填写 Grok Build 云端能访问的 HTTPS 地址，只转发这个 Agent 的网关路径。供应商的 API Key 留在 RoseCode。")}>
        <input
          aria-invalid={Boolean(root.trim()) && !baseUrl}
          aria-label={title}
          className="gw-inline-input gw-grok-build-endpoint"
          onBlur={() => {
            if (!root.trim() || baseUrl) {
              try { localStorage.setItem(GROK_BUILD_GATEWAY_ROOT_KEY, root.trim()); } catch { /* 浏览器禁用本地存储时仍可复制。 */ }
            }
          }}
          onChange={(event) => setRoot(event.currentTarget.value)}
          placeholder="https://gateway.example.com"
          type="url"
          value={root}
        />
      </SetLine>
      <SetLine hint={agent.hint ? t(agent.hint) : undefined} title={t("在 Grok Build 里")}>
        <button className="gw-text-button" disabled={!baseUrl} onClick={() => { if (baseUrl) copy("url", baseUrl); }} title={baseUrl ?? undefined} type="button">
          {copied === "url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{t("复制地址")}
        </button>
        <button className="gw-text-button" disabled={!token} onClick={() => copy("token", token)} type="button">
          {copied === "token" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{t("复制 token")}
        </button>
        {model ? (
          <button className="gw-text-button" onClick={() => copy("model", model)} title={model} type="button">
            {copied === "model" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{t("复制模型 ID")}
          </button>
        ) : null}
      </SetLine>
    </>
  );
}

/**
 * Agent 名字下面那行状态：请求到过就写「最近请求 5 分钟前」，比「请求已到达」有用；
 * 还没见到请求写「还没收到请求」（原来的「等待请求验证」读起来像出了问题）；出问题时照旧写原因。
 */
function agentStatusText(agent: GatewayAgentView, badge: string, tone: string): string {
  const lastSeen = agent.diagnostics?.lastSeenMs;
  if (tone === "on" && lastSeen) {
    const when = relativeTime(lastSeen, Date.now());
    return tf("最近请求 {0}", [when.args.length ? tf(when.text, when.args.map(String)) : t(when.text)]);
  }
  if (badge === "等待请求验证") return t("还没收到请求");
  return t(badge);
}

/** 详情里的一行：左边名字 + 一行说明，右边控件（参照设置页的行）。长说明放 tooltip。 */
function SetLine({ title, hint, tooltip, className = "", children }: { title: ReactNode; hint?: ReactNode; tooltip?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={`gw-set-line ${className}`.trim()} title={tooltip}>
      <span className="gw-set-line-copy">
        <strong>{title}</strong>
        {hint ? <small>{hint}</small> : null}
      </span>
      {children ? <div className="gw-set-line-control">{children}</div> : null}
    </div>
  );
}

/** 接入状态一行：请求数、最近请求；地址、配置证据、最近错误收进「诊断详情」，有错误时默认展开。 */
function AgentDiagnostics({ agent, helperRunning }: { agent: GatewayAgentView; helperRunning: boolean }) {
  const diagnostics = agent.diagnostics;
  const presentation = agentDiagnosticPresentation(agent, helperRunning);
  const lastSeen = diagnostics?.lastSeenMs
    ? new Date(diagnostics.lastSeenMs).toLocaleString()
    : "";
  const pending = presentation.tone === "pending"
    ? diagnostics?.state === "awaitingTraffic"
      ? t("配置已指向网关；尚未观察到请求，请在 Agent 里发送一条消息。")
      : t("尚无足够信息确认请求路径。")
    : "";
  return (
    <div className="gw-set-line gw-set-line-diagnostics">
      <div className="gw-set-line-copy gw-agent-diagnostics">
        <strong>{t("接入诊断")}</strong>
        <div className="gw-agent-diagnostic-summary">
          {diagnostics ? <span>{tf("请求 {0} · 失败 {1} · 进行中 {2}", [diagnostics.requests, diagnostics.errors, diagnostics.inFlight])}</span> : null}
          {lastSeen ? <span>{tf("最近请求：{0}", [lastSeen])}</span> : null}
          {!diagnostics && pending ? <span>{pending}</span> : null}
        </div>
        {diagnostics ? (
          <details className="gw-agent-diagnostic-more" open={presentation.tone === "error" || undefined}>
            <summary>{t("诊断详情")}</summary>
            {pending ? <p>{pending}</p> : null}
            {diagnostics.state === "configUnreadable" ? <p>{t("未能读取配置，暂时无法判断请求会经过哪里。")}</p> : null}
            <div className="gw-agent-diagnostic-endpoints">
              <p><span>{t("当前地址")}</span><code>{diagnostics.endpoint || t("未读取到地址")}</code></p>
              <p><span>{t("预期地址")}</span><code>{diagnostics.expectedEndpoint}</code></p>
            </div>
            {diagnostics.recentError ? (
              <p className="gw-agent-diagnostic-error">
                {tf("最近一次网关错误：{0}", [`${t(diagnosticErrorLabel(diagnostics.recentError.kind))}${diagnostics.recentError.status ? ` · HTTP ${diagnostics.recentError.status}` : ""}`])}
              </p>
            ) : null}
            {diagnostics.configEvidence.length ? (
              <dl className="gw-agent-diagnostic-evidence">
                {diagnostics.configEvidence.map((evidence, index) => (
                  <div key={`${evidence.path}:${evidence.field}:${index}`}>
                    <dt><code>{evidence.path}</code><span>{evidence.field}</span></dt>
                    <dd>
                      <span>{t(diagnosticEvidenceLabel(evidence.code))}</span>
                      {evidence.endpoint ? <code>{evidence.endpoint}</code> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </details>
        ) : null}
      </div>
    </div>
  );
}

/** 挂到 body 的浮层：跟随锚点定位，下方放不下时翻到上方；点外面或按 Esc 关闭。 */
export function Floating({
  anchorRef,
  open,
  onClose,
  width,
  minHeight = 0,
  children,
  className = "",
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  width: number;
  minHeight?: number;
  children: ReactNode;
  className?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<CSSProperties | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const panel = panelRef.current;
    const list = panel?.querySelector<HTMLElement>("[data-gw-popover-scroll]");
    const place = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      if (!isTriggerVisible(rect, viewport, 4)) { onCloseRef.current(); return; }
      // 外壳的 scrollHeight 不含边框，也不含内层列表滚出可见区域的内容。
      const hiddenListHeight = list ? list.scrollHeight - list.clientHeight : 0;
      const contentHeight = panel ? panel.scrollHeight + panel.offsetHeight - panel.clientHeight + hiddenListHeight : 520;
      const layout = resolvePopoverLayout({ trigger: rect, viewport, menuWidth: width, menuHeight: Math.max(minHeight, contentHeight), maxHeight: 520, edge: 12 });
      if (layout.maxHeight < minHeight) {
        setPosition({ left: layout.left, width: layout.width, top: 12, maxHeight: Math.max(0, Math.min(520, window.innerHeight - 24)) });
        return;
      }
      setPosition({ left: layout.left, width: layout.width, top: layout.top, maxHeight: layout.maxHeight });
    };
    const followScroll = (event: Event) => {
      if (!panel?.contains(event.target as Node)) place();
    };
    place();
    const focusTarget = panel?.querySelector<HTMLElement>("[data-gw-popover-autofocus]");
    const focusFrame = focusTarget ? window.requestAnimationFrame(() => focusTarget.focus({ preventScroll: true })) : undefined;
    // 展开供应商或筛选时，列表的内容会变化，即使它的可见高度没变。
    const observer = panel && new MutationObserver(place);
    if (panel) observer?.observe(panel, { childList: true, characterData: true, subtree: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", followScroll, true);
    return () => {
      observer?.disconnect();
      if (focusFrame !== undefined) window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", followScroll, true);
    };
  }, [open, anchorRef, width, minHeight]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const node = event.target as Node;
      if (!anchorRef.current?.contains(node) && !panelRef.current?.contains(node)) onClose();
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open, onClose, anchorRef]);
  // Esc 只关这个浮层（它总在外面的弹窗之后打开，位于 Esc 栈顶）。
  useEscapeLayer(open, () => {
    onClose();
    anchorRef.current?.focus({ preventScroll: true });
  });
  if (!open) return null;
  return createPortal(
    <div className={`gw-popover gw-portal ${className}`} ref={panelRef} style={position ?? { left: 0, top: 0, width, maxHeight: 520, visibility: "hidden" }}>
      {children}
    </div>,
    document.body,
  );
}

/** 模型列表：左侧全部 / 收藏 / 按供应商跳转，右侧分组列出模型；顶部是「默认（不经 RoseCode）」与「断开」。
 * 传了 `own` 与 `onPickOwn` 时，池里的模型后面再列一组 Agent 自带的模型（直连，不经 RoseCode）。 */
export function ModelList({
  payload,
  exclude,
  selectedModel,
  selectedModelSelection,
  head,
  skipGroup,
  onPick,
  own,
  ownAgent,
  onPickOwn,
  pinProvider = false,
}: {
  payload: GatewayPayload | null;
  exclude: string[];
  selectedModel: string;
  selectedModelSelection?: DefaultModelSelection | null;
  head?: ReactNode;
  skipGroup?: string;
  onPick: (item: PickerItem) => void;
  own?: OwnModels | null;
  /** Agent 的显示名，自带模型的说明里用。 */
  ownAgent?: string;
  onPickOwn?: (item: PickerItem) => void;
  pinProvider?: boolean;
}) {
  const nav = useContext(GatewayNavContext);
  const [query, updateQuery] = useState("");
  // 筛选：全部 / 只看收藏 / 只看某一家（或自动组、模型组）。再点一次选中的筛选回到全部。
  const [scope, setScope] = useState<"all" | "favorites" | { section: string }>("all");
  const favoritesOnly = scope === "favorites";
  const sectionOnly = typeof scope === "object" ? scope.section : null;
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [closedSearchSections, setClosedSearchSections] = useState<string[]>([]);
  const setQuery = (value: string) => {
    updateQuery(value);
    setClosedSearchSections([]);
  };
  const searching = Boolean(query.trim());
  const providersBySection = useMemo(
    () => new Map<string, GatewayPayload["pool"][number]>((payload?.pool ?? []).map((provider) => [`provider:${provider.id}`, provider])),
    [payload?.pool],
  );
  // 收藏存在网关里（Codex 的选择器也要显示）；旧版存在本窗口的 localStorage，网关里还没有时沿用并迁过去。
  const stored = payload?.gateway.favoriteModels;
  const [favorites, setFavorites] = useState<string[]>(() => (stored && stored.length ? stored : loadFavorites()));
  useEffect(() => {
    if (stored && stored.length) {
      setFavorites(stored);
      return;
    }
    const legacy = loadFavorites();
    if (payload && legacy.length) void persistFavorites(legacy);
    // 只在网关里的收藏变化时同步。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored?.join("\n")]);
  const listRef = useRef<HTMLDivElement>(null);
  const ownList = onPickOwn ? own : null;
  const sections = useMemo(() => {
    const ownSection = ownPickerSection(ownList, query, avatarOf);
    const all = withOwnSection(pickerSections(payload, query, avatarOf, exclude, skipGroup, sectionOnly, Boolean(ownSection && (!sectionOnly || sectionOnly === "own"))), ownSection);
    // custom 已在生成时限定目标供应商。
    if (sectionOnly) return all.filter((section) => section.key === sectionOnly || section.key === "custom");
    if (!favoritesOnly) return all;
    // 收藏的是池里的模型；Agent 自带的同名模型不算。
    return all
      .filter((section) => section.key !== "own")
      .map((section) => ({ ...section, items: section.items.filter((item) => isFavoriteModel(favorites, item.model, payload)) }))
      .filter((section) => section.items.length);
  }, [payload, query, exclude, favoritesOnly, sectionOnly, favorites, skipGroup, ownList]);
  const displaySections = useMemo<PickerSection[]>(() => {
    const current = selectedModel.trim();
    if (pinProvider && !favoritesOnly && !sectionOnly && !query.trim() && current && modelDisplay(payload, current, exclude).auto &&
        !sections.some((section) => section.items.some((item) => !item.direct && item.model.toLowerCase() === current.toLowerCase()))) {
      return [{
        key: "current",
        title: "当前选择",
        avatar: "",
        items: [{ model: current, label: modelDisplay(payload, current, exclude).title, sub: "按供应商池顺序尝试", avatar: "" }],
      }, ...sections];
    }
    return sections;
  }, [sections, selectedModel, pinProvider, favoritesOnly, sectionOnly, query, payload, exclude]);
  const toggleFavorite = (model: string) => {
    const next = toggleFavoriteModel(favorites, model, payload);
    setFavorites(next);
    void persistFavorites(next);
  };
  const pickScope = (next: "all" | "favorites" | { section: string }) => {
    const same = typeof next === "object" ? sectionOnly === next.section : scope === next;
    setScope(same ? "all" : next);
    if (typeof next === "object" && !same) {
      setOpenSections((current) => ({ ...current, [next.section]: true }));
      setClosedSearchSections((current) => current.filter((key) => key !== next.section));
    }
    if (listRef.current) listRef.current.scrollTop = 0;
  };
  const isSelected = (item: PickerItem) => {
    const current = item.direct ? ownList?.current ?? "" : modelSlugFromRowName(selectedModel);
    if (!item.direct && selectedModelSelection && current.toLowerCase() ===
        `${selectedModelSelection.providerId}/${modelSlugFromRowName(selectedModelSelection.upstreamModel)}`.toLowerCase()) {
      return !selectedModelSelection.providerRemoved
        && item.defaultModelSelection?.providerId === selectedModelSelection.providerId
        && modelSlugFromRowName(item.defaultModelSelection.upstreamModel).toLowerCase() === modelSlugFromRowName(selectedModelSelection.upstreamModel).toLowerCase()
        && item.defaultModelSelection.providerSource === selectedModelSelection.providerSource;
    }
    const model = item.direct ? item.model : modelSlugFromRowName(item.model);
    const providerModel = item.direct ? item.providerModel : item.providerModel && modelSlugFromRowName(item.providerModel);
    return Boolean(current) && (model.toLowerCase() === current.toLowerCase() ||
      Boolean(providerModel && qualifiedProvider(payload, current, exclude) && providerModel.toLowerCase() === current.toLowerCase()));
  };
  const choose = (item: PickerItem) => (item.direct && onPickOwn ? onPickOwn(item) : onPick(item));

  const filters = useMemo(
    () => withOwnSection(pickerSections(payload, "", avatarOf, exclude, skipGroup), ownPickerSection(ownList, "", avatarOf)).filter((section) => section.key !== "custom"),
    [payload, exclude, skipGroup, ownList],
  );
  const total = displaySections.reduce((sum, section) => sum + section.items.length, 0);
  const customCount = displaySections.find((section) => section.key === "custom")?.items.length ?? 0;

  // 排版：搜索 + 一排横向筛选在上；列表每个模型两行（模型名 / 供应商）；「默认」「断开」这类操作在底部。
  return (
    <div aria-label={t("选择模型")} className="gw-mp" role="dialog">
      <div className="gw-mp-top">
        <label className="gw-mp-search">
          <Search className="h-4 w-4" />
          <input aria-label={t("筛选，或输入任意模型 ID…")} data-gw-popover-autofocus onChange={(event) => setQuery(event.currentTarget.value)} placeholder={t("筛选，或输入任意模型 ID…")} value={query} />
          <em>{customCount ? tf("{0} 个自定义候选", [customCount]) : tf("{0} 个", [total])}</em>
        </label>
        <div className="gw-mp-filters" onFocus={(event) => event.target.scrollIntoView({ block: "nearest", inline: "nearest" })}>
          <button aria-pressed={scope === "all"} data-active={scope === "all"} onClick={() => { setScope("all"); setQuery(""); if (listRef.current) listRef.current.scrollTop = 0; }} type="button">{t("全部")}</button>
          <button aria-pressed={favoritesOnly} data-active={favoritesOnly} onClick={() => pickScope("favorites")} type="button"><Star className="h-3 w-3" />{t("收藏")}</button>
          {filters.map((section) => (
            <button aria-pressed={sectionOnly === section.key} data-active={sectionOnly === section.key} key={section.key} onClick={() => pickScope({ section: section.key })} title={section.key === "group" || section.key === "auto" ? t(section.title) : section.title} type="button">
              {section.key === "group" ? <Waypoints className="h-3 w-3" /> : section.key === "auto" ? <Shuffle className="h-3 w-3" /> : <Avatar baseUrl={providersBySection.get(section.key)?.baseUrl} name={providersBySection.get(section.key)?.name ?? section.title} size="sm" />}
              <span>{section.key === "group" || section.key === "auto" ? t(section.title) : section.title.split(" · ")[0]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="gw-mp-list" data-gw-popover-scroll ref={listRef}>
        {displaySections.length === 0 ? (
          <div className="gw-empty">
            {favoritesOnly ? t("还没有收藏的模型，点模型右侧的星标收藏。") : payload?.pool.length ? t("没有匹配的模型") : t("供应商池是空的，先到「供应商」里添加。")}
          </div>
        ) : null}
        {displaySections.map((section) => {
          const provider = providersBySection.get(section.key);
          const expanded = searching ? !closedSearchSections.includes(section.key) : openSections[section.key] ?? !section.key.startsWith("provider:");
          return (
          <section className="gw-mp-section" data-section={section.key} key={section.key}>
            <div className="gw-mp-heading">
              <button
                aria-expanded={expanded}
                className="gw-mp-heading-toggle"
                onClick={() => {
                  if (searching) {
                    setClosedSearchSections((current) => expanded ? [...current, section.key] : current.filter((key) => key !== section.key));
                  } else {
                    setOpenSections((current) => ({ ...current, [section.key]: !expanded }));
                  }
                }}
                type="button"
              >
                <ChevronRight aria-hidden="true" className="gw-mp-heading-arrow h-3.5 w-3.5" data-open={expanded} />
                {section.key === "group" ? <Waypoints className="h-3.5 w-3.5" /> : section.key === "auto" || section.key === "current" ? <Shuffle className="h-3.5 w-3.5" /> : section.key === "custom" ? null : <Avatar baseUrl={provider?.baseUrl} name={provider?.name ?? section.title} size="sm" />}
                <span className="gw-mp-heading-name">{section.key === "group" || section.key === "custom" || section.key === "auto" || section.key === "current" ? t(section.title) : section.title}</span>
                <em>{section.items.length}</em>
              </button>
              {section.key === "group" && nav.openModelGroups ? (
                <button className="gw-mp-manage" onClick={nav.openModelGroups} type="button">{t("管理")}</button>
              ) : null}
            </div>
            {expanded ? section.items.map((item) => {
              const selected = isSelected(item);
              const favorite = isFavoriteModel(favorites, item.model, payload);
              const candidate = item.providerModel ?? (item.custom ? item.model : "");
              const ambiguous = Boolean(pinProvider && candidate && (
                candidate.toLowerCase().startsWith(GROUP_MODEL_PREFIX) ||
                candidate.includes("*") ||
                servingProviders(payload, candidate, exclude).length
              ));
              return (
                <div
                  className="gw-mp-item"
                  data-ambiguous={ambiguous || undefined}
                  data-direct={item.direct ? true : undefined}
                  data-selected={selected}
                  key={item.model}
                >
                  <button aria-current={selected || undefined} className="gw-mp-pick" disabled={ambiguous} onClick={() => { if (!ambiguous) choose(item); }} type="button">
                    <span aria-hidden="true" className="gw-mp-model-icon">
                      {section.key === "group" || section.key === "custom" ? <Waypoints /> : section.key === "auto" || section.key === "current" ? <Shuffle /> : <Avatar baseUrl={provider?.baseUrl} name={provider?.name ?? item.direct ?? section.title} size="sm" />}
                    </span>
                    <span className="gw-mp-text">
                      <strong title={item.model.startsWith(GROUP_MODEL_PREFIX) ? item.sub : item.model}>{item.label}</strong>
                      {ambiguous ? <small>{t("模型 ID 与已有模型名冲突，无法固定到此供应商")}</small> : item.custom ? <small>{item.sub} · {t("自定义模型 ID")}</small> : item.sub && item.sub !== section.title ? <small>{section.key === "current" ? t(item.sub) : item.sub}</small> : null}
                    </span>
                    {item.direct ? (
                      <em className="gw-mp-direct" title={tf("{0} 用自己的登录或 Key 直接向 {1} 要这个模型，不经 RoseCode。选它会断开 RoseCode 并还原接入前的设置。", [ownAgent ?? "Agent", item.direct])}>
                        {t("直连，不经 RoseCode")}
                      </em>
                    ) : null}
                  </button>
                  {item.direct ? null : <button
                    aria-label={tf(favorite ? "取消收藏 {0}" : "收藏 {0}", [item.label])}
                    aria-pressed={favorite}
                    className="gw-mp-star"
                    data-on={favorite}
                    onClick={() => toggleFavorite(item.model)}
                    type="button"
                  >
                    <Star className="h-3.5 w-3.5" />
                  </button>}
                  {selected ? <Check aria-hidden="true" className="gw-mp-check h-4 w-4" /> : null}
                </div>
              );
            }) : null}
          </section>
          );
        })}
      </div>
      {head ? <div className="gw-mp-foot">{head}</div> : null}
    </div>
  );
}

/** 把 Agent 自带模型那一组放在池里的模型后面、手输的模型 ID 前面。 */
function withOwnSection(sections: PickerSection[], own: PickerSection | null): PickerSection[] {
  if (!own) return sections;
  const custom = sections.findIndex((section) => section.key === "custom");
  return custom < 0 ? [...sections, own] : [...sections.slice(0, custom), own, ...sections.slice(custom)];
}

/** 一项生图选项的显示名：「ChatGPT Pro · GPT Image」。 */
function imageOptionLabel(option: ImageOption): string {
  return `${maskAccountName(shortProviderName(option.providerName))} · ${imageModelLabel(option.model, option.vendorPicks)}`;
}

/** Agent 详情里的「生图模型」：这个 Agent 的生图请求经网关发给谁。 */
function ImageModelRow({ agent, payload, busy, run }: { agent: string; payload: GatewayPayload | null; busy: string | null; run: Run }) {
  const value = payload?.gateway.imageModels?.[agent] ?? "";
  const inlineUrls = !(payload?.gateway.imageKeepUrls ?? []).includes(agent);
  const options = payload?.imageOptions ?? [];
  const auto = payload?.imageAuto ?? null;
  const known = value === "" || value === "off" || options.some((option) => option.id === value);
  const items = [
    { value: "", label: auto ? tf("自动 · {0}", [imageOptionLabel(auto)]) : t("自动"), hint: t("ChatGPT 账号优先，其次按池里的顺序每家试一次，优先用请求里写的模型") },
    ...options.map((option) => ({
      value: option.id,
      label: imageOptionLabel(option),
      hint: option.vendorPicks ? t("ChatGPT 后端自己选生图模型") : t("只发给这一家，失败不换"),
    })),
    ...(known ? [] : [{ value, label: tf("{0}（已不可用）", [value]), hint: t("所在的供应商已删除或关闭") }]),
    { value: "off", label: t("关闭"), hint: t("生图请求直接报错") },
  ];
  return (
    <>
      <SetLine
        hint={value === "" && !auto ? t("池里还没有能生图的模型：登录 ChatGPT 账号，或给供应商加上生图模型") : t("Codex 的生图请求发给谁")}
        title={t("生图模型")}
      >
        <AppSelect
          className="gw-image-select"
          disabled={busy !== null}
          label={t("生图模型")}
          menuWidth={320}
          onChange={(next) => void run(`image:${agent}`, "save_gateway_image_model", { agent, model: next }, t("保存生图模型"), true)}
          options={items}
          value={value}
        />
      </SetLine>
      {value !== "off" ? (
        <SetLine
          hint={t("上游只给图片链接时，下载下来再交给 Codex")}
          title={t("图片链接转成图片数据")}
          tooltip={t("上游只返回图片链接时，网关把图下载下来转成图片数据再交给 Agent（Codex 只认图片数据）。关掉后原样转发链接。")}
        >
          <Switch
            pending={busy !== null}
            label={t("图片链接转成图片数据")}
            on={inlineUrls}
            onToggle={() => void run(`image-inline:${agent}`, "save_gateway_image_inline", { agent, enabled: !inlineUrls }, t("保存生图选项"), true)}
          />
        </SetLine>
      ) : null}
    </>
  );
}

/** Agent 详情里的「自带模型」：模型下拉里列不列 Agent 自己的模型（直连，不经 RoseCode）。 */
function OwnModelsRow({ agent, payload, busy, run }: { agent: GatewayAgentView; payload: GatewayPayload | null; busy: string | null; run: Run }) {
  const own = agent.ownModels;
  if (!own) return null;
  const shown = !(payload?.gateway.hideOwnModels ?? []).includes(agent.agent);
  return (
    <SetLine
      hint={tf("直连 {0} · {1} 个，不经 RoseCode", [own.vendor, String(own.models.length)])}
      title={tf("显示 {0} 自带的模型", [agent.name])}
      tooltip={tf("{0} 用自己的登录或 Key 直接向 {1} 要的模型，不经 RoseCode。关掉后模型下拉只列网关的模型；{0} 现在用着的那个照样显示。", [agent.name, own.vendor])}
    >
      <Switch
        pending={busy !== null}
        label={tf("在模型下拉里显示 {0} 自带的模型", [agent.name])}
        on={shown}
        onToggle={() => void run(`own-shown:${agent.agent}`, "save_gateway_own_models_shown", { agent: agent.agent, shown: !shown }, t("保存自带模型的显示设置"), true)}
      />
    </SetLine>
  );
}

/** 收藏写进网关（同时留一份在本窗口，后端旧版时也不丢），并把新数据推给其它页面。失败不打扰用户。 */
async function persistFavorites(models: string[]) {
  saveFavorites(models);
  try {
    publishGatewayPayload(await invoke<GatewayResult>("save_gateway_favorites", { models }));
  } catch {
    // 后端没有这个命令（旧版）或保存失败：本窗口里的收藏照样生效。
  }
}

/** Agent 行右侧的模型下拉。 */
function ModelPicker({
  agent,
  payload,
  draft,
  connected,
  disabled = false,
  open,
  onOpenChange,
  onPick,
  onPickOwn,
  onDisconnect,
}: {
  agent: GatewayAgentView;
  payload: GatewayPayload | null;
  draft: BindingDraft;
  connected: boolean;
  disabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (item: PickerItem) => void;
  onPickOwn: (item: PickerItem) => void;
  onDisconnect: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const selection = payload?.gateway.bindings[agent.agent as GatewayAgentId]?.defaultModelSelection;
  const inactive = disabledGroup(payload, draft.model, selection);
  const original = modelDisplay(payload, draft.model, draft.poolExclude, selection);
  const selectionProvider = selection && payload?.pool.find((entry) => entry.id === selection.providerId);
  const unavailable = agent.defaultSelectionStatus
    ? agent.defaultSelectionStatus === "fallback"
    : original.issue === "unavailable"
      && (!selectionProvider || !providerEnabled(selectionProvider) || draft.poolExclude.includes(selectionProvider.id) || selection?.providerRemoved);
  const effectiveModel = connected ? agent.defaultModel : draft.model;
  const effectiveSelection = unavailable ? null : selection;
  const baseDisplay = connected && !effectiveModel
    ? { title: "", sub: "", group: false }
    : connected && agent.defaultModelDiffers && agent.defaultSelectionStatus !== "invalid" && !effectiveModel.startsWith("group/")
      ? { title: effectiveModel, sub: "", group: false }
    : modelDisplay(payload, effectiveModel, draft.poolExclude, effectiveSelection);
  const display = connected && agent.defaultSelectionStatus === "invalid"
    ? { ...baseDisplay, issue: "invalid" as const }
    : connected && agent.defaultSelectionStatus === "available"
      ? { ...baseDisplay, issue: undefined }
      : baseDisplay;
  const inactiveHint = inactive && connected
    ? tf("原模型组「{0}」已停用，网关默认回退为 {1}", [inactive.name, display.title || t("未设置")])
    : unavailable && connected
      ? tf("原默认模型「{0}」不可用，网关默认回退为 {1}", [original.title, display.title || t("未设置")])
    : undefined;
  // 没接入、Agent 用着自带的某个模型：按钮上显示它（直连）。
  const own = connected ? null : ownCurrent(agent);
  const showDefault = !connected && !draft.model && !own;
  const selectedModel = connected && agent.defaultModelDiffers && !effectiveModel.startsWith("group/")
    ? ""
    : connected || draft.model ? effectiveModel.trim() || (connected ? "" : agentModels(payload, draft.poolExclude)[0] || "") : "";
  const head = (
    <>
      {/* 用默认 = 断开网关并还原接入前的配置，只放这一个入口。 */}
      <button
        className="gw-mp-action"
        data-active={!connected && !own}
        onClick={onDisconnect}
        title={connected ? tf("断开 RoseCode，还原 {0} 接入之前的设置", [agent.name]) : tf("{0} 自带的默认值", [agent.name])}
        type="button"
      >
        <AgentIcon agent={agent.agent} className="gw-popover-agent" />
        {t("用默认（不经 RoseCode）")}
        {!connected && !own ? <Check className="h-3.5 w-3.5" /> : null}
      </button>
    </>
  );
  return (
    <div className="gw-picker">
      <button aria-expanded={open && !disabled} aria-haspopup="dialog" className="gw-picker-button" disabled={disabled} onClick={() => onOpenChange(!open)} ref={buttonRef} title={inactiveHint} type="button">
        <span className="gw-picker-label">{t("默认模型")}</span>
        {showDefault || own ? <AgentIcon agent={agent.agent} className="gw-picker-agent" /> : <ModelViewGlyph view={display} />}
        <span title={own ? tf("{0} 自带的模型，直连 {1}，不经 RoseCode", [agent.name, agent.ownModels?.vendor ?? ""]) : undefined}>
          {own ?? (showDefault ? t("默认") : display.title || t("选择模型"))}
        </span>
        {showDefault || own ? null : <AutoTag view={display} />}
        {inactiveHint ? <AlertTriangle aria-label={inactiveHint} className="h-3.5 w-3.5" role="img" /> : null}
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      <Floating anchorRef={buttonRef} className="gw-model-popover" minHeight={180} onClose={() => onOpenChange(false)} open={open && !disabled} width={560}>
        <ModelList
          exclude={draft.poolExclude}
          head={head}
          onPick={onPick}
          onPickOwn={onPickOwn}
          own={visibleOwnModels(agent, payload)}
          ownAgent={agent.name}
          payload={payload}
          pinProvider
          selectedModel={selectedModel}
          selectedModelSelection={effectiveSelection}
        />
      </Floating>
    </div>
  );
}

/** 没接入时 Agent 现在用的自带模型的显示名；没设时为 null。 */
export function ownCurrent(agent: GatewayAgentView): string | null {
  const own = agent.ownModels;
  const current = own?.current.trim();
  if (!own || !current) return null;
  return own.models.find((model) => model.id.toLowerCase() === current.toLowerCase())?.label ?? current;
}

/** Claude 档位的小下拉：前缀是档位名，空值表示同默认模型。 */
function TierPicker({
  label,
  value,
  disabled,
  payload,
  exclude,
  onPick,
  emptyLabel,
  inactiveBlocksRequest = false,
}: {
  label: string;
  value: string;
  disabled: boolean;
  payload: GatewayPayload | null;
  exclude: string[];
  onPick: (model: string) => void;
  /** 没选时显示的文字；默认「同默认模型」。 */
  emptyLabel?: string;
  inactiveBlocksRequest?: boolean;
}) {
  const empty = emptyLabel ?? t("同默认模型");
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const display = value ? modelDisplay(payload, value, exclude) : null;
  const inactive = disabledGroup(payload, value);
  const head = (
    <button className="gw-mp-action" data-active={!value} onClick={() => { setOpen(false); onPick(""); }} title={t("跟随这一行选的模型")} type="button">
      <span className="gw-tier-default">=</span>
      {empty}
      {!value ? <Check className="h-3.5 w-3.5" /> : null}
    </button>
  );
  return (
    <>
      <button aria-expanded={open && !disabled} aria-haspopup="dialog" className="gw-tier-button" disabled={disabled} onClick={() => setOpen(!open)} ref={buttonRef} title={inactive ? tf(inactiveBlocksRequest ? "模型组「{0}」已停用，请选择其他模型" : "模型组「{0}」已停用，当前使用默认模型", [inactive.name]) : undefined} type="button">
        {label ? <em>{label}</em> : null}
        {display ? <ModelViewGlyph view={display} /> : null}
        <span>{display ? display.title : empty}{inactive ? ` · ${t("已停用")}` : ""}</span>
        {display ? <AutoTag view={display} /> : null}
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      <Floating anchorRef={buttonRef} className="gw-model-popover" minHeight={180} onClose={() => setOpen(false)} open={open && !disabled} width={520}>
        <ModelList
          exclude={exclude}
          head={head}
          onPick={(item) => {
            setOpen(false);
            onPick(item.model);
          }}
          payload={payload}
          selectedModel={value}
        />
      </Floating>
    </>
  );
}
