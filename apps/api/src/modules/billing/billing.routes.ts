import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  billingContactSchema,
  PLAN_PERIODS,
  PLAN_TIERS,
  requestUpgradeSchema,
  scheduleDowngradeSchema,
  subscribeSchema,
} from '@semp/shared';
import { notify } from '@semp/notifications/server/notify.js';
import type { NotificationTypeKey } from '@semp/notifications/core/registry.js';
import {
  CAPABILITIES,
  capabilitiesOn,
  GST_RATE_BP,
  LIMITS,
  PERSONAL_PLANS_ON,
  planFor,
  planLadder,
  priceOf,
  withGst,
  type BillingPeriod,
  type CapabilityKey,
  type Tier,
} from '@semp/entitlements';
import type { Prisma } from '../../infra/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { requireSuperAdmin } from '../../http/middleware/auth.js';
import { can } from '../../http/middleware/can.js';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import { gatewayEnabled, verifyCheckoutSignature, verifyWebhookSignature } from './razorpay.js';
import {
  paymentsFor,
  priceCheckout,
  reconcileOne,
  reconcileOpenOrders,
  serialisePayment,
  settleOrder,
  startCheckout,
  type SettleOutcome,
} from './payments.service.js';
import { serialiseInvoice } from './invoice.js';
import { orgUsage } from './usage.js';
import { couponProblem, discountFor, normaliseCode, type CouponRow } from './coupons.js';
import {
  applyDuePlanChanges,
  cancelScheduledDowngrade,
  liveSubscription,
  renewalInfo,
  resolvedTier,
  scheduleDowngrade,
  subscribe,
  type Holder,
} from './subscription.service.js';

// Buying a plan, and everything that reads back what was bought.
//
// Two ladders, two sets of routes, one service underneath. `/billing/org/:orgId`
// is the institution's subscription and is gated on `billing.manage`;
// `/billing/me` is a person's own and is gated on being them, which needs no
// permission at all. The pairing is deliberate rather than one generic route
// with a holder in the body - the two have genuinely different authorisation,
// and a single route would have had to decide which rule applied from a field
// the caller controls.
//
// Paying. With Razorpay configured (see razorpay.ts), a paid purchase is
// `checkout` (creates the order) then `checkout/verify` or the webhook (settles
// it - see payments.service.ts). `subscribe` then only takes purchases that cost
// nothing. Without Razorpay configured, `subscribe` grants at once and the
// invoice is marked provider 'none', as before.

// The wire vocabulary in @semp/shared is a restatement of the entitlement one.
// These two assignments are the check that it stays a restatement: if either
// list drifts, this file stops compiling, which is the earliest and cheapest
// place for that to be noticed.
const _tiersAgree: readonly Tier[] = PLAN_TIERS;
const _periodsAgree: readonly BillingPeriod[] = PLAN_PERIODS;
void _tiersAgree;
void _periodsAgree;

