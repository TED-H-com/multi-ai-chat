// Only the DOM operations used by the response readers and their content-root selectors.
// Strings become text nodes so adjacent inline nodes keep their own whitespace.
export function element(
  tag: string,
  children: (Element | string)[] = [],
  attrs: Record<string, string> = {},
): Element {
  const childNodes = children.map(child => typeof child === 'string' ? { nodeType: 3, textContent: child } : child);
  const elements = children.filter(child => typeof child !== 'string');
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    childNodes,
    textContent: childNodes.map(child => child.textContent).join(''),
    getAttribute: (name: string) => attrs[name] ?? null,
    matches: (selector: string) => selector.split(',').some(part => {
      const target = part.trim();
      if (target.startsWith('.')) return attrs.class?.split(/\s+/).includes(target.slice(1));
      const attr = target.match(/^\[([\w-]+)(?:(\^?=)"([^"]*)")?\]$/);
      if (!attr) return target.toUpperCase() === node.tagName;
      const [, name, operator, value] = attr;
      if (!operator) return name in attrs;
      return operator === '^=' ? attrs[name]?.startsWith(value) : attrs[name] === value;
    }),
    contains: (other: Element): boolean => node === other || elements.some(child => child.contains(other)),
    closest: (selector: string): Element | null => node.matches(selector) ? node : node.parentElement?.closest(selector) ?? null,
    querySelectorAll: (selector: string): Element[] => elements.flatMap(child => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]),
    querySelector: (selector: string): Element | null => node.querySelectorAll(selector)[0] ?? null,
  } as unknown as Element;
  for (const child of elements) Object.assign(child, { parentElement: node });
  return node;
}
