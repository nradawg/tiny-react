# tiny-react

A virtual DOM from scratch in TypeScript — `createElement`, keyed reconciliation, targeted patching, function components. Host-agnostic: the tests drive a **from-scratch DOM that records every mutation**, so they assert not just the resulting markup but exactly how many operations it took.

Part of a build-your-own-x series: rebuild the tool to understand the tool.

```ts
import { createElement as h, createRenderer } from 'tiny-react-vdom';

const r = createRenderer(host, container);
r.render(h('ul', null, items.map((i) => h('li', { key: i.id }, i.label))));
r.render(h('ul', null, reordered.map((i) => h('li', { key: i.id }, i.label))));
// nodes MOVE — zero elements created
```

## The premise

Describing UI is cheap; touching the DOM is expensive. So render produces plain objects, and a diff turns *old tree + new tree* into the minimum set of real mutations. Three rules, in the order they matter:

1. **Different type → replace wholesale.** This is why swapping `<div>` for `<span>` destroys state below it in React too.
2. **Same type → keep the node.** Diff props (set what changed, remove what vanished), then recurse into children. A one-character text change performs exactly one `setText` — there's a test asserting the op log equals `['setText:hello->world']`.
3. **Keyed children match by key, not index.** Prepending to a list creates *one* node instead of rewriting all of them; reordering moves existing nodes, and their subtrees (focus, scroll position, uncontrolled input values) survive. A test proves the identical host node object comes back after a reorder.

## The testing approach is the interesting part

No jsdom. `test/host.ts` is a ~70-line DOM-shaped object that logs `create`, `setAttr`, `setText`, `insert`, `remove`. That makes performance claims *testable*: "prepending creates exactly one `<li>`" is an assertion, not a comment. It also proves the renderer is genuinely host-agnostic — the same code would drive a canvas, a terminal, or a native view tree.

## What the adversarial review caught

**P1 — keys didn't survive function components.** `items.map(i => h(Row, { key: i.id }))` passed `key` through as an ordinary prop, so the returned element was *unkeyed*: reordering fell back to index matching and silently lost subtree state. Keys are now lifted off component props and applied to the returned element. Regression-tested by reordering a list of components and asserting the same `<input>` node object moved, with no `key` leaking into rendered attributes.

## Deliberately out of scope

Hooks/state, event delegation, fragments, portals, suspense, the fiber scheduler. This is the reconciliation core — the part worth understanding before any of that makes sense.

## Test

```bash
npm install
npm test   # 18 tests: op-count assertions, keyed moves, identity preservation
```

## License

MIT
