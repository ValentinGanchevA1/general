import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BillingDatabase } from '../../config/billing-database';

import type { PaidTier, SubscriptionTier } from '@g88/shared';

type StripeNS = typeof import('stripe');
type StripeClient = import('stripe').Stripe;

let stripe: StripeClient | null = null;

async function getStripe(): Promise<StripeClient | null> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!stripe) {
    const Stripe = ((await import('stripe')) as unknown as { default: StripeNS['Stripe'] }).default;
    stripe = new Stripe(key);
  }
  return stripe;
}

// Tier в†’ env var holding its Stripe price id. Reverse-mapped on webhook.
const PRICE_ENV: Record<PaidTier, string> = {
  basic: 'STRIPE_PRICE_BASIC',
  premium: 'STRIPE_PRICE_PREMIUM',
};

@Injectable()
export class SubscriptionsService {
  constructor(private readonly billing: BillingDatabase) {}

  /** Create (or reuse) a hosted Checkout session for a paid tier. */
  async createCheckout(userId: string, tier: PaidTier): Promise<string> {
    const client = await this.requireStripe();
    const price = process.env[PRICE_ENV[tier]];
    if (!price) {
      throw new InternalServerErrorException({
        code: 'subscription.misconfigured',
        message: `No Stripe price configured for ${tier}`,
      });
    }
    const customer = await this.ensureCustomer(userId, client);

    const session = await client.checkout.sessions.create({
      mode: 'subscription',
      customer,
      line_items: [{ price, quantity: 1 }],
      success_url: process.env.STRIPE_SUCCESS_URL ?? 'https://g88.app/billing/success',
      cancel_url: process.env.STRIPE_CANCEL_URL ?? 'https://g88.app/billing/cancel',
      metadata: { userId, tier },
    });
    if (!session.url) {
      throw new InternalServerErrorException({
        code: 'subscription.checkout_failed',
        message: 'Stripe did not return a checkout URL',
      });
    }
    return session.url;
  }

  /** Billing-portal session so the user can manage or cancel. */
  async createPortal(userId: string): Promise<string> {
    const client = await this.requireStripe();
    const customerId = await this.getCustomerId(userId);
    if (!customerId) {
      throw new BadRequestException({
        code: 'subscription.no_customer',
        message: 'No active subscription to manage',
      });
    }
    const session = await client.billingPortal.sessions.create({
      customer: customerId,
      return_url: process.env.STRIPE_PORTAL_RETURN_URL ?? 'https://g88.app/billing',
    });
    return session.url;
  }

  /** Verify the Stripe signature and reconcile tier from the event. */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<void> {
    const client = await getStripe();
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!client || !secret) {
      throw new ServiceUnavailableException({
        code: 'subscription.unavailable',
        message: 'Stripe webhooks are not configured',
      });
    }

    let event: import('stripe').Stripe.Event;
    try {
      event = client.webhooks.constructEvent(rawBody, signature, secret);
    } catch {
      throw new BadRequestException({ code: 'subscription.bad_signature', message: 'Invalid signature' });
    }

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object;
        if (session.mode === 'subscription' && session.customer &&
            (session.payment_status === 'paid' || session.payment_status === 'no_payment_required')) {
          await this.reconcileSubscription(client, session.customer);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await this.reconcileSubscription(client, event.data.object.customer);
        break;
      default:
        break;
    }
  }

  private async reconcileSubscription(
    client: StripeClient,
    customer: string | import('stripe').Stripe.Customer | import('stripe').Stripe.DeletedCustomer,
  ): Promise<void> {
    const customerId = typeof customer === 'string' ? customer : customer.id;
    const db = await this.billing.get();
    // Reserve a generation before network I/O. A slower response cannot
    // overwrite a result from a later reconciliation of the same account.
    const [claim] = await db.query<Array<{ id: string; generation: string }>>(
      `WITH claimed AS (
         UPDATE users SET stripe_reconcile_generation = stripe_reconcile_generation + 1
          WHERE stripe_customer_id = $1 AND deleted_at IS NULL
          RETURNING id, stripe_reconcile_generation AS generation
       ) SELECT id, generation FROM claimed`,
      [customerId],
    );
    if (!claim) return;

    let tier: SubscriptionTier = 'free';
    let subscriptionId: string | null = null;
    // Signed event payloads identify the customer. Entitlements come from the
    // current subscriptions, so delivery order and event timestamps are irrelevant.
    try {
      for await (const sub of client.subscriptions.list({ customer: customerId, limit: 100 })) {
        const listedCustomer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
        if (listedCustomer !== customerId) throw new Error('Stripe subscription customer mismatch');
        if (sub.status !== 'active' && sub.status !== 'trialing') continue;
        const candidate = this.tierForPrice(sub.items.data[0]?.price.id);
        if (candidate === 'free') continue;
        if (tier === 'free' || (candidate === 'premium' && tier === 'basic') ||
            (candidate === tier && subscriptionId !== null && sub.id < subscriptionId)) {
          tier = candidate;
          subscriptionId = sub.id;
        }
      }
    } catch {
      throw new ServiceUnavailableException({
        code: 'subscription.reconciliation_unavailable',
        message: 'Subscription reconciliation is temporarily unavailable',
      });
    }
    await db.query(
      `UPDATE users
          SET subscription_tier = $4, stripe_subscription_id = $5, updated_at = NOW()
        WHERE id = $1 AND stripe_customer_id = $2 AND stripe_reconcile_generation = $3
          AND deleted_at IS NULL
          AND (subscription_tier IS DISTINCT FROM $4 OR stripe_subscription_id IS DISTINCT FROM $5)`,
      [claim.id, customerId, claim.generation, tier, subscriptionId],
    );
  }

  private tierForPrice(priceId: string | undefined): SubscriptionTier {
    if (!priceId) return 'free';
    for (const tier of Object.keys(PRICE_ENV) as PaidTier[]) {
      if (process.env[PRICE_ENV[tier]] === priceId) return tier;
    }
    return 'free';
  }

  private async getCustomerId(userId: string): Promise<string | null> {
    const rows = await (await this.billing.get()).query<Array<{ stripe_customer_id: string | null }>>(
      `SELECT stripe_customer_id FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    return rows[0]?.stripe_customer_id ?? null;
  }

  private async ensureCustomer(userId: string, client: StripeClient): Promise<string> {
    const existing = await this.getCustomerId(userId);
    if (existing) return existing;

    const rows = await (await this.billing.get()).query<Array<{ email: string; display_name: string }>>(
      `SELECT email, display_name FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    if (!rows[0]) {
      throw new BadRequestException({ code: 'users.not_found', message: 'User not found' });
    }

    const customer = await client.customers.create({
      email: rows[0].email,
      name: rows[0].display_name,
      metadata: { userId },
    }, { idempotencyKey: `nexus-billing-customer-v1:${userId}` });
    const [linked] = await (await this.billing.get()).query<Array<{ id: string }>>(
      `WITH linked AS (
         UPDATE users SET stripe_customer_id = $2
         WHERE id = $1 AND deleted_at IS NULL AND stripe_customer_id IS NULL
         RETURNING id
       ) SELECT id FROM linked`,
      [userId, customer.id],
    );
    if (linked) return customer.id;
    const winner = await this.getCustomerId(userId);
    if (winner) return winner;
    throw new BadRequestException({ code: 'users.not_found', message: 'User not found' });
  }

  private async requireStripe(): Promise<StripeClient> {
    const client = await getStripe();
    if (!client) {
      throw new ServiceUnavailableException({
        code: 'subscription.unavailable',
        message: 'Subscriptions are not available right now',
      });
    }
    return client;
  }
}
