# CLAUDE.md

## Quick Context

TypeScript library for building SQL WHERE conditions with nested logical operators.

## Structure

- `src/mod.ts` - Entry point
- `src/expression.ts` - `Expression` class (key-operator-value), `OPERATOR`,
  `LIST_OPERATORS`
- `src/condition.ts` - `Condition` class (hierarchical AND/OR/NOT)
- `src/presets.ts` - `pgRenderers`, `pgParameterized`, `pgLiteral`, `pgQuoteIdentifier`
- `tests/all.test.ts` - Tests (`node:test`)
- `mcp.ts` - MCP tools for the Deno-run mcp-server; not part of the package

## Core API

```typescript
import { Condition, Expression, OPERATOR } from "@marianmeres/condition-builder";

// Build condition
const c = new Condition()
	.and("a", OPERATOR.eq, "b")
	.or("c", OPERATOR.neq, "d")
	.andNot(new Condition().and("e", OPERATOR.lt, "f"));

c.toString(); // "a=b or c!=d and not (e<f)"
c.dump(); // JSON string
Condition.restore(json); // Restore from JSON
```

## Key Points

- Zero runtime dependencies; universal (no runtime APIs)
- Node LTS + pnpm + Biome + `node:test`; erasable-only TS (no parameter properties,
  `enum`, `namespace`); `pnpm run typecheck` is the only type gate
- Published to npm (`dist/` built by `tsc`) and JSR (`.ts` source via `jsr.json`, no
  version of its own); `package.json` holds the version
- Chainable fluent API
- Operators: `and`, `or`, `andNot`, `orNot`
- Customizable validation and rendering
- PostgreSQL operator symbols by default; `pgRenderers` / `pgParameterized` for safe
  output
- Supports custom operators
- Arrays + `in`/`nin` render as `(a,b,c)`
- `toString()` auto-parenthesizes mixed AND/OR to preserve left-associative call order
  under SQL precedence
- A leading `andNot`/`orNot` renders `not ...`; dumps store it as `not: true` on the first
  entry (the first entry's `operator` is the join to the NEXT entry, never a negation)
- Empty sub-conditions are skipped together with the join operator they were added with
- `restore()` validates dump shape — malformed dumps (e.g. array-wrapped `expression`,
  non-string `key`) throw `TypeError` instead of silently rendering `undefined`s

## Commands

```bash
pnpm install          # Dev tooling
pnpm test             # Run tests (Node)
pnpm run ci           # typecheck + lint + test, what CI runs
pnpm run test:deno    # Same suite on Deno, as JSR consumers run it
pnpm run build        # tsc -> dist/ (npm)
pnpm run jsr:check    # JSR publish dry run
```

## Docs

- [API.md](./API.md) - Full API reference
- [AGENTS.md](./AGENTS.md) - Machine-readable context
- [CHANGELOG.md](./CHANGELOG.md) - Release notes & BC-break details
