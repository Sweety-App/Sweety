export const PRESET_AVATARS = [
  {
    id: 'avatar_01',
    src: '/avatars/avatar-01.png',
    label: 'Avatar 1',
  },
  {
    id: 'avatar_02',
    src: '/avatars/avatar-02.png',
    label: 'Avatar 2',
  },
  {
    id: 'avatar_03',
    src: '/avatars/avatar-03.png',
    label: 'Avatar 3',
  },
  {
    id: 'avatar_04',
    src: '/avatars/avatar-04.png',
    label: 'Avatar 4',
  },
  {
    id: 'avatar_05',
    src: '/avatars/avatar-05.png',
    label: 'Avatar 5',
  },
] as const;

export type AvatarId = (typeof PRESET_AVATARS)[number]['id'];

export const AVATAR_IDS = PRESET_AVATARS.map((item) => item.id) as unknown as readonly [
  AvatarId,
  ...AvatarId[],
];

export const DEFAULT_AVATAR_ID: AvatarId = 'avatar_01';

const AVATAR_ID_SET = new Set<string>(AVATAR_IDS);

export function isValidAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && AVATAR_ID_SET.has(value);
}

export function resolveAvatarId(value: unknown): AvatarId {
  return isValidAvatarId(value) ? value : DEFAULT_AVATAR_ID;
}

export function getPresetAvatar(avatarId?: string | null) {
  const resolved = resolveAvatarId(avatarId);
  return PRESET_AVATARS.find((item) => item.id === resolved) ?? PRESET_AVATARS[0];
}
