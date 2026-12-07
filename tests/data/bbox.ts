export type Position = [number, number];
export type Bbox = [number, number, number, number];

function segmentIntersectsBbox(a: Position, b: Position, [west, south, east, north]: Bbox): boolean {
  let enter = 0;
  let leave = 1;
  const axes = [[a[0], b[0], west, east], [a[1], b[1], south, north]] as const;
  for (const [start, end, min, max] of axes) {
    const delta = end - start;
    if (delta === 0) {
      if (start < min || start > max) return false;
      continue;
    }
    const near = (min - start) / delta;
    const far = (max - start) / delta;
    enter = Math.max(enter, Math.min(near, far));
    leave = Math.min(leave, Math.max(near, far));
    if (enter > leave) return false;
  }
  return true;
}

export function pathIntersectsBbox(path: Position[], bbox: Bbox): boolean {
  return path.slice(1).some((point, index) => segmentIntersectsBbox(path[index]!, point, bbox));
}

function ringContains([x, y]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let index = 1; index < ring.length; index++) {
    const [ax, ay] = ring[index - 1]!;
    const [bx, by] = ring[index]!;
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonIntersectsBbox(rings: Position[][], bbox: Bbox): boolean {
  if (rings.some((ring) => pathIntersectsBbox(ring, bbox))) return true;
  // With no edge intersection, the rectangle can still be fully inside the footprint.
  const [outer, ...holes] = rings;
  const corner: Position = [bbox[0], bbox[1]];
  return ringContains(corner, outer!) && !holes.some((hole) => ringContains(corner, hole));
}
