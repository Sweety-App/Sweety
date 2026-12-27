import React from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Crown, Headphones, Mic, Shield } from 'lucide-react-native';
import { fontWeights } from '@/theme';
import type { SessionManagementRole, SessionStagePosition, VoiceSessionRole } from '@/types/api';

export interface ParticipantRoleBadgeProps {
  managementRole?: SessionManagementRole | VoiceSessionRole | null;
  stagePosition?: SessionStagePosition | null;
  legacyRole?: VoiceSessionRole | null;
  /** When false (default), only management roles (HOST, CO-HOST, MOD) are shown. */
  showStageRole?: boolean;
  compact?: boolean;
  style?: ViewStyle;
}

export function resolveDisplayManagementRole(
  managementRole?: SessionManagementRole | VoiceSessionRole | null,
  legacyRole?: VoiceSessionRole | null,
): 'HOST' | 'CO_HOST' | 'MODERATOR' | null {
  if (managementRole === 'HOST' || legacyRole === 'HOST') return 'HOST';
  if (managementRole === 'CO_HOST' || legacyRole === 'CO_HOST') return 'CO_HOST';
  if (managementRole === 'MODERATOR' || legacyRole === 'MODERATOR') return 'MODERATOR';
  return null;
}

export function resolveDisplayStagePosition(
  stagePosition?: SessionStagePosition | null,
  legacyRole?: VoiceSessionRole | null,
): SessionStagePosition {
  if (stagePosition === 'SPEAKER' || stagePosition === 'LISTENER') return stagePosition;
  return legacyRole === 'LISTENER' ? 'LISTENER' : 'SPEAKER';
}

export const ParticipantRoleBadge = React.memo(function ParticipantRoleBadge({
  managementRole,
  stagePosition,
  legacyRole,
  showStageRole = false,
  compact = false,
  style,
}: ParticipantRoleBadgeProps) {
  const mgmt = resolveDisplayManagementRole(managementRole, legacyRole);
  const stage = resolveDisplayStagePosition(stagePosition, legacyRole);

  if (!mgmt && !showStageRole) {
    return null;
  }

  if (mgmt === 'HOST') {
    return (
      <View style={[styles.badgeBase, styles.hostBadge, compact && styles.compactPad, style]}>
        <Crown size={compact ? 9 : 11} color="#4A2C08" strokeWidth={2.5} />
        <Text style={[styles.hostText, compact && styles.compactText]}>HOST</Text>
      </View>
    );
  }

  if (mgmt === 'CO_HOST') {
    return (
      <View style={[styles.badgeBase, styles.coHostBadge, compact && styles.compactPad, style]}>
        <Shield size={compact ? 9 : 11} color="#FFE4EC" strokeWidth={2.4} />
        <Text style={[styles.coHostText, compact && styles.compactText]}>CO-HOST</Text>
      </View>
    );
  }

  if (mgmt === 'MODERATOR') {
    return (
      <View style={[styles.badgeBase, styles.modBadge, compact && styles.compactPad, style]}>
        <Shield size={compact ? 9 : 11} color="#A7F3D0" strokeWidth={2.3} />
        <Text style={[styles.modText, compact && styles.compactText]}>MOD</Text>
      </View>
    );
  }

  if (!showStageRole) {
    return null;
  }

  if (stage === 'SPEAKER') {
    return (
      <View style={[styles.badgeBase, styles.speakerBadge, compact && styles.compactPad, style]}>
        <Mic size={compact ? 9 : 10} color="#FDE68A" strokeWidth={2.2} />
        <Text style={[styles.stageText, compact && styles.compactText]}>SPEAKER</Text>
      </View>
    );
  }

  return (
    <View style={[styles.badgeBase, styles.listenerBadge, compact && styles.compactPad, style]}>
      <Headphones size={compact ? 9 : 10} color="#DFC7D2" strokeWidth={2.2} />
      <Text style={[styles.listenerText, compact && styles.compactText]}>LISTENER</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  badgeBase: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  compactPad: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 6,
    gap: 2.5,
  },
  hostBadge: {
    backgroundColor: '#F5C75E',
    borderWidth: 1,
    borderColor: '#FFE8A3',
  },
  hostText: {
    fontSize: 9.5,
    fontWeight: fontWeights.extrabold,
    letterSpacing: 0.5,
    color: '#4A2C08',
  },
  coHostBadge: {
    backgroundColor: 'rgba(184, 13, 72, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.72)',
  },
  coHostText: {
    fontSize: 9.5,
    fontWeight: fontWeights.extrabold,
    letterSpacing: 0.45,
    color: '#FFFFFF',
  },
  modBadge: {
    backgroundColor: 'rgba(6, 95, 70, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.6)',
  },
  modText: {
    fontSize: 9.5,
    fontWeight: fontWeights.extrabold,
    letterSpacing: 0.45,
    color: '#ECFDF5',
  },
  speakerBadge: {
    backgroundColor: 'rgba(245, 199, 94, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 199, 94, 0.36)',
  },
  stageText: {
    fontSize: 9,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.4,
    color: '#FDE68A',
  },
  listenerBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  listenerText: {
    fontSize: 9,
    fontWeight: fontWeights.semibold,
    letterSpacing: 0.35,
    color: '#DFC7D2',
  },
  compactText: {
    fontSize: 8.5,
  },
});
