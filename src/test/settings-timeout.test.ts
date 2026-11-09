import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, upgradeSettings } from '@/lib/db';

describe('analysis request timeout', () => {
  it('defaults to 520000ms', () => {
    expect(DEFAULT_SETTINGS.requestTimeoutMs).toBe(520000);
  });
  it('upgrades saved settings still on the old 120000ms default', () => {
    expect(upgradeSettings({ ...DEFAULT_SETTINGS, requestTimeoutMs: 120000 }).requestTimeoutMs).toBe(520000);
  });
  it('keeps a custom timeout the user chose', () => {
    expect(upgradeSettings({ ...DEFAULT_SETTINGS, requestTimeoutMs: 300000 }).requestTimeoutMs).toBe(300000);
  });
});
