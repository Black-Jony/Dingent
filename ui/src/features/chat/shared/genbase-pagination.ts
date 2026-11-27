export function getPageNumbers(
  current: number,
  total: number,
): Array<number | "ellipsis"> {
  const start = Math.max(1, Math.min(current - 2, total - 4));
  const end = Math.min(total, start + 4);
  const pages = Array.from(
    new Set([
      1,
      ...Array.from({ length: end - start + 1 }, (_, index) => start + index),
      total,
    ]),
  ).sort((a, b) => a - b);
  return pages.flatMap(
    (page, index): Array<number | "ellipsis"> =>
      index > 0 && page - pages[index - 1] > 1 ? ["ellipsis", page] : [page],
  );
}
