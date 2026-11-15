// biome-ignore-all lint/suspicious/noExplicitAny: restore() is fed malformed dumps on purpose

import assert from "node:assert/strict";
import { test } from "node:test";
import { Condition } from "../src/condition.ts";
import {
	Expression,
	type ExpressionContext,
	OPERATOR,
	type Validator,
} from "../src/expression.ts";
import { pgParameterized, pgRenderers } from "../src/presets.ts";

test("expression", () => {
	const e = new Expression("foo", OPERATOR.eq, "bar");
	assert.deepEqual(e.toString(), "foo=bar");

	assert.deepEqual(e.toJSON(), {
		key: "foo",
		operator: "eq",
		value: "bar",
	});
});

test("expression custom operator", () => {
	const e = new Expression("foo", "==", "bar");
	assert.deepEqual(e.toString(), "foo==bar");
});

test("condition", () => {
	const c = new Condition();

	c.and("a", OPERATOR.eq, "b");
	assert.deepEqual(c.toString(), "a=b");

	c.or("c", OPERATOR.neq, "d");
	assert.deepEqual(c.toString(), "a=b or c!=d");

	c.or(
		new Condition()
			.and("e", OPERATOR.lt, "f")
			.and("g", OPERATOR.eq, "h")
			.or(
				new Condition()
					.and("i", OPERATOR.match, "j")
					.and("k", OPERATOR.nmatch, "l"),
			),
	);

	const expected = "a=b or c!=d or (e<f and g=h or (i~*j and k!~*l))";
	assert.deepEqual(c.toString(), expected);

	// dump & restore
	const c2 = Condition.restore(c.dump());
	assert.deepEqual(c.toJSON(), c2.toJSON());
	assert.deepEqual(c2.toString(), expected);
});

test("validator and custom renderers", () => {
	const c = new Condition({
		validate: (ctx: ExpressionContext) => {
			const { key } = ctx;
			const keyWhitelist = ["foo"];
			if (!keyWhitelist.includes(key.toLowerCase())) {
				throw new TypeError(`Key '${key}' not allowed`);
			}
		},
		renderKey: (ctx: ExpressionContext) => ctx.key.toLowerCase(),
		renderValue: (ctx: ExpressionContext) => ctx.value.toUpperCase(),
		renderOperator: (ctx: ExpressionContext) => `:${ctx.operator}:`,
	});
	c.and("fOo", OPERATOR.eq, "bar");
	assert.deepEqual(c.toString(), "foo:eq:BAR");

	// this must throw
	assert.throws(() => c.and("baz", OPERATOR.neq, "bat"));
});

test("custom renderExpression renderer", () => {
	const c = new Condition({
		renderExpression({ key, operator, value }) {
			if (key === "1" && ["=", OPERATOR.eq].includes(operator) && value === "1") {
				return "true";
			}
			// return undefined;
		},
	});
	c.and("1", OPERATOR.eq, "1").and("foo", "<", "bar");

	assert.deepEqual(c.toString(), "true and foo<bar");
});

test("restore with options", () => {
	const c = new Condition();
	c.and("a", OPERATOR.eq, "b");

	const validate: Validator = (c) => {
		if (c.key === "a") throw new TypeError();
	};

	assert.throws(() => Condition.restore(c.dump(), { validate }));
});

test("a=b and (c=d or e=f)", () => {
	const c = new Condition();

	c.and("a", OPERATOR.eq, "b");
	c.and(new Condition().and("c", OPERATOR.eq, "d").or("e", "=", "f"));

	const expected = "a=b and (c=d or e=f)";
	assert.deepEqual(c.toString(), expected);

	const c2 = Condition.restore(c.dump());
	assert.deepEqual(c.toJSON(), c2.toJSON());
	assert.deepEqual(c2.toString(), expected);
});

test("(a=b) and (c=d)", () => {
	const c = new Condition();

	c.and(new Condition().and("a", OPERATOR.eq, "b")).and(
		new Condition().and("c", OPERATOR.eq, "d"),
	);

	const expected = "(a=b) and (c=d)";
	assert.deepEqual(c.toString(), expected);

	const c2 = Condition.restore(c.dump());
	assert.deepEqual(c.toJSON(), c2.toJSON());
	assert.deepEqual(c2.toString(), expected);
});

