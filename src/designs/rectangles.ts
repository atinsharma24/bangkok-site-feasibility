import { MM_PER_M, roundMm } from '../geometry/projection';
import { bounds, containsRectangle, locate, type BoundsMm, type PolygonMm } from '../geometry/topology';

export const MIN_HALF_WIDTH_MM = 1500;
const SEARCH_STEPS = 8;
const SEARCH_TOLERANCE_MM = 25;

export function footprintArea(box: BoundsMm): number {
  return (box.maxX - box.minX) * (box.maxY - box.minY) / MM_PER_M ** 2;
}

export function expand(box: BoundsMm, mm: number): BoundsMm {
  return { minX: box.minX - mm, maxX: box.maxX + mm, minY: box.minY - mm, maxY: box.maxY + mm };
}

export function centredBox(x: number, y: number, halfWidth: number, halfDepth: number): BoundsMm {
  return { minX: x - halfWidth, maxX: x + halfWidth, minY: y - halfDepth, maxY: y + halfDepth };
}

function within(box: BoundsMm, boundary: BoundsMm): boolean {
  return box.minX >= boundary.minX && box.maxX <= boundary.maxX
    && box.minY >= boundary.minY && box.maxY <= boundary.maxY;
}

interface RectangleSearch {
  readonly components: readonly PolygonMm[];
  readonly areaCapM2: number;
  readonly minimumWidthMm?: number;
  readonly limits?: BoundsMm;
  readonly accept: (box: BoundsMm) => boolean;
  readonly acceptCentre?: (x: number, y: number) => boolean;
}

export function findRectangle(search: RectangleSearch): BoundsMm | undefined {
  const minimumHalf = Math.ceil((search.minimumWidthMm ?? 2 * MIN_HALF_WIDTH_MM) / 2);
  let winner: BoundsMm | undefined;
  let winnerArea = 0;
  for (const polygon of search.components) {
    const extent = bounds(polygon.outer);
    const box = search.limits ? {
      minX: Math.max(extent.minX, search.limits.minX), maxX: Math.min(extent.maxX, search.limits.maxX),
      minY: Math.max(extent.minY, search.limits.minY), maxY: Math.min(extent.maxY, search.limits.maxY),
    } : extent;
    const width = box.maxX - box.minX;
    const height = box.maxY - box.minY;
    if (Math.min(width, height) < 2 * minimumHalf || width * height <= winnerArea * MM_PER_M ** 2) continue;
    const aspects = new Set([1, Math.max(0.25, Math.min(4, width / height)), 0.5, 2]);
    for (let xi = 1; xi < SEARCH_STEPS; xi++) {
      const x = roundMm(box.minX + width * xi / SEARCH_STEPS);
      for (let yi = 1; yi < SEARCH_STEPS; yi++) {
        const y = roundMm(box.minY + height * yi / SEARCH_STEPS);
        const center = { x, y };
        if (locate(center, polygon.outer) !== 'inside' || polygon.holes.some(hole => locate(center, hole) !== 'outside')
          || (search.acceptCentre && !search.acceptCentre(x, y))) continue;
        const xRoom = Math.min(x - box.minX, box.maxX - x);
        const yRoom = Math.min(y - box.minY, box.maxY - y);
        for (const aspect of aspects) {
          let low = Math.ceil(Math.max(minimumHalf, minimumHalf / aspect));
          if (Math.floor(low * aspect) < minimumHalf) low++;
          let high = Math.floor(Math.min(yRoom, xRoom / aspect, Math.sqrt(search.areaCapM2 * MM_PER_M ** 2 / (4 * aspect)) + 1));
          if (high < low || 4 * high * Math.floor(high * aspect) <= winnerArea * MM_PER_M ** 2) continue;
          const fits = (h: number): BoundsMm | undefined => {
            const candidate = centredBox(x, y, Math.floor(aspect * h), h);
            return within(candidate, box) && footprintArea(candidate) <= search.areaCapM2
              && containsRectangle(polygon, candidate) && search.accept(candidate) ? candidate : undefined;
          };

          let good = fits(low);
          if (!good) continue;
          while (high - low > SEARCH_TOLERANCE_MM) {
            const middle = Math.ceil((low + high) / 2);
            const result = fits(middle);
            if (result) {
              low = middle;
              good = result;
            } else {
              high = middle - 1;
            }
          }
          const max = fits(high) ?? good;
          const area = footprintArea(max);
          if (area > winnerArea) {
            winner = max;
            winnerArea = area;
          }
        }
      }
    }
  }
  return winner;
}
