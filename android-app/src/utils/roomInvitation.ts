export type RoomInvitation = {
    type: 'TWEO_ROOM_INVITE';
    version: 1;
    sessionId: string;
    roomName: string;
    hostName: string;
};

const ROOM_INVITE_PREFIX = '[[TWEO_ROOM_INVITE_V1]]';

export function createRoomInvitationMessage(input: {
    sessionId: string;
    roomName: string;
    hostName: string;
}): string {
    const payload: RoomInvitation = {
        type: 'TWEO_ROOM_INVITE',
        version: 1,
        sessionId: input.sessionId,
        roomName: input.roomName.trim().slice(0, 80) || 'Live room',
        hostName: input.hostName.trim().slice(0, 60) || 'Tweo host',
    };

    return `${ROOM_INVITE_PREFIX}${JSON.stringify(payload)}`;
}

export function parseRoomInvitation(
    body: string,
): RoomInvitation | null {
    if (!body.startsWith(ROOM_INVITE_PREFIX)) return null;

    try {
        const value = JSON.parse(
            body.slice(ROOM_INVITE_PREFIX.length),
        ) as Partial<RoomInvitation>;

        if (
            value.type !== 'TWEO_ROOM_INVITE' ||
            value.version !== 1 ||
            typeof value.sessionId !== 'string' ||
            !value.sessionId.trim() ||
            typeof value.roomName !== 'string' ||
            typeof value.hostName !== 'string'
        ) {
            return null;
        }

        return {
            type: 'TWEO_ROOM_INVITE',
            version: 1,
            sessionId: value.sessionId,
            roomName: value.roomName,
            hostName: value.hostName,
        };
    } catch {
        return null;
    }
}