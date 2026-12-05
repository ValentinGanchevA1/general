export * from './geo';
export * from './api';
export * from './discovery';
export * from './events';
export * from './event';
export * from './listing';
export * from './marketplace';
export * from './marketplaceDiscovery';
export * from './notifications';
export * from './activity';
export * from './place';
export * from './pulse-events';
export * from './gamification';
export * from './challenges';
export * from './achievements';
export * from './gifts';
export * from './story';
export * from './scrub';
export * from './verification';
export * from './friends';
export * from './identity';
export * from './dating';
export * from './analytics';
export * from './mapRendererPolicy';
export * from './social';
export * from './groupChat';
export * from './ugc-terms';

export interface PendingVerificationSummary {
  id: string;
  userId: string;
  submittedAt: string;
}

export interface ListPendingVerificationsDto {
  page?: number;
  limit?: number;
}

export interface ListPendingResponseDto {
  items: PendingVerificationSummary[];
  page: number;
  limit: number;
  total: number;
}

export type RekognitionAssistStatus =
  | 'skipped'
  | 'ok'
  | 'no_face_selfie'
  | 'no_face_id'
  | 'error';

export interface AdminVerificationDetailDto {
  id: string;
  userId: string;
  status: 'pending' | 'verified' | 'rejected';
  selfieUrl: string;
  idFrontUrl: string;
  idBackUrl: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  /** CompareFaces best similarity 0–100; null if not run or no match. */
  faceSimilarity: number | null;
  selfieFaceCount: number | null;
  idFrontFaceCount: number | null;
  selfieFaceConfidence: number | null;
  idFrontFaceConfidence: number | null;
  rekognitionStatus: RekognitionAssistStatus;
  rekognitionError: string | null;
  rekognitionAt: string | null;
}

export interface DecideIdVerificationDto {
  decision: 'approved' | 'rejected';
  reason?: string;
}

export interface VerificationUpdatedEvent {
  id: string;
  userId: string;
  status: 'pending' | 'verified' | 'rejected';
}
export * from './eventReview';
export * from './contentReport';

export * from './passwordReset';
export * from './worlds';

export * from './presence-lease';