export function makeBillingRouter(prisma: Prisma): Router {
  const router = Router();

  // ---- who may act -------------------------------------------------------

  /**
   * Buying is a separate question from administering.
   *
   * A Sports Admin runs the sport and cannot commit the institution to a spend;
   * a Billing Admin can do nothing else. That split is already in the permission
   * catalogue as `billing.manage`, so this reads it rather than inventing a
   * second rule - and falls back to owner/admin membership so an institution
   * that has never configured a role still has somebody who can pay.
   */
  const requireBilling: RequestHandler = asyncHandler(async (req, _res, next) => {
    const organizationId = req.params.orgId;
    const allowed = await can(prisma, 'billing.manage', {
      user: { id: req.user!.id, isSuperAdmin: req.user!.isSuperAdmin },
      scope: { organizationId },
      fallback: async () => !!(await prisma.organization_members.findFirst({
        where: {
          user_id: req.user!.id, organization_id: organizationId,
          status: 'active', role: { in: ['owner', 'admin'] },
        },
        select: { id: true },
      })),
    });
    if (!allowed) {
      throw new ForbiddenError('Only an owner or billing admin can change this institution’s plan.');
    }
    next();
  });

  /** Reading the plan needs only membership - everybody should know what they are on. */
  const requireMember: RequestHandler = asyncHandler(async (req, _res, next) => {
    if (req.user!.isSuperAdmin) return next();
    const member = await prisma.organization_members.findFirst({
      where: { user_id: req.user!.id, organization_id: req.params.orgId, status: 'active' },
      select: { id: true },
    });
    if (!member) throw new ForbiddenError('You are not a member of this institution.');
    next();
  });

  // ---- the catalogue -----------------------------------------------------

  /**
   * Both ladders, priced, with what each plan includes.
   *
   * Served rather than bundled into the client so a price change is a deploy of
   * one thing rather than two, and so the figure the checkout totals is the same
   * figure the invoice is written from - the client never computes a price.
   */
  router.get('/plans', asyncHandler(async (_req, res) => {
    res.json(await planCatalogPayload(prisma));
  }));

  /** What a purchase would cost, tax included. The checkout screen's only sum. */
  router.get('/quote', asyncHandler(async (req, res) => {
    const ladder = req.query.ladder === 'personal' ? 'personal' : 'org';
    if (ladder === 'personal' && !PERSONAL_PLANS_ON) throw new NotFoundError('Plan');
    const tier = String(req.query.plan ?? '') as Tier;
    const period = (req.query.period === 'annual' ? 'annual' : 'monthly') as BillingPeriod;
    if (!(PLAN_TIERS as readonly string[]).includes(tier)) throw new NotFoundError('Plan');

    const plan = planFor(ladder, tier);
    const amount = priceOf(plan, period);
    if (amount === null) {
      // Enterprise. Answered rather than refused, so the client can render the
      // "talk to us" state from the same call it would have priced.
      res.json({ ladder, plan: tier, period, selfServe: false, quote: null });
      return;
    }
    // A coupon is CHECKED here (never redeemed - that happens inside the purchase),
    // so the checkout shows the discounted total or the reason the code is refused.
    const code = typeof req.query.coupon === 'string' && req.query.coupon.trim() ? normaliseCode(req.query.coupon) : null;
    let coupon: { code: string; discount: number; error: string | null } | null = null;
    if (code) {
      const row = (await prisma.coupons.findUnique({ where: { code } })) as CouponRow | null;
      const error = couponProblem(row, { ladder, plan: tier, period });
      coupon = { code, discount: error || !row ? 0 : discountFor(row, amount), error };
    }
    const discount = coupon?.discount ?? 0;
    res.json({
      gateway: gatewayEnabled() ? 'razorpay' : 'none',
      ladder, plan: tier, period, selfServe: plan.selfServe,
      listPrice: amount, coupon,
      quote: withGst(amount - discount),
    });
  }));

  // ---- the organisation ladder ------------------------------------------

  router.get('/org/:orgId', requireMember, asyncHandler(async (req, res) => {
    const organizationId = req.params.orgId;
    const holder: Holder = { ladder: 'org', organizationId };

    // A scheduled change that came due while nobody was looking lands here, on
    // the read - see the note on applyDuePlanChanges for why there is no timer.
    await applyDuePlanChanges(prisma, { organizationId });
    // A payment nobody confirmed (closed tab, missed webhook) lands here too.
    await announceSettled(prisma, await reconcileOpenOrders(prisma, { organizationId }).catch(() => []));

    const org = await prisma.organizations.findUnique({
      where: { id: organizationId },
      select: {
        id: true, name: true, plan: true,
        billing_name: true, billing_email: true, billing_phone: true,
        billing_address: true, billing_gstin: true, billing_state_code: true,
      },
    });
    if (!org) throw new NotFoundError('Organisation');

    // The subscription first, because the history hangs off its id. Everything
    // that does not depend on it then goes out together.
    const subscription = await liveSubscription(prisma, holder);

    const [usage, invoices, history, mayBuy, payments] = await Promise.all([
      orgUsage(prisma, organizationId, org.plan as Tier),
      prisma.invoices.findMany({
        where: { organization_id: organizationId },
        orderBy: { issued_at: 'desc' },
        take: 24,
      }),
      subscription
        ? prisma.subscription_events.findMany({
            where: { subscription_id: subscription.id },
            orderBy: { created_at: 'desc' },
            take: 12,
          })
        : Promise.resolve([]),
      can(prisma, 'billing.manage', {
        user: { id: req.user!.id, isSuperAdmin: req.user!.isSuperAdmin },
        scope: { organizationId },
        fallback: async () => !!(await prisma.organization_members.findFirst({
          where: {
            user_id: req.user!.id, organization_id: organizationId,
            status: 'active', role: { in: ['owner', 'admin'] },
          },
          select: { id: true },
        })),
      }),
      paymentsFor(prisma, holder),
    ]);

    res.json({
      ladder: 'org',
      tier: org.plan,
      subscription,
      renewal: renewalInfo(subscription),
      usage,
      // What the institution spends is for the people who may spend it - the
      // same rule the single-invoice read applies.
      invoices: mayBuy ? invoices.map(serialiseInvoice) : [],
      payments: mayBuy ? payments : [],
      history,
      contact: {
        billing_name: org.billing_name, billing_email: org.billing_email,
        billing_phone: org.billing_phone, billing_address: org.billing_address,
        billing_gstin: org.billing_gstin, billing_state_code: org.billing_state_code,
      },
      // The client renders Subscribe against this, and the server enforces it
      // again on the write. Both, because a hidden button is a courtesy and the
      // guard is the boundary.
      mayBuy,
      gateway: gatewayEnabled() ? 'razorpay' : 'none',
    });
  }));

  router.post('/org/:orgId/subscribe', requireBilling, validateBody(subscribeSchema), asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'org', organizationId: req.params.orgId };
    await refuseUnpaid(prisma, holder, req.body);
    const result = await subscribe(prisma, holder, req.body, req.user!.id);
    await announcePlanChange(prisma, holder, {
      type: 'plan_changed',
      from: result.from, to: result.to, actorId: req.user!.id,
    });
    res.status(201).json(result);
  }));

  router.post('/org/:orgId/checkout', requireBilling, validateBody(subscribeSchema), asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'org', organizationId: req.params.orgId };
    const out = await startCheckout(prisma, holder, req.body, req.user!.id);
    if (out.mode === 'granted') {
      await announcePlanChange(prisma, holder, {
        type: 'plan_changed', from: out.result.from, to: out.result.to, actorId: req.user!.id,
      });
    }
    res.status(201).json(out);
  }));

  router.post('/org/:orgId/schedule-downgrade', requireBilling, validateBody(scheduleDowngradeSchema), asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'org', organizationId: req.params.orgId };
    const before = await resolvedTier(prisma, holder);
    const row = await scheduleDowngrade(prisma, holder, req.body, req.user!.id);
    await announcePlanChange(prisma, holder, {
      type: 'plan_downgrade_scheduled',
      from: before, to: req.body.plan, actorId: req.user!.id,
      effectiveAt: row.pending_effective_at,
    });
    res.json(row);
  }));

  router.post('/org/:orgId/cancel-scheduled', requireBilling, asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'org', organizationId: req.params.orgId };
    res.json(await cancelScheduledDowngrade(prisma, holder, req.user!.id));
  }));

  router.patch('/org/:orgId/contact', requireBilling, validateBody(billingContactSchema), asyncHandler(async (req, res) => {
    const updated = await prisma.organizations.update({
      where: { id: req.params.orgId },
      data: req.body,
      select: {
        billing_name: true, billing_email: true, billing_phone: true,
        billing_address: true, billing_gstin: true, billing_state_code: true,
      },
    });
    res.json(updated);
  }));

  /**
   * Asking somebody who can buy to buy.
   *
   * The wall a Sports Admin hits is otherwise a dead end: they can see the
   * capability, they cannot purchase it, and there is nothing in the product
   * connecting them to the person who can. Any active member may send one, and
   * it carries the capability they were blocked on.
   */
  router.post('/org/:orgId/request-upgrade', requireMember, validateBody(requestUpgradeSchema), asyncHandler(async (req, res) => {
    const organizationId = req.params.orgId;
    const [org, me] = await Promise.all([
      prisma.organizations.findUnique({ where: { id: organizationId }, select: { name: true } }),
      prisma.users.findUnique({ where: { id: req.user!.id }, select: { name: true } }),
    ]);
    if (!org) throw new NotFoundError('Organisation');

    const key = req.body.capability as CapabilityKey | undefined;
    await notify(prisma as never, {
      type: 'plan_upgrade_requested',
      organizationId,
      senderId: req.user!.id,
      data: {
        who: me?.name ?? 'Somebody',
        organizationName: org.name,
        // The capability's LABEL, not its key: this is a message to a person.
        capability: key && CAPABILITIES[key] ? CAPABILITIES[key].label : null,
        note: req.body.note ?? null,
      },
    });
    res.status(201).json({ ok: true });
  }));

  // ---- the personal ladder ----------------------------------------------

  // Personal plans are not on sale (PERSONAL_PLANS_ON). Everything that would buy
  // or change one is refused; reading back /billing/me still works for history.
  const personalOff: RequestHandler = (_req, _res, next) => {
    if (!PERSONAL_PLANS_ON) return next(new BusinessRuleError('Personal plans are not available.'));
    next();
  };
  router.use(['/me/subscribe', '/me/checkout', '/me/schedule-downgrade'], personalOff);

  router.get('/me', asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'personal', userId: req.user!.id };
    await applyDuePlanChanges(prisma, { userId: req.user!.id });
    await reconcileOpenOrders(prisma, { userId: req.user!.id }).catch(() => []);

    const [tier, subscription, invoices, payments] = await Promise.all([
      resolvedTier(prisma, holder),
      liveSubscription(prisma, holder),
      prisma.invoices.findMany({
        where: { user_id: req.user!.id },
        orderBy: { issued_at: 'desc' },
        take: 24,
      }),
      paymentsFor(prisma, holder),
    ]);
    const history = subscription
      ? await prisma.subscription_events.findMany({
          where: { subscription_id: subscription.id },
          orderBy: { created_at: 'desc' },
          take: 12,
        })
      : [];

    res.json({
      ladder: 'personal',
      tier,
      subscription,
      renewal: renewalInfo(subscription),
      payments,
      history,
      // The personal plans set no ceilings, so there is nothing to meter. Sent
      // as an empty list rather than omitted, so the client renders one shape.
      usage: [],
      invoices: invoices.map(serialiseInvoice),
      mayBuy: PERSONAL_PLANS_ON,
      gateway: gatewayEnabled() ? 'razorpay' : 'none',
    });
  }));

  router.post('/me/subscribe', validateBody(subscribeSchema), asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'personal', userId: req.user!.id };
    await refuseUnpaid(prisma, holder, req.body);
    const result = await subscribe(prisma, holder, req.body, req.user!.id);
    res.status(201).json(result);
  }));

  router.post('/me/checkout', validateBody(subscribeSchema), asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'personal', userId: req.user!.id };
    res.status(201).json(await startCheckout(prisma, holder, req.body, req.user!.id));
  }));

  // ---- settling a checkout ----------------------------------------------

  /**
   * The browser's half: Razorpay Checkout hands back (order, payment, signature)
   * and the page posts them here. The signature is the proof - only Razorpay and
   * this server hold the secret - so any signed-in caller may present it; all it
   * can do is grant what that order paid for, to whoever it was bought for.
   */
  router.post('/checkout/verify', validateBody(verifySchema), asyncHandler(async (req, res) => {
    const { orderId, paymentId, signature } = req.body as z.infer<typeof verifySchema>;
    if (!verifyCheckoutSignature(orderId, paymentId, signature)) {
      throw new BusinessRuleError('We could not confirm that payment with Razorpay. If money left your account, it will be matched automatically within a few minutes.');
    }
    const outcome = await settleOrder(prisma, { orderId, paymentId, source: 'checkout' });
    await announceSettled(prisma, [outcome], req.user!.id);
    if (outcome.state === 'failed') {
      throw new BusinessRuleError(`Your payment was received (ref ${paymentId}) but activating the plan failed. Our team has the details and will sort it out - you will not be charged twice.`);
    }
    if (outcome.state === 'unknown_order') throw new NotFoundError('Order');
    res.json({ state: outcome.state, result: outcome.state === 'settled' ? outcome.result : null });
  }));

  router.post('/me/schedule-downgrade', validateBody(scheduleDowngradeSchema), asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'personal', userId: req.user!.id };
    res.json(await scheduleDowngrade(prisma, holder, req.body, req.user!.id));
  }));

  router.post('/me/cancel-scheduled', asyncHandler(async (req, res) => {
    const holder: Holder = { ladder: 'personal', userId: req.user!.id };
    res.json(await cancelScheduledDowngrade(prisma, holder, req.user!.id));
  }));

  // ---- one invoice -------------------------------------------------------

  /**
   * The buyer may read their own. For an institution's invoice that means
   * `billing.manage`, not membership: what the institution spends is not
   * everybody's business, and the reading rule has to match the buying one.
   */
  /**
   * May this caller read a billing record belonging to (user_id | organization_id)?
   * Not-found rather than forbidden on refusal, at every call site: whether a
   * given invoice or payment exists is itself information about somebody else's
   * account.
   */
  async function mayReadBillingRecord(
    user: { id: string; isSuperAdmin: boolean },
    rec: { user_id: string | null; organization_id: string | null },
  ): Promise<boolean> {
    if (user.isSuperAdmin) return true;
    if (rec.user_id) return rec.user_id === user.id;
    if (!rec.organization_id) return false;
    return can(prisma, 'billing.manage', {
      user,
      scope: { organizationId: rec.organization_id },
      fallback: async () => !!(await prisma.organization_members.findFirst({
        where: {
          user_id: user.id, organization_id: rec.organization_id!,
          status: 'active', role: { in: ['owner', 'admin'] },
        },
        select: { id: true },
      })),
    });
  }

  router.get('/invoices/:id', asyncHandler(async (req, res) => {
    const inv = await prisma.invoices.findUnique({ where: { id: req.params.id } });
    if (!inv) throw new NotFoundError('Invoice');
    if (!(await mayReadBillingRecord(req.user!, inv))) throw new NotFoundError('Invoice');
    res.json(serialiseInvoice(inv));
  }));

  // ---- one payment (the page shown after paying) -------------------------

  /**
   * The payment result page polls this. While the order is still 'created' it
   * asks Razorpay directly, so a payment whose browser callback was lost (tab
   * closed, network dropped after paying) is settled here within seconds rather
   * than waiting for the webhook or the reconcile sweep.
   */
  router.get('/payments/:orderId', asyncHandler(async (req, res) => {
    const find = () => prisma.payment_orders.findUnique({
      where: { provider_provider_order_id: { provider: 'razorpay', provider_order_id: req.params.orderId } },
    });
    let order = await find();
    if (!order || !(await mayReadBillingRecord(req.user!, order))) throw new NotFoundError('Payment');

    if (order.status === 'created' || order.status === 'expired') {
      const outcome = await reconcileOne(prisma, order.provider_order_id).catch(() => null);
      if (outcome) {
        await announceSettled(prisma, [outcome], req.user!.id);
        order = (await find())!;
      }
    }

    const [invoice, subscription] = await Promise.all([
      order.invoice_id
        ? prisma.invoices.findUnique({ where: { id: order.invoice_id }, select: { id: true, number: true } })
        : Promise.resolve(null),
      order.subscription_id
        ? prisma.subscriptions.findUnique({
            where: { id: order.subscription_id },
            select: { current_period_start: true, current_period_end: true, status: true },
          })
        : Promise.resolve(null),
    ]);

    res.json({
      ...serialisePayment(order, invoice?.number ?? null),
      planName: planFor(order.ladder as 'org' | 'personal', order.plan as Tier).name,
      subscription,
    });
  }));

  // ---- the safety net ----------------------------------------------------

  /**
   * Land every due change across the platform.
   *
   * The lazy sweep on the read paths covers anybody who opens the product. This
   * covers the account that does not - a lapsed institution whose scheduled
   * downgrade would otherwise sit unapplied because nobody signed in. Super-admin
   * only, and safe to call as often as you like: it claims each row conditionally
   * and reports only what it actually moved.
   */
  router.post('/sweep', requireSuperAdmin, asyncHandler(async (_req, res) => {
    const settled = await reconcileOpenOrders(prisma);
    await announceSettled(prisma, settled);
    const applied = await applyDuePlanChanges(prisma);
    for (const change of applied) {
      await announcePlanChange(
        prisma,
        change.ladder === 'org'
          ? { ladder: 'org', organizationId: change.organizationId! }
          : { ladder: 'personal', userId: change.userId! },
        { type: 'plan_downgrade_applied', from: change.from, to: change.to, actorId: null },
      );
    }
    res.json({ applied, payments: settled.map((o) => o.state) });
  }));

  return router;
}