test("a=b or c=d or e=f", () => {
	const c = new Condition();

	c.or("a", OPERATOR.eq, "b").or("c", OPERATOR.eq, "d").or("e", OPERATOR.eq, "f");

	const expected = "a=b or c=d or e=f";
	assert.deepEqual(c.toString(), expected);

	const c2 = Condition.restore(c.dump());
	assert.deepEqual(c.toJSON(), c2.toJSON());
	assert.deepEqual(c2.toString(), expected);
});

test("precedence: mixed and/or auto-parenthesizes", () => {
	// API calls are left-associative:
	// (((a=b) and c=d) or e=f) and g=h
	// → render must parenthesize the OR subgroup because the trailing AND
	// would otherwise bind tighter than OR in SQL.
	const c = new Condition();

	c.and("a", OPERATOR.eq, "b")
		.and("c", OPERATOR.eq, "d")
		.or("e", OPERATOR.eq, "f")
		.and("g", OPERATOR.eq, "h");

	const expected = "(a=b and c=d or e=f) and g=h";
	assert.deepEqual(c.toString(), expected);

	const c2 = Condition.restore(c.dump());
	assert.deepEqual(c.toJSON(), c2.toJSON());
	assert.deepEqual(c2.toString(), expected);
});

test("precedence: OR followed by AND wraps the OR group", () => {
	const c = new Condition()
		.and("a", OPERATOR.eq, "1")
		.or("b", OPERATOR.eq, "2")
		.and("c", OPERATOR.eq, "3");
	assert.deepEqual(c.toString(), "(a=1 or b=2) and c=3");
});

test("empty is ignored in string output", () => {
	const c = new Condition();

	c.and(new Condition().and(new Condition()).and(new Condition()));

	assert.deepEqual(c.toString(), "");
});

test("isEmpty", () => {
	assert.deepEqual(new Condition().isEmpty(), true);

	const nested = new Condition().and(new Condition()).and(new Condition());
	assert.deepEqual(nested.isEmpty(), true);

	const withExpr = new Condition().and("a", OPERATOR.eq, "b");
	assert.deepEqual(withExpr.isEmpty(), false);

	const deepWithExpr = new Condition().and(
		new Condition().and(new Condition().and("x", OPERATOR.eq, "y")),
	);
	assert.deepEqual(deepWithExpr.isEmpty(), false);
});

test("not", () => {
	const c = new Condition();

	c.and("a", OPERATOR.eq, "b")
		.andNot("c", OPERATOR.eq, "d")
		.orNot(new Condition().and("e", OPERATOR.eq, "f").andNot("g", OPERATOR.eq, "h"));

	assert.deepEqual(c.toString(), "a=b and not c=d or not (e=f and not g=h)");
});

// ─────────────────────────────────────────────────────────────────────────────
// Regression tests for the 1.10 audit fixes.
// ─────────────────────────────────────────────────────────────────────────────

test("sub-condition options are not clobbered when attached", () => {
	const subCalls: string[] = [];
	const mainCalls: string[] = [];

	const sub = new Condition({
		validate: (ctx) => subCalls.push(ctx.key),
	});
	sub.and("x", OPERATOR.eq, "1");

	const main = new Condition({
		validate: (ctx) => mainCalls.push(ctx.key),
	});
	main.and("y", OPERATOR.eq, "2").and(sub);

	// After attaching, sub.options must be untouched.
	sub.and("z", OPERATOR.eq, "3");

	assert.deepEqual(subCalls, ["x", "z"]);
	assert.deepEqual(mainCalls, ["y"]);
});

test("explicit undefined in toString options does not erase instance renderers", () => {
	const c = new Condition({
		renderValue: ({ value }) => `'${value}'`,
	});
	c.and("a", OPERATOR.eq, "b");

	assert.deepEqual(c.toString(), "a='b'");
	// explicit `undefined` must NOT clobber the configured renderer
	assert.deepEqual(c.toString({ renderValue: undefined }), "a='b'");
});

test("renderExpression returning an empty string is honored", () => {
	const c = new Condition({
		renderExpression: () => "",
	});
	c.and("a", OPERATOR.eq, "b");
	assert.deepEqual(c.toString(), "");
});

test("renderExpression returning false/null/undefined falls back", () => {
	const c = new Condition({
		renderExpression: ({ key }) => (key === "skip" ? false : undefined),
	});
	c.and("foo", OPERATOR.eq, "bar").and("skip", OPERATOR.eq, "x");
	assert.deepEqual(c.toString(), "foo=bar and skip=x");
});

test("array values render as parenthesized list for in/nin", () => {
	const c = new Condition()
		.and("id", OPERATOR.in, [1, 2, 3])
		.andNot("tag", OPERATOR.nin, ["a", "b"]);
	assert.deepEqual(c.toString(), "id in (1,2,3) and not tag not in (a,b)");
});

