import { describe, expect, it, vi } from 'vitest';

import { BossKeyService, type HotkeyRegistrar } from '../../../../src/main/services/bossKey';

function makeRegistrar() {
  const registered = new Map<string, () => void>();
  const register = vi.fn((accelerator: string, callback: () => void) => {
    if (registered.has(accelerator)) return false; // taken by another app
    registered.set(accelerator, callback);
    return true;
  });
  const unregister = vi.fn((accelerator: string) => {
    registered.delete(accelerator);
  });
  return {
    registrar: { register, unregister } as HotkeyRegistrar,
    registered,
    register,
    unregister,
    fire(accelerator: string) {
      registered.get(accelerator)?.();
    },
  };
}

describe('BossKeyService', () => {
  it('registers the accelerator and fires the trigger', () => {
    const fake = makeRegistrar();
    const onTrigger = vi.fn();
    const service = new BossKeyService(fake.registrar, onTrigger);

    expect(service.apply('F12')).toBe(true);
    expect(service.active()).toBe('F12');

    fake.fire('F12');
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('replaces the old registration when the key changes', () => {
    const fake = makeRegistrar();
    const service = new BossKeyService(fake.registrar, vi.fn());

    service.apply('F12');
    service.apply('Ctrl+Shift+B');

    expect(service.active()).toBe('Ctrl+Shift+B');
    expect(fake.unregister).toHaveBeenCalledWith('F12');
    expect(fake.registered.has('F12')).toBe(false);
    expect(fake.registered.has('Ctrl+Shift+B')).toBe(true);
  });

  it('is disabled by an empty accelerator and releases the old one', () => {
    const fake = makeRegistrar();
    const service = new BossKeyService(fake.registrar, vi.fn());

    service.apply('F12');
    expect(service.apply('')).toBe(true);
    expect(service.active()).toBeNull();
    expect(fake.registered.size).toBe(0);
  });

  it('reports failure when the accelerator is taken elsewhere', () => {
    const fake = makeRegistrar();
    const service = new BossKeyService(fake.registrar, vi.fn());

    fake.register('F12', vi.fn()); // another application holds it
    expect(service.apply('F12')).toBe(false);
    expect(service.active()).toBeNull();
  });

  it('is idempotent for the same accelerator', () => {
    const fake = makeRegistrar();
    const service = new BossKeyService(fake.registrar, vi.fn());

    service.apply('F12');
    service.apply('F12');
    service.apply(' F12 ');

    expect(fake.register).toHaveBeenCalledTimes(1);
    expect(service.active()).toBe('F12');
  });

  it('dispose releases the registration', () => {
    const fake = makeRegistrar();
    const service = new BossKeyService(fake.registrar, vi.fn());

    service.apply('F12');
    service.dispose();

    expect(service.active()).toBeNull();
    expect(fake.registered.size).toBe(0);
  });
});
