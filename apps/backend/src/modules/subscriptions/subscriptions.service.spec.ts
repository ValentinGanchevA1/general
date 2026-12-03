// apps/backend/src/modules/subscriptions/subscriptions.service.spec.ts
import { Test } from '@nestjs/testing';
import { BillingDatabase } from '../../config/billing-database';
import {
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';

// Single mock Stripe client shared across the module-level singleton in the service.
const mockStripe = {
  checkout: { sessions: { create: jest.fn() } },
  billingPortal: { sessions: { create: jest.fn() } },
  webhooks: { constructEvent: jest.fn() },
  subscriptions: { list: jest.fn() },
  customers: { create: jest.fn() },
};
jest.mock('stripe', () => ({
  __esModule: true,
  default: jest.fn(() => mockStripe),
}));

import { SubscriptionsService } from './subscriptions.service';

// Minimal Stripe.Subscription shape the service actually reads.
interface FakeSub {
  id: string;
  status: string;
  customer: string;
  items: { data: Array<{ price: { id: string | undefined } }> };
}
function makeSub(over: {
  status: string;
  priceId?: string;
  customer?: string;
  id?: string;
}): FakeSub {
  return {
    id: over.id ?? 'sub_123',
    status: over.status,
    customer: over.customer ?? 'cus_1',
    items: { data: [{ price: { id: over.priceId } }] },
  };
}

const ORIGINAL_ENV = process.env;

describe('SubscriptionsService', () => {
  let service: SubscriptionsService;
  let query: jest.Mock;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockStripe.subscriptions.list.mockReset();
    process.env = {
      ...ORIGINAL_ENV,
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_PRICE_BASIC: 'price_basic',
      STRIPE_PRICE_PREMIUM: 'price_premium',
    };

    query = jest.fn().mockResolvedValue([]);
    const mod = await Test.createTestingModule({
      providers: [
        SubscriptionsService,
        { provide: BillingDatabase, useValue: { get: async () => ({ query }) } },
      ],
    }).compile();
    service = mod.get(SubscriptionsService);
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  describe('handleWebhook вЂ” signature gate (tier is set only by a verified event)', () => {
    it('rejects a forged/invalid signature and writes nothing', async () => {
      mockStripe.webhooks.constructEvent.mockImplementation(() => {
        throw new Error('no signatures found matching the expected signature');
      });

      await expect(service.handleWebhook(Buffer.from('{}'), 'bad-sig')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(query).not.toHaveBeenCalled();
    });

    it('is unavailable when the webhook secret is not configured', async () => {
      delete process.env.STRIPE_WEBHOOK_SECRET;
      await expect(service.handleWebhook(Buffer.from('{}'), 'sig')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(mockStripe.webhooks.constructEvent).not.toHaveBeenCalled();
    });

    it('is unavailable when Stripe is not configured (no secret key)', async () => {
      delete process.env.STRIPE_SECRET_KEY;
      await expect(service.handleWebhook(Buffer.from('{}'), 'sig')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });

  describe('handleWebhook вЂ” tier reconciliation', () => {
    it.each([
      ['active', 'price_premium', 'premium', 'sub_123'],
      ['trialing', 'price_basic', 'basic', 'sub_123'],
      ['canceled', 'price_premium', 'free', null],
      ['active', 'price_unknown', 'free', null],
    ])('reconciles from current status %s and price %s', async (status, priceId, tier, id) => {
      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'customer.subscription.updated',
        data: { object: makeSub({ status: 'active', priceId: 'stale-price' }) },
      });
      query.mockResolvedValueOnce([{ id: 'user-id', generation: '7' }]);
      mockStripe.subscriptions.list.mockReturnValue([makeSub({ status, priceId })]);

      await service.handleWebhook(Buffer.from('{}'), 'sig');

      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[0]![0]).toContain('stripe_reconcile_generation + 1');
      expect(query.mock.calls[0]![1]).toEqual(['cus_1']);
      expect(mockStripe.subscriptions.list).toHaveBeenCalledWith({ customer: 'cus_1', limit: 100 });
      expect(query.mock.calls[1]![0]).toContain('stripe_reconcile_generation = $3');
      expect(query.mock.calls[1]![1]).toEqual(['user-id', 'cus_1', '7', tier, id]);
    });

    it('uses the highest current tier when subscriptions overlap', async () => {
      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'customer.subscription.deleted',
        data: { object: makeSub({ status: 'canceled', id: 'sub_old' }) },
      });
      query.mockResolvedValueOnce([{ id: 'user-id', generation: '7' }]);
      mockStripe.subscriptions.list.mockReturnValue([
        makeSub({ status: 'active', priceId: 'price_basic', id: 'sub_basic' }),
        makeSub({ status: 'trialing', priceId: 'price_premium', id: 'sub_premium' }),
      ]);
      await service.handleWebhook(Buffer.from('{}'), 'sig');
      expect(query.mock.calls[1]![1]).toEqual(['user-id', 'cus_1', '7', 'premium', 'sub_premium']);
    });

    it('waits for payment before processing a subscription checkout', async () => {
      const session = { mode: 'subscription', customer: 'cus_9', payment_status: 'unpaid' };
      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed', data: { object: session },
      });
      await service.handleWebhook(Buffer.from('{}'), 'sig');
      expect(query).not.toHaveBeenCalled();

      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'checkout.session.async_payment_succeeded',
        data: { object: { ...session, payment_status: 'paid' } },
      });
      query.mockResolvedValueOnce([{ id: 'user-id', generation: '1' }]);
      mockStripe.subscriptions.list.mockReturnValue([
        makeSub({ status: 'active', priceId: 'price_basic', customer: 'cus_9' }),
      ]);
      await service.handleWebhook(Buffer.from('{}'), 'sig');
      expect(query.mock.calls[1]![1]).toEqual(['user-id', 'cus_9', '1', 'basic', 'sub_123']);
    });

    it('keeps the existing entitlement when Stripe reads fail or the customer is unlinked', async () => {
      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'customer.subscription.updated',
        data: { object: makeSub({ status: 'active' }) },
      });
      await service.handleWebhook(Buffer.from('{}'), 'sig');
      expect(mockStripe.subscriptions.list).not.toHaveBeenCalled();

      query.mockResolvedValueOnce([{ id: 'user-id', generation: '2' }]);
      mockStripe.subscriptions.list.mockImplementation(() => { throw new Error('Stripe unavailable'); });
      await expect(service.handleWebhook(Buffer.from('{}'), 'sig')).rejects.toMatchObject({ status: 503 });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('rejects a provider result for a different customer before applying a tier', async () => {
      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'customer.subscription.updated',
        data: { object: makeSub({ status: 'active' }) },
      });
      query.mockResolvedValueOnce([{ id: 'user-id', generation: '1' }]);
      mockStripe.subscriptions.list.mockReturnValue([
        makeSub({ status: 'active', priceId: 'price_premium', customer: 'cus_other' }),
      ]);
      await expect(service.handleWebhook(Buffer.from('{}'), 'sig')).rejects.toMatchObject({ status: 503 });
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('ignores unhandled event types without touching the database', async () => {
      mockStripe.webhooks.constructEvent.mockReturnValue({
        type: 'invoice.paid',
        data: { object: {} },
      });

      await service.handleWebhook(Buffer.from('{}'), 'sig');
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe('createCheckout', () => {
    it('creates a customer when none exists and returns the session url with tier metadata', async () => {
      query
        .mockResolvedValueOnce([{ stripe_customer_id: null }]) // getCustomerId
        .mockResolvedValueOnce([{ email: 'a@b.co', display_name: 'Ann' }]) // ensureCustomer lookup
        .mockResolvedValueOnce([{ id: 'u1' }]); // persist stripe_customer_id
      mockStripe.customers.create.mockResolvedValue({ id: 'cus_new' });
      mockStripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });

      const url = await service.createCheckout('u1', 'premium');

      expect(url).toBe('https://checkout.test/s');
      expect(mockStripe.customers.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'a@b.co', metadata: { userId: 'u1' } }),
        { idempotencyKey: 'nexus-billing-customer-v1:u1' },
      );
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'subscription',
          customer: 'cus_new',
          metadata: { userId: 'u1', tier: 'premium' },
          line_items: [{ price: 'price_premium', quantity: 1 }],
        }),
      );
    });

    it('uses the committed customer when another checkout wins the link', async () => {
      query.mockResolvedValueOnce([{ stripe_customer_id: null }])
        .mockResolvedValueOnce([{ email: 'a@b.co', display_name: 'Ann' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ stripe_customer_id: 'cus_winner' }]);
      mockStripe.customers.create.mockResolvedValue({ id: 'cus_candidate' });
      mockStripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });

      await expect(service.createCheckout('u1', 'premium')).resolves.toBe('https://checkout.test/s');
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({ customer: 'cus_winner' }),
      );
    });

    it('does not create a checkout when deletion wins the link', async () => {
      query.mockResolvedValueOnce([{ stripe_customer_id: null }])
        .mockResolvedValueOnce([{ email: 'a@b.co', display_name: 'Ann' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockStripe.customers.create.mockResolvedValue({ id: 'cus_candidate' });

      await expect(service.createCheckout('u1', 'premium')).rejects.toMatchObject({ status: 400 });
      expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it('throws misconfigured when the tier has no Stripe price configured', async () => {
      delete process.env.STRIPE_PRICE_PREMIUM;
      await expect(service.createCheckout('u1', 'premium')).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });

    it('is unavailable when Stripe is not configured', async () => {
      delete process.env.STRIPE_SECRET_KEY;
      await expect(service.createCheckout('u1', 'basic')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });

  describe('createPortal', () => {
    it('returns the billing-portal url for a customer', async () => {
      query.mockResolvedValueOnce([{ stripe_customer_id: 'cus_1' }]);
      mockStripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://portal.test' });

      await expect(service.createPortal('u1')).resolves.toBe('https://portal.test');
      expect(mockStripe.billingPortal.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({ customer: 'cus_1' }),
      );
    });

    it('rejects when the user has no Stripe customer', async () => {
      query.mockResolvedValueOnce([{ stripe_customer_id: null }]);
      await expect(service.createPortal('u1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
