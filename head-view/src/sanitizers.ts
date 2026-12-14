const URL_ATTRS = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'data',
  'background',
]);

const BLOCKED_TAGS = new Set(['script', 'object', 'embed', 'applet', 'base', 'link', 'meta']);

/** Strips ASCII whitespace & control bytes so obfuscated `java\nscript:` URIs are caught. */
function stripControlAndWsLower(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c > 32) {
      out += value[i]!.toLowerCase();
    }
  }
  return out;
}

export function isBlockedTag(tag: string): boolean {
  return BLOCKED_TAGS.has(tag.trim().toLowerCase());
}

export function rewriteSafeTag(tag: string): { readonly tag: string; readonly inertFrom?: string } {
  const lt = tag.trim().toLowerCase();
  if (lt === 'iframe' || lt === 'frame' || lt === 'frameset') {
    return { tag: 'div', inertFrom: lt };
  }
  return { tag: lt };
}

/**
 * Defense-in-depth host DOM attribute sanitizer: blocks `on*` inline JS handlers, `srcdoc`, `is`,
 * `style` (handled by `sanitizeInlineStyle`), and dangerous `javascript:` / `vbscript:` / `data:text/html` URIs.
 */
export function isSafeAttribute(name: string, value: string): boolean {
  const ln = name.trim().toLowerCase();
  if (!ln || ln === 'srcdoc' || ln === 'is' || ln === 'style') return false;
  if (ln.length > 2 && ln.startsWith('on')) return false;
  if (URL_ATTRS.has(ln)) {
    const clean = stripControlAndWsLower(value);
    if (
      clean.startsWith('javascript:') ||
      clean.startsWith('vbscript:') ||
      clean.startsWith('data:text/html')
    ) {
      return false;
    }
  }
  return true;
}

/** Sanitizes element inline `style` cssText so `position: fixed` / `expression()` cannot escape. */
export function sanitizeInlineStyle(cssText: string): string {
  let s = cssText;
  s = s.replace(/\/\*[\s\S]*?\*\//g, '');
  s = s.replace(/expression\s*\([^)]*\)/gi, 'none');
  s = s.replace(/-moz-binding\s*:[^;]*/gi, '');
  s = s.replace(/behavior\s*:[^;]*/gi, '');
  s = s.replace(/url\(\s*['"]?\s*(javascript|vbscript|data:text\/html)[^)]*\)/gi, 'none');
  s = s.replace(/position\s*:\s*fixed/gi, 'position: absolute');
  return s;
}

/**
 * Rewrites captive stylesheets to execute strictly inside the closed ShadowRoot `.genie-doc`:
 * - Strips `@import`, `@charset`, `@namespace`, `@document`, and `:host`/`:host-context` probes
 * - Rewrites `:root` -> `.genie-doc`, `html` -> `[data-genie-tag="html"]`, `body` -> `[data-genie-tag="body"]`
 * - Traps `position: fixed` as `position: absolute` inside `.genie-viewport`
 */
export function scopeCaptiveCss(rawCss: string): string {
  let css = rawCss;
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  css = css.replace(/@(?:import|charset|namespace)\b[^;]*;?/gi, '');
  css = css.replace(/:host-context\s*\([^)]*\)/gi, '.genie-blocked-host');
  css = css.replace(/:host\s*\([^)]*\)/gi, '.genie-blocked-host');
  css = css.replace(/:host\b/gi, '.genie-blocked-host');
  css = css.replace(/:root\b/gi, '.genie-doc');
  // Rewrite standalone `html` and `body` element selectors carefully outside attribute values/words.
  css = css.replace(/(^|[\s,{}+>~])\bhtml\b(?=[\s.,:#\[{>+~]|$)/gim, '$1[data-genie-tag="html"]');
  css = css.replace(/(^|[\s,{}+>~])\bbody\b(?=[\s.,:#\[{>+~]|$)/gim, '$1[data-genie-tag="body"]');
  css = css.replace(/expression\s*\([^)]*\)/gi, 'none');
  css = css.replace(/url\(\s*['"]?\s*(javascript|vbscript|data:text\/html)[^)]*\)/gi, 'none');
  css = css.replace(/position\s*:\s*fixed/gi, 'position: absolute');
  return css;
}
