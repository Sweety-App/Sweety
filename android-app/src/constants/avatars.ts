import { type ImageSourcePropType } from 'react-native';
import avatar01 from '../../assets/avatars/avatar-01.png';
import avatar02 from '../../assets/avatars/avatar-02.png';
import avatar03 from '../../assets/avatars/avatar-03.png';
import avatar04 from '../../assets/avatars/avatar-04.png';
import avatar05 from '../../assets/avatars/avatar-05.png';

export const PRESET_AVATARS = [
  {
    id: 'avatar_01',
    image: avatar01 as ImageSourcePropType,
    label: 'Avatar 1',
  },
  {
    id: 'avatar_02',
    image: avatar02 as ImageSourcePropType,
    label: 'Avatar 2',
  },
  {
    id: 'avatar_03',
    image: avatar03 as ImageSourcePropType,
    label: 'Avatar 3',
  },
  {
    id: 'avatar_04',
    image: avatar04 as ImageSourcePropType,
    label: 'Avatar 4',
  },
  {
    id: 'avatar_05',
    image: avatar05 as ImageSourcePropType,
    label: 'Avatar 5',
  },
] as const;

export type PresetAvatar = (typeof PRESET_AVATARS)[number];
export type AvatarId = PresetAvatar['id'];

export const AVATAR_IDS = ['avatar_01', 'avatar_02', 'avatar_03', 'avatar_04', 'avatar_05'] as const;
export const DEFAULT_AVATAR_ID: AvatarId = 'avatar_01';

const AVATAR_BY_ID = new Map<string, PresetAvatar>(PRESET_AVATARS.map((item) => [item.id, item]));

export function isValidAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && AVATAR_BY_ID.has(value);
}

export function resolveAvatarId(value: unknown): AvatarId {
  return isValidAvatarId(value) ? value : DEFAULT_AVATAR_ID;
}

export function getPresetAvatar(avatarId?: string | null): PresetAvatar {
  if (avatarId && AVATAR_BY_ID.has(avatarId)) {
    return AVATAR_BY_ID.get(avatarId)!;
  }
  return PRESET_AVATARS[0];
}
