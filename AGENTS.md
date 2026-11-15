# AGENTS.md - Machine-Readable Project Context

## Project Identification

```yaml
name: "@marianmeres/condition-builder"
version: "1.x" # exact version: package.json
type: "library"
language: "TypeScript (erasable-only)"
runtime: "universal (browser, Node, Deno); no runtime APIs used; developed on Node LTS"
license: "MIT"
repository: "https://github.com/marianmeres/condition-builder"
```

## Purpose

Build hierarchical logical conditions and expressions for SQL WHERE clauses. Supports
nested conditions with AND, OR, AND NOT, OR NOT operators. Dialect-agnostic with
PostgreSQL defaults.

## Architecture

```
src/
├── mod.ts          # Main entry point (re-exports)
├── expression.ts   # Expression class + operators
├── condition.ts    # Condition class (hierarchical)
└── presets.ts      # PostgreSQL render presets & parameterized-query factory
```

## Core Classes

### Expression

- **Purpose**: Single comparison (key, operator, value)
- **Constructor**:
  `(key: string, operator: ExpressionOperator, value: any, options?: ExpressionOptions)`
- **Methods**: `toJSON()`, `toString(options?)`

### Condition

- **Purpose**: Hierarchical logical structure
- **Constructor**: `(options?: ExpressionOptions)`
- **Chainable Methods**: `and()`, `or()`, `andNot()`, `orNot()`
- **Serialization**: `toJSON()`, `dump()`, `restore()`
- **Introspection**: `isEmpty()`
- **Output**: `toString(options?)` — auto-parenthesizes mixed AND/OR chains to preserve
  left-associative call order under SQL precedence rules

### Presets (src/presets.ts)

- `pgRenderers` — inline PG render options (quoted identifiers, escape-quoted literals)
- `pgParameterized(startIndex?)` — factory returning `{ options, params }` for `$n`
  placeholder output
- `pgLiteral(value)` / `pgQuoteIdentifier(name)` — building blocks

## Key Types

```typescript
type ConditionJoinOperator = "and" | "or" | "andNot" | "orNot";
type ExpressionOperator = keyof typeof OPERATOR | (string & {});

interface ExpressionContext {
	key: string;
	operator: ExpressionOperator;
	value: any;
}

interface ExpressionOptions {
	validate?: (ctx: ExpressionContext) => void;
	renderKey?: (ctx: ExpressionContext) => string;
	renderValue?: (ctx: ExpressionContext) => string;
	renderOperator?: (ctx: ExpressionContext) => string;
	// returns string (incl. "") to commit, or null/undefined/false/void to
	// fall back to per-part rendering
	renderExpression?: (
		ctx: ExpressionContext,
	) => string | null | undefined | false | void;
}

interface ParameterizedResult {
	options: ExpressionRenderersOptions;
	params: unknown[];
}

// operators whose array values render as "(a,b,c)"
const LIST_OPERATORS: ReadonlySet<string>; // {"in", "nin"}
```

## Built-in Operators

| Key        | Symbol    | Description                    |
| ---------- | --------- | ------------------------------ |
| eq         | =         | Equal                          |
| neq        | !=        | Not equal                      |
| gt         | >         | Greater than                   |
| gte        | >=        | Greater than or equal          |
| lt         | <         | Less than                      |
| lte        | <=        | Less than or equal             |
| like       | ilike     | Case-insensitive pattern match |
| nlike      | not ilike | Negated pattern match          |
| match      | ~*        | Case-insensitive regex         |
| nmatch     | !~*       | Negated regex                  |
| is         | is        | NULL comparison                |
| nis        | is not    | Negated NULL                   |
| in         | in        | List membership                |
| nin        | not in    | Negated list                   |
| ltree      | ~         | PostgreSQL ltree match         |
| ancestor   | @>        | ltree ancestor                 |
| descendant | <@        | ltree descendant               |

## Usage Patterns

### Basic Condition

```typescript
import { Condition, OPERATOR } from "@marianmeres/condition-builder";

const c = new Condition()
	.and("status", OPERATOR.eq, "active")
	.and("age", OPERATOR.gte, 18);

c.toString(); // "status=active and age>=18"
```

### Nested Conditions

