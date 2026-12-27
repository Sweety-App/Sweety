import React from 'react';
import {
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { RadioTower, Users } from 'lucide-react-native';
import { parseRoomInvitation } from '@/utils/roomInvitation';

type Props = {
    body: string;
    onJoin: (sessionId: string) => void;
};

export function RoomInvitationCard({ body, onJoin }: Props) {
    const invitation = parseRoomInvitation(body);

    if (!invitation) return null;

    return (
        <View style={styles.card}>
            <View style={styles.header}>
                <View style={styles.icon}>
                    <RadioTower size={18} color="#B80D48" />
                </View>

                <View style={styles.headerCopy}>
                    <Text style={styles.eyebrow}>TWEO ROOM INVITATION</Text>
                    <Text style={styles.live}>LIVE NOW</Text>
                </View>
            </View>

            <Text style={styles.roomName} numberOfLines={2}>
                {invitation.roomName}
            </Text>

            <View style={styles.hostRow}>
                <Users size={14} color="#95717F" />
                <Text style={styles.hostName} numberOfLines={1}>
                    Hosted by {invitation.hostName}
                </Text>
            </View>

            <Pressable
                onPress={() => onJoin(invitation.sessionId)}
                accessibilityRole="button"
                accessibilityLabel={`Join ${invitation.roomName}`}
                style={({ pressed }) => [
                    styles.joinButton,
                    pressed && styles.pressed,
                ]}
            >
                <Text style={styles.joinText}>Join Room</Text>
            </Pressable>

            <Text style={styles.footer}>
                Open Tweo and join the live conversation.
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    card: {
        width: 260,
        padding: 14,
        borderRadius: 18,
        backgroundColor: '#F8EAF0',
        borderWidth: 1,
        borderColor: '#E8C2D0',
        gap: 11,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
    },
    icon: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: '#F2D5E0',
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerCopy: {
        flex: 1,
        gap: 3,
    },
    eyebrow: {
        color: '#795A68',
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.7,
    },
    live: {
        color: '#B80D48',
        fontSize: 10,
        fontWeight: '800',
    },
    roomName: {
        color: '#29131D',
        fontSize: 17,
        fontWeight: '800',
    },
    hostRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    hostName: {
        color: '#795A68',
        fontSize: 12,
        flex: 1,
    },
    joinButton: {
        minHeight: 44,
        borderRadius: 12,
        backgroundColor: '#B80D48',
        alignItems: 'center',
        justifyContent: 'center',
    },
    joinText: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '800',
    },
    footer: {
        color: '#95717F',
        fontSize: 10,
        textAlign: 'center',
    },
    pressed: {
        opacity: 0.82,
    },
});