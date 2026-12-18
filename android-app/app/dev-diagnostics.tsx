import React, { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { Activity, AlertTriangle, ArrowLeft, CheckCircle2, WifiOff } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { GhostButton, PrimaryButton, SecondaryButton, Toast } from '@/components/tweo';
import { type BackendConnectivityTestResult, testBackendHealth } from '@/services/api';
import {
  clearDiagnosticLogs,
  getDiagnosticLogs,
  subscribeDiagnosticLogs,
  validateApiUrlConfig,
} from '@/services/diagnostics';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';

type DiagnosticStatus =
  | 'NOT TESTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'BACKEND UNREACHABLE'
  | 'BACKEND ERROR'
  | 'DATABASE DISCONNECTED';

export default function DevDiagnosticsScreen() {
  const router = useRouter();
  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;

  useEffect(() => {
    if (!isDev) {
      router.replace('/');
    }
  }, [isDev, router]);

  const [status, setStatus] = useState<DiagnosticStatus>('NOT TESTED');
  const [result, setResult] = useState<BackendConnectivityTestResult | null>(null);
  const [logs, setLogs] = useState(() => getDiagnosticLogs());

  useEffect(() => {
    if (!isDev) return;
    return subscribeDiagnosticLogs(() => {
      setLogs(getDiagnosticLogs());
    });
  }, [isDev]);

  const configValidation = useMemo(
    () =>
      validateApiUrlConfig(process.env.EXPO_PUBLIC_API_URL, {
        wsUrl: process.env.EXPO_PUBLIC_WS_URL,
        livekitUrl: process.env.EXPO_PUBLIC_LIVEKIT_URL,
        isDev,
        platform: Platform.OS,
      }),
    [isDev],
  );

  if (!isDev) {
    return null;
  }

  const runHealthProbe = async () => {
    setStatus('CONNECTING');
    const probe = await testBackendHealth(10_000);
    setResult(probe);
    setStatus(probe.status);
  };

  const statusTone =
    status === 'CONNECTED'
      ? { bg: colors.status.liveSubtle, border: colors.status.liveBorder, text: colors.status.live }
      : status === 'DATABASE DISCONNECTED' || status === 'CONNECTING'
        ? {
          bg: colors.status.warningSubtle,
          border: colors.status.warningBorder,
          text: colors.status.warning,
        }
        : status === 'BACKEND UNREACHABLE' || status === 'BACKEND ERROR'
          ? {
            bg: colors.status.dangerSubtle,
            border: colors.status.dangerBorder,
            text: colors.status.danger,
          }
          : {
            bg: colors.bg.subtle,
            border: colors.border.default,
            text: colors.text.secondary,
          };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(auth)'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Network Diagnostics (Dev)</Text>
          <Text style={styles.headerSub}>Runtime endpoints & connectivity logs</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ENVIRONMENT CONFIGURATION</Text>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>Platform</Text>
            <Text style={styles.kvValue}>{Platform.OS}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>API Base URL</Text>
            <Text style={styles.kvValue}>{configValidation.configuredUrl}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>WebSocket URL</Text>
            <Text style={styles.kvValue}>
              {process.env.EXPO_PUBLIC_WS_URL?.trim() || '(not set)'}
            </Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={styles.kvLabel}>LiveKit URL</Text>
            <Text style={styles.kvValue}>
              {process.env.EXPO_PUBLIC_LIVEKIT_URL?.trim() || '(not set)'}
            </Text>
          </View>
        </View>

        {configValidation.issues.map((issue) => (
          <Toast
            key={issue.code}
            tone={issue.severity === 'error' ? 'error' : 'warning'}
            message={`${issue.code}: ${issue.message}`}
          />
        ))}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>CONNECTIVITY PROBE</Text>
          <View
            style={[
              styles.statusPill,
              { backgroundColor: statusTone.bg, borderColor: statusTone.border },
            ]}
          >
            {status === 'CONNECTED' ? (
              <CheckCircle2
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={statusTone.text}
              />
            ) : status === 'BACKEND UNREACHABLE' || status === 'BACKEND ERROR' ? (
              <WifiOff size={18} strokeWidth={iconTokens.strokeWidth} color={statusTone.text} />
            ) : status === 'DATABASE DISCONNECTED' ? (
              <AlertTriangle
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={statusTone.text}
              />
            ) : (
              <Activity size={18} strokeWidth={iconTokens.strokeWidth} color={statusTone.text} />
            )}
            <Text style={[styles.statusText, { color: statusTone.text }]}>{status}</Text>
          </View>

          <PrimaryButton
            label="Test Backend Connection"
            size="lg"
            loading={status === 'CONNECTING'}
            onPress={() => void runHealthProbe()}
          />

          <SecondaryButton
            label="Open Design System Showcase (Dev)"
            size="md"
            onPress={() => router.push('/design-system' as never)}
          />

          {result ? (
            <View style={styles.resultGrid}>
              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>Tested Endpoint</Text>
                <Text style={styles.kvValue}>{result.url}</Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>Response Time</Text>
                <Text style={styles.kvValue}>
                  {result.responseTimeMs !== null ? `${result.responseTimeMs}ms` : 'N/A'}
                </Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>HTTP Status</Text>
                <Text style={styles.kvValue}>
                  {result.httpStatus !== null
                    ? String(result.httpStatus)
                    : 'None (Network/Timeout)'}
                </Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>Database Status</Text>
                <Text style={styles.kvValue}>{result.databaseStatus}</Text>
              </View>
              {result.errorCategory ? (
                <View style={styles.kvRow}>
                  <Text style={styles.kvLabel}>Failure Category</Text>
                  <Text style={styles.kvValueDanger}>{result.errorCategory}</Text>
                </View>
              ) : null}
              {result.errorMessage ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorLabel}>Sanitized Error</Text>
                  <Text style={styles.errorText}>{result.errorMessage}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <View style={styles.logHeaderRow}>
            <Text style={styles.sectionTitle}>RECENT SANITIZED LOGS ({logs.length})</Text>
            <GhostButton
              label="Clear Logs"
              size="sm"
              disabled={logs.length === 0}
              onPress={clearDiagnosticLogs}
            />
          </View>
          {logs.length === 0 ? (
            <Text style={styles.emptyLogs}>No network events recorded yet.</Text>
          ) : (
            <View style={styles.logList}>
              {logs.map((entry) => (
                <View
                  key={entry.id}
                  style={[
                    styles.logItem,
                    entry.level === 'error'
                      ? styles.logItemError
                      : entry.level === 'warn'
                        ? styles.logItemWarn
                        : null,
                  ]}
                >
                  <Text style={styles.logText}>{entry.text}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.card,
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing[2],
    paddingBottom: spacing[6],
  },
  section: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing.compact,
    ...shadows.card,
  },
  sectionTitle: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    letterSpacing: typography.overline.letterSpacing,
    color: colors.text.muted,
  },
  kvRow: {
    gap: 2,
  },
  kvLabel: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
  kvValue: {
    fontSize: typography.body.fontSize,
    color: colors.text.primary,
    fontWeight: fontWeights.medium,
  },
  kvValueDanger: {
    fontSize: typography.body.fontSize,
    color: colors.status.danger,
    fontWeight: fontWeights.semibold,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing.compact,
    paddingVertical: spacing[1],
    borderRadius: radii.md,
    borderWidth: 1,
  },
  statusText: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
  },
  resultGrid: {
    gap: spacing[1],
    paddingTop: spacing[1],
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
  },
  errorBox: {
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.compact,
    gap: 4,
  },
  errorLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.status.danger,
  },
  errorText: {
    fontSize: typography.body.fontSize,
    color: colors.status.danger,
  },
  logHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  emptyLogs: {
    fontSize: typography.body.fontSize,
    color: colors.text.muted,
  },
  logList: {
    gap: spacing[1],
  },
  logItem: {
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.sm,
    padding: spacing[1],
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  logItemWarn: {
    backgroundColor: colors.status.warningSubtle,
    borderColor: colors.status.warningBorder,
  },
  logItemError: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  logText: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
