import type { AdminVerificationDetailDto } from '@g88/shared';

interface DetailActions {
  setLoadingUserId: (userId: string | null) => void;
  getDetail: (userId: string) => Promise<AdminVerificationDetailDto>;
  setSelectedVerification: (detail: AdminVerificationDetailDto) => void;
  setModalOpen: (open: boolean) => void;
  onError: () => void;
}

export async function loadVerificationDetail(userId: string, actions: DetailActions): Promise<void> {
  actions.setLoadingUserId(userId);
  try {
    const detail = await actions.getDetail(userId);
    actions.setSelectedVerification(detail);
    actions.setModalOpen(true);
  } catch {
    actions.onError();
  } finally {
    actions.setLoadingUserId(null);
  }
}

export function reviewOnKeyDown(
  event: { key: string; preventDefault: () => void },
  review: () => void,
): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    review();
  }
}
