import { hav } from './routing';
import { Obstacle } from './types';

const DUPLICATE_RADIUS_KM = 0.035;

export function isDuplicateRoadDamageReport(
  existingReports: Obstacle[],
  candidate: Pick<Obstacle, 'model' | 'type' | 'pos'>,
): boolean {
  if (candidate.model !== 'road-damage-onnx') return false;

  return existingReports.some(existing =>
    existing.model === candidate.model
    && existing.type.trim().toLowerCase() === candidate.type.trim().toLowerCase()
    && existing.reportStatus !== 'resolved'
    && hav(existing.pos, candidate.pos) <= DUPLICATE_RADIUS_KM
  );
}
