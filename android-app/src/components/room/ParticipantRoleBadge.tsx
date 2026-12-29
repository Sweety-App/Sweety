import React from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Crown, Headphones, Mic, Shield, ShieldCheck } from 'lucide-react-native';
import { fontWeights } from '@/theme';
import type {
  SessionManagementRole,
  SessionStagePosition,
  SpaceRole,
  VoiceSessionRole,
} from '@/types/api';
import {
  isSpaceAdminRole,
  resolveDisplayManagementRole,
  resolveDisplayStagePosition,
} from '@/utils/roomModeration';

export { isSpaceAdminRole, resolveDisplayManagementRole, resolveDisplayStagePosition };

export interface ParticipantRoleBadgeProps {
  managementRole?: SessionManagementRole | VoiceSessionRole | null;
  stagePosition?: SessionStagePosition | null;
  legacyRole?: VoiceSessionRole | null;
  spaceRole?: SpaceRole | null;
  /** When false (default), only authority roles (HOST, CO-HOST, ADMIN, MOD) are shown. */
  showStageRole?: boolean;
  compact?: boolean;
  style?: ViewStyle;
}

export const ParticipantRoleBadge = React.memo(function ParticipantRoleBadge({
  managementRole,
  stagePosition,
  legacyRole,
  spaceRole,
  showStageRole = false,
  compact = false,
  style,
}: ParticipantRoleBadgeProps) {
  const mgmt = resolveDisplayManagementRole(managementRole, legacyRole);
  const stage = resolveDisplayStagePosition(stagePosition, legacyRole);
  const isAdmin = isSpaceAdminRole(spaceRole) && mgmt !== 'HOST';

  if (!mgmt && !isAdmin && !showStageRole) {
    return null;
  }

  const badges: React.ReactNode[] = [];

  if (mgmt === 'HOST') {
    badges.push(
      <View key="host" style={[styles.badgeBase, styles.hostBadge, compact && styles.compactPad]}>
        <Crown size={compact ? 9 : 11} color="#4A2C08" strokeWidth={2.5} />
        <Text style={[styles.hostText, compact && styles.compactText]}>HOST</Text>
      </View>,
    );
  } else if (mgmt === 'CO_HOST') {
    badges.push(
      <View key="co_host" style={[styles.badgeBase, styles.coHostBadge, compact && styles.compactPad]}>
        <Shield size={compact ? 9 : 11} color="#FFE4EC" strokeWidth={2.4} />
        <Text style={[styles.coHostText, compact && styles.compactText]}>CO-HOST</Text>
      </View>,
    );
  } else if (mgmt === 'MODERATOR') {
    badges.push(
      <View key="mod" style={[styles.badgeBase, styles.modBadge, compact && styles.compactPad]}>
        <Shield size={compact ? 9 : 11} color="#A7F3D0" strokeWidth={2.3} />
        <Text style={[styles.modText, compact && styles.compactText]}>MOD</Text>
      </View>,
    );
  }

  if (isAdmin) {
    badges.push(
      <View key="admin" style={[styles.badgeBase, styles.adminBadge, compact && styles.compactPad]}>
        <ShieldCheck size={compact ? 9 : 11} color="#E0E7FF" strokeWidth={2.4} />
        <Text style={[styles.adminText, compact && styles.compactText]}>ADMIN</Text>
      </View>,
    );
  }

  if (badges.length === 0 && showStageRole) {
    if (stage === 'SPEAKER') {
      badges.push(
        <View key="speaker" style={[styles.badgeBase, styles.speakerBadge, compact && styles.compactPad]}>
          <Mic size={compact ? 9 : 10} color="#FDE68A" strokeWidth={2.2} />
          <Text style={[styles.stageText, compact && styles.compactText]}>SPEAKER</Text>
        </View>,
      );
    } else {
      badges.push(
        <View key="listener" style={[styles.badgeBase, styles.listenerBadge, compact && styles.compactPad]}>
          <Headphones size={compact ? 9 : 10} color="#DFC7D2" strokeWidth={2.2} />
          <Text style={[styles.listenerText, compact && styles.compactText]}>LISTENER</Text>
        </View>,
      );
    }
  }

  if (badges.length === 1) {
    return style ? <View style={style}>{badges[0]}</View> : <>{badges[0]}</>;
  }

  return <View style={[styles.groupRow, style]}>{badges}</View>;
});

const styles = StyleSheet.create({
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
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
  adminBadge: {
    backgroundColor: 'rgba(79, 70, 229, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(165, 180, 252, 0.82)',
  },
  adminText: {
    fontSize: 9.5,
    fontWeight: fontWeights.extrabold,
    letterSpacing: 0.5,
    color: '#EEF2FF',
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
