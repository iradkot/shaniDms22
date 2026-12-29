import React from 'react';
import {act, create} from 'react-test-renderer';
import {
  ChatThemeProvider,
  useChatColors,
  type ChatPalette,
} from '../../../src/product/ai/ChatTheme';

let mockThemeId = 'calmBlue';
jest.mock('../../../src/contexts/ThemeSettingsContext', () => ({
  useThemeSettings: () => ({themeId: mockThemeId}),
}));

let palette: ChatPalette;
function Probe() {
  palette = useChatColors();
  return null;
}

const luminance = (hex: string) => {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};
const contrast = (a: string, b: string) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

it.each(['calmBlue', 'darkFocus', 'highContrastRisk', 'sunsetGlow'])(
  'keeps %s legible on every chat surface',
  themeId => {
    mockThemeId = themeId;
    act(() => {
      create(
        <ChatThemeProvider>
          <Probe />
        </ChatThemeProvider>,
      );
    });
    const failures: string[] = [];
    const check = (fg: string, bg: string, minimum: number, name: string) => {
      const ratio = contrast(fg, bg);
      if (ratio < minimum) {
        failures.push(`${name} ${ratio.toFixed(2)}`);
      }
    };
    const surfaces = [
      'page',
      'surface',
      'soft',
      'bubble',
      'selected',
      'track',
    ] as const;
    for (const bg of surfaces) {
      for (const fg of ['ink', 'muted', 'teal', 'error'] as const) {
        check(palette[fg], palette[bg], 4.5, `${fg}/${bg}`);
      }
      for (const fg of ['control', 'previous'] as const) {
        check(palette[fg], palette[bg], 3, `${fg}/${bg}`);
      }
    }
    check(palette.onTeal, palette.teal, 4.5, 'onTeal/teal');
    [...palette.low, ...palette.range].forEach(([bg, fg]) =>
      check(fg, bg, 4.5, `${fg}/${bg}`),
    );
    expect(failures).toEqual([]);
  },
);
