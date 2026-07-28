import type { Host, HostNode } from '../src/index.js';

/**
 * A from-scratch DOM-shaped host that RECORDS every mutation. No jsdom —
 * this is how the tests assert that a one-character text change performs
 * exactly one operation instead of rebuilding the tree.
 */
export interface RecordingHost extends Host {
  root: HostNode;
  ops: string[];
  html(node?: HostNode): string;
  reset(): void;
}

export function createRecordingHost(): RecordingHost {
  const ops: string[] = [];

  const node = (nodeType: 'element' | 'text', tag?: string, textValue?: string): HostNode => ({
    nodeType,
    parent: null,
    childNodes: [],
    tag,
    attributes: new Map(),
    textValue,
  });

  const root = node('element', 'root');

  const html = (n: HostNode = root): string => {
    if (n.nodeType === 'text') return n.textValue ?? '';
    const attrs = [...(n.attributes ?? new Map())]
      .map(([k, v]) => ` ${k}="${String(v)}"`)
      .join('');
    const inner = n.childNodes.map((c) => html(c)).join('');
    return `<${n.tag}${attrs}>${inner}</${n.tag}>`;
  };

  return {
    root,
    ops,
    html,
    reset: () => void (ops.length = 0),

    createElement(tag) {
      ops.push(`create:${tag}`);
      return node('element', tag);
    },
    createText(value) {
      ops.push(`createText:${value}`);
      return node('text', undefined, value);
    },
    setAttribute(n, name, value) {
      ops.push(`setAttr:${n.tag}:${name}=${String(value)}`);
      n.attributes!.set(name, value);
    },
    removeAttribute(n, name) {
      ops.push(`removeAttr:${n.tag}:${name}`);
      n.attributes!.delete(name);
    },
    setText(n, value) {
      ops.push(`setText:${n.textValue}->${value}`);
      n.textValue = value;
    },
    insert(parent, n, before) {
      // Moving an existing node: detach first, like the real DOM.
      if (n.parent) {
        const i = n.parent.childNodes.indexOf(n);
        if (i !== -1) n.parent.childNodes.splice(i, 1);
      }
      const index = before ? parent.childNodes.indexOf(before) : -1;
      if (index === -1) parent.childNodes.push(n);
      else parent.childNodes.splice(index, 0, n);
      n.parent = parent;
      ops.push(`insert:${label(n)}${before ? ` before ${label(before)}` : ''}`);
    },
    remove(parent, n) {
      const i = parent.childNodes.indexOf(n);
      if (i !== -1) parent.childNodes.splice(i, 1);
      n.parent = null;
      ops.push(`remove:${label(n)}`);
    },
  };
}

const label = (n: HostNode): string =>
  n.nodeType === 'text' ? `#${n.textValue}` : (n.tag ?? '?');
