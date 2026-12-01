import { useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, CreditCard, Download, Receipt, RefreshCw } from 'lucide-react';
import type { Tier } from '@semp/entitlements';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import {
  EVENT_LABEL,
  formatDate,
  formatPaise,
  isDowngrade,
  paymentStatus,
  type BillingPeriod,
  type BillingState,
  type PlanView,
  type PlansResponse,
  type RenewalView,
  type SubscriptionEventView,
  type UsageMeter,
} from '../lib/billing';
import { PlanComparison } from './PlanComparison';
import { CheckoutModal } from './CheckoutModal';
import { useAuth } from '../lib/auth';
import { PlanChangeDialog } from './PlanChangeDialog';
import {
  Badge, Button, Card, CardBody, EmptyState, Spinner, Table, Tabs, TD, TH, THead, TR,
  cn, confirmDialog, toast,
} from './ui';

// Everything a plan surface is made of, shared by the two that exist: a person's
// own plan page and an institution's Billing & Subscription tab.
//
// One component rather than two because they differ only in which ladder they
// read and who is allowed to buy - and the prototype's two copies had already
// drifted, describing the same downgrade in two different ways. What differs is
// passed in; what is the same is here.
//
// Three views, chosen by `?view=` so a link (the payment result page's "Back",
// a renewal reminder) can land on the right one:
//   overview  - the plan held, the next payment, cancel
//   plans     - the comparison table, to move up or down
//   payments  - payment attempts, invoices, and how the plan got here

type View = 'overview' | 'plans' | 'payments';
const VIEWS: View[] = ['overview', 'plans', 'payments'];

export interface PlanSurfaceProps {
  ladder: 'org' | 'personal';
  /** Where the current state is read from - /billing/me or /billing/org/:id. */
  statePath: string;
  /** Prefix for the mutations: '/billing/me' or '/billing/org/:id'. */
  actionPath: string;
  /** The view to open on when the URL names none. */
  defaultView?: View;
  /** Rendered at the foot of the Overview (the institution's billing contact). */
  overviewExtra?: ReactNode;
}

