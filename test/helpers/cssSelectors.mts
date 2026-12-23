// Matches fake DOM nodes against the CSS selectors that the content scripts query.
// Supported: selector lists of compound selectors made of an optional type selector
// and any number of #id, .class and attribute selectors ([a], [a="v"], [a*="v"],
// [a^="v"] and [a$="v"], with case-sensitive values in double quotes). Anything
// else, including combinators and pseudo-classes, throws, so a fake DOM cannot
// pass a test by ignoring a selector it does not understand.

export interface SelectorTarget {
  readonly tagName: string;
  getAttribute(name: string): string | null;
}

type Condition = (element: SelectorTarget) => boolean;

const TYPE = /[a-zA-Z][a-zA-Z0-9-]*/y;
const ID_OR_CLASS = /([#.])(-?[_a-zA-Z][_a-zA-Z0-9-]*)/y;
const ATTRIBUTE = /\[([_a-zA-Z][_a-zA-Z0-9-]*)(?:([*^$]?=)"([^"\\]*)")?\]/y;

const parsed = new Map<string, Condition[]>();

function attributeCondition(name: string, operator: string | undefined, value = ''): Condition {
  if (operator === undefined) return element => element.getAttribute(name) !== null;
  if (operator === '=') return element => element.getAttribute(name) === value;
  // These operators match nothing when the value is empty.
  if (value === '') return () => false;
  if (operator === '*=') return element => element.getAttribute(name)?.includes(value) ?? false;
  if (operator === '^=') return element => element.getAttribute(name)?.startsWith(value) ?? false;
  return element => element.getAttribute(name)?.endsWith(value) ?? false;
}

function parse(list: string): Condition[] {
  const compounds: Condition[] = [];
  let index = 0;
  const read = (pattern: RegExp) => {
    pattern.lastIndex = index;
    const match = pattern.exec(list);
    if (match) index = pattern.lastIndex;
    return match;
  };
  const unsupported = () => new Error(`Unsupported selector syntax at ${index}: ${list}`);
  while (true) {
    while (list[index] === ' ') index++;
    const conditions: Condition[] = [];
    const type = read(TYPE)?.[0].toUpperCase();
    if (type) conditions.push(element => element.tagName.toUpperCase() === type);
    while (true) {
      const simple = read(ID_OR_CLASS);
      if (simple) {
        const [, kind, name] = simple;
        conditions.push(kind === '#'
          ? element => element.getAttribute('id') === name
          : element => (element.getAttribute('class') ?? '').split(/\s+/).includes(name));
        continue;
      }
      const attribute = read(ATTRIBUTE);
      if (!attribute) break;
      conditions.push(attributeCondition(attribute[1], attribute[2], attribute[3]));
    }
    if (conditions.length === 0) throw unsupported();
    compounds.push(element => conditions.every(condition => condition(element)));
    while (list[index] === ' ') index++;
    if (index === list.length) return compounds;
    if (list[index] !== ',') throw unsupported();
    index++;
  }
}

export function matchesSelector(element: SelectorTarget, selectors: string): boolean {
  let compounds = parsed.get(selectors);
  if (!compounds) {
    compounds = parse(selectors);
    parsed.set(selectors, compounds);
  }
  return compounds.some(compound => compound(element));
}