test("array list-operator values pass each element through renderValue", () => {
	const c = new Condition({
		renderValue: ({ value }) => `'${value}'`,
	});
	c.and("id", OPERATOR.in, [1, 2, 3]);
	assert.deepEqual(c.toString(), "id in ('1','2','3')");
});

test("non-list operators still render arrays as a single rendered value", () => {
	// Regression guard: we only special-case `in`/`nin`, not every operator.
	const c = new Condition().and("x", OPERATOR.eq, [1, 2]);
	assert.deepEqual(c.toString(), "x=1,2");
});

test("deeply nested dump/restore round-trip", () => {
	const c = new Condition()
		.and("a", OPERATOR.eq, "1")
		.or(
			new Condition()
				.and("b", OPERATOR.eq, "2")
				.and(
					new Condition()
						.and("c", OPERATOR.eq, "3")
						.or(new Condition().and("d", OPERATOR.eq, "4")),
				),
		);

	const expected = c.toString();
	const restored = Condition.restore(c.dump());
	assert.deepEqual(restored.toJSON(), c.toJSON());
	assert.deepEqual(restored.toString(), expected);
});

test("pg preset renders safely-escaped SQL", () => {
	const c = new Condition()
		.and('fo"o', OPERATOR.eq, "ba'r")
		.and("id", OPERATOR.in, [1, 2, 3])
		.or("active", OPERATOR.is, null);

	assert.deepEqual(
		c.toString(pgRenderers),
		`"fo""o"='ba''r' and "id" in (1,2,3) or "active" is null`,
	);
});

test("pgParameterized collects params and emits $n placeholders", () => {
	const { options, params } = pgParameterized();
	const c = new Condition()
		.and("id", OPERATOR.in, [1, 2, 3])
		.and("name", OPERATOR.eq, "'; drop table users; --");

	const sql = c.toString(options);
	assert.deepEqual(sql, `"id" in ($1,$2,$3) and "name"=$4`);
	assert.deepEqual(params, [1, 2, 3, "'; drop table users; --"]);
});

test("pgParameterized respects custom startIndex", () => {
	const { options, params } = pgParameterized(10);
	const c = new Condition().and("a", OPERATOR.eq, "x").or("b", OPERATOR.eq, "y");
	assert.deepEqual(c.toString(options), `"a"=$10 or "b"=$11`);
	assert.deepEqual(params, ["x", "y"]);
});

// --- restore() input validation (silent-corruption hardening) ------------

test("restore throws on array-wrapped expression (README-bug shape)", () => {
	// the shape once shown (incorrectly) in condition-parser's README — used
	// to restore "successfully" and render `undefinedundefinedundefined`s
	const dump = [
		{
			expression: { key: "a", operator: "eq", value: "b" },
			operator: "and",
		},
		{
			condition: [
				{
					expression: [{ key: "c", operator: "eq", value: "d" }],
					operator: "or",
				},
				{
					expression: [{ key: "e", operator: "eq", value: "f" }],
					operator: "or",
				},
			],
			operator: "and",
		},
	];
	assert.throws(() => Condition.restore(dump as any), {
		name: "TypeError",
		message: /Invalid 'expression'/,
	});
	// same via JSON string input
	assert.throws(() => Condition.restore(JSON.stringify(dump)), {
		name: "TypeError",
		message: /Invalid 'expression'/,
	});
});

test("restore throws on non-object expression", () => {
	for (const expression of ["a:b", 123, true]) {
		assert.throws(() => Condition.restore([{ operator: "and", expression }] as any), {
			name: "TypeError",
			message: /Invalid 'expression'/,
		});
	}
});

test("restore throws on expression with missing or non-string key", () => {
	// missing (or typo-ed) `key`
	assert.throws(
		() =>
			Condition.restore([
				{ operator: "and", expression: { operator: "eq", value: "b" } },
			] as any),
		{ name: "TypeError", message: /Invalid 'expression'/ },
	);
	// non-string `key`
	assert.throws(
		() =>
			Condition.restore([
				{ operator: "and", expression: { key: 123, operator: "eq", value: "b" } },
			] as any),
		{ name: "TypeError", message: /Invalid 'expression'/ },
	);
});

