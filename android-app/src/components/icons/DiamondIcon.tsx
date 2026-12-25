import React from 'react';
import Svg, { Polygon, Path } from 'react-native-svg';

interface DiamondIconProps {
    size?: number;
}

export default function DiamondIcon({
    size = 24,
}: DiamondIconProps) {
    return (
        <Svg
            width={size}
            height={size}
            viewBox="0 0 120 120"
        >
            {/* Main diamond */}
            <Polygon
                points="60,25 88,47 60,94 32,47"
                fill="#38BDF8"
                stroke="#E0F2FE"
                strokeWidth={2}
                strokeLinejoin="round"
            />

            {/* Top facet */}
            <Polygon
                points="60,25 72,47 48,47"
                fill="#BAE6FD"
                opacity={0.9}
            />

            {/* Left facet */}
            <Polygon
                points="32,47 48,47 60,94"
                fill="#38BDF8"
                opacity={0.85}
            />

            {/* Right facet */}
            <Polygon
                points="72,47 88,47 60,94"
                fill="#1D4ED8"
                opacity={0.75}
            />

            {/* Center reflection */}
            <Polygon
                points="48,47 72,47 60,94"
                fill="#7DD3FC"
                opacity={0.65}
            />

            {/* Shine */}
            <Path
                d="M49 35 L56 29"
                stroke="#FFFFFF"
                strokeWidth={2.5}
                strokeLinecap="round"
            />
        </Svg>
    );
}