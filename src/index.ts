/**
 * tiny-react — a virtual DOM from scratch.
 *
 * The premise: describing UI is cheap, touching the DOM is expensive.
 * So render produces a tree of plain objects, and a DIFF turns the old
 * tree plus the new tree into the minimum set of real mutations.
 *
 *   createElement(type, props, ...children) → VNode (a plain object)
 *   mount(vnode, container)                 → build real nodes once
 *   patch(container, old, next)             → mutate only what changed
 *
 * The reconciliation rules, in the order they matter:
 *
 *   1. DIFFERENT TYPE → replace the node wholesale. React does this too;
 *      it's why changing <div> to <span> destroys state below.
 *   2. SAME TYPE → keep the node, diff props (set changed, remove gone)
 *      and recurse into children.
 *   3. KEYED CHILDREN → match old and new children by key, not index, so
 *      inserting at the front MOVES nodes instead of rewriting every one.
 *      Unkeyed lists fall back to index matching (and the README says why
 *      that's a footgun).
 *
 * The host is injectable: any object shaped like the DOM works. The test
 * suite passes a from-scratch implementation that RECORDS every
 * operation, so tests assert not just the final markup but that a
 * one-character text change performed exactly one mutation.
 */

export type Props = Record<string, unknown>;

export interface VElement {
  kind: 'element';
  type: string;
  props: Props;
  key?: string | number;
  children: VNode[];
}

export interface VText {
  kind: 'text';
  text: string;
}

export type VNode = VElement | VText;

export type Component = (props: Props & { children?: VNode[] }) => VNode;

type Child = VNode | string | number | null | undefined | boolean | Child[];

/** JSX-shaped factory. Function components are called during creation. */
export function createElement(
  type: string | Component,
  props: (Props & { key?: string | number }) | null,
  ...children: Child[]
): VNode {
  const flat = flatten(children);
  if (typeof type === 'function') {
    // A key on a COMPONENT belongs to the element it returns — leaving it
    // in props made keyed lists of components reconcile by index and lose
    // subtree state on reorder. (Codex P1.)
    const { key: componentKey, ...componentProps } = props ?? {};
    const rendered = type({ ...componentProps, children: flat });
    if (componentKey !== undefined && rendered.kind === 'element') {
      return { ...rendered, key: componentKey as string | number };
    }
    return rendered;
  }
  const { key, ...rest } = props ?? {};
  return {
    kind: 'element',
    type,
    props: rest,
    key: key as string | number | undefined,
    children: flat,
  };
}

export const text = (value: string): VText => ({ kind: 'text', text: value });

function flatten(children: Child[]): VNode[] {
  const out: VNode[] = [];
  const walk = (child: Child): void => {
    if (child === null || child === undefined || typeof child === 'boolean') return;
    if (Array.isArray(child)) {
      child.forEach(walk);
      return;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      out.push(text(String(child)));
      return;
    }
    out.push(child);
  };
  children.forEach(walk);
  return out;
}

// ---------------------------------------------------------------------------
// Host interface — any DOM-shaped object
// ---------------------------------------------------------------------------

export interface HostNode {
  nodeType: 'element' | 'text';
  parent: HostNode | null;
  childNodes: HostNode[];
  tag?: string;
  attributes?: Map<string, unknown>;
  textValue?: string;
}

export interface Host {
  createElement(tag: string): HostNode;
  createText(value: string): HostNode;
  setAttribute(node: HostNode, name: string, value: unknown): void;
  removeAttribute(node: HostNode, name: string): void;
  setText(node: HostNode, value: string): void;
  insert(parent: HostNode, node: HostNode, before: HostNode | null): void;
  remove(parent: HostNode, node: HostNode): void;
}

// ---------------------------------------------------------------------------
// Mount & patch
// ---------------------------------------------------------------------------

export function mount(host: Host, vnode: VNode): HostNode {
  if (vnode.kind === 'text') return host.createText(vnode.text);
  const node = host.createElement(vnode.type);
  for (const [name, value] of Object.entries(vnode.props)) {
    if (value !== undefined && value !== null && value !== false) {
      host.setAttribute(node, name, value);
    }
  }
  for (const child of vnode.children) {
    host.insert(node, mount(host, child), null);
  }
  return node;
}

/**
 * Patch `node` (currently rendering `oldVNode`) to match `newVNode`.
 * Returns the node now occupying that slot — the caller replaces its
 * reference when the node was swapped.
 */
