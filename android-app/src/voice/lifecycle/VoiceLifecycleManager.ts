import { VoiceController } from '../core/VoiceController';
import { subscribeVoiceAppState } from './VoiceAppState';
import { logVoiceV2 } from '../utils/voiceLogger';

let activeController: VoiceController | null = null;
let activeSessionId: string | null = null;
let minimizedSessionId: string | null = null;
let appStateUnsub: (() => void) | null = null;
let lifecycleQueue: Promise<unknown> = Promise.resolve();

function runSerialized<T>(work: () => Promise<T>): Promise<T> {
  const next = lifecycleQueue.then(work, work);
  lifecycleQueue = next.catch(() => { });
  return next;
}

function detachAppStateListener(): void {
  if (appStateUnsub) {
    appStateUnsub();
    appStateUnsub = null;
  }
}

export function getActiveVoiceController(): VoiceController | null {
  return activeController;
}

export function setMinimizedVoiceSession(sessionId: string | null): void {
  minimizedSessionId = sessionId;
}

export function isVoiceSessionMinimized(sessionId: string): boolean {
  return Boolean(sessionId && minimizedSessionId === sessionId);
}

export async function acquireVoiceController(sessionId: string): Promise<VoiceController> {
  return runSerialized(async () => {
    if (activeController && activeSessionId === sessionId) {
      if (minimizedSessionId === sessionId) {
        minimizedSessionId = null;
      }
      return activeController;
    }

    if (activeController) {
      const previous = activeController;
      const prevSession = activeSessionId;
      activeController = null;
      activeSessionId = null;
      if (minimizedSessionId && minimizedSessionId !== sessionId) {
        minimizedSessionId = null;
      }
      detachAppStateListener();
      logVoiceV2('info', 'switching_active_controller', { fromSessionId: prevSession, toSessionId: sessionId });
      await previous.disconnect({ skipBackendReport: false, reason: 'switch_room' }).catch(() => { });
      await previous.dispose().catch(() => { });
    }

    const controller = new VoiceController();
    activeController = controller;
    activeSessionId = sessionId;
    if (minimizedSessionId && minimizedSessionId !== sessionId) {
      minimizedSessionId = null;
    }
    appStateUnsub = subscribeVoiceAppState(
      () => {
        void controller.handleAppForeground();
      },
      () => {
        void controller.handleAppBackground();
      },
    );
    return controller;
  });
}

export async function releaseVoiceController(
  sessionId: string,
  options?: { skipBackendReport?: boolean; force?: boolean },
): Promise<void> {
  return runSerialized(async () => {
    if (!activeController || activeSessionId !== sessionId) {
      return;
    }
    if (!options?.force && minimizedSessionId === sessionId) {
      return;
    }

    const controller = activeController;
    activeController = null;
    activeSessionId = null;
    minimizedSessionId = null;
    detachAppStateListener();

    await controller
      .disconnect({
        skipBackendReport: options?.skipBackendReport ?? false,
        reason: 'release_controller',
      })
      .catch(() => { });
    await controller.dispose().catch(() => { });
  });
}

export async function leaveActiveVoiceSession(options?: {
  skipBackendReport?: boolean;
}): Promise<void> {
  return runSerialized(async () => {
    minimizedSessionId = null;
    if (!activeController) {
      activeSessionId = null;
      detachAppStateListener();
      return;
    }

    const controller = activeController;
    activeController = null;
    activeSessionId = null;
    detachAppStateListener();

    await controller
      .disconnect({
        skipBackendReport: options?.skipBackendReport ?? false,
        reason: 'leave_active_session',
      })
      .catch(() => { });
    await controller.dispose().catch(() => { });
  });
}

export async function toggleMinimizedVoiceMicrophone(): Promise<boolean> {
  if (!activeController) {
    return false;
  }
  return activeController.toggleMicrophone();
}

export async function resetVoiceLifecycleForTests(): Promise<void> {
  await leaveActiveVoiceSession({ skipBackendReport: true });
}
