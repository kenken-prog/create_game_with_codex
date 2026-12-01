import { describe, expect, it } from 'vitest';
import { definition, editable, makeDefinition, makeWorld, timeBand, world } from '../src/shared/model.ts';

describe('save schema', () => {
  it('requires a name and a composite for a formal definition', () => {
    const draft = makeDefinition('entity');
    expect(editable.safeParse(draft).success).toBe(true);
    expect(definition.safeParse(draft).success).toBe(false);
  });
  it('validates map bounds and rejects a custom interval without a duration', () => {
    expect(world.safeParse(makeWorld('最小', 128, 8192)).success).toBe(true);
    expect(world.safeParse(makeWorld('範囲外', 127, 8193)).success).toBe(false);
    expect(timeBand.safeParse({ mode: 'custom', start: 1, end: 1 }).success).toBe(false);
  });
});
