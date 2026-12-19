// 只调用官方客户端已呈现的按钮，不模拟系统按键，也不触碰录音、屏幕或权限弹窗。
(open) => {
  if (location.protocol !== "app:" || location.host !== "-" || location.pathname !== "/index.html") return "missing";
  const label = /^(?:(?:open|launch|start)\s+skydive|(?:打开|開啟|打開|启动|啟動)\s*skydive)(?:\s*[(（]?\s*ctrl\s*\+\s*shift\s*\+\s*space\s*[)）]?)?$/i;
  const matches = [];
  for (const button of document.querySelectorAll("button, [role='button']")) {
    if (button.closest("[role='dialog'], article, a[href], [contenteditable='true'], [data-message-id], [data-thread-id], [data-conversation-id], [data-codex-plus-ext], [inert], [aria-hidden='true']")) continue;
    const id = button.getAttribute("data-testid");
    const names = ["aria-label", "title", "data-tooltip"].map(key => (button.getAttribute(key) || "").trim()).filter(Boolean);
    // 同一按钮可能切换用途，不能仅凭旧的 testid 点击关闭、授权或控制操作。
    if (names.length && !names.every(name => label.test(name) || /^skydive$/i.test(name))) continue;
    const named = names.some(name => label.test(name));
    const sidebar = button.closest("aside, nav, [role='navigation'], [data-testid*='sidebar'], [data-sidebar], .sidebar, [class*='sidebar' i]");
    if (id !== "open-skydive" && id !== "open-skydive-button" && !(named && sidebar)) continue;
    if (!button.getClientRects().length || getComputedStyle(button).visibility !== "visible"
        || (button.checkVisibility && !button.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) continue;
    matches.push(button);
  }
  if (matches.length !== 1) return matches.length ? "ambiguous" : "missing";
  const button = matches[0];
  if (button.matches(":disabled, [aria-disabled='true'], [aria-busy='true']")) return "disabled";
  if (button.matches("[aria-pressed='true'], [aria-expanded='true']")) return "active";
  if (!open) return "ready";
  button.click();
  return "requested";
}
