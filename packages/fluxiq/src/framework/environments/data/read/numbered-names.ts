/** Names given one after another, each as it is said or, where an earlier one took that, numbered (`said #2`), so none is lost. */
export function environmentNumberedNames(): (said: string) => string {
  const taken = new Set<string>();
  // The number each said name goes on from: every one before it is taken, and names are many.
  const next = new Map<string, number>();
  return (said) => {
    let name = said;
    let count = next.get(said) ?? 2;
    for (; taken.has(name); count += 1) name = `${said} #${count}`;
    next.set(said, count);
    taken.add(name);
    return name;
  };
}
