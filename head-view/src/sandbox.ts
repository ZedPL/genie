import type {
  HostContainerLike,
  HostDocumentLike,
  HostElementLike,
  HostShadowRootLike,
} from './protocol.js';
import { scopeCaptiveCss } from './sanitizers.js';

export const CAPTIVE_SANDBOX_BASE_CSS = [
  ':host { display: block; contain: layout style size paint; isolation: isolate; }',
  '.genie-viewport {',
  '  all: initial;',
  '  display: block;',
  '  position: relative;',
  '  width: 100%;',
  '  height: 100%;',
  '  overflow: auto;',
  '  contain: layout style size paint;',
  '  isolation: isolate;',
  '  transform: translateZ(0);',
  '  box-sizing: border-box;',
  '  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
  '  font-size: 16px;',
  '  line-height: 1.4;',
  '  color: #111111;',
  '  background: #ffffff;',
  '}',
  '.genie-doc { display: block; position: relative; min-height: 100%; box-sizing: border-box; }',
  '[data-genie-tag="html"], [data-genie-tag="body"] { display: block; margin: 0; }',
  '[data-genie-tag="body"] { margin: 8px; }',
].join('\n');

export interface IsolatedSandbox {
  readonly shadowRoot: HostShadowRootLike;
  readonly doc: HostDocumentLike;
  readonly viewport: HostElementLike;
  readonly docRoot: HostElementLike;
  readonly baseStyleEl: HostElementLike;
  readonly captiveStyleEl: HostElementLike;
  setCaptiveStylesheet(rawCss: string): void;
  getAppliedScopedCss(): string;
}

/**
 * Mounts an encapsulated `mode: 'closed'` Shadow DOM sandbox inside [container].
 * Uses `all: initial`, CSS `contain: layout style size paint`, and `transform: translateZ(0)`
 * so captive layout, fonts, styles, and `position: fixed` overlays cannot escape into the host page.
 */
export function createIsolatedSandbox(container: HostContainerLike): IsolatedSandbox {
  const doc = container.ownerDocument;
  const shadowRoot = container.attachShadow({ mode: 'closed' });

  const baseStyleEl = doc.createElement('style');
  baseStyleEl.setAttribute('data-genie-internal', 'base');
  baseStyleEl.textContent = CAPTIVE_SANDBOX_BASE_CSS;
  shadowRoot.appendChild(baseStyleEl);

  const captiveStyleEl = doc.createElement('style');
  captiveStyleEl.setAttribute('data-genie-internal', 'captive');
  captiveStyleEl.textContent = '';
  shadowRoot.appendChild(captiveStyleEl);

  const viewport = doc.createElement('div');
  viewport.className = 'genie-viewport';
  viewport.setAttribute('data-genie-viewport', '1');

  const docRoot = doc.createElement('div');
  docRoot.className = 'genie-doc';
  docRoot.setAttribute('data-genie-root', '1');
  viewport.appendChild(docRoot);
  shadowRoot.appendChild(viewport);

  return {
    shadowRoot,
    doc,
    viewport,
    docRoot,
    baseStyleEl,
    captiveStyleEl,
    setCaptiveStylesheet(rawCss: string): void {
      captiveStyleEl.textContent = scopeCaptiveCss(rawCss);
    },
    getAppliedScopedCss(): string {
      return captiveStyleEl.textContent ?? '';
    },
  };
}