const verifySchema = z.object({
  orderId: z.string().min(1).max(64),
  paymentId: z.string().min(1).max(64),
  signature: z.string().min(1).max(256),
});

/**
 * With the gateway on, `subscribe` must not hand out anything that costs money -
 * otherwise calling it directly skips the payment. Free plans and 100% coupons
 * still go through it.
 */
async function refuseUnpaid(prisma: Prisma, holder: Holder, input: { plan: Tier; period: BillingPeriod; coupon?: string | null }) {
  if (!gatewayEnabled()) return;
  const { total } = await priceCheckout(prisma, holder, input);
  if (total > 0) throw new BusinessRuleError('This plan needs payment. Use checkout to pay for it.');
}

/** Announce every purchase a settlement pass actually granted (org ladder only - see announcePlanChange). */
async function announceSettled(prisma: Prisma, outcomes: SettleOutcome[], actorId: string | null = null) {
  for (const o of outcomes) {
    if (o.state !== 'settled') continue;
    await announcePlanChange(prisma, o.holder, {
      type: 'plan_changed', from: o.result.from, to: o.result.to,
      actorId: actorId ?? (o.result.subscription as { created_by?: string | null }).created_by ?? null,
    });
  }
}

/**
 * Razorpay's half. Mounted BEFORE requireAuth (Razorpay sends no session) and
 * authenticated by the HMAC over the raw body instead - server.ts keeps the raw
 * bytes for /api/webhooks/* because a re-serialised body would not match.
 *
 * Register it in the Razorpay dashboard as SEMP's OWN webhook (events:
 * order.paid, payment.captured) with its own secret. The FMS webhook on the same
 * account is untouched; payments that are not SEMP orders are acknowledged and
 * ignored here.
 */
