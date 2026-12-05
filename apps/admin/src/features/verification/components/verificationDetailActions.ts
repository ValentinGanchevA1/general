import type { AdminVerificationDetailDto, PendingVerificationSummary } from '@g88/shared';

interface DetailState {
  setLoadingUserId: (userId: string | null) => void;
  setSelectedVerification: (detail: AdminVerificationDetailDto | null) => void;
  setModalOpen: (open: boolean) => void;
}

interface DetailActions extends DetailState {
  getDetail: (userId: string) => Promise<AdminVerificationDetailDto>;
  onError: () => void;
}

type DetailTarget = Pick<PendingVerificationSummary, 'id' | 'userId'>;

export function createDetailRequestGate() {
  let generation = 0;
  return {
    begin: () => ++generation,
    invalidate: () => { generation++; },
    isCurrent: (request: number) => request === generation,
  };
}

type DetailRequestGate = ReturnType<typeof createDetailRequestGate>;

export function cancelVerificationDetail(gate: DetailRequestGate, state: DetailState): void {
  gate.invalidate();
  state.setModalOpen(false);
  state.setSelectedVerification(null);
  state.setLoadingUserId(null);
}

function matchesPendingTarget(detail: AdminVerificationDetailDto, target: DetailTarget): boolean {
  return detail.id === target.id && detail.userId === target.userId && detail.status === 'pending';
}

export async function loadVerificationDetail(
  target: DetailTarget,
  gate: DetailRequestGate,
  actions: DetailActions,
): Promise<void> {
  const request = gate.begin();
  actions.setModalOpen(false);
  actions.setSelectedVerification(null);
  actions.setLoadingUserId(target.userId);
  try {
    const detail = await actions.getDetail(target.userId);
    if (!gate.isCurrent(request)) return;
    if (!matchesPendingTarget(detail, target)) {
      actions.onError();
      return;
    }
    actions.setSelectedVerification(detail);
    actions.setModalOpen(true);
  } catch {
    if (gate.isCurrent(request)) actions.onError();
  } finally {
    if (gate.isCurrent(request)) actions.setLoadingUserId(null);
  }
}

export function reviewOnKeyDown(
  event: {
    key: string;
    target: EventTarget | null;
    currentTarget: EventTarget | null;
    repeat: boolean;
    defaultPrevented: boolean;
    preventDefault: () => void;
  },
  review: () => void,
): void {
  if (event.target !== event.currentTarget || event.repeat || event.defaultPrevented) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    review();
  }
}
