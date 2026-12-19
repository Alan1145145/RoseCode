import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const page = readFileSync(new URL("./ComputerUsePage.tsx", import.meta.url), "utf8");

test("Codex 不在接入列表里，页面也不再引导用命令行接入 Codex", () => {
  const targetIds = page.match(/const targetIds: CuTargetId\[\] = \[([^\]]*)\]/);
  assert.ok(targetIds, "targetIds should exist");
  assert.ok(!targetIds[1].includes("\"codex\""));
  assert.ok(!page.includes("install codex"));
});

test("Codex 里有残留条目时提示并只提供移除", () => {
  assert.ok(page.includes("status?.targets?.codex?.registered === true"));
  assert.ok(page.includes("mutateTarget(\"codex\", \"uninstall\")"));
  assert.ok(!page.includes("mutateTarget(\"codex\", \"install\")"));
});

test("Windows 使用原生 Skydive，不探测 Mac MCP 运行时（#2718）", () => {
  assert.match(page, /if \(computerUsePlatform === "windows"\) return <WindowsSkydive /);
  assert.match(page, /return computerUsePlatform === "macos" \? <ComputerUseMacPage \/> : <ComputerUseUnsupported \/>;/);
  const windows = page.slice(page.indexOf("function WindowsSkydive"), page.indexOf("function ComputerUseUnsupported"));
  assert.ok(windows.includes('"windows_skydive", { open: action === "open" }'));
  assert.doesNotMatch(windows, /computer_use_status|computer_use_install|apply_relay|switch_relay/);
  const unsupported = page.slice(page.indexOf("function ComputerUseUnsupported"), page.indexOf("function ComputerUseMacPage"));
  assert.ok(unsupported.includes("当前平台暂不支持此功能"));
  assert.ok(!unsupported.includes("invoke("), "不支持的平台不应调用后端探测");
});

const nativeButton = readFileSync(new URL("../src-tauri/src/windows_skydive.js", import.meta.url), "utf8");
function button(label: string, flags: string[] = []) {
  return {
    clicks: 0,
    getAttribute: (key: string) => key === "aria-label" ? label : key === "data-testid" && flags.includes("id") ? "open-skydive-button" : null,
    closest: (selector: string) => selector.includes("aside") ? !flags.includes("outside") : flags.includes("thread"),
    getClientRects: () => flags.includes("hidden") ? [] : [{}],
    matches: (selector: string) => selector.includes(":disabled") ? flags.includes("disabled") : flags.includes("active"),
    click() { this.clicks++; },
  };
}
function probe(buttons: ReturnType<typeof button>[], open: boolean, protocol = "app:") {
  return runInNewContext(`(${nativeButton})(${open})`, {
    location: { protocol, host: "-", pathname: "/index.html" },
    document: { querySelectorAll: () => buttons },
    getComputedStyle: () => ({ visibility: "visible" }),
  });
}

test("Skydive 检测只读，明确打开才点击一次", () => {
  for (const name of ["打开 Skydive", "Open Skydive (Ctrl + Shift + Space)", "開啟 Skydive"]) {
    const entry = button(name);
    assert.equal(probe([entry], false), "ready");
    assert.equal(entry.clicks, 0);
    assert.equal(probe([entry], true), "requested");
    assert.equal(entry.clicks, 1);
  }
});

test("Control computer 不是浮窗开关，复用 testid 也不能触发控制或关闭", () => {
  const controls = ["Control computer", "控制电脑", "Close Skydive", "Start recording"].flatMap(
    name => [button(name), button(name, ["id"])],
  );
  assert.equal(probe(controls, false), "missing");
  assert.equal(probe(controls, true), "missing");
  const launcher = button("", ["id"]);
  assert.equal(probe([...controls, launcher], false), "ready");
  assert.equal(launcher.clicks, 0);
  assert.equal(probe([...controls, launcher], true), "requested");
  assert.equal(launcher.clicks, 1);
  for (const control of controls) assert.equal(control.clicks, 0);
});

test("Skydive 不点击聊天内容、隐藏、非主界面、已打开或不唯一的按钮", () => {
  const ignored = ["outside", "thread", "hidden"].map(flag => button("Open Skydive", [flag]));
  ignored.push(button("Skydive"), button("Close Skydive"), button("Open Skydive notes"));
  assert.equal(probe(ignored, true), "missing");
  const active = button("Open Skydive", ["active"]);
  const disabled = button("Open Skydive", ["disabled"]);
  const first = button("Open Skydive");
  const second = button("打开 Skydive");
  assert.equal(probe([active], true), "active");
  assert.equal(probe([disabled], true), "disabled");
  assert.equal(probe([first, second], true), "ambiguous");
  assert.equal(probe([first], true, "https:"), "missing");
  for (const entry of [...ignored, active, disabled, first, second]) assert.equal(entry.clicks, 0);
});
