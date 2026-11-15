# Changelog

## Unreleased

### Tooling

- **Moved off Deno.** Node LTS is the dev runtime and the CI gate (GitHub Actions); pnpm,
  `node:test`, Biome and `tsc` replace `deno test`, `deno fmt` / `deno lint` and the
  `scripts/build-npm.ts` build. `package.json` is the manifest of record; `deno.json` and
  `deno.lock` are gone. The source changes do not change behavior: the `Condition` and
  `Expression` constructors declare their public fields explicitly instead of through
  parameter properties, which Node's type stripping cannot run; internal `any`s are typed;
  and the indexed reads in `restore()` / `toString()` are rewritten so they type-check
  under `noUncheckedIndexedAccess` without non-null assertions.
- **Still on npm and JSR.** npm gets `dist/` built by `tsc`; JSR keeps getting the `.ts`
  source from `jsr.json`, which has no version of its own (`publish:jsr` passes
  `--set-version` from `package.json`). `pnpm run test:deno` runs the same suite on Deno
  before every JSR publish. JSR now gets only `src/` and the docs; 1.11.1 shipped the
  whole working tree (tests, build script, `mcp.ts`, `deno.lock`, local editor settings).
- **npm package shape.** The `exports` condition is `default` (was `import`);
  `sideEffects: false`; `CHANGELOG.md` is now packed, `CLAUDE.md` no longer is. The built
  JavaScript behaves as 1.11.1 (the test suite passes against both builds); it differs in
  line wrapping and in `tsc` aliasing the `Condition` class inside its own body. The
  `.d.ts` files are identical apart from re-exporting `./condition.ts` etc. (was
  `./condition.js`), which TypeScript 5.9 and 7 resolve to the sibling `.d.ts` under both
  `bundler` and `nodenext` resolution.

## 1.11.1 (2026-11-15)

### Leading `andNot` / `orNot`, and skipped empty sub-conditions