```typescript
const c = new Condition()
	.and("a", OPERATOR.eq, "b")
	.or(new Condition().and("c", OPERATOR.lt, "d").and("e", OPERATOR.gt, "f"));

c.toString(); // "a=b or (c<d and e>f)"
```

### Serialization

```typescript
const json = condition.dump();
const restored = Condition.restore(json);
```

### Custom Validation

```typescript
const c = new Condition({
	validate: (ctx) => {
		if (!allowedKeys.includes(ctx.key)) {
			throw new TypeError(`Invalid key: ${ctx.key}`);
		}
	},
});
```

### Custom Rendering (PostgreSQL)

Prefer the shipped presets over hand-rolled renderers:

```typescript
import { Condition, OPERATOR, pgRenderers } from "@marianmeres/condition-builder";

new Condition()
	.and("name", OPERATOR.eq, "ba'r")
	.toString(pgRenderers); // "name"='ba''r'
```

### Parameterized Queries (PostgreSQL, recommended for untrusted input)

```typescript
import { Condition, OPERATOR, pgParameterized } from "@marianmeres/condition-builder";

const { options, params } = pgParameterized();
const sql = new Condition()
	.and("id", OPERATOR.in, [1, 2, 3])
	.toString(options);
// sql: "id" in ($1,$2,$3)
// params: [1, 2, 3]
```

## Invariants and Gotchas

- **Node-scoped options**: each `Condition` keeps its own `options`; attaching a
  sub-condition via `main.and(sub)` does NOT overwrite `sub.options`. Render-time options
  propagate from ancestors to descendants via `toString(options)`.
- **Precedence**: `toString()` auto-parenthesizes mixed AND/OR chains so the output's SQL
  parse matches the builder's left-associative call order. Tests comparing literal
  rendered strings should expect parens around OR subgroups when followed by AND.
- **Array values + list operators**: `in`/`nin` render arrays as `(a,b,c)`; each element
  passes through `renderValue` independently, so parameterization and escaping apply per
  element.
- **`renderExpression` return semantics**: returning a `string` (including `""`) commits
  that output; returning `null`/`undefined`/`false`/`void` falls back to per-part
  rendering.
- **Option overrides**: `{ key: undefined }` in `toString(options)` is a no-op — it does
  NOT clear an instance-configured renderer. Pass a defined function (or the default
  lambda) to override.
- **Serialization**: `toJSON` / `dump` use `JSON.parse(JSON.stringify)`, so BigInt / Date
  / Map / function / Symbol / `undefined` values are not preserved round-trip.
  Pre-transform exotic values.
- **`restore()` validates dump shape** (throws `TypeError` instead of silently
  corrupting): dump must be an array; each entry needs `condition` or `expression`; join
  operators are validated where replayed; `expression` must be a non-array value with a
  string `key` (`expression: [{...}]` array-wrapping is rejected). `operator`/`value`
  expression members are deliberately unvalidated (custom operators and valueless
  expressions round-trip). BC note: a truthy non-string `key` (e.g. `key: 123`) used to
  render `"123=..."` and now throws.
- **Internal invariant**: `content[i].operator` is the join operator between `content[i]`
  and `content[i+1]` (the operator `content[i+1]` was added with). The last entry's
  operator is an unused placeholder at render time — and `restore()` accordingly does not
  validate it in a multi-entry dump; but in a SINGLE-entry dump the sole entry's operator
  IS the replayed one, so it IS validated.
- **Leading negation**: a first block added via `andNot`/`orNot` renders `not ...`. It has
  no predecessor to hold its operator, so the entry itself carries `not: true` (in memory
  and in dumps). `not` is valid on the first entry only; `restore()` throws on a
  non-boolean `not` or on `not: true` elsewhere.
- **Never read the first entry's `operator` as a negation**: it is the join to the next
  entry, or a placeholder. condition-parser writes `andNot`/`orNot` there for a negated
  single-term group (`a:b and not (c:d)`), so doing so would double-negate its dumps.
- **Empty sub-conditions** are skipped at render time together with the operator they were
  added with. A rendered term's join is always `content[i-1].operator`, even when
  `content[i-1]` itself is skipped.

## Development

