/**
 * Condition building utilities for creating hierarchical logical structures.
 *
 * This module provides the {@linkcode Condition} class for building complex,
 * nested logical conditions by combining multiple {@linkcode Expression}s
 * with logical operators (AND, OR, AND NOT, OR NOT).
 *
 * @example
 * ```ts
 * import { Condition, OPERATOR } from "@marianmeres/condition-builder";
 *
 * const cond = new Condition()
 *   .and("status", OPERATOR.eq, "active")
 *   .and("age", OPERATOR.gte, 18)
 *   .or(new Condition()
 *     .and("role", OPERATOR.eq, "admin")
 *   );
 *
 * console.log(cond.toString());
 * // "status=active and age>=18 or (role=admin)"
 * ```
 *
 * @module
 */

import {
	Expression,
	type ExpressionContext,
	type ExpressionOperator,
	type ExpressionOptions,
	type ExpressionRenderersOptions,
} from "./expression.ts";

/**
 * Operator used to logically combine conditions.
 *
 * Supported operators are `and`, `or`, `andNot`, and `orNot`.
 */
export type ConditionJoinOperator = "and" | "or" | "andNot" | "orNot";

/**
 * Internal representation type.
 *
 * Invariant: `content[i].operator` is the join operator between `content[i]`
 * and `content[i+1]` (i.e. the operator *following* this entry, which is the
 * operator `content[i+1]` was added with). The operator on the last entry is a
 * placeholder from when it was appended and is unused at render time.
 *
 * The first entry has no predecessor to carry the operator it was added with.
 * Nothing precedes it, so of that operator only the negation means anything,
 * and it is kept on the first entry itself as `not: true`. No other entry ever
 * carries `not`.
 */
export type ConditionContent = {
	operator: ConditionJoinOperator;
	condition: Condition | undefined;
	expression: Expression | undefined;
	not?: true;
}[];

/**
 * Serializable representation of a condition as a plain object.
 *
 * This type is used for serialization/deserialization via {@linkcode Condition.toJSON}
 * and {@linkcode Condition.restore}.
 *
 * An entry's `operator` joins it to the *next* entry (the last entry's operator
 * is an unused placeholder). `not: true` marks a first entry that was added via
 * `andNot` / `orNot`, and is only valid there: every later entry gets its
 * negation from the `andNot` / `orNot` operator of the entry before it.
 */
export type ConditionDump = {
	operator: ConditionJoinOperator;
	condition?: ConditionDump | undefined;
	expression: ExpressionContext | undefined;
	not?: boolean | undefined;
}[];

/** Merge helper: `overrides` wins per-key, but `undefined` values are ignored. */
function mergeRenderOptions(
	base: Partial<ExpressionRenderersOptions> | undefined,
	overrides: Partial<ExpressionRenderersOptions> | undefined,
): Partial<ExpressionRenderersOptions> {
	const out: Record<string, unknown> = { ...(base ?? {}) };
	if (overrides) {
		for (const k of Object.keys(overrides) as (keyof ExpressionRenderersOptions)[]) {
			const v = overrides[k];
			if (v !== undefined) out[k] = v;
		}
	}
	return out as Partial<ExpressionRenderersOptions>;
}

/** Precedence level of a join operator. AND binds tighter than OR. */
function joinLevel(op: ConditionJoinOperator): number {
	return op.startsWith("and") ? 2 : 1;
}

/** Whether a join operator negates the term it adds (`andNot`, `orNot`). */
function isNegated(op: ConditionJoinOperator): boolean {
	return op === "andNot" || op === "orNot";
}

/** Valid join operators (the values `restore` accepts where it replays one). */
const JOIN_OPERATORS: ReadonlySet<string> = new Set(["and", "or", "andNot", "orNot"]);

/** High level class to represent `Expression`s as logical structure. */
export class Condition {
	options: ExpressionOptions;
	#content: ConditionContent = [];

	constructor(options: ExpressionOptions = {}) {
		this.options = options;
	}

