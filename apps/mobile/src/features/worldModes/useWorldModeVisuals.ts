import { useAppSelector } from '@/hooks/redux';
import { useAppTheme } from '@/theme';

import { resolveWorldModeVisuals, type WorldModeVisuals } from './worldModeVisuals';

export function useWorldModeVisuals(): WorldModeVisuals {
  const { colors, scheme } = useAppTheme();
  const userId = useAppSelector((state) => state.auth.user?.id ?? null);
  const { selectedId, ownerId, hydrated } = useAppSelector((state) => state.worldModes);

  return resolveWorldModeVisuals({
    id: selectedId,
    ownerId,
    userId,
    hydrated,
    enabled: selectedId !== 'nexus',
    scheme,
    colors,
  });
}
