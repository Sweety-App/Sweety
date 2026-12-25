import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import {
  ROOM_BACKGROUND_THEMES,
  resolveRoomBackgroundTheme,
  type RoomBackgroundCode,
  type RoomBackgroundTheme,
} from './backgroundThemes';

export {
  ROOM_BACKGROUND_THEMES,
  resolveRoomBackgroundTheme,
  type RoomBackgroundCode,
  type RoomBackgroundTheme,
};

export const RoomBackgroundVisual = React.memo(function RoomBackgroundVisual({
  code,
  idSuffix = 'main',
}: {
  code: unknown;
  idSuffix?: string;
}) {
  const theme = resolveRoomBackgroundTheme(code);
  const gradId = `tweoBgGrad_${theme.code}_${idSuffix}`;
  const auraId = `tweoBgAura_${theme.code}_${idSuffix}`;
  const accentId = `tweoBgAccent_${theme.code}_${idSuffix}`;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg
        pointerEvents="none"
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={theme.gradient[0]} stopOpacity="0.96" />
            <Stop offset="52%" stopColor={theme.gradient[1]} stopOpacity="0.92" />
            <Stop offset="100%" stopColor={theme.gradient[2]} stopOpacity="0.98" />
          </LinearGradient>
          <RadialGradient id={auraId} cx="50%" cy="24%" r="58%">
            <Stop offset="0%" stopColor={theme.auraColor} stopOpacity="0.34" />
            <Stop offset="52%" stopColor={theme.auraColor} stopOpacity="0.12" />
            <Stop offset="100%" stopColor={theme.gradient[2]} stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id={accentId} cx="22%" cy="26%" r="32%">
            <Stop offset="0%" stopColor={theme.accentColor} stopOpacity="0.22" />
            <Stop offset="100%" stopColor={theme.gradient[2]} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${gradId})`} />
        <Circle cx="50" cy="24" r="58" fill={`url(#${auraId})`} />
        <Circle cx="24" cy="26" r="32" fill={`url(#${accentId})`} />
        {theme.sparkles ? (
          <>
            <Circle cx="18" cy="18" r="1.1" fill={theme.accentColor} fillOpacity="0.85" />
            <Circle cx="82" cy="15" r="1.3" fill="#FFFFFF" fillOpacity="0.7" />
            <Circle cx="74" cy="40" r="0.9" fill={theme.accentColor} fillOpacity="0.75" />
            <Circle cx="28" cy="52" r="1.0" fill="#FFFFFF" fillOpacity="0.55" />
            <Circle cx="88" cy="68" r="1.2" fill={theme.auraColor} fillOpacity="0.75" />
          </>
        ) : null}
      </Svg>
    </View>
  );
});
