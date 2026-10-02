import { parseColor, contrastRatio, pickTextColor, withAlpha } from '../js/utils.js';
import { THEMES } from '../js/config.js';

describe('parseColor', () => {
    test.each([
        ['#ff0', { r: 255, g: 255, b: 0, a: 1 }],
        ['#ff08', { r: 255, g: 255, b: 0, a: 0x88 / 255 }],
        ['#4a9eff', { r: 74, g: 158, b: 255, a: 1 }],
        ['#4A9EFF80', { r: 74, g: 158, b: 255, a: 0x80 / 255 }],
        ['rgb(255, 255, 0)', { r: 255, g: 255, b: 0, a: 1 }],
        ['rgb(255 255 0)', { r: 255, g: 255, b: 0, a: 1 }],
        ['rgba(10, 20, 30, 0.5)', { r: 10, g: 20, b: 30, a: 0.5 }],
    ])('parses %s', (input, expected) => {
        expect(parseColor(input)).toEqual(expected);
    });

    test('returns null for unparseable input when no canvas is available', () => {
        expect(parseColor('yellow')).toBeNull();
        expect(parseColor('var(--x)')).toBeNull();
        expect(parseColor('#ggg')).toBeNull();
        expect(parseColor(undefined)).toBeNull();
    });
});

describe('pickTextColor', () => {
    test('picks the candidate with the higher contrast ratio', () => {
        expect(pickTextColor('#ff0')).toBe('#0d1f2d');
        expect(pickTextColor('rgb(255,255,0)')).toBe('#0d1f2d');
        expect(pickTextColor('#000')).toBe('#f8fbff');
        expect(pickTextColor('#4a9eff')).toBe('#0d1f2d');
    });

    test('falls back to the light colour when the background is unparseable', () => {
        expect(pickTextColor('nonsense')).toBe('#f8fbff');
        expect(pickTextColor(undefined)).toBe('#f8fbff');
    });

    test('contrast ratio matches the WCAG reference values', () => {
        const white = parseColor('#fff');
        expect(contrastRatio(white, parseColor('#000'))).toBeCloseTo(21, 1);
        expect(contrastRatio(white, parseColor('#4a9eff'))).toBeCloseTo(2.75, 2);
    });
});

describe('withAlpha', () => {
    test('converts any supported format to rgba', () => {
        expect(withAlpha('#ff0', 0.5)).toBe('rgba(255, 255, 0, 0.5)');
        expect(withAlpha('#ff000080', 0.2)).toBe('rgba(255, 0, 0, 0.2)');
        expect(withAlpha('rgb(1, 2, 3)', 0.1)).toBe('rgba(1, 2, 3, 0.1)');
    });

    test('returns unparseable input unchanged', () => {
        expect(withAlpha('nonsense', 0.5)).toBe('nonsense');
    });
});

describe('theme contrast (WCAG AA 4.5:1)', () => {
    test.each(Object.entries(THEMES))('%s header and group title text', (name, theme) => {
        const accent = parseColor(theme.colors['--accent-color']);
        const groupBorder = parseColor(theme.colors['--group-border']);
        expect(
            contrastRatio(accent, parseColor(theme.colors['--accent-contrast']))
        ).toBeGreaterThanOrEqual(4.5);
        expect(
            contrastRatio(groupBorder, parseColor(pickTextColor(theme.colors['--group-border'])))
        ).toBeGreaterThanOrEqual(4.5);
    });
});
