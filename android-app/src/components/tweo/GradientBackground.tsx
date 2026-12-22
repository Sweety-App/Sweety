
import React from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';
import Svg, {
    Defs,
    RadialGradient,
    Stop,
    Rect,
} from 'react-native-svg';

interface GradientBackgroundProps {
    children?: React.ReactNode;
    style?: ViewStyle;
    borderRadius?: number;
}

export default function GradientBackground({
    children,
    style,
    borderRadius = 0,
}: GradientBackgroundProps) {
    return (
        <View
            style={[
                styles.container,
                { borderRadius },
                style,
            ]}
        >
            <Svg
                width="100%"
                height="100%"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                style={StyleSheet.absoluteFill}
            >
                <Defs>
                    <RadialGradient
                        id="tweoCircularGradient"
                        cx="50%"
                        cy="50%"
                        rx="75%"
                        ry="75%"
                        gradientUnits="userSpaceOnUse"
                    >
                        {/* Center */}
                        <Stop
                            offset="0"
                            stopColor="#F6A6C1"
                        />

                        {/* Middle */}
                        <Stop
                            offset="0.45"
                            stopColor="#E85D91"
                        />

                        {/* Outer / Top */}
                        <Stop
                            offset="1"
                            stopColor="#B80D48"
                        />
                    </RadialGradient>
                </Defs>

                <Rect
                    x="0"
                    y="0"
                    width="100"
                    height="100"
                    rx={borderRadius}
                    fill="url(#tweoCircularGradient)"
                />
            </Svg>

            <View style={styles.content}>
                {children}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        position: 'relative',
        overflow: 'hidden',
    },
    content: {
        flex: 1,
    },
});
