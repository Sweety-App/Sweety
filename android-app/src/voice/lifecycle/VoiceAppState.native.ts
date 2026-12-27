import { AppState, type AppStateStatus } from 'react-native';

export function subscribeVoiceAppState(
  onForeground: () => void,
  onBackground?: () => void,
): () => void {
  if (typeof AppState?.addEventListener !== 'function') {
    return () => { };
  }

  let currentState: AppStateStatus | string = AppState?.currentState ?? 'active';

  const subscription = AppState.addEventListener('change', (nextState) => {
    const wasBackgrounded = currentState === 'background' || currentState === 'inactive';
    const enteringBackground = nextState === 'background' && currentState !== 'background';
    currentState = nextState;
    if (enteringBackground) {
      onBackground?.();
      return;
    }
    if (wasBackgrounded && nextState === 'active') {
      onForeground();
    }
  });

  return () => {
    if (typeof subscription?.remove === 'function') {
      subscription.remove();
    }
  };
}
