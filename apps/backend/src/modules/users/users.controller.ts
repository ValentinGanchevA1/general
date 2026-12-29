import { DeletionChallengeService } from './deletion-challenge.service';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Throttle } from '@nestjs/throttler';

import type {
  AddPhotoRequest,
  DeleteAccountRequest,
  IssueDeletionChallengeResponse,
  ReorderPhotosRequest,
  UpdateProfileRequest,
  SetCoverRequest,
  UploadPhotoBase64Request,
  UserPhoto,
  UserProfile,
} from '@g88/shared';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UgcTermsAcceptanceGuard } from '../auth/ugc-terms-acceptance.guard';
import { AllowPrivacyReductionWithoutTerms } from '../auth/terms-privacy-reduction';
import { SkipAdultEligibility } from '../auth/age-eligibility.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { UsersService } from './users.service';
import { S3Service } from '../../common/s3.service';

// Slightly above the exact base64 length for a 10 MiB image. The decoded-byte
// check below remains authoritative; this prevents obviously oversized input
// from allocating a second large Buffer before validation rejects it.
const MAX_10_MIB_BASE64_CHARS = 14_100_000;

class UpdateProfileDto implements UpdateProfileRequest {
  @IsOptional() @IsString() displayName?: string;
  @IsOptional() @IsString() bio?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80)
  occupation?: string | null;
  @IsOptional() @IsBoolean() showOccupation?: boolean;
  @IsOptional() @IsString() avatarUrl?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() coverUrl?: string | null;
  @IsOptional() @IsIn(['public', 'private']) visibility?: 'public' | 'private';
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) goals?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) interests?: string[];
  // ISO date (YYYY-MM-DD); null clears it. Server enforces age >= 18.
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() dateOfBirth?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) hometownCity?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) hometownCountry?: string | null;
  @IsOptional() @IsBoolean() showAge?: boolean;
  @IsOptional() @IsBoolean() showHometown?: boolean;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['woman', 'man', 'non_binary', 'self_describe'])
  gender?: 'woman' | 'man' | 'non_binary' | 'self_describe' | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40)
  genderSelfDescribe?: string | null;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['straight', 'gay', 'lesbian', 'bisexual', 'pansexual', 'asexual', 'queer', 'self_describe'])
  sexualOrientation?:
    | 'straight'
    | 'gay'
    | 'lesbian'
    | 'bisexual'
    | 'pansexual'
    | 'asexual'
    | 'queer'
    | 'self_describe'
    | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40)
  orientationSelfDescribe?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40)
  nationality?: string | null;
  @IsOptional() @IsBoolean() showGender?: boolean;
  @IsOptional() @IsBoolean() showOrientation?: boolean;
  @IsOptional() @IsBoolean() showNationality?: boolean;
  @IsOptional() @IsBoolean() openToDating?: boolean;
  @IsOptional() @IsArray() @IsIn(['woman', 'man', 'non_binary', 'self_describe'], { each: true })
  seekingGenders?: Array<'woman' | 'man' | 'non_binary' | 'self_describe'>;
  /** When false, close friends cannot see online status. */
  @IsOptional() @IsBoolean() friendsSeeOnlineStatus?: boolean;
}

class PresignedUrlDto {
  @IsString()
  @Matches(/^image\/(jpeg|png|webp|heic)$/, { message: 'contentType must be an image MIME type' })
  contentType!: string;
}

class AddPhotoDto implements AddPhotoRequest {
  @IsString()
  @Matches(/^https:\/\/.+/, { message: 'url must be an https URL' })
  url!: string;
}

class UploadPhotoBase64Dto implements UploadPhotoBase64Request {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_10_MIB_BASE64_CHARS)
  data!: string;

  @IsString()
  @Matches(/^image\/(jpeg|png|webp|heic)$/, { message: 'contentType must be an image MIME type' })
  contentType!: string;

  @IsOptional()
  @IsString()
  fileName?: string;
}

class ReorderPhotosDto implements ReorderPhotosRequest {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  photoIds!: string[];
}

class SetCoverDto implements SetCoverRequest {
  @IsOptional() @IsUUID() photoId?: string;
  @IsOptional() @IsBoolean() clear?: boolean;
}

class DeleteAccountDto implements DeleteAccountRequest {
  @IsIn(['DELETE'], { message: "confirm must be the literal string 'DELETE'" })
  confirm!: 'DELETE';

