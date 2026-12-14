import type { HostElementLike, HostNodeLike, HostShadowRootLike } from './protocol.js';

/**
 * Checks strictly by walking `parentNode` whether [node] resides inside [root] or [shadow].
 * Never trusts foreign/parent elements even if passed arbitrary references.
 */
export function isStrictlyContainedInCaptiveTree(
  node: HostNodeLike | null | undefined,
  docRoot: HostElementLike,
  shadowRoot: HostShadowRootLike,
): boolean {
  if (!node || typeof node !== 'object') return false;
  let cur: HostNodeLike | null = node;
  let steps = 0;
  while (cur && steps < 100000) {
    if (cur === docRoot || cur === shadowRoot) return true;
    cur = cur.parentNode ?? null;
    steps += 1;
  }
  return false;
}

/**
 * Bidirectional fail-closed Opaque Handle Table isolating mirrored Shadow DOM nodes from the host.
 * Any handle `<= 0`, unknown handle, or foreign host-page DOM node resolves to `null`.
 */
export class OpaqueHandleTable {
  private readonly idToNode = new Map<number, HostNodeLike>();
  private nodeToId = new WeakMap<HostNodeLike, number>();
  private readonly docRoot: HostElementLike;
  private readonly shadowRoot: HostShadowRootLike;

  constructor(docRoot: HostElementLike, shadowRoot: HostShadowRootLike) {
    this.docRoot = docRoot;
    this.shadowRoot = shadowRoot;
    this.bindRoot();
  }

  bindRoot(): void {
    this.idToNode.set(1, this.docRoot);
    this.nodeToId.set(this.docRoot, 1);
  }

  reset(): void {
    this.idToNode.clear();
    this.nodeToId = new WeakMap<HostNodeLike, number>();
    this.bindRoot();
  }

  /** Registers newly created node under handle `>= 2`; refuses handle `<= 1` or escaped nodes. */
  registerCreatedNode(handle: number, node: HostNodeLike): boolean {
    if (!Number.isInteger(handle) || handle < 2) return false;
    this.idToNode.set(handle, node);
    this.nodeToId.set(node, handle);
    return true;
  }

  removeNode(handle: number): void {
    if (!Number.isInteger(handle) || handle < 2) return;
    const node = this.idToNode.get(handle);
    if (node) {
      this.nodeToId.delete(node);
    }
    this.idToNode.delete(handle);
  }

  /** Resolves an opaque handle strictly to a captive Shadow DOM node (never host nodes). */
  resolveNode(handle: number, requireAttached = false): HostNodeLike | null {
    if (!Number.isInteger(handle) || handle < 1) return null;
    const node = this.idToNode.get(handle);
    if (!node) return null;
    if (handle === 1) return this.docRoot;
    if (requireAttached && !isStrictlyContainedInCaptiveTree(node, this.docRoot, this.shadowRoot)) {
      return null;
    }
    return node;
  }

  resolveElement(handle: number, requireAttached = false): HostElementLike | null {
    const n = this.resolveNode(handle, requireAttached);
    if (!n || n.nodeType !== 1) return null;
    return n as HostElementLike;
  }

  /** Returns opaque captive handle ID for [node], or `null` if foreign/host-page node! */
  resolveHandle(node: unknown): number | null {
    if (!node || typeof node !== 'object') return null;
    const candidate = node as HostNodeLike;
    const id = this.nodeToId.get(candidate);
    if (id === undefined || id < 1) return null;
    if (!isStrictlyContainedInCaptiveTree(candidate, this.docRoot, this.shadowRoot)) {
      return null;
    }
    return id;
  }

  get size(): number {
    return this.idToNode.size;
  }
}
