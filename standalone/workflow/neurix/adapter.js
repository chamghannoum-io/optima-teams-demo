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
 * `toolData()`'s fixture fallback stays harmless with the FX nodes not ported.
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

/** The node feeding this one, named at build time. */
const $input = {
  all: () => __items(__UPSTREAM__),
  first: () => __items(__UPSTREAM__)[0],
};
