import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { assertNativeRowsUntouched, createPickerFixture, launchPickerBrowser } from "./model-picker-views-runtime.manual.ts";

describe("供应商额度菜单真实 DOM 回归", { skip: process.env.CODEX_PLUS_MODEL_PICKER_BROWSER_TESTS !== "1" }, () => {
  let browser: any;
  before(async () => { browser = await launchPickerBrowser(); });
  after(async () => { await browser?.close(); });

  async function fixture(width = 340, height = 500) {
    const result = await createPickerFixture(browser, { width, height });
    await result.page.addStyleTag({ content: `
      [role=menu]{display:flex;flex-direction:column;max-height:400px;overflow-y:auto}
      .ModelList-fixture{display:flex;flex-direction:column;min-height:0;overflow-y:auto}
    ` });
    await result.page.evaluate(() => {
      const w = window as any;
      w.fixtureSwitches = [];
      w.fixturePending = false;
      w.fixtureFail = false;
      w.codexModelCatalog.providerChoices = Array.from({ length: 8 }, (_, index) => ({
        id: `channel-${index}`, profileId: `profile-${index}`, channel: index === 1 ? "official" : "api",
        name: index === 1 ? "官方账号 · 官方额度" : `供应商 ${index} · API 额度 · ${"VeryLongProvider".repeat(3)}`,
        models: ["shared-model", `channel-${index}-model`], active: index === 0,
      }));
      w.postJson = async (path: string, payload: any) => {
        w.fixtureSwitches.push({ path, payload });
        if (w.fixturePending) await new Promise(resolve => { w.fixtureResolve = resolve; });
        if (w.fixtureFail) return { status: "failed", message: "fixture switch failed" };
        w.fixtureSelected = payload.profileId.replace("profile-", "channel-");
        return { status: "ok", activeRelayId: w.fixtureSelected };
      };
      w.loadBackendSettings = async () => true;
      w.loadCodexModelCatalog = async () => {
        w.codexModelCatalog.providerChoices.forEach((choice: any) => { choice.active = choice.id === w.fixtureSelected; });
        return { status: "ok" };
      };
      w.__codexPlusModelPickerGroupsRuntime.scan();
    });
    return result;
  }

  it("窄窗口中通道不被压扁，长名称换行，所有供应商可滚动到达", async () => {
    const f = await fixture();
    try {
      const buttons = f.page.locator(".codex-plus-direct-provider-select");
      assert.equal(await buttons.count(), 8);
      const metrics = await buttons.evaluateAll((nodes: HTMLElement[]) => nodes.map(node => ({
        width: node.clientWidth, height: node.clientHeight, scrollWidth: node.scrollWidth,
        details: !!node.closest("details"), whiteSpace: getComputedStyle(node).whiteSpace,
      })));
      for (const row of metrics) {
        assert.ok(row.width > 180, JSON.stringify(row));
        assert.ok(row.height >= 34, JSON.stringify(row));
        assert.ok(row.scrollWidth <= row.width + 1, JSON.stringify(row));
        assert.equal(row.details, false);
        assert.equal(row.whiteSpace, "normal");
      }
      const last = buttons.last();
      await last.scrollIntoViewIfNeeded();
      await last.click();
      await f.page.locator('[data-provider-id="channel-7"][aria-pressed="true"]').waitFor();
      const scroll = await f.page.locator(".codex-plus-direct-provider-list").evaluate((node: HTMLElement) => ({
        top: node.scrollTop, height: node.clientHeight, full: node.scrollHeight,
      }));
      assert.ok(scroll.top > 0 && scroll.full > scroll.height);
      await assertNativeRowsUntouched(f.page);
      assert.deepEqual(f.errors, []);
      await mkdir("../../target/provider-menu", { recursive: true });
      await f.page.screenshot({ path: "../../target/provider-menu/narrow.png" });
    } finally { await f.close(); }
  });

  it("官方/API 往返、键盘操作、请求期间菜单重建与失败重试", async () => {
    const f = await fixture(455, 700);
    try {
      const official = () => f.page.locator('.codex-plus-direct-provider-select[data-provider-id="channel-1"]');
      await official().focus();
      await f.page.keyboard.press("Enter");
      await f.page.locator('[data-provider-id="channel-1"][aria-pressed="true"]').waitFor();
      await f.page.evaluate(() => {
        const w = window as any;
        w.fixturePending = true;
      });
      await f.page.locator('.codex-plus-direct-provider-select[data-provider-id="channel-0"]').click();
      await f.page.evaluate(() => {
        const w = window as any;
        w.fixtureMountMenu();
        w.__codexPlusModelPickerGroupsRuntime.scan();
      });
      assert.equal(await f.page.locator(".codex-plus-direct-provider-select:disabled").count(), 8);
      assert.equal(await f.page.evaluate(() => (window as any).fixtureSwitches.length), 2);
      await f.page.evaluate(() => { (window as any).fixtureResolve(); });
      await f.page.locator('[data-provider-id="channel-0"][aria-pressed="true"]').waitFor();
      await f.page.evaluate(() => {
        const w = window as any;
        w.fixturePending = false;
        w.fixtureFail = true;
      });
      await official().click();
      await f.page.getByRole("status").filter({ hasText: "fixture switch failed" }).waitFor();
      assert.equal(await f.page.locator('[data-provider-id="channel-0"][aria-pressed="true"]').count(), 1);
      assert.equal(await f.page.locator(".codex-plus-direct-provider-select:disabled").count(), 0);
      await f.page.evaluate(() => { (window as any).fixtureFail = false; });
      await official().click();
      await f.page.locator('[data-provider-id="channel-1"][aria-pressed="true"]').waitFor();
      await assertNativeRowsUntouched(f.page);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("选择模型下显示官方通道，点击模型同时切换额度并调用当前原生选择器", async () => {
    for (const mode of ["list", "icons"]) {
      const f = await fixture(340, 600);
      try {
        if (mode === "list") await f.page.getByRole("button", { name: "切换为列表视图", exact: true }).click();
        const section = f.page.getByRole("group", { name: "官方通道模型", exact: true });
        assert.equal(await section.locator("button").count(), 2);
        assert.equal(await section.locator("button").first().textContent(), "shared-model");
        const ordering = await f.page.evaluate(() => {
          const heading = document.querySelector("#native-model-title")!.getBoundingClientRect();
          const models = document.querySelector(".codex-plus-official-model-choices")!.getBoundingClientRect();
          return { heading: heading.bottom, models: models.top };
        });
        assert.ok(ordering.models >= ordering.heading, JSON.stringify(ordering));
        const model = section.locator('button[data-model="channel-1-model"]');
        await model.scrollIntoViewIfNeeded();
        await model.focus();
        await f.page.keyboard.press("Enter");
        await f.page.locator('.codex-plus-direct-provider-select[data-provider-id="channel-1"][aria-pressed="true"]').waitFor();
        assert.equal(await f.page.evaluate(() => (window as any).fixtureState.model), "channel-1-model");
        assert.deepEqual(await f.page.evaluate(() => (window as any).fixtureSwitches.at(-1)), {
          path: "/relay-profile/select", payload: { profileId: "profile-1", channel: "official", model: "channel-1-model" },
        });
        await assertNativeRowsUntouched(f.page);
        assert.deepEqual(f.errors, []);
        if (mode === "list") await f.page.screenshot({ path: "../../target/provider-menu/official-models.png" });
      } finally { await f.close(); }
    }
  });
});
