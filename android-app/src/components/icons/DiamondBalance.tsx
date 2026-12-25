import React from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import DiamondIcon from './DiamondIcon';

interface DiamondBalanceProps {
    balance: number;
    tone?: 'stage' | 'light' | 'dark';
    compact?: boolean;
    onPress?: () => void;
}

export default function DiamondBalance({
    balance,
    tone = 'light',
    compact = false,
    onPress,
}: DiamondBalanceProps) {
    const textColor =
        tone === 'stage' ? '#FFFFFF' :
            tone === 'dark' ? '#1A1116' :
                '#B80D48';

    return (
        <Pressable
            onPress={onPress}
            disabled={!onPress}
            style={[
                styles.container,
                compact && styles.compact,
            ]}
        >
            <DiamondIcon size={compact ? 20 : 24} />

            <Text style={[styles.balance, { color: textColor }]}>
                {balance.toLocaleString()}
            </Text>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    compact: {
        gap: 5,
    },
    balance: {
        fontSize: 14,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
});