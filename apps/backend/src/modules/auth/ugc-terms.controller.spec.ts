import { ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AcceptUgcTermsDto } from './dto';
import { UgcTermsController } from './ugc-terms.controller';
import type { UgcTermsAcceptanceService } from './ugc-terms-acceptance.service';

describe('UGC Terms bootstrap contract', () => {
  const valid = { accepted: true, termsVersion: '1.0', termsSha256: 'a'.repeat(64) };
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: false } });
  const transform = (body: unknown) => pipe.transform(body, { type: 'body', metatype: AcceptUgcTermsDto });
  it('accepts explicit boolean consent bound to version and hash', async () => {
    expect(await transform(valid)).toMatchObject(valid);
  });
  it.each([{ ...valid, accepted: false }, { ...valid, accepted: 'true' }, { ...valid, termsSha256: 'bad' }, { ...valid, termsVersion: ' ' }, { ...valid, userId: 'other' }])('rejects invalid consent payload %j', async body => {
    await expect(transform(body)).rejects.toMatchObject({ status: 400 });
  });
  it('preserves both existing client routes with the same guarded handlers', () => {
    expect(Reflect.getMetadata(PATH_METADATA, UgcTermsController)).toBe('auth');
    expect(Reflect.getMetadata(PATH_METADATA, UgcTermsController.prototype.status)).toEqual(['terms-acceptance', 'ugc-terms']);
    expect(Reflect.getMetadata(PATH_METADATA, UgcTermsController.prototype.accept)).toEqual(['terms-acceptance', 'ugc-terms/accept']);
    expect(Reflect.getMetadata(GUARDS_METADATA, UgcTermsController)).toContain(JwtAuthGuard);
  });
  it('uses the authenticated subject for status and acceptance', async () => {
    const status = jest.fn().mockResolvedValue({ accepted: false });
    const accept = jest.fn().mockResolvedValue({ accepted: true });
    const controller = new UgcTermsController({ status, accept } as unknown as UgcTermsAcceptanceService);
    await controller.status('subject');
    await controller.accept('subject', valid);
    expect(status).toHaveBeenCalledWith('subject');
    expect(accept).toHaveBeenCalledWith('subject', valid);
  });
});
