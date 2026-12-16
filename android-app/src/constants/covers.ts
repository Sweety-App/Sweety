export const COVER_IMAGE_IDS = ['cover_01', 'cover_02', 'cover_03', 'cover_04'] as const;
export type CoverImageId = (typeof COVER_IMAGE_IDS)[number];

export interface PresetCoverTheme {
  id: CoverImageId;
  label: string;
  bgColor: string;
  borderColor: string;
  accentColor: string;
  textColor: string;
  gradient: readonly [string, string];
}

export const PRESET_ROOM_COVERS: readonly PresetCoverTheme[] = [
  {
    id: 'cover_01',
    label: 'Midnight Indigo',
    bgColor: '#24124A',
    borderColor: '#9333FF',
    accentColor: '#C084FF',
    textColor: '#FFFFFF',
    gradient: ['#2D125E', '#160D2B'],
  },
  {
    id: 'cover_02',
    label: 'Warm Amber',
    bgColor: '#382411',
    borderColor: '#FFD84D',
    accentColor: '#FFD84D',
    textColor: '#FFFFFF',
    gradient: ['#472814', '#1B102E'],
  },
  {
    id: 'cover_03',
    label: 'Sage Studio',
    bgColor: '#0D2F33',
    borderColor: '#24D6B5',
    accentColor: '#6CF0D7',
    textColor: '#FFFFFF',
    gradient: ['#103E42', '#120E29'],
  },
  {
    id: 'cover_04',
    label: 'Plum Lounge',
    bgColor: '#3B1136',
    borderColor: '#FF3B9D',
    accentColor: '#FF85C2',
    textColor: '#FFFFFF',
    gradient: ['#4E1342', '#1C0D2B'],
  },
] as const;

export function getPresetRoomCover(id: unknown): PresetCoverTheme | null {
  if (typeof id !== 'string') return null;
  return PRESET_ROOM_COVERS.find((c) => c.id === id) ?? null;
}
