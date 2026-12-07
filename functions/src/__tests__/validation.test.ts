import { describe, it, expect } from 'vitest';
import {
  isNonEmptyString,
  isValidDate,
  validateCreateProfilePayload,
  validateUpdateProfilePayload,
} from '../validation/profile';

// ============================================================
// isNonEmptyString
// ============================================================
describe('isNonEmptyString', () => {
  it('returns false for empty string', () => {
    expect(isNonEmptyString('')).toBe(false);
  });

  it('returns true for "hello"', () => {
    expect(isNonEmptyString('hello')).toBe(true);
  });

  it('returns false for whitespace-only string', () => {
    expect(isNonEmptyString('  ')).toBe(false);
  });

  it('returns false for null', () => {
    expect(isNonEmptyString(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isNonEmptyString(undefined)).toBe(false);
  });

  it('returns false for number', () => {
    expect(isNonEmptyString(123)).toBe(false);
  });
});

// ============================================================
// isValidDate
// ============================================================
describe('isValidDate', () => {
  it('accepts valid date "2025-01-15"', () => {
    expect(isValidDate('2025-01-15')).toBe(true);
  });

  it('rejects Feb 29 in non-leap year', () => {
    expect(isValidDate('2025-02-29')).toBe(false);
  });

  it('accepts Feb 29 in leap year', () => {
    expect(isValidDate('2024-02-29')).toBe(true);
  });

  it('rejects month 13', () => {
    expect(isValidDate('2025-13-01')).toBe(false);
  });

  it('rejects day 32', () => {
    expect(isValidDate('2025-01-32')).toBe(false);
  });

  it('rejects non-date string', () => {
    expect(isValidDate('not-a-date')).toBe(false);
  });

  it('rejects wrong format "2025-1-1"', () => {
    expect(isValidDate('2025-1-1')).toBe(false);
  });
});

// ============================================================
// validateCreateProfilePayload
// ============================================================
describe('validateCreateProfilePayload', () => {
  const validPayload = {
    ownerDeviceId: 'device-abc-123',
    name: 'Albert Einstein',
    birthDate: '1879-03-14',
    birthTime: '11:30',
    timeUnknown: false,
    birthPlace: 'Ulm, Germany',
    lat: 48.4011,
    lng: 9.9876,
  };

  it('returns empty errors for valid complete payload', () => {
    const errors = validateCreateProfilePayload(validPayload);
    expect(errors).toEqual([]);
  });

  it('returns error for missing ownerDeviceId', () => {
    const { ownerDeviceId, ...rest } = validPayload;
    const errors = validateCreateProfilePayload(rest);
    expect(errors.some((e) => e.field === 'ownerDeviceId')).toBe(true);
  });

  it('returns error for missing name', () => {
    const { name, ...rest } = validPayload;
    const errors = validateCreateProfilePayload(rest);
    expect(errors.some((e) => e.field === 'name')).toBe(true);
  });

  it('returns error for name > 100 chars', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      name: 'x'.repeat(101),
    });
    expect(errors.some((e) => e.field === 'name')).toBe(true);
  });

  it('returns error for invalid birthDate format', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      birthDate: '14-03-1879',
    });
    expect(errors.some((e) => e.field === 'birthDate')).toBe(true);
  });

  it('returns error for invalid birthTime format', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      birthTime: '25:00',
    });
    expect(errors.some((e) => e.field === 'birthTime')).toBe(true);
  });

  it('returns error for non-boolean timeUnknown', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      timeUnknown: 'yes',
    });
    expect(errors.some((e) => e.field === 'timeUnknown')).toBe(true);
  });

  it('returns error for lat out of range (-91)', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      lat: -91,
    });
    expect(errors.some((e) => e.field === 'lat')).toBe(true);
  });

  it('returns error for lng out of range (181)', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      lng: 181,
    });
    expect(errors.some((e) => e.field === 'lng')).toBe(true);
  });

  it('returns error for null payload', () => {
    const errors = validateCreateProfilePayload(null);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('allows null birthTime without error', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      birthTime: null,
    });
    expect(errors.some((e) => e.field === 'birthTime')).toBe(false);
  });

  it('accepts optional current place fields', () => {
    const errors = validateCreateProfilePayload({
      ...validPayload,
      relocationEnabled: true,
      currentPlace: 'Chicago, United States',
      currentLat: 41.8781,
      currentLng: -87.6298,
    });
    expect(errors).toEqual([]);
  });

  describe('birthEstimate (a birth recovered from a chart picture)', () => {
    const withEstimate = (birthEstimate: unknown, extra: Record<string, unknown> = {}) =>
      validateCreateProfilePayload({ ...validPayload, ...extra, birthEstimate });
    const rejected = (errors: ReturnType<typeof validateCreateProfilePayload>) =>
      errors.some((e) => e.field === 'birthEstimate');

    it('accepts the time and place uncertainty, either one alone, or no estimate at all', () => {
      expect(withEstimate({ source: 'chart_image', timeAccuracyMinutes: 1, placeAccuracyKm: 21 })).toEqual([]);
      expect(withEstimate({ source: 'chart_image', timeAccuracyMinutes: 0.8 })).toEqual([]);
      expect(withEstimate({ source: 'chart_image', placeAccuracyKm: 20.1 })).toEqual([]);
      expect(withEstimate(undefined)).toEqual([]);
      // The callable SDK sends an undefined field as null.
      expect(withEstimate(null)).toEqual([]);
    });

    it('rejects an unknown source, an empty estimate and unknown fields', () => {
      expect(rejected(withEstimate({ source: 'ai_guess', timeAccuracyMinutes: 1 }))).toBe(true);
      expect(rejected(withEstimate({ timeAccuracyMinutes: 1 }))).toBe(true);
      expect(rejected(withEstimate({ source: 'chart_image' }))).toBe(true);
      expect(rejected(withEstimate({ source: 'chart_image', timeAccuracyMinutes: 1, exact: true }))).toBe(true);
      expect(rejected(withEstimate('chart_image'))).toBe(true);
      expect(rejected(withEstimate([1, 2]))).toBe(true);
    });

    it('rejects an uncertainty that is not a finite, positive, bounded number', () => {
      for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '5', 24 * 60 + 1]) {
        expect(rejected(withEstimate({ source: 'chart_image', timeAccuracyMinutes: bad })), `time ${bad}`).toBe(true);
      }
      for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '5', 20_017]) {
        expect(rejected(withEstimate({ source: 'chart_image', placeAccuracyKm: bad })), `place ${bad}`).toBe(true);
      }
      expect(withEstimate({ source: 'chart_image', timeAccuracyMinutes: 24 * 60, placeAccuracyKm: 20_016 })).toEqual([]);
    });

    it('rejects a time uncertainty for a profile without a birth time', () => {
      const estimate = { source: 'chart_image', timeAccuracyMinutes: 1, placeAccuracyKm: 21 };
      expect(rejected(withEstimate(estimate, { birthTime: null, timeUnknown: true }))).toBe(true);
      expect(withEstimate({ source: 'chart_image', placeAccuracyKm: 21 }, { birthTime: null, timeUnknown: true })).toEqual([]);
    });
  });
});

