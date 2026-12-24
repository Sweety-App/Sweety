import { AppState, type AppStateStatus } from 'react-native';

export function subscribeVoiceAppState(onForeground: () => void): () => void {
  if (typeof AppState?.addEventListener !== 'function') {
    return () => { };
  }

  let currentState: AppStateStatus | string = AppState?.currentState ?? 'active';

  const subscription = AppState.addEventListener('change', (nextState) => {
    const wasBackgrounded = currentState === 'background' || currentState === 'inactive';
    currentState = nextState;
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