  @IsOptional()
  @IsString()
  password?: string;
  @IsOptional() @IsUUID('4') challengeId?: string;
  @IsOptional() @Matches(/^\d{8}$/) deletionCode?: string;
}

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly s3: S3Service,
    private readonly deletionChallenge: DeletionChallengeService,
  ) {}

  @Get('me')
  @SkipAdultEligibility()
  async getMe(@CurrentUser('id') userId: string): Promise<UserProfile> {
    return this.users.getProfile(userId);
  }

  @Get('me/profile')
  @SkipAdultEligibility()
  async getProfile(@CurrentUser('id') userId: string): Promise<UserProfile> {
    return this.users.getProfile(userId);
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @AllowPrivacyReductionWithoutTerms()
  @Patch('me/profile')
  async updateProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserProfile> {
    return this.users.updateProfile(userId, dto);
  }

  @Post('me/deletion-challenge')
  @SkipAdultEligibility()
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  async issueDeletionChallenge(@CurrentUser('id') userId: string): Promise<IssueDeletionChallengeResponse> {
    return this.deletionChallenge.issue(userId);
  }

  @Delete('me')
  @SkipAdultEligibility()
  @HttpCode(204)
  async deleteAccount(
    @CurrentUser('id') userId: string,
    @Body() dto: DeleteAccountDto,
    @CurrentUser('authenticatedAt') authenticatedAt?: number,
  ): Promise<void> {
    await this.users.deleteAccount(userId, dto.confirm, dto.password, authenticatedAt, dto.challengeId, dto.deletionCode);
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @Post('me/avatar/presigned-url')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async avatarPresignedUrl(
    @CurrentUser('id') userId: string,
    @Body() dto: PresignedUrlDto,
  ) {
    return this.s3.avatarPresignedUrl(userId, dto.contentType);
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @Post('me/photos/base64')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async uploadPhotoBase64(
    @CurrentUser('id') userId: string,
    @Body() dto: UploadPhotoBase64Dto,
  ): Promise<UserPhoto[]> {
    let buf: Buffer;
    try {
      buf = Buffer.from(dto.data, 'base64');
    } catch {
      throw new BadRequestException('Image data is empty or not valid base64');
    }
    if (buf.length === 0) {
      throw new BadRequestException('Image data is empty or not valid base64');
    }
    if (buf.length > 10 * 1024 * 1024) {
      throw new BadRequestException('Image exceeds the 10 MB limit');
    }
    const publicUrl = await this.s3.uploadPhotoBuffer(userId, buf, dto.contentType);
    return this.users.addPhoto(userId, publicUrl);
  }

  @Get('me/photos')
  async listPhotos(@CurrentUser('id') userId: string): Promise<UserPhoto[]> {
    return this.users.listPhotos(userId);
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @Post('me/photos/presigned-url')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async photoPresignedUrl(
    @CurrentUser('id') userId: string,
    @Body() dto: PresignedUrlDto,
  ) {
    return this.s3.photoPresignedUrl(userId, dto.contentType);
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @Post('me/photos')
  async addPhoto(
    @CurrentUser('id') userId: string,
    @Body() dto: AddPhotoDto,
  ): Promise<UserPhoto[]> {
    return this.users.addPhoto(userId, dto.url);
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @Patch('me/cover')
  async setCover(
    @CurrentUser('id') userId: string,
    @Body() dto: SetCoverDto,
  ): Promise<UserProfile> {
    return this.users.setCover(userId, {
      photoId: dto.photoId,
      clear: dto.clear,
    });
  }

  @UseGuards(UgcTermsAcceptanceGuard)
  @Patch('me/photos/order')
  async reorderPhotos(
    @CurrentUser('id') userId: string,
    @Body() dto: ReorderPhotosDto,
  ): Promise<UserPhoto[]> {
    return this.users.reorderPhotos(userId, dto.photoIds);
  }

  @Delete('me/photos/:photoId')
  async deletePhoto(
    @CurrentUser('id') userId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ): Promise<UserPhoto[]> {
    return this.users.deletePhoto(userId, photoId);
  }

  @Get(':id')
  async getPublic(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') viewerId: string,
  ) {
    return this.users.getPublicProfile(id, viewerId);
  }
}
