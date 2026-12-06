import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AlertsController } from '../alerts/alerts.controller';
import { GroupConversationsController } from '../chat/group-conversations.controller';
import { EventsController } from '../events/events.controller';
import { EventReviewsController } from '../events/event-reviews.controller';
import { FeedController } from '../feed/feed.controller';
import { GiftsController } from '../gifts/gifts.controller';
import { ListingsController } from '../listings/listings.controller';
import { MarketplaceController } from '../listings/marketplace.controller';
import { StoriesController } from '../stories/stories.controller';
import { ContentReportsController } from '../content-reports/content-reports.controller';
import { AuthController } from './auth.controller';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import type { DataSource } from 'typeorm';

import { UsersController } from '../users/users.controller';
import { UgcTermsAcceptanceGuard } from './ugc-terms-acceptance.guard';

describe('UGC Terms and profile privacy', () => {
  const env = process.env;
  const query = jest.fn();
  const guard = new UgcTermsAcceptanceGuard({ query } as unknown as DataSource, new Reflector());

  beforeEach(() => {
    query.mockReset().mockResolvedValue([]);
    process.env = {
      ...env,
      NEXUS_REQUIRE_UGC_TERMS: 'true',
      NEXUS_TERMS_VERSION: '1.0',
      NEXUS_TERMS_SHA256: 'a'.repeat(64),
    };
  });

  afterEach(() => { process.env = env; });

  function check(body: unknown, handler: 'updateProfile' | 'setCover' = 'updateProfile', authenticated = true) {
    const user = authenticated ? { id: 'test-user' } : undefined;
    return guard.canActivate(new ExecutionContextHost([{ body, user }], UsersController, UsersController.prototype[handler]));
  }

  it('lets an authenticated user reduce visibility before accepting updated Terms', async () => {
    await expect(check({ visibility: 'private', showAge: false })).resolves.toBe(true);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    { visibility: 'private', bio: 'A new bio' },
    { showAge: true },
    { visibility: 'public' },
    { showAge: null },
    {},
  ])('requires acceptance for other profile updates %p', async body => {
    await expect(check(body)).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('limits the exception to the authenticated profile update handler', async () => {
    await expect(check({ visibility: 'private' }, 'updateProfile', false))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
    await expect(check({ visibility: 'private' }, 'setCover'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });
});


describe('UGC Terms guard on HTTP writers', () => {
  it('covers content creation, edits, uploads and redistribution', () => {
    const writers = [
      AlertsController.prototype.create,
      GroupConversationsController.prototype.create,
      EventsController.prototype.create,
      EventsController.prototype.shareJoinToPulse,
      EventsController.prototype.createPoll,
      EventsController.prototype.askQuestion,
      EventReviewsController.prototype.create,
      EventReviewsController.prototype.edit,
      FeedController.prototype.createCheckIn,
      FeedController.prototype.createPlaceCheckIn,
      GiftsController.prototype.send,
      ListingsController.prototype.create,
      ListingsController.prototype.uploadPhoto,
      ListingsController.prototype.bump,
      ListingsController.prototype.makeOffer,
      ListingsController.prototype.counterOffer,
      MarketplaceController.prototype.create,
      StoriesController.prototype.create,
      StoriesController.prototype.presign,
      StoriesController.prototype.uploadMediaBase64,
      StoriesController.prototype.uploadMediaFile,
      UsersController.prototype.updateProfile,
      UsersController.prototype.avatarPresignedUrl,
      UsersController.prototype.uploadPhotoBase64,
      UsersController.prototype.photoPresignedUrl,
      UsersController.prototype.addPhoto,
      UsersController.prototype.setCover,
      UsersController.prototype.reorderPhotos,
    ];

    for (const writer of writers) {
      expect(Reflect.getMetadata(GUARDS_METADATA, writer)).toContain(UgcTermsAcceptanceGuard);
    }
  });

  it('keeps reporting, deletion, withdrawal and logout available', () => {
    const handlers = [
      AuthController.prototype.logout,
      UsersController.prototype.issueDeletionChallenge,
      UsersController.prototype.deleteAccount,
      UsersController.prototype.deletePhoto,
      ContentReportsController.prototype.submit,
      EventReviewsController.prototype.report,
      StoriesController.prototype.remove,
      GroupConversationsController.prototype.removeMember,
      ListingsController.prototype.updateStatus,
      ListingsController.prototype.withdrawOffer,
    ];

    for (const handler of handlers) {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []).not.toContain(UgcTermsAcceptanceGuard);
    }
  });
});
