import { PresencePrivacyNotifier } from '../auth/presence-privacy-notifier';
import { DeletionChallengeService } from './deletion-challenge.service';
import { recentAuthenticationTime } from '../auth/recent-auth';
import { SessionRevocationNotifier } from '../auth/session-revocation-notifier';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';

import { S3Service } from '../../common/s3.service';
import { datingFeatureEnabled } from '../dating/dating-feature';

import type {
  AuthenticatedUser,
  IdVerificationStatus,
  ProfileBadges,
  PublicUserProfile,
  PublicUserStatus,
  SocialLink,
  SubscriptionTier,
  UpdateProfileRequest,
  UserPhoto,
  UserProfile,
  VerificationLevel,
  Gender,
  SexualOrientation,
} from '@g88/shared';
import {
  ACHIEVEMENTS,
  summaryForXp,
  isGender,
  isSexualOrientation,
  SELF_DESCRIBE_MAX,
  parseSeekingGenders,
} from '@g88/shared';

import { PresenceService } from '../presence/presence.service';
import { MessagingService } from '../messaging/messaging.service';
import { BlocksService } from '../blocks/blocks.service';
import { AccountDeletionWorker, deleteAccountTransaction } from './account-deletion-worker';
import { requiresStagingWorkerIsolation } from '../../config/staging-runtime-attestation-workers';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  cover_url: string | null;
  bio: string | null;
  occupation: string | null;
  show_occupation: boolean;
  verification_level: string;
  visibility: 'public' | 'private';
  goals: string[];
  interests: string[];
  phone: string | null;
  email_verified_at: string | Date | null;
  phone_verified_at: string | Date | null;
  age: number | null;
  date_of_birth: string | null;
  hometown_city: string | null;
  hometown_country: string | null;
  show_age: boolean;
  show_hometown: boolean;
  gender: string | null;
  gender_self_describe: string | null;
  sexual_orientation: string | null;
  orientation_self_describe: string | null;
  nationality: string | null;
  show_gender: boolean;
  show_orientation: boolean;
  show_nationality: boolean;
  open_to_dating: boolean;
  seeking_genders: string[] | null;
  friends_see_online_status: boolean;
  subscription_tier: SubscriptionTier;
  id_verification_status: IdVerificationStatus;
  created_at: string | Date;
  story_suspended_until: string | Date | null;
}

interface PublicUserRow {
  id: string;
  display_name: string;
  avatar_url: string | null;
  cover_url: string | null;
  bio: string | null;
  occupation: string | null;
  show_occupation: boolean;
  verification_level: string;
  id_verification_status: IdVerificationStatus;
  goals: string[];
  age: number | null;
  hometown_city: string | null;
  hometown_country: string | null;
  show_age: boolean;
  show_hometown: boolean;
  gender: string | null;
  gender_self_describe: string | null;
  sexual_orientation: string | null;
  orientation_self_describe: string | null;
  nationality: string | null;
  show_gender: boolean;
  show_orientation: boolean;
  show_nationality: boolean;
}

interface SocialLinkRow {
  provider: SocialLink['provider'];
  username: string | null;
  url: string | null;
  verified: boolean;
}

const USER_COLUMNS = `
  id, email, display_name, avatar_url, cover_url, bio, occupation, verification_level, visibility,
  goals, interests, phone, email_verified_at, phone_verified_at, subscription_tier, id_verification_status, created_at,
  date_of_birth::text AS date_of_birth,
  hometown_city, hometown_country, show_age, show_hometown,
  gender, gender_self_describe, sexual_orientation, orientation_self_describe, nationality,
  COALESCE(show_occupation, true) AS show_occupation,
  COALESCE(show_gender, true) AS show_gender,
  COALESCE(show_orientation, false) AS show_orientation,
  COALESCE(show_nationality, true) AS show_nationality,
  COALESCE(open_to_dating, false) AS open_to_dating,
  COALESCE(seeking_genders, '{}') AS seeking_genders,
  COALESCE(friends_see_online_status, true) AS friends_see_online_status,
  date_part('year', age(date_of_birth))::int AS age,
  story_suspended_until`;

