import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import {
  ChevronDown,
  MessageSquare,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { AvatarWithPresence } from '@/components/tweo';
import { ParticipantRoleBadge } from '@/components/room/ParticipantRoleBadge';
import { brandColors, fontWeights, radii, stageColors, tabularNums } from '@/theme';
import type { RoomChatMessage, SessionParticipantItem } from '@/types/api';

const QUICK_REACTIONS = ['🔥', '👏', '❤️', '🎉', '🙌', '✨'] as const;

export interface PersistentRoomChatPanelProps {
  visible: boolean;
  sessionId: string;
  currentUserId?: string;
  participants: SessionParticipantItem[];
  messages: RoomChatMessage[];
  hasOlderMessages: boolean;
  loadingOlderMessages: boolean;
  canClearChat: boolean;
  clearingChat: boolean;
  canModerateChat: boolean;
  chatClearVersion?: number;
  draftText: string;
  onChangeDraft: (text: string) => void;
  onSendMessage: () => Promise<void> | void;
  onSendReaction: (emoji: string) => Promise<void> | void;
  onLoadEarlier: () => Promise<void> | void;
  onRetryMessage: (idempotencyKey: string) => void;
  onDismissFailedMessage: (idempotencyKey: string) => void;
  onDeleteMessage: (messageId: string) => Promise<void> | void;
  onClearChat: () => Promise<void> | void;
  onSelectSender?: (userId: string) => void;
  onClose: () => void;
}

export const PersistentRoomChatPanel = React.memo(function PersistentRoomChatPanel({
  visible,
  currentUserId,
  participants,
  messages,
  hasOlderMessages,
  loadingOlderMessages,
  canClearChat,
  clearingChat,
  canModerateChat,
  draftText,
  onChangeDraft,
  onSendMessage,
  onSendReaction,
  onLoadEarlier,
  onRetryMessage,
  onDismissFailedMessage,
  onDeleteMessage,
  onClearChat,
  onSelectSender,
  onClose,
}: PersistentRoomChatPanelProps) {
  const listRef = useRef<FlatList<RoomChatMessage> | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const participantByUserId = useMemo(() => {
    const map = new Map<string, SessionParticipantItem>();
    for (const p of participants) {
      map.set(p.userId, p);
    }
    return map;
  }, [participants]);

  if (!visible) return null;

  const confirmAndClear = () => {
    if (!canClearChat || clearingChat) return;
    setConfirmClearOpen(true);
  };

  return (
    <View style={styles.panelShell}>
      <Svg
        pointerEvents="none"
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <SvgLinearGradient id="roomChatPanelGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#2A0B1B" stopOpacity="0.96" />
            <Stop offset="100%" stopColor="#140B12" stopOpacity="0.98" />
          </SvgLinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#roomChatPanelGrad)" />
      </Svg>

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={styles.titleIcon}>
            <MessageSquare size={14} color="#FFE4EC" />
          </View>
          <Text style={styles.titleText}>Room Chat</Text>
          <View style={styles.countPill}>
            <Text style={[styles.countText, tabularNums]}>{messages.length}</Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          {canClearChat ? (
            <Pressable
              onPress={confirmAndClear}
              disabled={clearingChat}
              accessibilityRole="button"
              accessibilityLabel="Clear Room Chat"
              style={({ pressed }) => [
                styles.clearBtn,
                clearingChat && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              {clearingChat ? (
                <ActivityIndicator size="small" color="#FCA5A5" />
              ) : (
                <>
                  <Trash2 size={13} color="#FCA5A5" />
                  <Text style={styles.clearBtnText}>Clear Chat</Text>
                </>
              )}
            </Pressable>
          ) : null}

          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Collapse Room Chat"
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <ChevronDown size={18} color={stageColors.textSecondary} />
          </Pressable>
        </View>
      </View>

      {/* Inline Clear Confirmation Box (reliable across Android modals & tests) */}
      {confirmClearOpen ? (
        <View style={styles.confirmCard}>
          <Text style={styles.confirmTitle}>Clear Room Chat?</Text>
          <Text style={styles.confirmBody}>
            This clears room chat messages for all participants currently in the session.
          </Text>
          <View style={styles.confirmActions}>
            <Pressable
              onPress={() => setConfirmClearOpen(false)}
              disabled={clearingChat}
              style={({ pressed }) => [styles.confirmCancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.confirmCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={clearingChat}
              onPress={() => {
                setConfirmClearOpen(false);
                void onClearChat();
              }}
              style={({ pressed }) => [styles.confirmDangerBtn, pressed && styles.pressed]}
            >
              <Text style={styles.confirmDangerText}>Clear</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Quick emoji reaction strip */}
      <View style={styles.reactionRow}>
        {QUICK_REACTIONS.map((emoji) => (
          <Pressable
            key={emoji}
            onPress={() => void onSendReaction(emoji)}
            accessibilityRole="button"
            accessibilityLabel={`Send reaction ${emoji}`}
            style={({ pressed }) => [styles.reactionChip, pressed && styles.pressed]}
          >
            <Text style={styles.reactionEmoji}>{emoji}</Text>
          </Pressable>
        ))}
      </View>

      {/* Chronological persistent messages */}
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.idempotencyKey || m.id}
        style={styles.messageList}
        contentContainerStyle={styles.messageListContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => {
          if (messages.length > 0 && !loadingOlderMessages) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
        ListHeaderComponent={
          hasOlderMessages ? (
            <Pressable
              onPress={() => void onLoadEarlier()}
              disabled={loadingOlderMessages}
              style={styles.loadEarlierBtn}
            >
              {loadingOlderMessages ? (
                <ActivityIndicator size="small" color={stageColors.textSecondary} />
              ) : (
                <Text style={styles.loadEarlierText}>Load earlier messages</Text>
              )}
            </Pressable>
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Sparkles size={18} color="#E86A8A" />
            <Text style={styles.emptyText}>
              Room chat stays visible here. Say hello to start the conversation!
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const senderPart = participantByUserId.get(item.sender.id);
          const mgmtRole = item.sender.managementRole ?? senderPart?.managementRole;
          const stagePos = item.sender.stagePosition ?? senderPart?.stagePosition;
          const legacyRole = item.sender.role ?? senderPart?.role;
          const canDeleteThis = canModerateChat || (currentUserId && item.sender.id === currentUserId);
          const isGift = item.kind === 'gift';

          return (
            <Pressable
              onPress={() => onSelectSender?.(item.sender.id)}
              onLongPress={() => {
                if (!canDeleteThis) return;
                Alert.alert('Message Options', 'Delete this message from room chat?', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: () => void onDeleteMessage(item.id),
                  },
                ]);
              }}
              style={[styles.msgRow, isGift && styles.msgRowGift]}
            >
              <AvatarWithPresence
                name={item.sender.displayName}
                avatarId={item.sender.avatarId}
                size={28}
                tone="stage"
              />
              <View style={styles.msgCopy}>
                <View style={styles.msgMeta}>
                  <Text style={styles.msgSender} numberOfLines={1}>
                    {item.sender.displayName}
                  </Text>
                  <ParticipantRoleBadge
                    managementRole={mgmtRole}
                    stagePosition={stagePos}
                    legacyRole={legacyRole}
                    showStageRole
                    compact
                  />
                  <Text style={styles.msgTime}>
                    {item.clientStatus === 'sending'
                      ? 'Sending...'
                      : item.clientStatus === 'failed'
                        ? 'Failed'
                        : new Date(item.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                  </Text>
                </View>

                <Text style={styles.msgBody}>{item.body}</Text>

                {item.clientStatus === 'failed' && item.idempotencyKey ? (
                  <View style={styles.retryRow}>
                    <Pressable onPress={() => onRetryMessage(item.idempotencyKey!)}>
                      <Text style={styles.retryText}>Retry</Text>
                    </Pressable>
                    <Pressable onPress={() => onDismissFailedMessage(item.idempotencyKey!)}>
                      <Text style={styles.dismissText}>Dismiss</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </Pressable>
          );
        }}
      />

      {/* Persistent composer */}
      <View style={styles.composerRow}>
        <TextInput
          value={draftText}
          onChangeText={onChangeDraft}
          placeholder="Message the room..."
          placeholderTextColor="rgba(223, 199, 210, 0.56)"
          style={styles.composerInput}
          returnKeyType="send"
          onSubmitEditing={() => void onSendMessage()}
        />
        <Pressable
          onPress={() => void onSendMessage()}
          disabled={!draftText.trim()}
          accessibilityRole="button"
          accessibilityLabel="Send room message"
          style={({ pressed }) => [
            styles.sendBtn,
            !draftText.trim() && styles.sendBtnDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Send size={16} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  panelShell: {
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.34)',
    padding: 12,
    gap: 8,
    maxHeight: 336,
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  titleIcon: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(184, 13, 72, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  countText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#DFC7D2',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(185, 28, 28, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(252, 165, 165, 0.35)',
  },
  clearBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#FECACA',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: { opacity: 0.5 },
  pressed: { opacity: 0.8 },
  confirmCard: {
    borderRadius: 14,
    padding: 10,
    gap: 6,
    backgroundColor: 'rgba(127, 29, 29, 0.38)',
    borderWidth: 1,
    borderColor: 'rgba(252, 165, 165, 0.45)',
  },
  confirmTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  confirmBody: {
    fontSize: 11.5,
    color: '#FECACA',
    lineHeight: 16,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 2,
  },
  confirmCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  confirmCancelText: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: '#FFFFFF',
  },
  confirmDangerBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: '#DC2626',
  },
  confirmDangerText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  reactionRow: {
    flexDirection: 'row',
    gap: 6,
  },
  reactionChip: {
    flex: 1,
    height: 30,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reactionEmoji: { fontSize: 15 },
  messageList: {
    maxHeight: 175,
  },
  messageListContent: {
    gap: 6,
    paddingVertical: 2,
  },
  loadEarlierBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    marginBottom: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  loadEarlierText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: '#DFC7D2',
  },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  emptyText: {
    flex: 1,
    fontSize: 12,
    color: '#DFC7D2',
    lineHeight: 17,
  },
  msgRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: 'rgba(20, 11, 18, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  msgRowGift: {
    borderColor: 'rgba(245, 199, 94, 0.5)',
    backgroundColor: 'rgba(84, 52, 16, 0.36)',
  },
  msgCopy: {
    flex: 1,
    gap: 2,
  },
  msgMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexWrap: 'wrap',
  },
  msgSender: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: '#FF9AB5',
    maxWidth: 130,
  },
  msgTime: {
    marginLeft: 'auto',
    fontSize: 10,
    color: '#A58E9A',
  },
  msgBody: {
    fontSize: 13,
    color: '#FFF4F7',
    lineHeight: 18,
  },
  retryRow: {
    flexDirection: 'row',
    gap: 14,
    marginTop: 3,
  },
  retryText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#FDE047',
  },
  dismissText: {
    fontSize: 11,
    color: '#FCA5A5',
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 2,
  },
  composerInput: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.28)',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#FFFFFF',
    fontSize: 13,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
});
