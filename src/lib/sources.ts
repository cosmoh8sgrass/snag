/** The statements between a number and its queries, in the order they are reached from the number. */
export function chain(expr: string, via: string[], formulas: Record<string, string>): string[] {
  const order: string[] = [];
  const left = new Set(via);
  let reading = expr;
  while (left.size) {
    const next = [...left].filter((name) => new RegExp("\\b" + name + "\\b").test(reading));
    if (!next.length) break;
    for (const name of next) left.delete(name);
    order.push(...next);
    reading = next.map((name) => formulas[name] ?? "").join(" ");
  }
  return [...order, ...left];
}
