import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CameraTrafficInsights from './CameraTrafficInsights';
import { VisionResult } from '../services';

const detection = (cls: string): VisionResult => ({
  cls,
  box: [0, 0, 10, 10],
  confidence: 0.9,
});

describe('CameraTrafficInsights', () => {
  it('counts supported vehicle classes and excludes non-vehicle detections', () => {
    render(
      <CameraTrafficInsights
        detections={[
          detection('car'),
          detection('car'),
          detection('truck'),
          detection('person'),
        ]}
        lastScanAt={Date.now()}
        addAlert={vi.fn()}
      />,
    );

    expect(screen.getByText('car: 2')).toBeTruthy();
    expect(screen.getByText('truck: 1')).toBeTruthy();
    expect(screen.queryByText('person: 1')).toBeNull();
    expect(screen.getByText(/No accident, wrong-way, flooding or ambulance model is connected/)).toBeTruthy();
  });

  it('does not classify a frame with no supported vehicles', () => {
    render(
      <CameraTrafficInsights
        detections={[detection('person')]}
        lastScanAt={Date.now()}
        addAlert={vi.fn()}
      />,
    );

    expect(screen.getByText('No supported vehicle classes in the latest model result.')).toBeTruthy();
  });
});