Two `toString()` bugs that rendered a filter other than the one that was built
([#1](https://github.com/marianmeres/condition-builder/issues/1)).

- **A leading `andNot` / `orNot` lost its `not`.**
  `new Condition().andNot("deleted", OPERATOR.eq, true)` rendered `deleted=true`; it now
  renders `not deleted=true`. The same goes for a sub-condition
  (`.andNot(new Condition()...)` renders `not (...)`), at every nesting level, and for the
  first block that renders when only empty sub-conditions precede it.
- **A skipped empty sub-condition passed its join operator on to the next block.**
  `.and(a).or(new Condition()).and(b)` rendered `a or b`, and
  `.and(a).andNot(new Condition()).or(c)` rendered `a and not c`, negating a block that
  was never negated. An empty sub-condition is now skipped together with the operator it
  was added with, and every other block keeps its own: `a and b`, `a or c`.

**Dump format.** A dump stores each block's join operator on the _preceding_ entry, so the
first block's operator had nowhere to go and was lost as soon as a second block was added.
A first entry added via `andNot` / `orNot` now carries `not: true`:

```json
[
	{
		"operator": "and",
		"expression": { "key": "a", "operator": "eq", "value": 1 },
		"not": true
	},
	{ "operator": "and", "expression": { "key": "b", "operator": "eq", "value": 2 } }
]
```

Nothing else about the format changed: a condition that does not start with a negation
dumps byte-for-byte as before. `ConditionDump` entries gained the optional
`not?: boolean`.

`restore()` negates the first entry only when it carries `not: true`. A `not` that is not
a boolean, or `not: true` on any entry but the first, throws a `TypeError` (ignoring it
would render the opposite filter).

**BC notes:**

- **Output changes for code that starts a condition with `andNot` / `orNot`**, and for
  code that adds a block right after an empty sub-condition with a different join
  operator. Both used to render the wrong filter; review such call sites if anything
  downstream compensated for it.
- **Dumps written by earlier versions restore and render as before**, with the one
  exception below. In particular the first entry's `operator` is never read as a negation:
  it is the join to the next entry or, in a single-entry dump, a placeholder, and
  condition-parser writes `andNot` / `orNot` there for a negated single-term group such as
  `a:b and not (c:d)`. So an older dump of a condition that started with `andNot` /
  `orNot` keeps rendering without the `not`: with two or more entries the negation was
  never stored, and with one entry it cannot be told apart from a placeholder. Rebuild
  such dumps from their source.
- The exception: an older dump that holds an empty sub-condition followed by another block
  now renders that block with its own operator, as described above.
- Code that reads a `ConditionDump` itself instead of going through `restore()` has to
  learn the `not` flag to honor a leading negation.
- A rejected add (the validator throws) no longer overwrites the previous entry's join
  operator.

## 1.11.0 (2026-07-17)

### `Condition.restore()` input validation

`restore()` now validates the dump shape and throws a `TypeError` on invalid data (as its
docs always claimed), instead of silently corrupting output — potentially into SQL. Newly
rejected (all previously _silent-corruption_ paths):

- `expression` wrapped in an array — `expression: [{ key, ... }]` — a hand-authoring
  mistake once shown in condition-parser's README; used to render literal `undefined`s
- `expression` as a primitive, or any value missing a string `key`
  (missing/typo-ed/non-string `key`); used to render literal `undefined`s
- non-array dump content that happens to expose `.entries()` (`Map`, TypedArrays,
  duck-typed objects); used to silently produce an **empty** condition — which renders
  `""`, i.e. a match-everything WHERE
- a join operator that names a callable `Condition` member (`"toString"`, `"toJSON"`,
  `"dump"`, `"isEmpty"`, …); used to silently **drop** entries — including subsequent
  perfectly valid ones

Inputs that were already throwing (with unhelpful native messages like
`content.entries is not a function` / `cond[method] is not a function`) now throw clear
`TypeError`s: other non-array dump content, and other invalid join operators at entries
where they are actually replayed.

**BC notes:** every valid `ConditionDump` restores exactly as before. Custom (string)
operators, missing/`undefined` `operator` or `value` members (valueless/unary expressions;
JSON drops `undefined` values), an invalid/missing join operator on the _last_ entry (an
unused placeholder), and any key-value-shaped `expression` carrying a string `key`
(including live `Expression` instances in object-form dumps, or exotic contexts produced
by condition-parser `transform`/`preAddHook` hooks) all still restore fine. The only
nominally-working input now rejected is a non-string truthy `key` (e.g. `key: 123` or
`new String("a")`), which violates the published `ExpressionContext` type (`key: string`).

## 1.10.0 (2026-04-18)

### Audit fixes

Comprehensive audit of the package uncovered several bugs, design flaws, and missing
features. All items below are shipped in a single change.

#### New features

- **`pgRenderers`** — ready-made PostgreSQL render preset that double-quotes identifiers
  and single-quote-escapes string literals, with native handling of `null`, booleans,
  numbers, and bigints.
- **`pgParameterized(startIndex?)`** — factory that returns render options emitting `$1`,
  `$2`, … placeholders and a shared `params` array. Values never touch the SQL string,
  which removes escaping from the trust-critical path entirely. **This is the recommended
  way to build queries from untrusted input.**
- **`pgLiteral`**, **`pgQuoteIdentifier`** — the building blocks behind `pgRenderers`,
  exported for ad-hoc use.
- **`LIST_OPERATORS`** — exported `Set` of operators that treat array values as
  list-literals (`in`, `nin`).
- **`Condition.prototype.isEmpty()`** — returns `true` for conditions with no non-empty
  expressions or sub-conditions (recursive).

#### Bug fixes

- **Sub-condition `options` are no longer mutated on attach.** Previously `main.and(sub)`
  would overwrite `sub.options` with `main.options`, so any later `sub.and(...)` call
  unexpectedly ran `main`'s validator instead of `sub`'s. Options now propagate lazily at
  render time.
- **`toString()` renders sub-conditions once** instead of twice (the emptiness check used
  to compute the rendered string and then throw it away).
- **Explicit `{ renderValue: undefined }` in `toString(options)` no longer erases
  instance-configured renderers.** Only defined keys override.
- **`renderExpression` returning an empty string is honored.** Previously the truthy-check
  caused `""` to fall through to per-part rendering; now any `string` (including `""`)
  short-circuits. Non-string falsy values (`null`, `undefined`, `false`, `void`) still
  fall back as before.
- **Array values for `in` / `nin` render as a parenthesized, comma-separated list**, with
  each element passed through `renderValue` individually. Previously arrays rendered via
  `${value}` as a bare comma-joined string (`id in 1,2,3` → invalid SQL).

#### Correctness: operator precedence

`Condition.toString()` now auto-parenthesizes mixed AND/OR chains so that the rendered SQL
evaluates the way the builder reads (left-associative). Previously, mixing `.or(...)` and
`.and(...)` at the same level emitted a flat string whose SQL parse silently differed from
the builder call order, because SQL's `AND` binds tighter than `OR`.

```ts
const c = new Condition()
	.and("a", OPERATOR.eq, "1")
	.or("b", OPERATOR.eq, "2")
	.and("c", OPERATOR.eq, "3");

// before: "a=1 or b=2 and c=3"   ← SQL: a=1 OR (b=2 AND c=3)
// after:  "(a=1 or b=2) and c=3" ← SQL: (a=1 OR b=2) AND c=3
```

### Potentially breaking changes

All of the following are behavior changes. They shift output in the direction of
correctness, but if you were depending on the prior behavior you will see a difference:

1. **Precedence output.** Mixed AND/OR chains now include parentheses around OR-subgroups
   when followed by AND. If you were comparing rendered strings verbatim against fixtures,
   update them. Semantics of the output as SQL now match the builder's call order.
2. **Sub-condition `options` no longer shared with parent.** If you relied on
   `main.and(sub)` transplanting `main`'s validator/renderers onto `sub` for subsequent
   standalone `sub.and(...)` calls or `sub.toString()` invocations, that behavior is gone.
   Render-time propagation is unchanged for the normal path (`main.toString()`);
   standalone `sub.toString()` now uses `sub`'s own options.
3. **`{ renderValue: undefined }` is now a no-op.** If you were using explicit-`undefined`
   to "reset" a renderer, pass the default lambda explicitly
   (`renderValue: ({value}) => \`${value}\``).
4. **`renderExpression` returning `""` now renders as the empty string.** If you
   accidentally returned `""` and relied on falling through, return
   `null`/`undefined`/`false` instead.
5. **Array values with `in`/`nin` now render as `(a,b,c)`.** If you were pre-serializing
   arrays into a single pre-parenthesized string, you will get double parens. Pass the
   array directly.

Items 1 and 5 are unambiguously correctness fixes — the previous output was broken SQL.
Items 2–4 are edge-case bug fixes; the previous behavior was surprising.