	/**
	 * Appends an expression or a sub-condition, joined with `join`.
	 *
	 * The join operator is written onto the *preceding* entry (see
	 * {@linkcode ConditionContent}). The first entry has none, so its negation
	 * is kept on the entry itself.
	 *
	 * `leadingNot` exists for `restore()`: in a dump the first entry's
	 * `operator` is the join to the *next* entry (or an unused placeholder), so
	 * whether the first entry is negated must come from the dump's `not` flag
	 * and never from the operator being replayed.
	 */
	#add(
		join: ConditionJoinOperator,
		keyOrCond: string | Condition,
		operator?: ExpressionOperator,
		value?: unknown,
		leadingNot: boolean = isNegated(join),
	): Condition {
		// Build the entry before touching `#content`: `new Expression` runs the
		// validator, and a rejected add must leave the condition as it was.
		//
		// Do NOT mutate a sub-condition's `options`. Each node keeps its own
		// options (and therefore its own validator); render-time options
		// propagate down from ancestors via `toString()`.
		const entry: ConditionContent[number] =
			keyOrCond instanceof Condition
				? { condition: keyOrCond, operator: join, expression: undefined }
				: {
						condition: undefined,
						operator: join,
						// the public overloads require an operator whenever a key is given
						expression: new Expression(
							keyOrCond,
							operator as ExpressionOperator,
							value,
							this.options,
						),
					};

		const previous = this.#content.at(-1);
		if (previous) previous.operator = join;
		else if (leadingNot) entry.not = true;

		this.#content.push(entry);
		return this;
	}

	/** Adds data as a new `Expression` as an _and_ logical block. */
	// biome-ignore lint/suspicious/noExplicitAny: a value is whatever the caller compares against (see `ExpressionContext.value`)
	and(key: string, operator: ExpressionOperator, value: any): Condition;

	/** Adds `Condition` as an _and_ logical block. */
	and(condition: Condition): Condition;

	/** Adds `Condition` or `Expression` data as an _and_ logical block. */
	and(
		keyOrCond: string | Condition,
		operator?: ExpressionOperator,
		value?: unknown,
	): Condition {
		return this.#add("and", keyOrCond, operator, value);
	}

	/**
	 * Adds data as a new `Expression` as an _and not_ logical block. As the
	 * first block (nothing to join to) it renders as a plain `not ...`.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: a value is whatever the caller compares against (see `ExpressionContext.value`)
	andNot(key: string, operator: ExpressionOperator, value: any): Condition;

	/**
	 * Adds `Condition` as an _and not_ logical block. As the first block
	 * (nothing to join to) it renders as a plain `not (...)`.
	 */
	andNot(condition: Condition): Condition;

	/** Adds `Condition` or `Expression` data as an _and not_ logical block. */
	andNot(
		keyOrCond: string | Condition,
		operator?: ExpressionOperator,
		value?: unknown,
	): Condition {
		return this.#add("andNot", keyOrCond, operator, value);
	}

	/** Adds data as a new `Expression` as an _or_ logical block. */
	// biome-ignore lint/suspicious/noExplicitAny: a value is whatever the caller compares against (see `ExpressionContext.value`)
	or(key: string, operator: ExpressionOperator, value: any): Condition;

	/** Adds `Condition` as an _or_ logical block. */
	or(condition: Condition): Condition;

	/** Adds `Condition` or `Expression` data as an _or_ logical block. */
	or(
		keyOrCond: string | Condition,
		operator?: ExpressionOperator,
		value?: unknown,
	): Condition {
		return this.#add("or", keyOrCond, operator, value);
	}

	/**
	 * Adds data as a new `Expression` as an _or not_ logical block. As the
	 * first block (nothing to join to) it renders as a plain `not ...`.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: a value is whatever the caller compares against (see `ExpressionContext.value`)
	orNot(key: string, operator: ExpressionOperator, value: any): Condition;

	/**
	 * Adds `Condition` as an _or not_ logical block. As the first block
	 * (nothing to join to) it renders as a plain `not (...)`.
	 */
	orNot(condition: Condition): Condition;

	/** Adds `Condition` or `Expression` data as an _or not_ logical block. */
	orNot(
		keyOrCond: string | Condition,
		operator?: ExpressionOperator,
		value?: unknown,
	): Condition {
		return this.#add("orNot", keyOrCond, operator, value);
	}

	/**
	 * Returns `true` if this condition contains no non-empty expressions or
	 * sub-conditions (recursively). An empty condition renders to the empty
	 * string and contributes nothing to a parent's output.
	 */
	isEmpty(): boolean {
		for (const o of this.#content) {
			if (o.expression) return false;
			if (o.condition && !o.condition.isEmpty()) return false;
		}
		return true;
	}

	/**
	 * Returns the condition data as a plain object.
	 *
	 * This creates a deep clone of the internal structure that can be
	 * safely serialized to JSON.
	 *
	 * Note: serialization uses `JSON.parse(JSON.stringify(...))`, so value
	 * types that aren't representable in JSON (BigInt, Date, Map, functions,
	 * Symbol, `undefined`) are not preserved round-trip. If you need to
	 * persist such values, pre-transform them into JSON-safe primitives.
	 *
	 * @returns A plain object representation of the condition.
	 */
	toJSON(): ConditionDump {
		return JSON.parse(JSON.stringify(this.#content)); // quick-n-dirty
	}

	/**
	 * Returns the condition as a JSON string.
	 *
	 * Convenience method equivalent to `JSON.stringify(condition.toJSON())`.
	 *
	 * See {@linkcode toJSON} for notes on value-type limitations.
	 */
	dump(): string {
		return JSON.stringify(this.#content);
	}

	/**
	 * Creates a new Condition instance from a serialized dump.
	 *
	 * This is the inverse of {@linkcode dump} and {@linkcode toJSON}.
	 * Useful for restoring conditions that were stored or transmitted.
	 *
	 * Validation: the dump must be an array of entries, each entry must carry
	 * either a `condition` or an `expression`, join operators are validated
	 * where they are replayed, and an `expression` must be a non-array
	 * `{ key, operator, value }`-shaped value with a string `key`. Notably, an
	 * array-wrapped expression (`expression: [{...}]`) is a common
	 * hand-authoring mistake that used to silently render `undefined`s — it now
	 * throws. The `operator` and `value` members are intentionally NOT
	 * validated: custom operators are supported (any string), and valueless
	 * expressions (e.g. unary custom renderers, or `undefined` values dropped
	 * by JSON serialization) must keep round-tripping.
	 *
	 * Negation of the first entry: it is negated only when it carries
	 * `not: true` (written by {@linkcode dump} / {@linkcode toJSON} for a
	 * condition that starts with `andNot` / `orNot`). Its `operator` is never
	 * read as a negation, because that operator joins it to the next entry. A
	 * non-boolean `not`, or `not: true` on any entry but the first, throws.
	 *
	 * @param dump - A JSON string or a `ConditionDump` array.
	 * @param options - Optional expression options to apply during restoration.
	 * @returns A new Condition instance with the restored structure.
	 * @throws {TypeError} If the dump contains invalid data.
	 */
	static restore(
		dump: string | ConditionDump,
		options: ExpressionOptions = {},
	): Condition {
		const cond = new Condition(options);
		const content: ConditionDump = typeof dump === "string" ? JSON.parse(dump) : dump;

		if (!Array.isArray(content)) {
			throw new TypeError(
				"Invalid dump: expected an array of { operator, condition | expression } entries",
			);
		}

		for (const [i, expOrCond] of content.entries()) {
			if (!expOrCond?.condition && !expOrCond?.expression) {
				throw new TypeError("Neither 'condition' nor 'expression' found");
			}

			// The "and(...)", "or(...)" apis always update the current (preceding)
			// operator before adding the new entry, so to round-trip we replay the
			// call using the *previous* entry's stored operator (the last-entry
			// operator is a placeholder and unused at render time — which is why
			// it is deliberately NOT validated here).
			//
			// The first entry has no previous one, so it is replayed with its own
			// operator, which only reproduces the stored placeholder: that
			// operator is the join to the NEXT entry and says nothing about
			// whether the first entry is negated (see `not` below).
			// (Any entry before this one passed the checks above, so it exists.)
			const method: ConditionJoinOperator = (content[i - 1] ?? expOrCond).operator;

			if (!JOIN_OPERATORS.has(method)) {
				throw new TypeError(
					`Invalid join operator "${method}" (expected one of: and, or, andNot, orNot)`,
				);
			}

			// A negated first entry is flagged with `not: true`. On any later
			// entry the flag would be a second, conflicting way to say what the
			// preceding operator already says, so it is refused instead of being
			// silently ignored (which would render the opposite filter).
			const not = expOrCond.not;
			if (not != null && typeof not !== "boolean") {
				throw new TypeError("Invalid 'not': expected a boolean");
			}
			if (not && i > 0) {
				throw new TypeError(
					"Invalid 'not': only the first entry can carry it (a later entry is " +
						"negated by the andNot / orNot operator of the entry before it)",
				);
			}

			if (expOrCond?.condition) {
				const restored = Condition.restore(
					JSON.stringify(expOrCond.condition),
					options,
				);
				cond.#add(method, restored, undefined, undefined, not === true);
			} else {
				// the check at the top of the loop: no `condition` means an `expression`
				const expression = expOrCond.expression;
				// Guard against silently-corrupting shapes (e.g. `expression`
				// wrapped in an array, or a missing/typo-ed `key`) — destructuring
				// those yields `undefined`s which would render as garbage. Note:
				// the string-`key` check alone rejects primitives too (they have
				// no `key` member); anything key-value-shaped with a string `key`
				// (incl. Expression instances) destructures fine and is accepted.
				if (Array.isArray(expression) || typeof expression?.key !== "string") {
					throw new TypeError(
						"Invalid 'expression': expected a plain { key, operator, value } " +
							"object with a string 'key' (arrays are not a valid expression shape)",
					);
				}
				const { key, operator, value } = expression;
				cond.#add(method, key, operator, value, not === true);
			}
		}

		return cond;
	}

	/**
	 * Renders the condition as a string.
	 *
	 * Recursively processes all nested conditions and expressions, joining
	 * them with the appropriate logical operators. SQL operator precedence
	 * is preserved: because `AND` binds tighter than `OR`, the output is
	 * auto-parenthesized so that chains built left-associatively via the
	 * builder API evaluate the way they read.
	 *
	 * Example: `.and("a", eq, 1).or("b", eq, 2).and("c", eq, 3)` renders as
	 * `(a=1 or b=2) and c=3`, not `a=1 or b=2 and c=3` (which SQL would
	 * parse as `a=1 or (b=2 and c=3)`).
	 *
	 * A condition whose first block was added via `andNot` / `orNot` renders
	 * with a leading `not` (there is nothing to join it to, but it is still
	 * negated): `.andNot("a", eq, 1).and("b", eq, 2)` renders as
	 * `not a=1 and b=2`.
	 *
	 * Empty sub-conditions are skipped together with the operator they were
	 * added with; every other term keeps its own:
	 * `.and("a", eq, 1).or(new Condition()).and("b", eq, 2)` renders as
	 * `a=1 and b=2`.
	 *
	 * @param options - Optional rendering options. Any defined keys override
	 *                  the instance's own options and propagate to nested
	 *                  conditions and expressions. Keys whose value is
	 *                  `undefined` are ignored (they do NOT erase the
	 *                  instance-configured renderer).
	 * @returns The rendered string representation of the condition.
	 */
	toString(options: Partial<ExpressionRenderersOptions> = {}): string {
		if (!this.#content.length) return "";

		// Propagate: this node's own options serve as defaults, caller's
		// options as overrides (undefined values are ignored).
		const effective = mergeRenderOptions(this.options, options);

		const operatorsMap: Record<ConditionJoinOperator, string> = {
			and: "and",
			andNot: "and not",
			or: "or",
			orNot: "or not",
		};

		// Each surviving term, with the operator it was added with.
		type Term = { rendered: string; join: ConditionJoinOperator };
		const terms: Term[] = [];

		for (const [i, o] of this.#content.entries()) {
			let rendered: string | null = null;

			if (o.condition) {
				if (!o.condition.isEmpty()) {
					rendered = `(${o.condition.toString(effective)})`;
				}
			} else if (o.expression) {
				rendered = o.expression.toString(effective);
			}

			if (rendered === null) continue;

			// The operator an entry was added with is stored on its *direct*
			// predecessor (content[i].operator is the connector that follows
			// content[i]), whether or not that predecessor renders. A skipped
			// (empty) sub-condition drops out together with the operator it was
			// itself added with; it must not hand that operator to the next term.
			//
			// The first entry has no predecessor: there is nothing to join it
			// to, and its negation is its own `not` flag.
			const predecessor = this.#content[i - 1];
			const join: ConditionJoinOperator = predecessor
				? predecessor.operator
				: o.not
					? "andNot"
					: "and";
			terms.push({ rendered, join });
		}

		const [first, ...rest] = terms;
		if (!first) return "";

		// The first surviving term has nothing to join to, so only the negation
		// of its operator applies. `not` binds tighter than both `and` and `or`,
		// so a leading `not x` needs no parentheses of its own.
		let acc = isNegated(first.join) ? `not ${first.rendered}` : first.rendered;

		// Left-associative render with auto-parenthesization to preserve
		// precedence (AND binds tighter than OR in SQL).
		let accLevel = Infinity; // atoms have highest precedence
		for (const { rendered, join } of rest) {
			const opLevel = joinLevel(join);
			if (opLevel > accLevel) acc = `(${acc})`;
			acc = `${acc} ${operatorsMap[join]} ${rendered}`;
			accLevel = opLevel;
		}
		return acc;
	}
}
