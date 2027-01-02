import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { phaseAt } from './livingWorld';

/** Recheck local time after resume and clock changes. No location or network input. */
export function useWorldClock(focused: boolean) {
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [phase, setPhase] = useState(() => phaseAt(new Date().getHours()));

  useEffect(() => {
    if (!focused) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const refresh = () => setPhase(phaseAt(new Date().getHours()));
    const sync = (state: string) => {
      stop();
      setActive(state === 'active');
      if (state === 'active') {
        refresh();
        timer = setInterval(refresh, 60_000);
      }
    };
    const listener = AppState.addEventListener('change', sync);
    sync(AppState.currentState);
    return () => {
      stop();
      listener.remove();
    };
  }, [focused]);

  return { phase, running: active && focused };
}