- **Stack**: TypeScript (erasable-only), Node LTS (`.node-version`), pnpm, `node:test`, Biome
- **Registries**: npm (built `dist/`, from `package.json`) and JSR (the `.ts` source, from
  `jsr.json`). JSR stays while Deno consumers exist; `package.json` holds the version,
  `jsr.json` has none (`publish:jsr` passes `--set-version`).

| Task                        | Command                                        |
| --------------------------- | ---------------------------------------------- |
| Install dev tooling         | `pnpm install`                                 |
| Run tests (Node)            | `pnpm test` / `pnpm run test:watch`            |
| Run tests (Deno)            | `pnpm run test:deno`                           |
| Typecheck                   | `pnpm run typecheck`                           |
| Lint / format               | `pnpm run lint` / `pnpm run format`            |
| Everything CI runs          | `pnpm run ci`                                  |
| Build `dist/`               | `pnpm run build`                               |
| JSR publish dry run         | `pnpm run jsr:check`                           |
| Release + publish npm & JSR | `pnpm run rp` (patch) / `pnpm run rpm` (minor) |

Releasing and publishing are for a human to run.

## Toolchain Conventions

1. **Runtime policy** — Node at the keyboard and in production, npm as the registry. Node LTS
   is the dev runtime and the CI gate. No `Deno.*` / `Bun.*` calls, no `jsr:` / `npm:`
   specifiers in source. Nothing is built, tested or documented for Bun.
2. **Erasable TypeScript** — no `enum`, `namespace`, constructor parameter properties;
   `import type` for types; explicit `.ts` import extensions (rewritten to `.js` on emit).
   Node strips types and never checks them: `pnpm run typecheck` is the only type gate.
3. **Formatting / lint** — Biome (`biome.json`): tabs, 4 wide, 90 columns, double quotes;
   `pnpm run format` before committing, `pnpm run lint` is the read-only check CI runs. No
   lint warnings: the deliberate public `any` (an expression's `value`) and the `void` in
   `RendererMaybe`'s return type carry a `biome-ignore` with the reason.
   `tests/all.test.ts` suppresses `noExplicitAny` file-wide (it feeds `restore()` malformed
   dumps), and `tests/**` turns off `noNonNullAssertion`.
4. **No `engines` field**: the built package runs on any ES2022 runtime. Node 24.12+ is
   needed only to run the `.ts` source in development, which `.node-version` covers.
5. **`mcp.ts` is not part of the package.** The Deno-run `@marianmeres/mcp-server` imports
   it directly, so it keeps that server's `npm:zod` / `jsr:` specifiers. It is outside
   `tsconfig.json`, not published to npm or JSR, and moves when the server does.

## Testing

- Framework: `node:test` + `node:assert/strict`, on Node via `pnpm test`
- `pnpm run test:deno` runs the same suite on Deno (`--config jsr.json`), the runtime JSR
  consumers use; `publish:jsr` runs it before every JSR publish
- Touching the public API or the publish shape: also `pnpm run build` and
  `pnpm run jsr:check`

## Dependencies

- **Runtime**: None (zero dependencies)
- **Dev**: `typescript`, `@biomejs/biome`, `@types/node`

## File Descriptions

| File                | Purpose                                                       |
| ------------------- | ------------------------------------------------------------- |
| src/mod.ts          | Main entry point, re-exports all public API                   |
| src/expression.ts   | Expression class, OPERATOR constants, LIST_OPERATORS, types   |
| src/condition.ts    | Condition class for hierarchical structures                   |
| src/presets.ts      | PostgreSQL render presets and parameterized-query factory     |
| tests/all.test.ts   | Comprehensive `node:test` suite                               |
| package.json        | Manifest of record: version, exports, scripts                 |
| jsr.json            | JSR config: exports and publish set (no version)              |
| tsconfig.json       | Typecheck view (src + tests, no emit)                         |
| tsconfig.build.json | Build: src → dist (ESM + .d.ts), the only code npm gets       |
| biome.json          | Format + lint                                                 |
| mcp.ts              | MCP tools for the Deno-run mcp-server (not part of a package) |
| API.md              | Complete API reference documentation                          |
| README.md           | User-facing documentation                                     |
| CHANGELOG.md        | Release notes and BC-break documentation                      |

## Related

- [@marianmeres/condition-parser](https://github.com/marianmeres/condition-parser) - Parse
  condition strings back to structures