export function PlanSurface({ ladder, statePath, actionPath, defaultView = 'overview', overviewExtra }: PlanSurfaceProps) {
  const plans = useApi<PlansResponse>('/billing/plans');
  const state = useApi<BillingState>(statePath);
  const qc = useQueryClient();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [checkout, setCheckout] = useState<{ plan: PlanView; period: BillingPeriod; renewal?: boolean } | null>(null);
  // Platform admins can set the plan directly from here - no checkout, no invoice.
  const isSuper = !!useAuth()?.ctx?.user?.is_super_admin;
  const orgIdFromPath = ladder === 'org' ? /\/billing\/org\/([^/]+)/.exec(actionPath)?.[1] ?? null : null;
  const [adminChange, setAdminChange] = useState(false);

  const wanted = params.get('view') as View | null;
  const view: View = wanted && VIEWS.includes(wanted) ? wanted : defaultView;
  // Other params (the admin page's own ?tab=) are kept.
  const setView = (v: View) => setParams((p) => { const n = new URLSearchParams(p); n.set('view', v); return n; }, { replace: true });

  if (plans.isLoading || state.isLoading) return <Spinner label="Loading plans…" />;
  if (!plans.data || !state.data) return null;

  const ladderPlans = ladder === 'org' ? plans.data.org : plans.data.personal;
  const current = state.data.tier;
  const sub = state.data.subscription;
  const renewal: RenewalView = state.data.renewal ?? { state: 'none' };
  const currentPlan = ladderPlans.find((p) => p.tier === current);
  const mayBuy = state.data.mayBuy;
  const payments = state.data.payments ?? [];
  const backHere = encodeURIComponent(location.pathname + location.search);

  /**
   * Refetch everything the plan governs, not just the plan.
   *
   * A tier change re-evaluates every gated surface in the workspace, and the
   * entitlement snapshot is what the shell renders those from. Refreshing only
   * this page would leave the sidebar and every lock showing the plan the person
   * had a moment ago.
   */
  function refreshAll() {
    qc.invalidateQueries({ queryKey: [statePath] });
    // Not an exact key: the org ladder's snapshot is now fetched as
    // `/me/entitlements?organizationId=<id>` (see useWorkspace.ts), so an exact
    // match on the bare path would silently stop catching it.
    qc.invalidateQueries({
      predicate: (q) => typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith('/me/entitlements'),
    });
  }

  async function choose(plan: PlanView, period: BillingPeriod) {
    if (!plan.selfServe) {
      toast.info(`${plan.name} is arranged with us directly`, 'Write to play@sportagon.in and we will set it up.');
      return;
    }
    if (plan.tier === current) return;

    if (isDowngrade(current, plan.tier)) {
      const until = sub ? formatDate(sub.current_period_end) : 'the end of your current period';
      const ok = await confirmDialog({
        title: `Move down to ${plan.name}?`,
        message: `Nothing changes until ${until} - you keep everything you have paid for until then. After that, features not on ${plan.name} become unavailable. Nothing you have created is deleted, and it all comes back if you resubscribe.`,
        confirmLabel: 'Schedule it',
      });
      if (!ok) return;
      try {
        await api('POST', `${actionPath}/schedule-downgrade`, { plan: plan.tier });
        toast.success('Scheduled', `You move to ${plan.name} on ${until}.`);
        refreshAll();
      } catch (e: any) {
        toast.error('Could not schedule that', e?.message);
      }
      return;
    }

    setCheckout({ plan, period });
  }

  function renew() {
    if (!currentPlan || !sub) return;
    setCheckout({ plan: currentPlan, period: sub.period, renewal: true });
  }

  async function cancelSubscription() {
    if (!sub || !currentPlan) return;
    const until = formatDate(sub.current_period_end);
    const ok = await confirmDialog({
      title: `Cancel your ${currentPlan.name} plan?`,
      message: `You keep everything on ${currentPlan.name} until ${until}. After that the account moves to the Free plan and no further payment is asked for. Nothing you have created is deleted. You can change your mind any time before ${until}.`,
      confirmLabel: 'Cancel subscription',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api('POST', `${actionPath}/schedule-downgrade`, { plan: 'free', note: 'Cancelled' });
      toast.success('Subscription cancelled', `${currentPlan.name} stays active until ${until}.`);
      refreshAll();
    } catch (e: any) {
      toast.error('Could not cancel', e?.message);
    }
  }

  async function requestUpgrade(plan: PlanView) {
    try {
      await api('POST', `${actionPath}/request-upgrade`, { plan: plan.tier });
      toast.success('Sent', 'The people who can change the plan have been notified.');
    } catch (e: any) {
      toast.error('Could not send that', e?.message);
    }
  }

  async function cancelScheduled() {
    try {
      await api('POST', `${actionPath}/cancel-scheduled`);
      toast.success('Done', 'Your plan stays as it is.');
      refreshAll();
    } catch (e: any) {
      toast.error('Could not call that off', e?.message);
    }
  }

  const cancelling = sub?.status === 'pending_downgrade' && sub.pending_plan === 'free';
  const canCancel = mayBuy && !!sub && current !== 'free' && sub.status !== 'pending_downgrade';

  return (
    <div className="flex flex-col gap-5">
      <Tabs
        active={view}
        onChange={(id) => setView(id as View)}
        tabs={[
          { id: 'overview', label: 'Overview', badge: renewal.state === 'overdue' ? <span className="h-2 w-2 rounded-full bg-rose-500" aria-label="Payment overdue" /> : undefined },
          { id: 'plans', label: 'Plans' },
          { id: 'payments', label: 'Payments' },
        ]}
      />

      {view === 'overview' && (
        <>
          {renewal.state === 'overdue' && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-rose-50 p-3.5 text-xs text-rose-900 dark:bg-rose-500/10 dark:text-rose-200">
              <AlertTriangle size={15} className="shrink-0" aria-hidden />
              <span className="flex-1">
                <strong className="font-semibold">Payment overdue.</strong> Your {currentPlan?.name ?? current} period
                ended on {formatDate(renewal.dueAt)}. Renew by {formatDate(renewal.graceEndsAt)} to keep it - after
                that the account moves to the Free plan. Nothing you have created is deleted.
              </span>
              {mayBuy && <Button size="sm" onClick={renew}>Renew now</Button>}
            </div>
          )}

          {/* ---- where you are ---- */}
          <Card>
            <CardBody>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Current plan</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-xl font-extrabold tracking-tight dark:text-slate-100">
                      {currentPlan?.name ?? current}
                    </span>
                    {sub && current !== 'free' && (
                      <Badge tone="slate">Billed {sub.period === 'annual' ? 'annually' : 'monthly'}</Badge>
                    )}
                    {cancelling && <Badge tone="amber">Cancelled</Badge>}
                  </div>
                  {currentPlan && (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{currentPlan.tagline}</p>
                  )}
                  {isSuper && orgIdFromPath && (
                    <Button size="sm" variant="outline" className="mt-3" onClick={() => setAdminChange(true)}>
                      Change plan (platform admin)
                    </Button>
                  )}
                </div>

                {sub && current !== 'free' && (
                  <dl className="text-right text-xs">
                    <dt className="font-semibold text-slate-400">Current period</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums dark:text-slate-200">
                      {formatDate(sub.current_period_start)} – {formatDate(sub.current_period_end)}
                    </dd>
                  </dl>
                )}
              </div>

              {/* A scheduled change is the single most important thing on this
                  page when it exists, so it is stated here rather than only shown
                  as a badge on a column somebody has to scroll to. */}
              {sub?.status === 'pending_downgrade' && sub.pending_plan && (
                <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-3.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                  <CalendarClock size={15} className="shrink-0" aria-hidden />
                  <span className="flex-1">
                    {cancelling ? (
                      <>Your subscription is cancelled. Everything on {currentPlan?.name ?? current} works
                        until <strong className="font-semibold">{formatDate(sub.pending_effective_at)}</strong>,
                        then the account moves to the Free plan.</>
                    ) : (
                      <>Moving to <strong className="font-semibold">{planName(ladderPlans, sub.pending_plan)}</strong> on{' '}
                        {formatDate(sub.pending_effective_at)}. Everything on your current plan works until then.</>
                    )}
                  </span>
                  {mayBuy && <Button size="sm" variant="outline" onClick={cancelScheduled}>Keep my plan</Button>}
                </div>
              )}
            </CardBody>
          </Card>

          {/* ---- what comes next ---- */}
          <NextPayment
            renewal={renewal}
            plans={ladderPlans}
            mayBuy={mayBuy}
            onRenew={renew}
            onSeePlans={() => setView('plans')}
          />

          {/* ---- what you have used ---- */}
          {state.data.usage.length > 0 && (
            <Card>
              <CardBody>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">What this plan includes</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-3">
                  {state.data.usage.map((m) => <Meter key={m.key} meter={m} />)}
                </div>
              </CardBody>
            </Card>
          )}

          {overviewExtra}

          {canCancel && (
            <Card>
              <CardBody>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold dark:text-slate-100">Cancel subscription</h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Your plan stays active until {formatDate(sub!.current_period_end)}, then moves to Free. No refund
                      for the current period, and no further payments.
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={cancelSubscription}
                    className="text-rose-600 dark:text-rose-400">
                    Cancel subscription
                  </Button>
                </div>
              </CardBody>
            </Card>
          )}
        </>
      )}

      {view === 'plans' && (
        <Card>
          <CardBody>
            <PlanComparison
              plans={ladderPlans}
              current={current}
              limits={plans.data.limits}
              onChoose={choose}
              mayBuy={mayBuy}
              onRequestUpgrade={requestUpgrade}
              pendingPlan={sub?.pending_plan ?? null}
            />
          </CardBody>
        </Card>
      )}

      {view === 'payments' && (
        <>
          {!mayBuy && ladder === 'org' ? (
            <EmptyState
              icon={<CreditCard size={26} />}
              title="Payments are visible to billing admins"
              description="Ask an owner or billing admin of this institution for invoices and payment history."
            />
          ) : payments.length === 0 && state.data.invoices.length === 0 && !(state.data.history?.length) ? (
            <EmptyState
              icon={<Receipt size={26} />}
              title="No payments yet"
              description="Payments and invoices appear here once you buy or renew a plan."
            />
          ) : null}

          {/* ---- every payment attempt ---- */}
          {payments.length > 0 && (
            <Card>
              <CardBody>
                <h3 className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <CreditCard size={13} aria-hidden /> Payments
                </h3>
                <div className="mt-3">
                  <Table>
                    <THead>
                      <TH>Date</TH>
                      <TH>Plan</TH>
                      <TH className="text-right">Amount</TH>
                      <TH>Status</TH>
                      <TH>Reference</TH>
                      <TH> </TH>
                    </THead>
                    <tbody>
                      {payments.map((p) => {
                        const s = paymentStatus(p);
                        return (
                          <TR key={p.orderId}>
                            <TD className="whitespace-nowrap text-xs">{formatDate(p.paidAt ?? p.createdAt)}</TD>
                            <TD className="text-xs">
                              {planName(ladderPlans, p.plan)}
                              <span className="text-slate-400"> · {p.period}</span>
                            </TD>
                            <TD className="text-right text-xs font-semibold tabular-nums">{formatPaise(p.total)}</TD>
                            <TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                            <TD className="font-mono text-[11px] text-slate-500">{p.paymentId ?? '-'}</TD>
                            <TD className="text-right">
                              <Link
                                to={`/billing/payment/${encodeURIComponent(p.orderId)}?back=${backHere}`}
                                className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300"
                              >
                                Details
                              </Link>
                            </TD>
                          </TR>
                        );
                      })}
                    </tbody>
                  </Table>
                </div>
              </CardBody>
            </Card>
          )}

          {/* ---- what you have been billed ---- */}
          {state.data.invoices.length > 0 && (
            <Card>
              <CardBody>
                <h3 className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Receipt size={13} aria-hidden /> Invoices
                </h3>
                <div className="mt-3">
                  <Table>
                    <THead>
                      <TH>Number</TH>
                      <TH>Issued</TH>
                      <TH>Plan</TH>
                      <TH className="text-right">Total</TH>
                      <TH>Status</TH>
                    </THead>
                    <tbody>
                      {state.data.invoices.map((inv) => (
                        <TR key={inv.id}>
                          <TD className="font-mono text-xs">{inv.number}</TD>
                          <TD className="text-xs">{formatDate(inv.issued_at)}</TD>
                          <TD className="text-xs capitalize">
                            {planName(ladderPlans, inv.plan)}
                            <span className="text-slate-400"> · {inv.period}</span>
                          </TD>
                          <TD className="text-right text-xs font-semibold tabular-nums">{formatPaise(inv.total_paise)}</TD>
                          <TD>
                            {/* An invoice marked paid against provider 'none' is one
                                no money moved for. Saying so beats a green tick that
                                implies a payment nobody made. */}
                            <Badge tone={inv.provider === 'none' ? 'amber' : 'green'}>
                              {inv.provider === 'none' ? 'Awaiting settlement' : inv.status}
                            </Badge>
                          </TD>
                        </TR>
                      ))}
                    </tbody>
                  </Table>
                </div>
                <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Download size={12} aria-hidden /> Need a PDF copy of an invoice? Write to play@sportagon.in with its number.
                </p>
              </CardBody>
            </Card>
          )}

          {/* ---- how it got here ---- */}
          {state.data.history && state.data.history.length > 0 && (
            <Card>
              <CardBody>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Plan history</h3>
                <ul className="mt-3 flex flex-col gap-2.5">
                  {state.data.history.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold dark:text-slate-200">{eventLabel(e)}</span>
                      {e.from_plan && e.to_plan && e.from_plan !== e.to_plan && (
                        <span className="text-slate-500 dark:text-slate-400">
                          {planName(ladderPlans, e.from_plan)} → {planName(ladderPlans, e.to_plan)}
                        </span>
                      )}
                      <span className="ml-auto tabular-nums text-slate-400">{formatDate(e.created_at)}</span>
                      {e.note && <span className="w-full text-slate-400">“{e.note}”</span>}
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
        </>
      )}

      {checkout && (
        <CheckoutModal
          plan={checkout.plan}
          period={checkout.period}
          renewal={checkout.renewal}
          ladder={ladder}
          contact={state.data.contact ?? null}
          subscribePath={`${actionPath}/subscribe`}
          contactPath={ladder === 'org' ? `${actionPath}/contact` : undefined}
          onClose={() => setCheckout(null)}
          onDone={() => { setCheckout(null); refreshAll(); }}
        />
      )}
      {adminChange && orgIdFromPath && (
        <PlanChangeDialog
          target={{ kind: 'org', id: orgIdFromPath, name: 'this organisation', current }}
          onClose={() => { setAdminChange(false); refreshAll(); }}
        />
      )}
    </div>
  );
}

/**
 * The next payment, stated plainly: how much, when, and what happens if it is
 * not made. Renewal is manual - nothing is charged automatically - so this card
 * is the only reminder somebody gets while they are on the page.
 */
function NextPayment({
  renewal, plans, mayBuy, onRenew, onSeePlans,
}: {
  renewal: RenewalView;
  plans: PlanView[];
  mayBuy: boolean;
  onRenew: () => void;
  onSeePlans: () => void;
}) {
  let body: ReactNode;
  switch (renewal.state) {
    case 'none':
      body = (
        <Row
          title="No payments due"
          detail="You are on the Free plan. Paid plans add more - compare them on the Plans tab."
          action={<Button size="sm" variant="outline" onClick={onSeePlans}>See plans</Button>}
        />
      );
      break;
    case 'auto':
      body = (
        <Row
          title={`Renews on ${formatDate(renewal.at)}`}
          detail="This plan was arranged with Sportagon and renews at no charge."
        />
      );
      break;
    case 'ending':
      body = (
        <Row
          title="No further payments"
          detail={`The current plan ends on ${formatDate(renewal.at)}, then moves to ${planName(plans, renewal.toPlan)}.`}
        />
      );
      break;
    default: {
      const open = renewal.state === 'open' || renewal.state === 'overdue';
      body = (
        <Row
          title={
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-xl font-extrabold tabular-nums">{formatPaise(renewal.amount)}</span>
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">incl. GST</span>
            </span>
          }
          detail={
            <>
              {planName(plans, renewal.plan)}, billed {renewal.period === 'annual' ? 'annually' : 'monthly'} ·{' '}
              {renewal.state === 'overdue' ? 'was due' : 'due'} on{' '}
              <strong className="font-semibold">{formatDate(renewal.dueAt)}</strong>
              <span className="mt-1 block text-slate-400">
                {open
                  ? 'Renewal is not automatic. Pay now to continue - the new period starts when this one ends, so paying early loses nothing.'
                  : `Renewal is not automatic. You can renew from ${formatDate(renewal.opensAt)}.`}
              </span>
            </>
          }
          action={mayBuy ? (
            <Button size="sm" onClick={onRenew} disabled={!open}>
              <RefreshCw size={13} aria-hidden /> Renew now
            </Button>
          ) : undefined}
        />
      );
    }
  }

  return (
    <Card>
      <CardBody>
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Next payment</h3>
        <div className="mt-2">{body}</div>
      </CardBody>
    </Card>
  );
}

function Row({ title, detail, action }: { title: ReactNode; detail: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold dark:text-slate-100">{title}</div>
        <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{detail}</div>
      </div>
      {action}
    </div>
  );
}

function planName(plans: PlanView[], tier: Tier): string {
  return plans.find((p) => p.tier === tier)?.name ?? tier;
}

function eventLabel(e: SubscriptionEventView): string {
  if (e.to_plan === 'free') {
    if (e.kind === 'downgrade_scheduled') return 'Cancelled';
    if (e.kind === 'downgrade_applied') return 'Subscription ended';
  }
  return EVENT_LABEL[e.kind] ?? e.kind;
}

/**
 * One ceiling and how far into it you are.
 *
 * The bar turns amber before it turns full, so somebody with two events left on
 * a plan that includes five finds out from the panel rather than from a refused
 * create - which is the whole difference between a soft limit and a wall.
 */
function Meter({ meter }: { meter: UsageMeter }) {
  const pct = meter.fraction === null ? 0 : Math.round(meter.fraction * 100);
  const tight = meter.fraction !== null && meter.fraction >= 0.8;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{meter.label}</span>
        <span className={cn(
          'text-xs font-semibold tabular-nums',
          meter.ok ? 'text-slate-700 dark:text-slate-200' : 'text-amber-600 dark:text-amber-400',
        )}>
          {meter.current.toLocaleString('en-IN')}
          <span className="font-normal text-slate-400"> / {meter.capLabel}</span>
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-500',
            !meter.ok ? 'bg-amber-500' : tight ? 'bg-amber-400' : 'bg-brand-500',
          )}
          style={{ width: meter.cap === null ? '100%' : `${Math.min(100, pct)}%` }}
        />
      </div>
      {!meter.ok && (
        <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
          <AlertTriangle size={11} aria-hidden />
          No room for another {meter.unit} on this plan
        </p>
      )}
    </div>
  );
}
