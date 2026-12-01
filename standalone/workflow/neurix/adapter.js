/**
 * Neurix adapter preamble, prepended to every ported Code node.
 *
 * The node bodies themselves are the n8n sources, unchanged, so the matcher
 * that runs on Neurix is the same one `matcher-parity.test.mjs` checks. Two
 * things genuinely differ between the engines and are bridged here rather
 * than forked into the shared files:
 *
 *   1. An HttpRequest node outputs `{ status, body }`, so every tool response
 *      sits one level deeper than it does in n8n. Reading `$json.data` there
 *      gives undefined here, which coerces quietly to an empty match rather
 *      than failing - exactly the silent-success failure Neurix is known for.
 *      `__unwrap` removes that level and leaves a non-HTTP item alone.
 *
 *   2. `$('Node Name')` resolves through `ctx.__nodeNameToId__`. Verified on
 *      this instance: the name accessor exists, but `$trigger` does not bind
 *      inside a Code node, so the webhook item is read by name like any other.
 *
 * A name that did not run resolves to an empty list rather than throwing, so
 * `toolData()` picks the FX node when the live tool was gated out, and the
 * live one otherwise, with the same shared source that runs on n8n.
 */
const __unwrap = (j) =>
  j && typeof j === 'object' && 'status' in j && 'body' in j ? j.body : j;

const __items = (name) => {
  const id = (ctx.__nodeNameToId__ || {})[name] || name;
  return (ctx[id] || []).map((v) => ({ json: __unwrap(v && v.json) }));
};

const $ = (name) => ({
  first: () => __items(name)[0],
  all: () => __items(name),
});

/**
 * The node feeding this one, named at build time. A fixture gate gives a node
 * TWO possible feeds - the live tool and the FX stand-in - and exactly one of
 * them runs. A name that did not run resolves to an empty list here rather
 * than throwing, so the build names both and the first non-empty one wins.
 */
const __upstream = (names) => {
  for (const n of [].concat(names)) {
    const items = __items(n);
    if (items.length) return items;
  }
  return [];
};

const $input = {
  all: () => __upstream(__UPSTREAM__),
  first: () => __upstream(__UPSTREAM__)[0],
};
