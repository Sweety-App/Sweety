export type RoomBackgroundCode =
  | 'bg_free_01'
  | 'bg_free_02'
  | 'bg_premium_01'
  | 'bg_premium_02';

export interface RoomBackgroundTheme {
  code: RoomBackgroundCode;
  title: string;
  tier: 'free' | 'premium';
  gradient: readonly [string, string, string];
  auraColor: string;
  accentColor: string;
  sparkles: boolean;
}

export const ROOM_BACKGROUND_THEMES: Record<RoomBackgroundCode, RoomBackgroundTheme> = {
  bg_free_01: {
    code: 'bg_free_01',
    title: 'Free Background 1',
    tier: 'free',
    gradient: ['#2A0B1B', '#140B12', '#0E060D'],
    auraColor: '#B80D48',
    accentColor: '#F5C75E',
    sparkles: false,
  },
  bg_free_02: {
    code: 'bg_free_02',
    title: 'Free Background 2',
    tier: 'free',
    gradient: ['#4A122C', '#240B1A', '#140B12'],
    auraColor: '#D9385A',
    accentColor: '#E86A4A',
    sparkles: false,
  },
  bg_premium_01: {
    code: 'bg_premium_01',
    title: 'Premium Background 1',
    tier: 'premium',
    gradient: ['#630A2D', '#2D091D', '#120711'],
    auraColor: '#FF3B7F',
    accentColor: '#FFD166',
    sparkles: true,
  },
  bg_premium_02: {
    code: 'bg_premium_02',
    title: 'Premium Background 2',
    tier: 'premium',
    gradient: ['#42124A', '#22092F', '#100617'],
    auraColor: '#C084FC',
    accentColor: '#70DDB0',
    sparkles: true,
  },
};

export function resolveRoomBackgroundTheme(code: unknown): RoomBackgroundTheme {
  if (typeof code === 'string' && code in ROOM_BACKGROUND_THEMES) {
    return ROOM_BACKGROUND_THEMES[code as RoomBackgroundCode];
  }
  return ROOM_BACKGROUND_THEMES.bg_free_01;
}
