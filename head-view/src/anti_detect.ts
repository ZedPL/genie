import type { EngineTransport } from './protocol.js';

export interface TransparencyAuditResult {
  readonly passed: boolean;
  readonly webdriverFalse: boolean;
  readonly topIsSelf: boolean;
  readonly parentIsSelf: boolean;
  readonly frameElementNull: boolean;
  readonly looksLikeChrome: boolean;
  readonly noLeakedHostGlobals: boolean;
}

/**
 * Audits inside the Genie captive JS environment that the guest page cannot detect
 * headless/captive/Wasm/Head-View embedding (`navigator.webdriver === false`, `window.top === self`,
 * `window.frameElement === null`, Chrome UA, zero shim globals).
 */
export async function auditCaptiveTransparency(
  transport: EngineTransport,
): Promise<TransparencyAuditResult> {
  const checks = [
    ['webdriverFalse', 'navigator.webdriver === false'],
    ['topIsSelf', 'window.top === window.self'],
    ['parentIsSelf', 'window.parent === window.self'],
    ['frameElementNull', 'window.frameElement === null'],
    ['looksLikeChrome', "navigator.userAgent.indexOf('Chrome/') >= 0"],
    [
      'noLeakedHostGlobals',
      "typeof window.__genie === 'undefined' && typeof window.GenieHeadView === 'undefined'",
    ],
  ] as const;

  const results: Record<string, boolean> = {};
  for (const [key, code] of checks) {
    const r = await transport.send({ op: 'eval', code });
    results[key] = r.ok && r.output === 'true';
  }

  const webdriverFalse = results['webdriverFalse'] ?? false;
  const topIsSelf = results['topIsSelf'] ?? false;
  const parentIsSelf = results['parentIsSelf'] ?? false;
  const frameElementNull = results['frameElementNull'] ?? false;
  const looksLikeChrome = results['looksLikeChrome'] ?? false;
  const noLeakedHostGlobals = results['noLeakedHostGlobals'] ?? false;

  return {
    passed:
      webdriverFalse &&
      topIsSelf &&
      parentIsSelf &&
      frameElementNull &&
      looksLikeChrome &&
      noLeakedHostGlobals,
    webdriverFalse,
    topIsSelf,
    parentIsSelf,
    frameElementNull,
    looksLikeChrome,
    noLeakedHostGlobals,
  };
}
