import { describe, expect, it } from 'vitest';
import { finiteCapsule } from '../../src/geometry/regions';
import { containsRectangle, rectangle } from '../../src/geometry/topology';

describe('exact grid geometry', () => {
  it('rejects an enclosed exclusion that passes corner testing and a 1 mm boundary excursion', () => {
    const polygon = {
      outer: rectangle({ minX: 0, minY: 0, maxX: 30000, maxY: 20000 }),
      holes: [rectangle({ minX: 10000, minY: 8000, maxX: 12000, maxY: 10000 }).reverse()],
    };
    expect(containsRectangle(polygon, { minX: 2000, minY: 3000, maxX: 8000, maxY: 12000 })).toBe(true);
    expect(containsRectangle(polygon, { minX: 8000, minY: 6000, maxX: 14000, maxY: 12000 })).toBe(false);
    expect(containsRectangle(polygon, { minX: -1, minY: 3000, maxX: 8000, maxY: 12000 })).toBe(false);
  });

  it('rejects a bridge across an indentation even when all four corners lie inside the shell', () => {
    const polygon = {
      outer: [
        { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 20, y: 20 },
        { x: 20, y: 8 }, { x: 10, y: 8 }, { x: 10, y: 20 }, { x: 0, y: 20 },
      ],
      holes: [],
    };
    expect(containsRectangle(polygon, { minX: 3, minY: 10, maxX: 25, maxY: 14 })).toBe(false);
    expect(containsRectangle(polygon, { minX: 3, minY: 2, maxX: 25, maxY: 6 })).toBe(true);
  });

  it('pads round caps for short and oblique finite segments with a measurable clearance', () => {
    const a = { x: 987654, y: -987654 };
    for (const [dx, dy] of [[1, 0], [0, 1], [1, -1], [8, 3], [-3000, 4000], [1000, -1500]] as const) {
      const b = { x: a.x + dx, y: a.y + dy };
      const ring = finiteCapsule(a, b, 3000).outer;
      const dxdy = Math.hypot(dx, dy);
      for (const [i, p] of ring.entries()) {
        const q = ring[(i + 1) % ring.length]!;
        const signedDistanceToLine = (x: number, y: number) => (
          ((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)) / Math.hypot(q.x - p.x, q.y - p.y)
        );
        expect(signedDistanceToLine(a.x, a.y)).toBeGreaterThan(3000);
        expect(signedDistanceToLine(b.x, b.y)).toBeGreaterThan(3000);
        const t = Math.max(0, Math.min(dxdy, ((p.x - a.x) * dx + (p.y - a.y) * dy) / dxdy));
        expect(Math.hypot(p.x - a.x - t * dx / dxdy, p.y - a.y - t * dy / dxdy)).toBeLessThan(3033);
      }
    }
  });
});
