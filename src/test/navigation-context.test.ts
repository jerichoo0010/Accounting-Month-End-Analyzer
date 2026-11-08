import { expect, it, vi } from 'vitest';

it('retains the navigation context across module reloads', async () => {
  await import('@/components/app-shell');
  const globals = globalThis as unknown as Record<string, unknown>;
  const original = globals.__closeflowShellContext;
  expect(original).toBeDefined();
  vi.resetModules();
  await import('@/components/app-shell');
  expect(globals.__closeflowShellContext).toBe(original);
});