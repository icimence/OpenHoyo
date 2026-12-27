export interface DonutSegment {
  /** Unique key for the segment, used for the active and selected segment. */
  id: string;
  /** Name shown in the legend and the ring's center while active. */
  name: string;
  /** Any CSS color, such as "#2563eb" or "var(--chart-1)". */
  color: string;
  /** Nonnegative value. Zero and invalid values are left out of the ring. */
  value: number;
}

export type PlacedSegment = DonutSegment & {
  /** Share of the total, from 0 to 1. */
  share: number;
  /** Centerline arc path in the 200 × 200 viewBox. */
  path: string;
};

export const DONUT_SIZE = 200;
const CENTER = DONUT_SIZE / 2;

const point = (radius: number, degrees: number) => {
  const radians = (degrees * Math.PI) / 180;
  return [CENTER + radius * Math.sin(radians), CENTER - radius * Math.cos(radians)];
};

/**
 * Keep every slice proportional after reserving the gaps. If even one slice
 * cannot contain its two round ends, use radial edges throughout the ring.
 * A round dot would otherwise extend beyond a small slice into its neighbours.
 */
export function buildDonut(
  segments: readonly DonutSegment[],
  { radius, thickness, gap }: { radius: number; thickness: number; gap: number },
) {
  const valid = segments.filter((segment) => Number.isFinite(segment.value) && segment.value > 0);
  const total = valid.reduce((sum, segment) => sum + segment.value, 0);
  const capDegrees = Math.asin(Math.min(1, thickness / (2 * radius))) * (180 / Math.PI);
  const single = valid.length === 1;
  const spacing = single ? 0 : Math.min(Math.max(0, gap), 180 / Math.max(valid.length, 1));
  const available = 360 - valid.length * spacing;
  const rounded = valid.length > 1 && valid.every((s) => (s.value / total) * available > 2 * capDegrees);
  const lineCap = rounded ? "round" : "butt";
  const inset = rounded ? capDegrees : 0;
  let cursor = spacing / 2;
  const placed: PlacedSegment[] = valid.map((segment) => {
    const share = total ? segment.value / total : 0;
    const sweep = share * available;
    const start = cursor + inset;
    const end = cursor + sweep - inset;
    cursor += sweep + spacing;
    let path: string;
    if (single) {
      // A full ring needs two half arcs; one arc cannot start and end together.
      const [x1, y1] = point(radius, 0);
      const [x2, y2] = point(radius, 180);
      path = `M ${x1} ${y1} A ${radius} ${radius} 0 1 1 ${x2} ${y2} A ${radius} ${radius} 0 1 1 ${x1} ${y1}`;
    } else {
      const [x1, y1] = point(radius, start);
      const [x2, y2] = point(radius, end);
      path = `M ${x1} ${y1} A ${radius} ${radius} 0 ${end - start > 180 ? 1 : 0} 1 ${x2} ${y2}`;
    }
    return { ...segment, share, path };
  });
  return { placed, total, lineCap } as const;
}
