import assert from "node:assert/strict";
import test from "node:test";
import { GROK_BUILD_AGENT, grokBuildPublicBaseUrl } from "./grok-build-gateway.ts";

const local = `http://127.0.0.1:57321/gw/${GROK_BUILD_AGENT}`;

test("Grok Build 的 HTTPS 配置支持网关域名、反代前缀和完整的 v1 地址", () => {
  assert.equal(grokBuildPublicBaseUrl("https://example.com/", local), "https://example.com/gw/grok-build/v1");
  assert.equal(grokBuildPublicBaseUrl("https://example.com/rosecode/", local), "https://example.com/rosecode/gw/grok-build/v1");
  assert.equal(grokBuildPublicBaseUrl("https://example.com/openai/v1/", local), "https://example.com/openai/v1");
});

test("Grok Build 的 HTTPS 地址排除回环、明文和 URL 中的凭据", () => {
  for (const root of ["", "http://example.com", "https://localhost", "https://127.1", "https://[::1]", "https://key@example.com", "https://example.com/?key=secret"]) {
    assert.equal(grokBuildPublicBaseUrl(root, local), null, root);
  }
});
