// The object chips of a timeline row, as a plain function with no React (P5-T04, D-057).

/**
 * One entry per object class, in the order the classes first appear, so two people make one chip.
 * @param {{ label: string }[]} objects  a frame's detected objects
 * @returns {{ label: string, count: number }[]}
 */
export function objectChips(objects) {
  const counts = new Map(); // a Map keeps the order in which the labels were first added
  for (const { label } of objects) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].map(([label, count]) => ({ label, count }));
}