export function patch(
  host: Host,
  parent: HostNode,
  node: HostNode,
  oldVNode: VNode,
  newVNode: VNode,
): HostNode {
  // Rule 1: incompatible → replace.
  if (oldVNode.kind !== newVNode.kind) return replace(host, parent, node, newVNode);
  if (oldVNode.kind === 'text' && newVNode.kind === 'text') {
    if (oldVNode.text !== newVNode.text) host.setText(node, newVNode.text);
    return node;
  }
  const oldEl = oldVNode as VElement;
  const newEl = newVNode as VElement;
  if (oldEl.type !== newEl.type) return replace(host, parent, node, newVNode);

  // Rule 2: same type → diff props, then children.
  patchProps(host, node, oldEl.props, newEl.props);
  patchChildren(host, node, oldEl.children, newEl.children);
  return node;
}

function replace(host: Host, parent: HostNode, node: HostNode, vnode: VNode): HostNode {
  const fresh = mount(host, vnode);
  const index = parent.childNodes.indexOf(node);
  const before = index === -1 ? null : (parent.childNodes[index + 1] ?? null);
  host.remove(parent, node);
  host.insert(parent, fresh, before);
  return fresh;
}

function patchProps(host: Host, node: HostNode, oldProps: Props, newProps: Props): void {
  for (const [name, value] of Object.entries(newProps)) {
    if (value === undefined || value === null || value === false) {
      if (name in oldProps) host.removeAttribute(node, name);
      continue;
    }
    if (!Object.is(oldProps[name], value)) host.setAttribute(node, name, value);
  }
  for (const name of Object.keys(oldProps)) {
    if (!(name in newProps)) host.removeAttribute(node, name);
  }
}

/**
 * Rule 3: keyed reconciliation. Children with keys are matched by key so
 * reordering MOVES existing nodes; unkeyed children match by position.
 */
function patchChildren(
  host: Host,
  parent: HostNode,
  oldChildren: VNode[],
  newChildren: VNode[],
): void {
  const oldNodes = [...parent.childNodes];
  const keyed = new Map<string | number, { vnode: VNode; node: HostNode }>();
  oldChildren.forEach((child, i) => {
    const key = child.kind === 'element' ? child.key : undefined;
    if (key !== undefined && oldNodes[i]) {
      keyed.set(key, { vnode: child, node: oldNodes[i]! });
    }
  });

  const used = new Set<HostNode>();
  const resulting: HostNode[] = [];

  newChildren.forEach((newChild, i) => {
    const key = newChild.kind === 'element' ? newChild.key : undefined;
    let matched: { vnode: VNode; node: HostNode } | undefined;
    if (key !== undefined) {
      matched = keyed.get(key);
    } else {
      const oldChild = oldChildren[i];
      const oldNode = oldNodes[i];
      // Only match positionally against an UNKEYED old child, so a keyed
      // node is never silently reused by an unkeyed one.
      if (oldChild && oldNode && !(oldChild.kind === 'element' && oldChild.key !== undefined)) {
        matched = { vnode: oldChild, node: oldNode };
      }
    }
    if (matched && !used.has(matched.node)) {
      used.add(matched.node);
      resulting.push(patch(host, parent, matched.node, matched.vnode, newChild));
    } else {
      resulting.push(mount(host, newChild));
    }
  });

  // Remove old nodes nothing claimed.
  for (const old of oldNodes) {
    if (!used.has(old) && old.parent === parent) host.remove(parent, old);
  }
  // Place children in their new order, moving only what is out of place.
  resulting.forEach((node, i) => {
    if (parent.childNodes[i] !== node) {
      host.insert(parent, node, parent.childNodes[i] ?? null);
    }
  });
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

export interface Renderer {
  render(vnode: VNode): void;
  /** The mounted root host node, or null before the first render. */
  current(): HostNode | null;
}

export function createRenderer(host: Host, container: HostNode): Renderer {
  let currentVNode: VNode | null = null;
  let currentNode: HostNode | null = null;
  return {
    render(vnode) {
      if (currentVNode === null || currentNode === null) {
        currentNode = mount(host, vnode);
        host.insert(container, currentNode, null);
      } else {
        currentNode = patch(host, container, currentNode, currentVNode, vnode);
      }
      currentVNode = vnode;
    },
    current: () => currentNode,
  };
}
