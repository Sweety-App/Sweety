import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { MessageSquare, Radio, ShieldCheck, Users, X } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { AppButton, ScreenShell } from '@/components/ui';

export default function WelcomeScreen() {
  const router = useRouter();
  const [policySheetVisible, setPolicySheetVisible] = useState(false);

  return (
    <ScreenShell>
      <View style={styles.container}>
        <View style={styles.hero}>
          <View style={styles.logoBadge}>
            <Radio size={24} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primary} />
          </View>
          <Text style={styles.title}>Conversations that stay present</Text>
          <Text style={styles.subtitle}>
            Join live voice rooms, take the mic with clear moderation, connect with friends, and
            send virtual demo gifts.
          </Text>
        </View>

        <View style={styles.highlights}>
          <View style={styles.highlightRow}>
            <Users size={20} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primary} />
            <View style={styles.highlightCopy}>
              <Text style={styles.highlightTitle}>Structured stage & audience</Text>
              <Text style={styles.highlightBody}>
                Listen freely or request a seat with host-managed audio controls.
              </Text>
            </View>
          </View>
          <View style={styles.highlightRow}>
            <MessageSquare
              size={20}
              strokeWidth={iconTokens.strokeWidth}
              color={colors.accent.primary}
            />
            <View style={styles.highlightCopy}>
              <Text style={styles.highlightTitle}>Direct conversations & friends</Text>
              <Text style={styles.highlightBody}>
                Stay in touch via 1:1 messages and room invitations.
              </Text>
            </View>
          </View>
          <View style={styles.highlightRow}>
            <ShieldCheck
              size={20}
              strokeWidth={iconTokens.strokeWidth}
              color={colors.accent.primary}
            />
            <View style={styles.highlightCopy}>
              <Text style={styles.highlightTitle}>Safety controls built in</Text>
              <Text style={styles.highlightBody}>
                Instant blocking, room moderation, and clear reporting across every room.
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.footer}>
          <AppButton
            label="Continue with Phone"
            size="lg"
            onPress={() => router.push('/(auth)/phone-login')}
          />
          <Pressable
            onPress={() => setPolicySheetVisible(true)}
            accessibilityRole="button"
            style={styles.policyLinkWrap}
          >
            <Text style={styles.policyText}>
              By continuing, you agree to our{' '}
              <Text style={styles.policyLink}>Community & Privacy Guidelines</Text>.
            </Text>
          </Pressable>
          {typeof __DEV__ !== 'undefined' && __DEV__ ? (
            <AppButton
              label="Test Backend Connection (Dev)"
              variant="ghost"
              size="sm"
              onPress={() => router.push('/dev-diagnostics' as never)}
            />
          ) : null}
        </View>
      </View>

      <Modal
        visible={policySheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPolicySheetVisible(false)}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Community & Privacy Guidelines</Text>
              <Pressable
                onPress={() => setPolicySheetVisible(false)}
                accessibilityRole="button"
                accessibilityLabel="Close guidelines"
                style={styles.closeTarget}
              >
                <X size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.sheetBody}>
              <Text style={styles.sheetParagraph}>
                1. Respect every room: Harassment, hate speech, impersonation, and disruptive audio
                result in room removal or account suspension.
              </Text>
              <Text style={styles.sheetParagraph}>
                2. Phone verification: Your phone number is used solely for authentication and
                account security. It is never displayed on your public profile.
              </Text>
              <Text style={styles.sheetParagraph}>
                3. Demo coins: Virtual gifts use demo coins with zero monetary value.
              </Text>
            </ScrollView>
            <AppButton
              label="Close"
              variant="secondary"
              onPress={() => setPolicySheetVisible(false)}
            />
          </View>
        </View>
      </Modal>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing[3],
    paddingTop: spacing[4],
    paddingBottom: spacing[3],
    justifyContent: 'space-between',
  },
  hero: {
    gap: spacing[2],
  },
  logoBadge: {
    width: 48,
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: typography.h1.fontSize,
    lineHeight: typography.h1.lineHeight,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  subtitle: {
    fontSize: typography.bodyLg.fontSize,
    lineHeight: typography.bodyLg.lineHeight,
    color: colors.text.secondary,
  },
  highlights: {
    gap: spacing[2],
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border.subtle,
    paddingVertical: spacing[3],
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  highlightCopy: {
    flex: 1,
    gap: 2,
  },
  highlightTitle: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  highlightBody: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
  footer: {
    gap: spacing[2],
  },
  policyLinkWrap: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  policyText: {
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  policyLink: {
    color: colors.accent.primary,
    fontWeight: fontWeights.medium,
  },
  sheetOverlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing[3],
    gap: spacing[2],
    maxHeight: '75%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitle: {
    fontSize: typography.h3.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  closeTarget: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: {
    gap: spacing[2],
    paddingBottom: spacing[2],
  },
  sheetParagraph: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
});
