// Circular blocks preserve short-range dependence between overlapping forecasts.
// CI levels are Bonferroni-adjusted for three declared forecast horizons.
export function circularBlockInterval(rows, statistic, { samples = 1200, blockLength = 7, comparisons = 3 } = {}) {
  if (rows.length < Math.max(30, blockLength * 4)) return null;
  let seed = 28112026;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const values = [];
  for (let sample = 0; sample < samples; sample += 1) {
    const selected = [];
    while (selected.length < rows.length) {
      const start = Math.floor(random() * rows.length);
      for (let offset = 0; offset < blockLength && selected.length < rows.length; offset += 1) selected.push(rows[(start + offset) % rows.length]);
    }
    values.push(statistic(selected));
  }
  values.sort((a,b)=>a-b);
  const tail = .05 / comparisons / 2;
  return { lower: values[Math.floor(values.length * tail)], upper: values[Math.min(values.length-1,Math.floor(values.length * (1-tail)))], blockLength, samples, comparisons, familyConfidence: .95, method: 'circular-block-bootstrap' };
}

export function roi3Targets(history) {
  if (history.length < 3) return [];
  const recent = history.slice(-3).map(day=>day.unique || day.numbers);
  return [...recent[0]].filter(number=>recent[1].has(number) && recent[2].has(number)).sort().slice(0,2);
}