test("restore throws on non-array dump", () => {
	assert.throws(() => Condition.restore("{}"), {
		name: "TypeError",
		message: /Invalid dump/,
	});
	assert.throws(() => Condition.restore({} as any), {
		name: "TypeError",
		message: /Invalid dump/,
	});
	assert.throws(() => Condition.restore("null"), {
		name: "TypeError",
		message: /Invalid dump/,
	});
});

test("restore throws on invalid join operator (where used)", () => {
	assert.throws(
		() =>
			Condition.restore([
				{
					operator: "xor",
					expression: { key: "a", operator: "eq", value: "b" },
				},
			] as any),
		{ name: "TypeError", message: /Invalid join operator "xor"/ },
	);
});

test("restore tolerates invalid operator on the LAST entry (unused placeholder)", () => {
	// content[i].operator joins entry i to i+1 — the last one is a placeholder
	// and unused at replay/render time, so it must NOT be validated (BC)
	const c = Condition.restore([
		{ operator: "or", expression: { key: "a", operator: "eq", value: "b" } },
		{ operator: "whatever", expression: { key: "c", operator: "eq", value: "d" } },
	] as any);
	assert.deepEqual(c.toString(), "a=b or c=d");
});

test("restore keeps valueless/custom-operator expressions working (BC)", () => {
	// `value: undefined` is dropped by JSON serialization, and custom (unary)
	// operators are supported — both must keep round-tripping
	const c = Condition.restore([
		{ operator: "and", expression: { key: "deleted_at", operator: "isnull" } },
	] as any);
	// note: toJSON() JSON-round-trips, so undefined members are dropped
	assert.deepEqual(c.toJSON(), [
		{
			operator: "and",
			expression: { key: "deleted_at", operator: "isnull" },
		},
	] as any);
});

test("restore throws on invalid nested condition shape", () => {
	assert.throws(
		() =>
			Condition.restore([
				{ operator: "and", condition: { not: "an array" } },
			] as any),
		{ name: "TypeError", message: /Invalid dump/ },
	);
});

test("restore accepts any key-value-shaped expression with a string key (BC)", () => {
	// destructuring only needs `key`/`operator`/`value` members — e.g. a
	// function object carrying them worked correctly before the validation
	// hardening (reachable via condition-parser transform/preAddHook), and
	// must keep working
	const f: any = () => {};
	f.key = "a";
	f.operator = "eq";
	f.value = "b";
	const c = Condition.restore([{ operator: "and", expression: f }] as any);
	assert.deepEqual(c.toString(), "a=b");
});

test("restore throws on join operator colliding with a method name", () => {
	// "toString"/"toJSON"/"dump"/"isEmpty"/... are callable Condition members —
	// the old code silently swallowed such entries (cond["toString"](...) is a
	// real call), potentially dropping VALID entries too; now they throw
	for (const operator of ["toString", "toJSON", "dump", "isEmpty", "hasOwnProperty"]) {
		assert.throws(
			() =>
				Condition.restore([
					{ operator, expression: { key: "a", operator: "eq", value: "b" } },
					{
						operator: "and",
						expression: { key: "c", operator: "eq", value: "d" },
					},
				] as any),
			{
				name: "TypeError",
				message: new RegExp(`Invalid join operator "${operator}"`),
			},
		);
	}
});

test("restore throws on entries()-iterable non-array dumps", () => {
	// Map/TypedArray/duck-typed `.entries()` used to silently produce an EMPTY
	// condition (renders "" — an empty WHERE matches everything!); now they throw
	for (const dump of [new Map(), new Int8Array(0), { entries: () => [].values() }]) {
		assert.throws(() => Condition.restore(dump as any), {
			name: "TypeError",
			message: /Invalid dump/,
		});
	}
});

// --- leading andNot/orNot + skipped empty sub-conditions (issue #1) ------

test("leading andNot/orNot renders the negation", () => {
	// expression
	assert.deepEqual(
		new Condition().andNot("deleted", OPERATOR.eq, true).toString(),
		"not deleted=true",
	);
	assert.deepEqual(
		new Condition().orNot("deleted", OPERATOR.eq, true).toString(),
		"not deleted=true",
	);
	// followed by more terms (`not` binds tighter than and/or: no parens needed)
	assert.deepEqual(
		new Condition().orNot("a", OPERATOR.eq, 1).and("b", OPERATOR.eq, 2).toString(),
		"not a=1 and b=2",
	);
	// sub-condition
	assert.deepEqual(
		new Condition()
			.andNot(new Condition().and("a", OPERATOR.eq, 1).or("b", OPERATOR.eq, 2))
			.and("c", OPERATOR.eq, 3)
			.toString(),
		"not (a=1 or b=2) and c=3",
	);
	// nested
	assert.deepEqual(
		new Condition()
			.and("owner", OPERATOR.eq, 1)
			.and(new Condition().andNot("deleted", OPERATOR.eq, true))
			.toString(),
		"owner=1 and (not deleted=true)",
	);
	// a plain leading and/or still renders nothing in front
	assert.deepEqual(new Condition().or("a", OPERATOR.eq, 1).toString(), "a=1");
});

