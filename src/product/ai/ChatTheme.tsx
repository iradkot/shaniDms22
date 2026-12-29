import React, {createContext, useContext} from 'react';
import {useThemeSettings} from '../../contexts/ThemeSettingsContext';
import {colors as shades} from '../../style/colors';
import {getThemeById, type AppThemeId} from '../../style/theme';

/** The original light palette. Screens outside the chat use it directly. */
export const recommendationColors = {
  ink: '#163A38',
  muted: '#536764',
  teal: '#116B60',
  border: '#D5E5DF',
  soft: '#EDF6F1',
  page: '#F5F8F5',
} as const;

/** Background and a legible text colour, from least to most. */
type Scale = readonly (readonly [fill: string, text: string])[];

export interface ChatPalette
  extends Record<keyof typeof recommendationColors, string> {
  readonly surface: string;
  readonly onTeal: string;
  readonly bubble: string;
  readonly selected: string;
  readonly control: string;
  readonly track: string;
  readonly previous: string;
  readonly error: string;
  readonly errorSoft: string;
  readonly overlay: string;
  readonly low: Scale;
  readonly range: Scale;
}

const light: ChatPalette = {
  ...recommendationColors,
  surface: '#FFFFFF',
  onTeal: '#FFFFFF',
  bubble: '#DFF1EB',
  selected: '#DCEFE5',
  control: '#6E8C82',
  track: '#E6EEEB',
  previous: '#5A716D',
  error: '#9F2D27',
  errorSoft: '#FCF0E9',
  overlay: 'rgba(7,32,29,0.4)',
  low: [
    ['#EFF3F1', '#163A38'],
    ['#FCE3C8', '#3A1D05'],
    ['#F7BE85', '#3A1D05'],
    ['#E58A43', '#2A1503'],
    ['#A84A0B', '#FFFFFF'],
  ],
  range: [
    ['#EAF1EE', '#163A38'],
    ['#C9E4DB', '#163A38'],
    ['#93CABB', '#0D2E2A'],
    ['#55AE9C', '#06211D'],
    ['#116B60', '#FFFFFF'],
  ],
};

function palette(id: AppThemeId): ChatPalette {
  const theme = getThemeById(id);
  const base = {
    page: theme.backgroundColor,
    surface: theme.white,
    ink: theme.textColor,
    border: theme.borderColor,
  };
  switch (id) {
    case 'darkFocus':
      return {
        ...base,
        muted: '#B6C0CE',
        // The theme's own accent is too dim for small text on its cards.
        teal: shades.indigo[200],
        onTeal: '#111827',
        soft: '#2B3648',
        bubble: '#31405A',
        selected: '#3A4766',
        control: '#8E9CB1',
        track: '#374357',
        previous: '#B0BBCB',
        error: '#FFB4AB',
        errorSoft: '#46272A',
        overlay: 'rgba(0,0,0,0.6)',
        low: [
          ['#2B3648', '#F9FAFB'],
          ['#543F2B', '#F9FAFB'],
          ['#84531F', '#FFFFFF'],
          ['#D4853A', '#1B0F02'],
          ['#FFBE73', '#1B0F02'],
        ],
        range: [
          ['#2B3648', '#F9FAFB'],
          ['#284B50', '#F9FAFB'],
          ['#28686A', '#FFFFFF'],
          ['#3FA699', '#04120F'],
          ['#83E3D2', '#04120F'],
        ],
      };
    case 'highContrastRisk':
      return {
        ...base,
        muted: '#3F3F3F',
        teal: '#124A17',
        onTeal: '#FFFFFF',
        soft: '#EDF4ED',
        border: '#7A6666',
        bubble: '#DDEFDD',
        selected: '#CFE8CF',
        control: '#555555',
        track: '#E3DCDC',
        previous: '#444444',
        error: '#9B0F0F',
        errorSoft: '#FFE9E7',
        overlay: 'rgba(0,0,0,0.6)',
        low: [
          ['#F1EEEE', '#111111'],
          ['#FBD0CB', '#111111'],
          ['#F29A92', '#111111'],
          ['#C62F26', '#FFFFFF'],
          ['#7A0C0C', '#FFFFFF'],
        ],
        range: [
          ['#EDF1ED', '#111111'],
          ['#C9E4CA', '#111111'],
          ['#8CC68F', '#111111'],
          ['#2F7D34', '#FFFFFF'],
          ['#124A17', '#FFFFFF'],
        ],
      };
    case 'sunsetGlow':
      return {
        ...light,
        ...base,
        muted: '#6A5466',
        teal: theme.primaryColor,
        soft: '#F8EAF4',
        bubble: '#F3DDEE',
        selected: '#EBCFE6',
        control: '#8C6F88',
        track: '#F0E3EB',
        previous: '#6A5466',
      };
    default:
      return light;
  }
}

const palettes = {
  calmBlue: light,
  darkFocus: palette('darkFocus'),
  highContrastRisk: palette('highContrastRisk'),
  sunsetGlow: palette('sunsetGlow'),
} satisfies Record<AppThemeId, ChatPalette>;

const ChatPaletteContext = createContext<ChatPalette>(light);

/** Reports, settings and history keep the light palette until they opt in. */
export function ChatThemeProvider({children}: React.PropsWithChildren) {
  const {themeId} = useThemeSettings();
  return (
    <ChatPaletteContext.Provider value={palettes[themeId]}>
      {children}
    </ChatPaletteContext.Provider>
  );
}

/** Keeps parts that still use fixed light colours consistent within themselves. */
export function ChatLightTheme({children}: React.PropsWithChildren) {
  return (
    <ChatPaletteContext.Provider value={light}>
      {children}
    </ChatPaletteContext.Provider>
  );
}

export const useChatColors = () => useContext(ChatPaletteContext);

/** Build a style sheet once per palette. */
export function chatStyles<T>(create: (colors: ChatPalette) => T) {
  const cache = new Map<ChatPalette, T>();
  return () => {
    const colors = useChatColors();
    let s = cache.get(colors);
    if (!s) {
      s = create(colors);
      cache.set(colors, s);
    }
    return {s, colors};
  };
}
