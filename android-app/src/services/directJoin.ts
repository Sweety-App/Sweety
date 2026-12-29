import type { QueryClient } from '@tanstack/react-query';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { type ActiveRoomSession } from '@/context/session';
import {
  mapSessionStageToRoomRole,
  type HostLeavePolicy,
  type SpaceDetail,
  type SpaceRole,
  type SpaceSummary,
  type VoiceSessionDetail,
} from '@/types/api';

const inflightJoins = new Map<string, Promise<EnteredSessionResult>>();
const inflightSpaceEntries = new Map<string, Promise<OpenSpaceVoiceSessionResult>>();

export interface DirectJoinNavigationRouter {
  push: (href: {
    pathname: '/room/[sessionId]';
    params: { sessionId: string; spaceId?: string };
  }) => void;
  replace?: (href: {
    pathname: '/room/[sessionId]';
    params: { sessionId: string; spaceId?: string };
  }) => void;
}

export interface JoinAndEnterLiveSessionInput {
  sessionId: string;
  spaceId?: string | null;
  router: DirectJoinNavigationRouter;
  queryClient: QueryClient;
  setActiveRoom: (room: ActiveRoomSession | null) => void;
  replaceRoute?: boolean;
  onError?: (message: string) => void;
}

interface EnteredSessionResult {
  sessionId: string;
  spaceId?: string;
}

export interface OpenSpaceVoiceSessionInput {
  spaceId: string;
  familyId?: string | null;
  space?:
    | Partial<
        Pick<
          SpaceSummary,
          | 'id'
          | 'name'
          | 'visibility'
          | 'spaceType'
          | 'myRole'
          | 'hasActiveSession'
          | 'activeSessionId'
        >
      >
    | Partial<SpaceDetail>
    | null;
  activeSessionId?: string | null;
  hasActiveSession?: boolean;
  title?: string;
  hostLeavePolicy?: HostLeavePolicy;
  invitationToken?: string;
  startIfIdle?: boolean;
  requireSpaceMembershipFirst?: boolean;
  router: DirectJoinNavigationRouter;
  queryClient: QueryClient;
  setActiveRoom: (room: ActiveRoomSession | null) => void;
  replaceRoute?: boolean;
  onError?: (message: string, code?: string, space?: SpaceDetail) => void;
  onBusyChange?: (busy: boolean) => void;
}

export type OpenSpaceVoiceSessionResult =
  | { status: 'entered'; sessionId: string; spaceId: string; startedNewSession: boolean }
  | { status: 'requires_approval'; space: SpaceDetail; message: string }
  | { status: 'no_active_session'; space: SpaceDetail; canStart: boolean; message: string }
  | { status: 'failed'; message: string; code?: string };

const START_ELIGIBLE_ROLES = new Set<SpaceRole>(['OWNER', 'ADMIN', 'MODERATOR']);

function isStartEligibleSpace(space: SpaceDetail): boolean {
  if (Array.isArray(space.permissions) && space.permissions.length > 0) {
    return space.permissions.includes('space.session.start');
  }
  return Boolean(space.myRole && START_ELIGIBLE_ROLES.has(space.myRole));
}

function getApiErrorCode(err: unknown): string | undefined {
  if (err instanceof ApiError) return err.code;
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  return undefined;
}

function invalidateEntryQueries(queryClient: QueryClient, spaceId?: string, familyId?: string | null): void {
  void queryClient.invalidateQueries({ queryKey: ['home', 'feed'] });
  void queryClient.invalidateQueries({ queryKey: ['discovery'] });
  void queryClient.invalidateQueries({ queryKey: ['rooms'] });
  void queryClient.invalidateQueries({ queryKey: ['spaces'] });
  if (spaceId) {
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId] });
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId, 'sessions'] });
  }
  if (familyId) {
    void queryClient.invalidateQueries({ queryKey: ['families'] });
    void queryClient.invalidateQueries({ queryKey: ['family', familyId] });
  }
}

