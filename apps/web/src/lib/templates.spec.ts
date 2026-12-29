import { contrast, createLayoutSchema, isElement, readableOn } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { sizeText, toSaveZones } from './layouts';
import { TEMPLATES, toDesign } from './templates';

const cases = TEMPLATES.flatMap((template) =>
  template.sizes.map((size) => [`${template.id} ${size.width}`, template, size] as const),
);

describe('templates', () => {
  it.each(cases)('%s becomes a layout that the API accepts', (_, template, size) => {
    const { zones, ...design } = toDesign(template, size, null);
    const body = { ...design, name: template.name, zones: toSaveZones(zones) };
    expect(createLayoutSchema.safeParse(body).error).toBeUndefined();
    for (const { x, y, width, height } of zones) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(size.width);
      expect(y + height).toBeLessThanOrEqual(size.height);
    }
  });

  it('has ids that occur once', () => {
    expect(new Set(TEMPLATES.map(({ id }) => id)).size).toBe(TEMPLATES.length);
  });

  it('takes over the house style, except for an emergency', () => {
    const font = '0b9d1f0a-0000-4000-8000-000000000000';
    const brand = {
      ...{ colors: ['#ffee00', '#003366'], logo: null },
      ...{ headingFont: font, bodyFont: 'lora' as const },
    };
    const [sale, alarm] = ['korting', 'ontruiming'].map((id) => {
      const template = TEMPLATES.find((it) => it.id === id);
      const size = template?.sizes[0];
      if (!template || !size) throw new Error('No such template');
      return toDesign(template, size, brand);
    });
    expect(sale?.background).toBe('#ffee00');
    expect(sale?.zones.find(({ name }) => name === 'Korting')?.content).toMatchObject({
      ...{ font, color: '#111111' },
    });
    expect(alarm?.background).toBe('#b00020');
  });

  it('can publish an emergency at once', () => {
    for (const template of TEMPLATES.filter(({ sector }) => sector === 'noodmelding')) {
      for (const size of template.sizes) {
        const { zones } = toDesign(template, size, null);
        expect(zones.every(({ content }) => isElement(content))).toBe(true);
      }
    }
  });
});

describe('sizes and colors', () => {
  it('names the usual sizes', () => {
    expect(sizeText({ width: 1080, height: 1920 })).toBe('staand, 1080 × 1920');
    expect(sizeText({ width: 1000, height: 500 })).toBe('1000 × 500');
  });

  it('writes in a color that can be read', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    for (const color of ['#ffc400', '#b00020', '#777777', '#19c5a9', '#0b3d91']) {
      expect(contrast(color, readableOn(color))).toBeGreaterThan(4.4);
    }
  });
});