test("leading negation keeps the left-associative precedence", () => {
	// ((not a or b) and c)
	const c = new Condition()
		.orNot("a", OPERATOR.eq, 1)
		.or("b", OPERATOR.eq, 2)
		.and("c", OPERATOR.eq, 3);
	assert.deepEqual(c.toString(), "(not a=1 or b=2) and c=3");
});

test("leading negation goes through render options", () => {
	const { options, params } = pgParameterized();
	const c = new Condition()
		.andNot("deleted", OPERATOR.eq, true)
		.and("id", OPERATOR.in, [1, 2]);
	assert.deepEqual(c.toString(options), `not "deleted"=$1 and "id" in ($2,$3)`);
	assert.deepEqual(params, [true, 1, 2]);
});

test("leading negation survives dump/restore", () => {
	const cases = [
		// single entry
		new Condition().andNot("a", OPERATOR.eq, 1),
		new Condition().orNot("a", OPERATOR.eq, 1),
		// the second add overwrites the first entry's operator, not its negation
		new Condition().orNot("a", OPERATOR.eq, 1).and("b", OPERATOR.eq, 2),
		new Condition().andNot("a", OPERATOR.eq, 1).orNot("b", OPERATOR.eq, 2),
		// sub-conditions, leading and nested
		new Condition()
			.andNot(new Condition().and("a", OPERATOR.eq, 1).or("b", OPERATOR.eq, 2))
			.or("c", OPERATOR.eq, 3),
		new Condition()
			.and("a", OPERATOR.eq, 1)
			.or(new Condition().orNot("b", OPERATOR.eq, 2).and("c", OPERATOR.eq, 3)),
	];
	for (const c of cases) {
		const restored = Condition.restore(c.dump());
		assert.deepEqual(restored.toJSON(), c.toJSON());
		assert.deepEqual(restored.toString(), c.toString());
		// object-form dump too
		assert.deepEqual(Condition.restore(c.toJSON()).toString(), c.toString());
	}
	assert.deepEqual(cases[2]!.toString(), "not a=1 and b=2");
	assert.deepEqual(cases[5]!.toString(), "a=1 or (not b=2 and c=3)");
});

test("only a negated first entry carries `not` in the dump", () => {
	assert.deepEqual(
		new Condition().andNot("a", OPERATOR.eq, 1).andNot("b", OPERATOR.eq, 2).toJSON(),
		[
			{
				operator: "andNot",
				expression: { key: "a", operator: "eq", value: 1 },
				not: true,
			},
			{ operator: "andNot", expression: { key: "b", operator: "eq", value: 2 } },
		],
	);
	// not negated: the dump is what it always was
	assert.deepEqual(
		new Condition().and("a", OPERATOR.eq, 1).andNot("b", OPERATOR.eq, 2).dump(),
		'[{"operator":"andNot","expression":{"key":"a","operator":"eq","value":1}},' +
			'{"operator":"andNot","expression":{"key":"b","operator":"eq","value":2}}]',
	);
});

test("restore never reads the first entry's operator as a negation (BC)", () => {
	// A first entry's `operator` is the join to the NEXT entry, or (single
	// entry) an unused placeholder. condition-parser writes the outer join
	// there for a group: "a:b and not (c:d)" parses to exactly this dump.
	const parsed = [
		{
			expression: { key: "a", operator: "eq", value: "b" },
			operator: "andNot",
		},
		{
			condition: [
				{
					expression: { key: "c", operator: "eq", value: "d" },
					operator: "andNot",
				},
			],
			operator: "andNot",
		},
	];
	const c = Condition.restore(parsed as any);
	// NOT "not a=b and not (not c=d)"
	assert.deepEqual(c.toString(), "a=b and not (c=d)");
	assert.deepEqual(c.toJSON(), parsed as any);

	// same for a dump written before the `not` flag existed
	const legacy =
		'[{"operator":"orNot","expression":{"key":"a","operator":"eq","value":1}}]';
	assert.deepEqual(Condition.restore(legacy).toString(), "a=1");
	assert.deepEqual(Condition.restore(legacy).dump(), legacy);
});