async function enterLiveSessionInternal(
  input: Omit<JoinAndEnterLiveSessionInput, 'onError'>,
): Promise<EnteredSessionResult> {
  const sessionId = input.sessionId.trim();
  const existing = inflightJoins.get(sessionId);
  if (existing) {
    return existing;
  }

  const idempotencyKey = `direct_join_${sessionId.slice(0, 12)}_${Date.now()}`;
  const run = (async (): Promise<EnteredSessionResult> => {
    const joined = await api.joinSession(sessionId, { idempotencyKey });
    const targetSessionId = joined.sessionId || joined.session.id || sessionId;
    const targetSpaceId = joined.spaceId || joined.session.spaceId || input.spaceId || undefined;

    console.info('[MIC_AUTH_DIAG]', {
      stage: 'ANDROID_TOKEN_RESPONSE',
      source: 'directJoin.enterLiveSessionInternal',
      sessionId: targetSessionId,
      spaceId: targetSpaceId ?? null,
      spaceRole: joined.spaceRole ?? joined.session.mySpaceRole ?? null,
      sessionRole: joined.role ?? joined.session.myRole ?? null,
      stagePosition: joined.stagePosition ?? joined.session.myStagePosition ?? null,
      managementRole: joined.managementRole ?? joined.session.myManagementRole ?? null,
      canPublish: joined.canPublishAudio ?? joined.session.myCanPublishAudio ?? null,
    });

    input.queryClient.setQueryData<{ session: VoiceSessionDetail }>(
      ['session', targetSessionId],
      { session: joined.session },
    );

    input.setActiveRoom({
      id: targetSessionId,
      spaceId: targetSpaceId,
      apiMode: 'session',
      title: joined.session.title || joined.session.spaceName,
      role: mapSessionStageToRoomRole(
        joined.role ?? joined.session.myRole ?? 'LISTENER',
        joined.stagePosition ?? joined.session.myStagePosition,
        {
          spaceRole: joined.spaceRole ?? joined.session.mySpaceRole ?? null,
          canPublishAudio: joined.canPublishAudio ?? joined.session.myCanPublishAudio,
        },
      ),
      isMuted: joined.session.myMuted ?? true,
      rtcToken: joined.rtcToken || joined.token,
      rtcUrl: joined.rtcUrl || joined.livekitUrl,
      livekitRoomName: joined.livekitRoomName || joined.session.livekitRoomName,
      participantId: joined.participantIdentity || joined.participantId,
      tokenExpiresAt: joined.expiresAt,
    });

    invalidateEntryQueries(input.queryClient, targetSpaceId);

    const href: {
      pathname: '/room/[sessionId]';
      params: { sessionId: string; spaceId?: string };
    } = {
      pathname: '/room/[sessionId]',
      params: targetSpaceId
        ? { sessionId: targetSessionId, spaceId: targetSpaceId }
        : { sessionId: targetSessionId },
    };

    if (input.replaceRoute && input.router.replace) {
      input.router.replace(href);
    } else {
      input.router.push(href);
    }

    return { sessionId: targetSessionId, spaceId: targetSpaceId };
  })().finally(() => {
    inflightJoins.delete(sessionId);
  });

  inflightJoins.set(sessionId, run);
  return run;
}

export async function joinAndEnterLiveSession(input: JoinAndEnterLiveSessionInput): Promise<void> {
  const sessionId = input.sessionId.trim();
  if (!sessionId) return;

  try {
    await enterLiveSessionInternal({
      sessionId,
      spaceId: input.spaceId,
      router: input.router,
      queryClient: input.queryClient,
      setActiveRoom: input.setActiveRoom,
      replaceRoute: input.replaceRoute,
    });
  } catch (err) {
    const msg = getErrorMessage(err);
    invalidateEntryQueries(input.queryClient, input.spaceId ?? undefined);
    if (input.onError) {
      input.onError(msg);
    } else {
      throw err;
    }
  }
}

async function ensureSpaceMemberWhenPermitted(
  space: SpaceDetail,
  invitationToken?: string,
): Promise<{ space: SpaceDetail; approvalMessage?: string }> {
  if (space.myRole) {
    return { space };
  }

  const isOpenPublic =
    space.visibility === 'PUBLIC' && (space.settings?.joinPolicy ?? 'OPEN') === 'OPEN';

  if (invitationToken || isOpenPublic) {
    const joined = await api.joinSpace(space.id, invitationToken);
    return { space: joined.space };
  }

  const message =
    space.settings?.joinPolicy === 'INVITE_ONLY'
      ? 'This Space requires an invitation before you can join.'
      : 'Approval or an invitation from the Space host is required to join.';

  return { space, approvalMessage: message };
}

