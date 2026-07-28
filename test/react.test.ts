import { describe, expect, it } from 'vitest';
import { createElement as h, createRenderer, type Props, type VNode } from '../src/index.js';
import { createRecordingHost } from './host.js';

const setup = () => {
  const host = createRecordingHost();
  return { host, r: createRenderer(host, host.root) };
};

describe('createElement', () => {
  it('builds plain-object trees and normalizes children', () => {
    const tree = h('div', { id: 'a' }, 'text', 42, null, false, ['x', h('b', null)]);
    expect(tree).toMatchObject({ kind: 'element', type: 'div', props: { id: 'a' } });
    expect(tree.kind === 'element' && tree.children.map((c) => c.kind)).toEqual([
      'text',
      'text',
      'text',
      'element',
    ]); // null/false dropped, arrays flattened, numbers stringified
  });

  it('key is lifted out of props', () => {
    const el = h('li', { key: 'k1', id: 'x' });
    expect(el.kind === 'element' && el.key).toBe('k1');
    expect(el.kind === 'element' && el.props).toEqual({ id: 'x' });
  });

  it('function components are called with props and children', () => {
    const Card = (props: Props & { children?: VNode[] }): VNode =>
      h('div', { class: 'card' }, props.title as string, ...(props.children ?? []));
    const out = h(Card, { title: 'Hi' }, h('p', null, 'body'));
    expect(out.kind === 'element' && out.props).toEqual({ class: 'card' });
  });
});

describe('mount', () => {
  it('renders a tree to the host', () => {
    const { host, r } = setup();
    r.render(h('ul', { class: 'list' }, h('li', null, 'a'), h('li', null, 'b')));
    expect(host.html()).toBe('<root><ul class="list"><li>a</li><li>b</li></ul></root>');
  });

  it('skips null/undefined/false props', () => {
    const { host, r } = setup();
    r.render(h('input', { disabled: false, value: null, id: 'x' }));
    expect(host.html()).toBe('<root><input id="x"></input></root>');
  });
});

describe('patch: minimal mutations', () => {
  it('a text change is exactly one setText, no rebuilds', () => {
    const { host, r } = setup();
    r.render(h('div', null, h('span', null, 'hello')));
    host.reset();
    r.render(h('div', null, h('span', null, 'world')));
    expect(host.ops).toEqual(['setText:hello->world']);
    expect(host.html()).toBe('<root><div><span>world</span></div></root>');
  });

  it('prop changes set only what differs and remove what vanished', () => {
    const { host, r } = setup();
    r.render(h('div', { id: 'a', class: 'x', title: 'keep' }));
    host.reset();
    r.render(h('div', { id: 'b', title: 'keep' }));
    expect(host.ops).toEqual(['setAttr:div:id=b', 'removeAttr:div:class']);
  });

  it('a different element type replaces the node', () => {
    const { host, r } = setup();
    r.render(h('div', null, 'x'));
    host.reset();
    r.render(h('span', null, 'x'));
    expect(host.ops.filter((o) => o.startsWith('create'))).toContain('create:span');
    expect(host.html()).toBe('<root><span>x</span></root>');
  });

  it('element ↔ text swaps replace correctly', () => {
    const { host, r } = setup();
    r.render(h('div', null, h('b', null, 'bold')));
    r.render(h('div', null, 'plain'));
    expect(host.html()).toBe('<root><div>plain</div></root>');
  });

  it('appends and removes trailing children', () => {
    const { host, r } = setup();
    r.render(h('ul', null, h('li', null, 'a')));
    r.render(h('ul', null, h('li', null, 'a'), h('li', null, 'b')));
    expect(host.html()).toBe('<root><ul><li>a</li><li>b</li></ul></root>');
    r.render(h('ul', null, h('li', null, 'a')));
    expect(host.html()).toBe('<root><ul><li>a</li></ul></root>');
  });
});