// ============================================================
// validateUpdateProfilePayload
// ============================================================
describe('validateUpdateProfilePayload', () => {
  it('returns empty errors for valid partial update', () => {
    const errors = validateUpdateProfilePayload({
      ownerDeviceId: 'device-abc-123',
      name: 'New Name',
    });
    expect(errors).toEqual([]);
  });

  it('returns error for missing ownerDeviceId', () => {
    const errors = validateUpdateProfilePayload({ name: 'New Name' });
    expect(errors.some((e) => e.field === 'ownerDeviceId')).toBe(true);
  });

  it('returns error when no updatable fields provided', () => {
    const errors = validateUpdateProfilePayload({
      ownerDeviceId: 'device-abc-123',
    });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('validates field values same as create', () => {
    const errors = validateUpdateProfilePayload({
      ownerDeviceId: 'device-abc-123',
      lat: -91,
    });
    expect(errors.some((e) => e.field === 'lat')).toBe(true);
  });

  it('accepts current place updates', () => {
    const errors = validateUpdateProfilePayload({
      ownerDeviceId: 'device-abc-123',
      relocationEnabled: true,
      currentPlace: 'Chicago, United States',
      currentLat: 41.8781,
      currentLng: -87.6298,
    });
    expect(errors).toEqual([]);
  });

  it('rejects invalid current coordinates', () => {
    const errors = validateUpdateProfilePayload({
      ownerDeviceId: 'device-abc-123',
      currentLat: 91,
      currentLng: -181,
    });
    expect(errors.some((e) => e.field === 'currentLat')).toBe(true);
    expect(errors.some((e) => e.field === 'currentLng')).toBe(true);
  });
});