export async function openSpaceVoiceSession(
  input: OpenSpaceVoiceSessionInput,
): Promise<OpenSpaceVoiceSessionResult> {
  const spaceId = input.spaceId.trim();
  const familyId = input.familyId?.trim() || null;
  if (!spaceId && !familyId) {
    return { status: 'failed', message: 'Missing Space identifier.' };
  }

  const dedupeKey = familyId ? `family:${familyId}` : `space:${spaceId}`;
  const existing = inflightSpaceEntries.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const run = (async (): Promise<OpenSpaceVoiceSessionResult> => {
    input.onBusyChange?.(true);

    try {
      const candidateActiveSessionId =
        input.activeSessionId?.trim() ||
        input.space?.activeSessionId?.trim() ||
        (input.space && 'activeSession' in input.space ? input.space.activeSession?.id?.trim() : undefined) ||
        undefined;

      // Family entry path when familyId is provided without an already-known active session
      if (familyId && !candidateActiveSessionId) {
        const famRes = await api.getFamily(familyId);
        let family = famRes.family;
        const backingSpaceId = family.spaceId || spaceId;

        if (!family.myRole) {
          if (backingSpaceId) {
            const backingRes = await api.getSpace(backingSpaceId);
            const backing = backingRes.space;
            if (backing.visibility !== 'PUBLIC' || (backing.settings?.joinPolicy ?? 'OPEN') !== 'OPEN') {
              const msg =
                backing.settings?.joinPolicy === 'INVITE_ONLY'
                  ? 'This Family requires an invitation before joining.'
                  : 'Approval or an invitation is required to join this Family.';
              input.onError?.(msg, 'PRIVATE_FAMILY_FORBIDDEN', backing);
              return { status: 'requires_approval', space: backing, message: msg };
            }
          }
          const joinedFam = await api.joinFamily(familyId);
          family = joinedFam.family;
        }

        if (family.hasActiveSession && family.activeSessionId) {
          const entered = await enterLiveSessionInternal({
            sessionId: family.activeSessionId,
            spaceId: backingSpaceId,
            router: input.router,
            queryClient: input.queryClient,
            setActiveRoom: input.setActiveRoom,
            replaceRoute: input.replaceRoute,
          });
          return {
            status: 'entered',
            sessionId: entered.sessionId,
            spaceId: entered.spaceId || backingSpaceId,
            startedNewSession: false,
          };
        }

        const canStartFamily =
          family.myRole === 'OWNER' || family.myRole === 'ADMIN' || family.myRole === 'MODERATOR';

        if (!family.myRole) {
          const msg = 'This private Family requires an invitation before joining.';
          input.onError?.(msg, 'PRIVATE_FAMILY_FORBIDDEN');
          return { status: 'failed', message: msg, code: 'PRIVATE_FAMILY_FORBIDDEN' };
        }

        if (input.startIfIdle === false || !canStartFamily) {
          const msg = canStartFamily
            ? 'No active voice session in this Family right now.'
            : 'No live Family session right now. Only Family leaders can start one.';
          input.onError?.(msg, 'NO_ACTIVE_SESSION');
          return { status: 'failed', message: msg, code: 'NO_ACTIVE_SESSION' };
        }

        let targetSessionId: string;
        let startedNewSession = true;
        try {
          const started = await api.startFamilySession(familyId, {
            title: input.title ?? family.name,
            hostLeavePolicy: input.hostLeavePolicy,
            idempotencyKey: `fam_start_${familyId.slice(0, 12)}_${Date.now()}`,
          });
          targetSessionId = started.session.id;
        } catch (startErr) {
          if (getApiErrorCode(startErr) === 'SESSION_ALREADY_ACTIVE') {
            const activeRes = await api.getFamilyActiveSession(familyId);
            if (!activeRes.session?.id) throw startErr;
            targetSessionId = activeRes.session.id;
            startedNewSession = false;
          } else {
            throw startErr;
          }
        }

        const entered = await enterLiveSessionInternal({
          sessionId: targetSessionId,
          spaceId: backingSpaceId,
          router: input.router,
          queryClient: input.queryClient,
          setActiveRoom: input.setActiveRoom,
          replaceRoute: input.replaceRoute,
        });
        invalidateEntryQueries(input.queryClient, backingSpaceId, familyId);
        return {
          status: 'entered',
          sessionId: entered.sessionId,
          spaceId: entered.spaceId || backingSpaceId,
          startedNewSession,
        };
      }

      // Fast path: active session ID is already known and explicit pre-join isn't blocking guest join
      if (candidateActiveSessionId && !input.requireSpaceMembershipFirst && !input.invitationToken) {
        try {
          const entered = await enterLiveSessionInternal({
            sessionId: candidateActiveSessionId,
            spaceId,
            router: input.router,
            queryClient: input.queryClient,
            setActiveRoom: input.setActiveRoom,
            replaceRoute: input.replaceRoute,
          });
          return {
            status: 'entered',
            sessionId: entered.sessionId,
            spaceId: entered.spaceId || spaceId,
            startedNewSession: false,
          };
        } catch (fastErr) {
          const code = getApiErrorCode(fastErr);
          const shouldRecoverWithSpaceLookup =
            code === 'PRIVATE_SPACE_FORBIDDEN' ||
            code === 'SPACE_MEMBERSHIP_REQUIRED' ||
            code === 'SESSION_ENDED' ||
            code === 'SESSION_NOT_FOUND';
          if (!shouldRecoverWithSpaceLookup) {
            throw fastErr;
          }
        }
      }

      // Authoritative Space lookup -> check/acquire membership -> find or start active session -> enter Live Room
      const spaceRes = await api.getSpace(spaceId);
      let space = spaceRes.space;

      if (!space.myRole) {
        const allowGuestActiveJoin =
          Boolean(space.activeSession?.id || space.activeSessionId) &&
          space.visibility === 'PUBLIC' &&
          space.settings?.allowGuestSessionJoin !== false &&
          !input.requireSpaceMembershipFirst;

        if (!allowGuestActiveJoin) {
          const memberOutcome = await ensureSpaceMemberWhenPermitted(space, input.invitationToken);
          space = memberOutcome.space;
          if (memberOutcome.approvalMessage && !space.myRole) {
            input.onError?.(memberOutcome.approvalMessage, 'JOIN_REQUIRES_APPROVAL_OR_INVITE', space);
            return {
              status: 'requires_approval',
              space,
              message: memberOutcome.approvalMessage,
            };
          }
        }
      }

      const activeId = space.activeSession?.id || space.activeSessionId;
      if (activeId) {
        const entered = await enterLiveSessionInternal({
          sessionId: activeId,
          spaceId: space.id,
          router: input.router,
          queryClient: input.queryClient,
          setActiveRoom: input.setActiveRoom,
          replaceRoute: input.replaceRoute,
        });
        return {
          status: 'entered',
          sessionId: entered.sessionId,
          spaceId: entered.spaceId || space.id,
          startedNewSession: false,
        };
      }

      const canStart = isStartEligibleSpace(space);
      if (input.startIfIdle === false || !canStart) {
        const message = canStart
          ? 'No active voice session in this Space right now.'
          : space.myRole
            ? 'Joined Space! Only Space owners, admins, or moderators can start a voice session.'
            : 'No live voice session right now. Only Space hosts or moderators can start one.';
        input.onError?.(message, 'NO_ACTIVE_SESSION', space);
        invalidateEntryQueries(input.queryClient, space.id, familyId);
        return {
          status: 'no_active_session',
          space,
          canStart,
          message,
        };
      }

      let targetSessionId: string;
      let startedNewSession = true;
      try {
        const started = await api.startSpaceSession(space.id, {
          title: input.title ?? space.name,
          hostLeavePolicy: input.hostLeavePolicy ?? space.defaultHostLeavePolicy,
          idempotencyKey: `space_start_${space.id.slice(0, 12)}_${Date.now()}`,
        });
        targetSessionId = started.session.id;
      } catch (startErr) {
        if (getApiErrorCode(startErr) === 'SESSION_ALREADY_ACTIVE') {
          const activeRes = await api.getSpaceActiveSession(space.id);
          if (!activeRes.session?.id) throw startErr;
          targetSessionId = activeRes.session.id;
          startedNewSession = false;
        } else {
          throw startErr;
        }
      }

      const entered = await enterLiveSessionInternal({
        sessionId: targetSessionId,
        spaceId: space.id,
        router: input.router,
        queryClient: input.queryClient,
        setActiveRoom: input.setActiveRoom,
        replaceRoute: input.replaceRoute,
      });

      invalidateEntryQueries(input.queryClient, space.id, familyId);
      return {
        status: 'entered',
        sessionId: entered.sessionId,
        spaceId: entered.spaceId || space.id,
        startedNewSession,
      };
    } catch (err) {
      const code = getApiErrorCode(err);
      const message = getErrorMessage(err);
      invalidateEntryQueries(input.queryClient, spaceId, familyId);
      input.onError?.(message, code);
      return { status: 'failed', message, code };
    } finally {
      input.onBusyChange?.(false);
    }
  })().finally(() => {
    inflightSpaceEntries.delete(dedupeKey);
  });

  inflightSpaceEntries.set(dedupeKey, run);
  return run;
}
