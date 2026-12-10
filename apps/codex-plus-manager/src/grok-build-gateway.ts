export const GROK_BUILD_AGENT = "grok-build";

/** 保留反代前缀，并沿用后端为该 Agent 给出的网关路径。 */
export function grokBuildPublicBaseUrl(publicRoot: string, localAgentRoot: string): string | null {
  try {
    const url = new URL(publicRoot.trim());
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
      || host === "localhost" || host.endsWith(".localhost") || host.startsWith("127.") || host === "[::1]") {
      return null;
    }
    const route = `${new URL(localAgentRoot).pathname.replace(/\/+$/, "")}/v1`;
    const prefix = url.pathname.replace(/\/+$/, "");
    url.pathname = prefix.endsWith("/v1") ? prefix : `${prefix}${route}`;
    return url.href;
  } catch {
    return null;
  }
}