test("restore validates the `not` flag", () => {
	const a = { key: "a", operator: "eq", value: 1 };
	const b = { key: "b", operator: "eq", value: 2 };

	// first entry: honored
	assert.deepEqual(
		Condition.restore([
			{ operator: "or", expression: a, not: true },
			{ operator: "or", expression: b },
		]).toString(),
		"not a=1 or b=2",
	);
	// falsy flags are "not negated", wherever they are
	for (const not of [false, null, undefined]) {
		assert.deepEqual(
			Condition.restore([
				{ operator: "and", expression: a, not },
				{ operator: "and", expression: b, not },
			] as any).toString(),
			"a=1 and b=2",
		);
	}
	// non-boolean
	for (const not of ["true", 1, {}]) {
		assert.throws(
			() => Condition.restore([{ operator: "and", expression: a, not }] as any),
			{ name: "TypeError", message: /Invalid 'not'/ },
		);
	}
	// anywhere but first: silently ignoring it would render the opposite filter
	assert.throws(
		() =>
			Condition.restore([
				{ operator: "and", expression: a },
				{ operator: "and", expression: b, not: true },
			]),
		{ name: "TypeError", message: /only the first entry/ },
	);
	// nested levels have a first entry of their own
	assert.deepEqual(
		Condition.restore([
			{ operator: "and", expression: a },
			{
				operator: "and",
				condition: [{ operator: "and", expression: b, not: true }],
			},
		] as any).toString(),
		"a=1 and (not b=2)",
	);
});

test("a skipped empty sub-condition takes its own join operator with it", () => {
	// the next term keeps the operator IT was added with
	assert.deepEqual(
		new Condition()
			.and("a", OPERATOR.eq, 1)
			.or(new Condition())
			.and("b", OPERATOR.eq, 2)
			.toString(),
		"a=1 and b=2",
	);
	// ...in particular, it does not inherit a negation meant for the empty one
	assert.deepEqual(
		new Condition()
			.and("a", OPERATOR.eq, 1)
			.andNot(new Condition())
			.or("c", OPERATOR.eq, 3)
			.toString(),
		"a=1 or c=3",
	);
	// several in a row, incl. nested-empty
	assert.deepEqual(
		new Condition()
			.and("a", OPERATOR.eq, 1)
			.orNot(new Condition())
			.or(new Condition().and(new Condition()))
			.andNot("b", OPERATOR.eq, 2)
			.toString(),
		"a=1 and not b=2",
	);
	// precedence is computed from the surviving terms' own operators
	assert.deepEqual(
		new Condition()
			.and("a", OPERATOR.eq, 1)
			.and(new Condition())
			.or("b", OPERATOR.eq, 2)
			.or(new Condition())
			.and("c", OPERATOR.eq, 3)
			.toString(),
		"(a=1 or b=2) and c=3",
	);
});

test("empty sub-conditions in front: the first surviving term keeps its negation", () => {
	// skipped leading entry + negated term
	const c = new Condition().and(new Condition()).orNot("b", OPERATOR.eq, 1);
	assert.deepEqual(c.toString(), "not b=1");
	assert.deepEqual(Condition.restore(c.dump()).toString(), "not b=1");

	// a negated leading EMPTY sub-condition is skipped, negation included
	const c2 = new Condition()
		.andNot(new Condition())
		.and("b", OPERATOR.eq, 1)
		.or("c", OPERATOR.eq, 2);
	assert.deepEqual(c2.toString(), "b=1 or c=2");
	assert.deepEqual(Condition.restore(c2.dump()).toString(), "b=1 or c=2");
	assert.deepEqual(Condition.restore(c2.dump()).toJSON(), c2.toJSON());
});

test("a rejected add leaves the condition untouched", () => {
	const c = new Condition({
		validate: ({ key }) => {
			if (key === "bad") throw new TypeError("nope");
		},
	});
	c.and("a", OPERATOR.eq, 1);
	const before = c.dump();
	assert.throws(() => c.orNot("bad", OPERATOR.eq, 2), {
		name: "TypeError",
		message: /nope/,
	});
	assert.deepEqual(c.dump(), before);

	// ...also when it would have been the first (negated) entry
	const c2 = new Condition(c.options);
	assert.throws(() => c2.andNot("bad", OPERATOR.eq, 2), {
		name: "TypeError",
		message: /nope/,
	});
	c2.and("a", OPERATOR.eq, 1);
	assert.deepEqual(c2.toString(), "a=1");
});