const LADDER: VerificationLevel[] = ['none', 'email', 'phone', 'selfie', 'id'];
const SCORE: Record<VerificationLevel, number> = {
  none: 0,
  email: 20,
  phone: 45,
  selfie: 70,
  id: 100,
};

function toIsoOrNow(value: string | Date | null | undefined): string {
  const d = new Date(value as string | Date);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

const MAX_PHOTOS = 6;

type AccountDeletionCredentials = {
  id: string;
  password_hash: string | null;
  auth_version: number;
};

@Injectable()
export class UsersService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly presence: PresenceService,
    private readonly messaging: MessagingService,
    private readonly s3: S3Service,
    private readonly blocks: BlocksService,
    @Optional() private readonly deletionWorker?: AccountDeletionWorker,
    @Optional() private readonly deletionChallenge?: DeletionChallengeService,
    @Optional() private readonly sessionRevocations?: SessionRevocationNotifier,
    @Optional() private readonly presencePrivacy?: PresencePrivacyNotifier,
  ) {}

  async deleteAccount(userId: string, confirm: string, password?: string, authenticatedAt?: number, challengeId?: string, deletionCode?: string): Promise<void> {
    if (confirm !== 'DELETE') {
      throw new BadRequestException({
        code: 'account.confirm_required',
        message: "Send confirm: 'DELETE' to permanently delete your account.",
      });
    }

    const rows = await this.db.query<AccountDeletionCredentials[]>(
      `SELECT id, password_hash, auth_version FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [userId],
    );
    const user = rows[0];
    if (!user) throw new NotFoundException({ code: 'account.not_found', message: 'Account not found' });

    await this.assertAccountDeletionCredentials(userId, user, password, authenticatedAt, challengeId, deletionCode);

    if (this.deletionWorker) {
      await this.deletionWorker.delete(userId, user);
    } else {
      // Compatibility for isolated test modules. Full UsersModule always supplies the worker.
      if (requiresStagingWorkerIsolation(process.env) || process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true') {
        throw new Error('Restricted account deletion worker unavailable');
      }
      await deleteAccountTransaction(this.db, userId, user);
    }

    // The deletion transaction commits the durable cleanup job before these best-effort calls.
    this.sessionRevocations?.notify(userId);
    try {
      await this.presence.markOffline(userId);
    } catch {
      /* presence is TTL'd */
    }
    try {
      await this.s3.deleteUserObjects(userId);
    } catch {
      /* durable cleanup/retry is a separate release gate */
    }
  }

  private async assertAccountDeletionCredentials(
    userId: string,
    account: AccountDeletionCredentials,
    password?: string,
    authenticatedAt?: number,
    challengeId?: string,
    deletionCode?: string,
  ): Promise<void> {
    if (account.password_hash) {
      if (password && await bcrypt.compare(password, account.password_hash)) return;
      throw new UnauthorizedException({
        code: 'account.password_mismatch',
        message: 'Password is incorrect.',
      });
    }

    if (recentAuthenticationTime(authenticatedAt) !== undefined) return;

    if (challengeId && deletionCode && this.deletionChallenge &&
        await this.deletionChallenge.consume(userId, account.auth_version, challengeId, deletionCode)) {
      return;
    }

    throw new UnauthorizedException({
      code: 'account.recent_auth_required',
      message: 'Authenticate again before deleting your account.',
    });
  }

  async findById(id: string): Promise<AuthenticatedUser | null> {
    const rows = await this.db.query<UserRow[]>(
      `SELECT ${USER_COLUMNS}
         FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [id],
    );
    if (!rows[0]) return null;
    const avatarUrl = await this.signMediaUrl(rows[0].avatar_url, id);
    return this.toPublic({ ...rows[0], avatar_url: avatarUrl });
  }

  async getProfile(userId: string): Promise<UserProfile> {
    const rows = await this.db.query<UserRow[]>(
      `SELECT ${USER_COLUMNS}
         FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [userId],
    );
    if (!rows[0]) throw new UnauthorizedException();

    const [photoUrls, socialLinks, strikeRows] = await Promise.all([
      this.getPhotoUrls(userId),
      this.getSocialLinks(userId),
      this.db.query<{ pts: number }[]>(
        `SELECT COALESCE(SUM(weight), 0)::int AS pts FROM user_strikes
          WHERE user_id = $1 AND created_at > NOW() - INTERVAL '30 days'`,
        [userId],
      ),
    ]);
    const [avatarUrl, coverUrl] = await Promise.all([
      this.signMediaUrl(rows[0].avatar_url, userId),
      this.signMediaUrl(rows[0].cover_url, userId),
    ]);
    return this.toProfile(
      { ...rows[0], avatar_url: avatarUrl, cover_url: coverUrl },
      photoUrls,
      socialLinks,
      strikeRows[0]?.pts ?? 0,
    );
  }

  async getPublicProfile(userId: string, viewerId?: string): Promise<PublicUserProfile> {
    if (viewerId && viewerId !== userId && await this.blocks.isBlocked(viewerId, userId)) {
      throw new NotFoundException({ code: 'users.not_found', message: 'User not found' });
    }
    const readPublicRows = () => this.db.query<PublicUserRow[]>(
      `SELECT id, display_name,
              COALESCE(
                avatar_url,
                (SELECT url FROM user_photos WHERE user_id = users.id ORDER BY position ASC LIMIT 1)
              ) AS avatar_url,
              cover_url,
              bio, occupation, verification_level,
              id_verification_status, goals,
              date_part('year', age(date_of_birth))::int AS age,
              hometown_city, hometown_country, show_age, show_hometown,
              gender, gender_self_describe, sexual_orientation, orientation_self_describe, nationality,
              COALESCE(show_occupation, true) AS show_occupation,
              COALESCE(show_gender, true) AS show_gender,
              COALESCE(show_orientation, false) AS show_orientation,
              COALESCE(show_nationality, true) AS show_nationality
         FROM users
        WHERE id = $1 AND deleted_at IS NULL AND visibility = 'public'
          AND ($2::uuid IS NULL OR EXISTS (
            SELECT 1 FROM users viewer WHERE viewer.id = $2 AND viewer.deleted_at IS NULL
          ))
          AND NOT EXISTS (
            SELECT 1 FROM user_blocks b
             WHERE (b.blocker_id = $2 AND b.blocked_id = users.id)
                OR (b.blocker_id = users.id AND b.blocked_id = $2)
          )
        LIMIT 1`,
      [userId, viewerId ?? null],
    );
    const rows = await readPublicRows();
    if (!rows[0]) throw new NotFoundException({ code: 'users.not_found', message: 'User not found' });
    const r = rows[0];
    const onlineSet = await this.presence.whichAreOnline([r.id]);

    let relationship: PublicUserProfile['relationship'];
    let blockedByViewer: boolean | undefined;
    let distanceMeters: number | undefined;
    let mapLat: number | undefined;
    let mapLng: number | undefined;
    if (viewerId && viewerId !== r.id) {
      const [perm, blocked, meters, pin] = await Promise.all([
        this.messaging.permissionFor(viewerId, r.id),
        this.blocks.hasBlocked(viewerId, r.id),
        this.distanceBetween(viewerId, r.id),
        this.subjectMapPin(r.id),
      ]);
      relationship = {
        matched: perm.matched,
        sharedInterests: perm.sharedInterests,
        canMessage: perm.canMessage,
      };
      blockedByViewer = blocked;
      // Round distance to kilometer buckets to avoid exposing precise proximity.
      if (meters != null) distanceMeters = Math.round(meters / 1000) * 1000;
      if (pin) {
        mapLat = pin.lat;
        mapLng = pin.lng;
      }
    }

    const [status, photos] = await Promise.all([
      this.loadPublicStatus(r.id),
      this.listPhotos(r.id),
    ]);
    const photoUrls = photos.map((ph) => ph.url);
    const [avatarUrl, coverUrl] = await Promise.all([
      this.signMediaUrl(r.avatar_url, r.id),
      this.signMediaUrl(r.cover_url, r.id),
    ]);

    // Do not return stale personal fields or signed media after a committed
    // profile/visibility/block change during asynchronous enrichment.
    // A changed projection is retriable via a fresh request, never a stale grant.
    const [current] = await readPublicRows();
    if (!current || JSON.stringify(current) !== JSON.stringify(r)) {
      throw new NotFoundException({ code: 'users.not_found', message: 'User not found' });
    }

    return {
      id: r.id,
      displayName: r.display_name,
      avatarUrl,
      coverUrl,
      bio: r.bio,
      verification: r.verification_level as PublicUserProfile['verification'],
      verificationScore: SCORE[r.verification_level as VerificationLevel] ?? 0,
      idVerified: r.id_verification_status === 'verified',
      goals: r.goals ?? [],
      online: onlineSet.has(r.id),
      ...(r.show_occupation && r.occupation ? { occupation: r.occupation } : {}),
      ...(r.show_age && r.age != null ? { age: r.age } : {}),
      ...(r.show_hometown && (r.hometown_city || r.hometown_country)
        ? {
            hometownCity: r.hometown_city,
            hometownCountry: r.hometown_country,
          }
        : {}),
      ...(r.show_gender && r.gender
        ? {
            gender: r.gender as Gender,
            ...(r.gender === 'self_describe' && r.gender_self_describe
              ? { genderSelfDescribe: r.gender_self_describe }
              : {}),
          }
        : {}),
      ...(r.show_orientation && r.sexual_orientation
        ? {
            sexualOrientation: r.sexual_orientation as SexualOrientation,
            ...(r.sexual_orientation === 'self_describe' && r.orientation_self_describe
              ? { orientationSelfDescribe: r.orientation_self_describe }
              : {}),
          }
        : {}),
      ...(r.show_nationality && r.nationality ? { nationality: r.nationality } : {}),
      ...(photoUrls.length > 0 ? { photoUrls } : {}),
      ...(status ? { status } : {}),
      ...(relationship ? { relationship } : {}),
      ...(blockedByViewer !== undefined ? { blockedByViewer } : {}),
      ...(distanceMeters != null ? { distanceMeters } : {}),
      ...(mapLat != null && mapLng != null ? { mapLat, mapLng } : {}),
    };
  }

  /** Public pins are snapped to ~2 km grid cells; never return stored GPS coordinates. */
  private async subjectMapPin(
    targetId: string,
  ): Promise<{ lat: number; lng: number } | null> {
    const rows = await this.db.query<Array<{ lat: number | string; lng: number | string }>>(
      `SELECT ST_Y(ST_SnapToGrid(location::geometry, 0.02)) AS lat,
              ST_X(ST_SnapToGrid(location::geometry, 0.02)) AS lng
         FROM users
        WHERE id = $1
          AND deleted_at IS NULL
          AND location IS NOT NULL
        LIMIT 1`,
      [targetId],
    );
    const row = rows[0];
    if (!row) return null;
    const lat = typeof row.lat === 'number' ? row.lat : Number(row.lat);
    const lng = typeof row.lng === 'number' ? row.lng : Number(row.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }

  private async distanceBetween(viewerId: string, targetId: string): Promise<number | null> {
    const rows = await this.db.query<Array<{ meters: number | string | null }>>(
      `SELECT ROUND(ST_Distance(v.location, t.location)::numeric)::int AS meters
         FROM users v
         CROSS JOIN users t
        WHERE v.id = $1
          AND t.id = $2
          AND v.deleted_at IS NULL
          AND t.deleted_at IS NULL
          AND v.location IS NOT NULL
          AND t.location IS NOT NULL
        LIMIT 1`,
      [viewerId, targetId],
    );
    const raw = rows[0]?.meters;
    if (raw == null) return null;
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n);
  }

  private async loadPublicStatus(userId: string): Promise<PublicUserStatus | undefined> {
    const [rows, rankRows, unlockRows] = await Promise.all([
      this.db.query<
        Array<{ total_xp: number; current_streak: number; longest_streak: number }>
      >(
        `SELECT total_xp, current_streak, longest_streak
           FROM user_gamification
          WHERE user_id = $1
          LIMIT 1`,
        [userId],
      ),
      this.db.query<Array<{ rank: number }>>(
        `WITH ranked AS (
            SELECT user_id,
                   RANK() OVER (ORDER BY total_xp DESC)::int AS rank
              FROM user_gamification
             WHERE total_xp > 0)
          SELECT rank FROM ranked WHERE user_id = $1`,
        [userId],
      ),
      this.db.query<Array<{ achievement_id: string }>>(
        `SELECT achievement_id FROM user_achievements WHERE user_id = $1`,
        [userId],
      ),
    ]);

    const row = rows[0];
    const summary = row
      ? summaryForXp(row.total_xp, row.current_streak, row.longest_streak)
      : { level: 1, xpIntoLevel: 0, xpForNextLevel: 50, currentStreak: 0 };

    const allTimeRank = rankRows[0]?.rank ?? null;
    const unlocked = new Set(unlockRows.map((r) => r.achievement_id));
    const achievementIcons = ACHIEVEMENTS.filter((a) => unlocked.has(a.id)).map((a) => a.icon);

    return {
      level: summary.level,
      xpIntoLevel: summary.xpIntoLevel,
      xpForNextLevel: summary.xpForNextLevel,
      currentStreak: summary.currentStreak,
      allTimeRank,
      achievementIcons,
    };
  }

  async updateProfile(userId: string, req: UpdateProfileRequest): Promise<UserProfile> {
    const setClauses: string[] = [];
    const params: unknown[] = [userId];
    let dateOfBirthParameterIndex: number | null = null;

    if (req.visibility === 'public' && req.dateOfBirth === null) {
      throw new BadRequestException({
        code: 'profile.age_required',
        message: 'A date of birth is required before enabling public visibility.',
      });
    }

    if (req.displayName !== undefined) {
      params.push(req.displayName);
      setClauses.push(`display_name = $${params.length}`);
    }
    if (req.bio !== undefined) {
      params.push(req.bio);
      setClauses.push(`bio = $${params.length}`);
    }
    if (req.occupation !== undefined) {
      const occupation =
        req.occupation === null || req.occupation.trim() === ''
          ? null
          : req.occupation.trim().slice(0, 80);
      params.push(occupation);
      setClauses.push(`occupation = $${params.length}`);
    }
    if (req.showOccupation !== undefined) {
      params.push(req.showOccupation);
      setClauses.push(`show_occupation = $${params.length}`);
    }
    if (req.avatarUrl !== undefined) {
      params.push(req.avatarUrl);
      setClauses.push(`avatar_url = $${params.length}`);
    }
    if (req.coverUrl !== undefined) {
      params.push(req.coverUrl);
      setClauses.push(`cover_url = $${params.length}`);
    }
    if (req.visibility !== undefined) {
      params.push(req.visibility);
      setClauses.push(`visibility = $${params.length}`);
    }
    if (req.goals !== undefined) {
      params.push(req.goals);
      setClauses.push(`goals = $${params.length}`);
    }
    if (req.interests !== undefined) {
      params.push(req.interests);
      setClauses.push(`interests = $${params.length}`);
    }
    if (req.dateOfBirth !== undefined) {
      if (req.dateOfBirth !== null) {
        const dob = new Date(req.dateOfBirth);
        if (Number.isNaN(dob.getTime())) {
          throw new BadRequestException({ code: 'profile.invalid_dob', message: 'Invalid date of birth' });
        }
        const today = new Date();
        let years = today.getFullYear() - dob.getFullYear();
        const m = today.getMonth() - dob.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) years -= 1;
        if (years < 18) {
          throw new BadRequestException({
            code: 'profile.underage',
            message: 'You must be at least 18 years old to use G88.',
          });
        }
      }
      params.push(req.dateOfBirth);
      dateOfBirthParameterIndex = params.length;
      setClauses.push(`date_of_birth = $${params.length}`);
      // Removing age eligibility must never leave a public profile exposed.
      if (req.dateOfBirth === null && req.visibility !== 'private') {
        setClauses.push("visibility = 'private'");
      }
    }
    if (req.hometownCity !== undefined) {
      params.push(
        req.hometownCity === null || req.hometownCity.trim() === ''
          ? null
          : req.hometownCity.trim().slice(0, 80),
      );
      setClauses.push(`hometown_city = $${params.length}`);
    }
    if (req.hometownCountry !== undefined) {
      const c =
        req.hometownCountry === null || req.hometownCountry.trim() === ''
          ? null
          : req.hometownCountry.trim().toUpperCase().slice(0, 40);
      params.push(c);
      setClauses.push(`hometown_country = $${params.length}`);
    }
    if (req.showAge !== undefined) {
      params.push(req.showAge);
      setClauses.push(`show_age = $${params.length}`);
    }
    if (req.showHometown !== undefined) {
      params.push(req.showHometown);
      setClauses.push(`show_hometown = $${params.length}`);
    }
    if (req.gender !== undefined) {
      if (req.gender !== null && !isGender(req.gender)) {
        throw new BadRequestException({ code: 'profile.invalid_gender', message: 'Invalid gender' });
      }
      params.push(req.gender);
      setClauses.push(`gender = $${params.length}`);
      if (req.gender !== 'self_describe') {
        params.push(null);
        setClauses.push(`gender_self_describe = $${params.length}`);
      }
    }
    if (req.genderSelfDescribe !== undefined && !(req.gender !== undefined && req.gender !== 'self_describe')) {
      const g =
        req.genderSelfDescribe === null || req.genderSelfDescribe.trim() === ''
          ? null
          : req.genderSelfDescribe.trim().slice(0, SELF_DESCRIBE_MAX);
      params.push(g);
      setClauses.push(`gender_self_describe = $${params.length}`);
    }
    if (req.sexualOrientation !== undefined) {
      if (req.sexualOrientation !== null && !isSexualOrientation(req.sexualOrientation)) {
        throw new BadRequestException({
          code: 'profile.invalid_orientation',
          message: 'Invalid sexual orientation',
        });
      }
      params.push(req.sexualOrientation);
      setClauses.push(`sexual_orientation = $${params.length}`);
      if (req.sexualOrientation !== 'self_describe') {
        params.push(null);
        setClauses.push(`orientation_self_describe = $${params.length}`);
      }
    }
    if (req.orientationSelfDescribe !== undefined && !(req.sexualOrientation !== undefined && req.sexualOrientation !== 'self_describe')) {
      const o =
        req.orientationSelfDescribe === null || req.orientationSelfDescribe.trim() === ''
          ? null
          : req.orientationSelfDescribe.trim().slice(0, SELF_DESCRIBE_MAX);
      params.push(o);
      setClauses.push(`orientation_self_describe = $${params.length}`);
    }
    if (req.nationality !== undefined) {
      const n =
        req.nationality === null || req.nationality.trim() === ''
          ? null
          : req.nationality.trim().toUpperCase().slice(0, 2);
      params.push(n);
      setClauses.push(`nationality = $${params.length}`);
    }
    if (req.showGender !== undefined) {
      params.push(req.showGender);
      setClauses.push(`show_gender = $${params.length}`);
    }
    if (req.showOrientation !== undefined) {
      params.push(req.showOrientation);
      setClauses.push(`show_orientation = $${params.length}`);
    }
    if (req.showNationality !== undefined) {
      params.push(req.showNationality);
      setClauses.push(`show_nationality = $${params.length}`);
    }
    if (datingFeatureEnabled()) {
      if (req.openToDating !== undefined) {
        params.push(req.openToDating);
        setClauses.push(`open_to_dating = $${params.length}`);
      }
      if (req.seekingGenders !== undefined) {
        params.push(req.seekingGenders);
        setClauses.push(`seeking_genders = $${params.length}`);
      }
    }
    if (req.friendsSeeOnlineStatus !== undefined) {
      params.push(req.friendsSeeOnlineStatus);
      setClauses.push(`friends_see_online_status = $${params.length}`);
    }

    if (setClauses.length > 0) {
      // Atomic age predicate: no race between reading DOB and setting visibility.
      const effectiveDob = dateOfBirthParameterIndex === null
        ? 'date_of_birth'
        : `$${dateOfBirthParameterIndex}::date`;
      const ageGate = req.visibility === 'public'
        ? ` AND ${effectiveDob} <= (CURRENT_DATE - INTERVAL '18 years')::date`
        : '';
      const returnsId = req.visibility === 'public' || req.friendsSeeOnlineStatus !== undefined;
      const updateSql = `UPDATE users SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL${ageGate}`;
      // SELECT around RETURNING yields rows consistently, unlike the driver-specific UPDATE tuple.
      const updated = await this.db.query<Array<{ id: string }>>(
        returnsId ? `WITH updated AS (${updateSql} RETURNING id) SELECT id FROM updated` : updateSql,
        params,
      );
      if (req.visibility === 'public' && updated.length === 0) {
        throw new BadRequestException({
          code: 'profile.age_required',
          message: 'You must be at least 18 years old to enable public visibility.',
        });
      }
      if (req.friendsSeeOnlineStatus !== undefined && updated.some(row => row.id === userId)) {
        this.presencePrivacy?.notify(userId);
      }
    }
    return this.getProfile(userId);
  }

  async listPhotos(userId: string): Promise<UserPhoto[]> {
    const rows = await this.db.query<
      Array<{ id: string; url: string; position: number; created_at: string | Date }>
    >(
      `SELECT id, url, position, created_at FROM user_photos WHERE user_id = $1 ORDER BY position ASC`,
      [userId],
    );
    return Promise.all(rows.map(async (r) => ({
      id: r.id,
      url: (await this.signMediaUrl(r.url, userId)) ?? r.url,
      position: r.position,
      createdAt: toIsoOrNow(r.created_at),
    })));
  }

  async addPhoto(userId: string, url: string): Promise<UserPhoto[]> {
    const countRows = await this.db.query<Array<{ c: number }>>(
      `SELECT COUNT(*)::int AS c FROM user_photos WHERE user_id = $1`,
      [userId],
    );
    if ((countRows[0]?.c ?? 0) >= MAX_PHOTOS) {
      throw new BadRequestException({ code: 'photos.limit', message: `Max ${MAX_PHOTOS} photos` });
    }
    await this.db.query(
      `INSERT INTO user_photos (user_id, url, position)
       VALUES ($1, $2, (SELECT COALESCE(MAX(position), 0) + 1 FROM user_photos WHERE user_id = $1))`,
      [userId, url],
    );
    await this.syncAvatar(userId);
    return this.listPhotos(userId);
  }

  async deletePhoto(userId: string, photoId: string): Promise<UserPhoto[]> {
    await this.db.query(`DELETE FROM user_photos WHERE id = $1 AND user_id = $2`, [photoId, userId]);
    await this.syncAvatar(userId);
    return this.listPhotos(userId);
  }

  async reorderPhotos(userId: string, photoIds: string[]): Promise<UserPhoto[]> {
    for (let i = 0; i < photoIds.length; i++) {
      await this.db.query(
        `UPDATE user_photos SET position = $1 WHERE id = $2 AND user_id = $3`,
        [i + 1, photoIds[i], userId],
      );
    }
    await this.syncAvatar(userId);
    return this.listPhotos(userId);
  }

  async setCover(
    userId: string,
    opts: { photoId?: string | null; clear?: boolean },
  ): Promise<UserProfile> {
    if (opts.clear) {
      await this.db.query(`UPDATE users SET cover_url = NULL, updated_at = NOW() WHERE id = $1`, [
        userId,
      ]);
      return this.getProfile(userId);
    }
    if (opts.photoId) {
      const photos = await this.db.query<Array<{ url: string }>>(
        `SELECT url FROM user_photos WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [opts.photoId, userId],
      );
      if (!photos[0]) throw new NotFoundException({ code: 'photos.not_found', message: 'Photo not found' });
      await this.db.query(`UPDATE users SET cover_url = $1, updated_at = NOW() WHERE id = $2`, [
        photos[0].url,
        userId,
      ]);
    }
    return this.getProfile(userId);
  }

  private async syncAvatar(userId: string): Promise<void> {
    const rows = await this.db.query<Array<{ url: string }>>(
      `SELECT url FROM user_photos WHERE user_id = $1 ORDER BY position ASC LIMIT 1`,
      [userId],
    );
    await this.db.query(`UPDATE users SET avatar_url = $1, updated_at = NOW() WHERE id = $2`, [
      rows[0]?.url ?? null,
      userId,
    ]);
  }

  private async getPhotoUrls(userId: string): Promise<string[]> {
    const rows = await this.db.query<Array<{ url: string }>>(
      `SELECT url FROM user_photos WHERE user_id = $1 ORDER BY position ASC LIMIT $2`,
      [userId, MAX_PHOTOS],
    );
    return Promise.all(rows.map(async (r) => (await this.signMediaUrl(r.url, userId)) ?? r.url));
  }

  /**
   * Sign only media URLs belonging to the configured private S3 bucket.
   * Test doubles that omit the S3 helper retain their original URL behavior.
   */
  private async signMediaUrl(url: string | null, ownerId: string): Promise<string | null> {
    if (url == null) return null;
    const signer = this.s3.mediaReadUrl;
    if (typeof signer !== 'function') return url;
    return signer.call(this.s3, url, ownerId);
  }

  private async getSocialLinks(userId: string): Promise<SocialLink[]> {
    const rows = await this.db.query<SocialLinkRow[]>(
      `SELECT provider, username, url, verified FROM social_links WHERE user_id = $1`,
      [userId],
    );
    return rows.map((r) => ({
      provider: r.provider,
      username: r.username,
      url: r.url,
      verified: r.verified,
    }));
  }

  private toPublic(r: UserRow): AuthenticatedUser {
    const level = r.verification_level as VerificationLevel;
    return {
      id: r.id,
      email: r.email,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      verification: level,
    };
  }

  private deriveBadges(
    level: VerificationLevel,
    tier: SubscriptionTier,
    socialLinks: SocialLink[],
    idVerificationStatus: IdVerificationStatus,
    emailVerifiedAt: string | Date | null,
    phoneVerifiedAt: string | Date | null,
  ): ProfileBadges {
    const rank = LADDER.indexOf(level);
    return {
      email: emailVerifiedAt != null,
      phone: phoneVerifiedAt != null,
      photo: rank >= LADDER.indexOf('selfie'),
      id: rank >= LADDER.indexOf('id') || idVerificationStatus === 'verified',
      social: socialLinks.some((l) => l.verified),
      premium: tier !== 'free',
      verified: idVerificationStatus === 'verified',
    };
  }

  private toProfile(
    r: UserRow,
    photoUrls: string[],
    socialLinks: SocialLink[],
    strikePoints = 0,
  ): UserProfile {
    const level = r.verification_level as VerificationLevel;
    const suspendedRaw = r.story_suspended_until;
    let storySuspendedUntil: string | null = null;
    if (suspendedRaw) {
      const t = new Date(suspendedRaw as string | Date).getTime();
      if (Number.isFinite(t) && t > Date.now()) {
        storySuspendedUntil = new Date(t).toISOString();
      }
    }
    return {
      ...this.toPublic(r),
      bio: r.bio,
      occupation: r.occupation ?? null,
      showOccupation: r.show_occupation ?? true,
      visibility: r.visibility,
      goals: r.goals ?? [],
      interests: r.interests ?? [],
      profileComplete: r.bio != null,
      phone: r.phone,
      age: r.age,
      dateOfBirth: r.date_of_birth,
      hometownCity: r.hometown_city,
      hometownCountry: r.hometown_country,
      showAge: r.show_age ?? true,
      showHometown: r.show_hometown ?? true,
      gender: (r.gender as Gender | null) ?? null,
      genderSelfDescribe: r.gender_self_describe ?? null,
      sexualOrientation: (r.sexual_orientation as SexualOrientation | null) ?? null,
      orientationSelfDescribe: r.orientation_self_describe ?? null,
      nationality: r.nationality ?? null,
      showGender: r.show_gender ?? true,
      showOrientation: r.show_orientation ?? false,
      showNationality: r.show_nationality ?? true,
      openToDating: r.open_to_dating ?? false,
      seekingGenders: parseSeekingGenders(r.seeking_genders),
      friendsSeeOnlineStatus: r.friends_see_online_status ?? true,
      coverUrl: r.cover_url ?? null,
      photoUrls,
      subscriptionTier: r.subscription_tier ?? 'free',
      socialLinks,
      verificationScore: SCORE[level] ?? 0,
      badges: this.deriveBadges(
        level,
        r.subscription_tier ?? 'free',
        socialLinks,
        r.id_verification_status,
        r.email_verified_at,
        r.phone_verified_at,
      ),
      idVerificationStatus: r.id_verification_status,
      verifiedBadge: r.id_verification_status === 'verified',
      createdAt: toIsoOrNow(r.created_at),
      strikePoints,
      storySuspendedUntil,
    };
  }
}
