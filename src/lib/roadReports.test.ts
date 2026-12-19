import { describe, expect, it } from 'vitest';
import { Obstacle } from './types';
import { isDuplicateRoadDamageReport } from './roadReports';

const report = (overrides: Partial<Obstacle> = {}): Obstacle => ({
  id: 'report-1',
  type: 'Pothole',
  pos: [16.5, 80.6],
  label: 'live',
  note: 'Road damage model observation',
  severity: 'high',
  time: '10:00',
  model: 'road-damage-onnx',
  reportStatus: 'new',
  ...overrides,
});

describe('isDuplicateRoadDamageReport', () => {
  it('matches same-class unresolved model reports within 35 metres', () => {
    expect(isDuplicateRoadDamageReport(
      [report()],
      { model: 'road-damage-onnx', type: 'pothole', pos: [16.5001, 80.6] },
    )).toBe(true);
  });

  it('allows resolved reports, different classes and observations outside the radius', () => {
    const activeReport = report();
    expect(isDuplicateRoadDamageReport(
      [report({ reportStatus: 'resolved' })],
      { model: activeReport.model, type: activeReport.type, pos: activeReport.pos },
    )).toBe(false);
    expect(isDuplicateRoadDamageReport(
      [activeReport],
      { model: activeReport.model, type: 'Longitudinal Crack', pos: activeReport.pos },
    )).toBe(false);
    expect(isDuplicateRoadDamageReport(
      [activeReport],
      { model: activeReport.model, type: activeReport.type, pos: [16.501, 80.6] },
    )).toBe(false);
  });

  it('does not deduplicate non-road-damage sources', () => {
    expect(isDuplicateRoadDamageReport(
      [report()],
      { model: 'yolo-general', type: 'Pothole', pos: [16.5, 80.6] },
    )).toBe(false);
  });
});