export function makeRazorpayWebhookRouter(prisma: Prisma): Router {
  const router = Router();
  router.post('/razorpay', asyncHandler(async (req, res) => {
    if (!gatewayEnabled() || !env.RAZORPAY_WEBHOOK_SECRET) {
      res.status(503).json({ error: 'Webhook not configured' });
      return;
    }
    const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
    const signature = req.get('x-razorpay-signature') ?? '';
    if (!raw || !signature || !verifyWebhookSignature(raw, signature)) {
      res.status(400).json({ error: 'Invalid signature' });
      return;
    }
    const event = req.body as { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number } } } };
    const payment = event.payload?.payment?.entity;
    if ((event.event === 'order.paid' || event.event === 'payment.captured') && payment?.id && payment.order_id) {
      const outcome = await settleOrder(prisma, {
        orderId: payment.order_id, paymentId: payment.id, amountPaid: payment.amount, source: 'webhook',
      });
      await announceSettled(prisma, [outcome]);
    }
    // 200 for everything signed, handled or not, so Razorpay does not retry.
    // A thrown error (database down) is a 500 and IS retried - which is right.
    res.json({ received: true });
  }));
  return router;
}

/**
 * Tell the people who need to know.
 *
 * Only the organisation ladder is announced. A person who changed their own
 * plan already knows - a notification telling them what they just did is noise,
 * and the product has enough of that. An institution is different: the plan is
 * shared, and somebody other than the buyer will notice the capability move.
 *
 * Failures are swallowed. A notification that cannot be delivered must not undo
 * a purchase that has already been granted and invoiced.
 */