describe('keyed reconciliation', () => {
  const list = (...keys: string[]): VNode =>
    h('ul', null, ...keys.map((k) => h('li', { key: k }, k)));

  it('reordering moves nodes instead of recreating them', () => {
    const { host, r } = setup();
    r.render(list('a', 'b', 'c'));
    const before = [...host.root.childNodes[0]!.childNodes];
    host.reset();
    r.render(list('c', 'a', 'b'));
    expect(host.html()).toBe('<root><ul><li>c</li><li>a</li><li>b</li></ul></root>');
    // No new <li> elements were created — the same host nodes moved.
    expect(host.ops.filter((o) => o === 'create:li')).toHaveLength(0);
    const after = host.root.childNodes[0]!.childNodes;
    expect(after[0]).toBe(before[2]);
    expect(after[1]).toBe(before[0]);
  });

  it('prepending creates exactly one node', () => {
    const { host, r } = setup();
    r.render(list('a', 'b'));
    host.reset();
    r.render(list('new', 'a', 'b'));
    expect(host.ops.filter((o) => o === 'create:li')).toHaveLength(1);
    expect(host.html()).toBe('<root><ul><li>new</li><li>a</li><li>b</li></ul></root>');
  });

  it('removing from the middle keeps the survivors', () => {
    const { host, r } = setup();
    r.render(list('a', 'b', 'c'));
    const before = [...host.root.childNodes[0]!.childNodes];
    r.render(list('a', 'c'));
    expect(host.html()).toBe('<root><ul><li>a</li><li>c</li></ul></root>');
    const after = host.root.childNodes[0]!.childNodes;
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[2]); // c is the ORIGINAL c node
  });

  it('keyed nodes preserve their subtree state across moves', () => {
    const { host, r } = setup();
    const rows = (...ks: string[]): VNode =>
      h('ul', null, ...ks.map((k) => h('li', { key: k }, h('input', { value: k }))));
    r.render(rows('x', 'y'));
    const inputX = host.root.childNodes[0]!.childNodes[0]!.childNodes[0];
    r.render(rows('y', 'x'));
    const movedX = host.root.childNodes[0]!.childNodes[1]!.childNodes[0];
    expect(movedX).toBe(inputX); // same node object survived the reorder
  });

  it('keys on function components reconcile the returned element (codex P1)', () => {
    const { host, r } = setup();
    const Row = (props: Props): VNode => h('li', null, h('input', { value: props.id as string }));
    const rows = (...ids: string[]): VNode =>
      h('ul', null, ...ids.map((id) => h(Row, { key: id, id })));

    r.render(rows('a', 'b'));
    const inputA = host.root.childNodes[0]!.childNodes[0]!.childNodes[0];
    host.reset();
    r.render(rows('b', 'a'));
    // No new <li>: the keyed component nodes moved, keeping their subtrees.
    expect(host.ops.filter((o) => o === 'create:li')).toHaveLength(0);
    expect(host.root.childNodes[0]!.childNodes[1]!.childNodes[0]).toBe(inputA);
    // The key must not leak into rendered attributes.
    expect(host.html()).not.toContain('key=');
  });

  it('unkeyed children match by index', () => {
    const { host, r } = setup();
    r.render(h('ul', null, h('li', null, 'a'), h('li', null, 'b')));
    host.reset();
    r.render(h('ul', null, h('li', null, 'x'), h('li', null, 'b')));
    expect(host.ops).toEqual(['setText:a->x']); // only the first item changed
  });

  it('switching a child from unkeyed to keyed does not reuse it silently', () => {
    const { host, r } = setup();
    r.render(h('ul', null, h('li', null, 'plain')));
    r.render(h('ul', null, h('li', { key: 'k' }, 'keyed')));
    expect(host.html()).toBe('<root><ul><li>keyed</li></ul></root>');
    expect(host.root.childNodes[0]!.childNodes).toHaveLength(1);
  });
});

describe('realistic re-render', () => {
  it('a todo list survives adds, edits, reorders, and deletes', () => {
    const { host, r } = setup();
    const App = (items: Array<{ id: string; label: string }>): VNode =>
      h(
        'div',
        { class: 'app' },
        h('h1', null, `Todos (${items.length})`),
        h('ul', null, ...items.map((i) => h('li', { key: i.id }, i.label))),
      );

    r.render(App([{ id: '1', label: 'one' }, { id: '2', label: 'two' }]));
    expect(host.html()).toContain('<h1>Todos (2)</h1>');

    r.render(
      App([
        { id: '2', label: 'TWO' },
        { id: '3', label: 'three' },
        { id: '1', label: 'one' },
      ]),
    );
    expect(host.html()).toBe(
      '<root><div class="app"><h1>Todos (3)</h1>' +
        '<ul><li>TWO</li><li>three</li><li>one</li></ul></div></root>',
    );

    r.render(App([]));
    expect(host.html()).toBe('<root><div class="app"><h1>Todos (0)</h1><ul></ul></div></root>');
  });
});