async function announcePlanChange(
  prisma: Prisma,
  holder: Holder,
  input: { type: NotificationTypeKey; from: Tier; to: Tier; actorId: string | null; effectiveAt?: Date | null },
): Promise<void> {
  if (holder.ladder !== 'org') return;
  try {
    const org = await prisma.organizations.findUnique({
      where: { id: holder.organizationId },
      select: { name: true },
    });
    await notify(prisma as never, {
      type: input.type,
      organizationId: holder.organizationId,
      senderId: input.actorId,
      data: {
        organizationName: org?.name ?? 'your institution',
        // The plan NAMES, from the ladder that governs this holder - "Enterprise",
        // not "max". The billing surfaces are the one place naming a plan is right.
        from: planFor('org', input.from).name,
        to: planFor('org', input.to).name,
        effectiveAt: input.effectiveAt ? input.effectiveAt.toISOString() : null,
      },
    });
  } catch {
    // deliberately ignored - see above
  }
}

/**
 * The catalogue as the plan page and the landing page render it: offered plans
 * only, each with its derived capability list, plus the add-ons on sale.
 * Served from the live (console-edited) catalogue.
 */
export async function planCatalogPayload(prisma: Prisma) {
  const ladder = (l: 'org' | 'personal') => planLadder(l).map((plan) => ({
    tier: plan.tier,
    name: plan.name,
    tagline: plan.tagline,
    selfServe: plan.selfServe,
    featured: plan.featured,
    price: plan.price,
    eventPass: plan.eventPass,
    adds: plan.adds,
    limits: plan.limits,
    capabilities: capabilitiesOn(l, plan.tier).map((k) => ({
      key: k, label: CAPABILITIES[k].label, surface: CAPABILITIES[k].surface,
    })),
  }));
  const addons = await prisma.addons.findMany({
    where: { status: { in: ['available', 'coming_soon'] } },
    orderBy: [{ sort: 'asc' }, { name: 'asc' }],
  }).catch(() => []);
  return {
    org: ladder('org'),
    personal: PERSONAL_PLANS_ON ? ladder('personal') : [],
    // So the client can label a meter without a second registry.
    limits: LIMITS,
    taxRateBp: GST_RATE_BP,
    addons: addons.map((a) => ({
      key: a.key, name: a.name, description: a.description, unit: a.unit,
      price: a.price_paise === null ? null : Number(a.price_paise),
      status: a.status, includedFrom: a.included_from,
    })),
  };
}
