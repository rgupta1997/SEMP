import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { formatDate, formatPaise, type PaymentDetail } from '../lib/billing';
import { Button, Card, CardBody, EmptyState, Spinner } from '../components/ui';

// The page after paying (and the "Details" link on a payment row).
//
// Checkout lands here once Razorpay's modal returns, whether or not the
// browser's confirmation reached the API. The read itself asks Razorpay about an
// unconfirmed order, so while the payment is "processing" this page polls and
// settles it - the buyer sees the receipt within seconds even if the callback
// was lost, instead of a toast that vanished over money that went out.

/** How long to keep polling a processing payment before saying so plainly. */
const POLL_FOR_MS = 2 * 60 * 1000;
const POLL_EVERY_MS = 3000;

export function PaymentResultPage() {
  const { orderId = '' } = useParams();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const [startedAt] = useState(() => Date.now());

  const path = `/billing/payments/${encodeURIComponent(orderId)}`;
  const payment = useApi<PaymentDetail>(path, !!orderId, {
    refetchInterval: (q) => {
      const d = q.state.data as PaymentDetail | undefined;
      return d?.status === 'created' && Date.now() - startedAt < POLL_FOR_MS ? POLL_EVERY_MS : false;
    },
  });
  const p = payment.data;

  // Once it settles, everything the plan governs is stale: the billing page and
  // the entitlement snapshot every lock in the shell renders from.
  useEffect(() => {
    if (p?.status !== 'paid') return;
    qc.invalidateQueries({
      predicate: (q) => typeof q.queryKey[0] === 'string'
        && (q.queryKey[0].startsWith('/billing/') || q.queryKey[0].startsWith('/me/entitlements'))
        && q.queryKey[0] !== path,
    });
  }, [p?.status, qc, path]);

  // `back` is only ever a path inside the app - never an absolute URL, so this
  // page cannot be used to bounce somebody off-site.
  const rawBack = params.get('back');
  const fallback = p?.ladder === 'org' && p.organizationId
    ? `/organizations/${p.organizationId}/admin?tab=billing`
    : '/plans';
  const back = rawBack && rawBack.startsWith('/') && !rawBack.startsWith('//') ? rawBack : fallback;
  const withView = (view: string) => {
    const [pathname, query = ''] = back.split('?');
    const q = new URLSearchParams(query);
    q.set('view', view);
    return `${pathname}?${q.toString()}`;
  };

  if (payment.isLoading) return <Spinner label="Loading payment…" />;
  if (!p) {
    return (
      <EmptyState
        icon={<XCircle size={26} />}
        title="Payment not found"
        description="It may belong to another account. Your billing page lists every payment you can see."
        action={<Link to={fallback}><Button variant="outline">Go to billing</Button></Link>}
      />
    );
  }

  const stillPolling = p.status === 'created' && Date.now() - startedAt < POLL_FOR_MS;
  const abandoned = p.status === 'expired'
    || (p.status === 'created' && !stillPolling && Date.now() - new Date(p.createdAt).getTime() > 60 * 60 * 1000);

  const head = p.status === 'paid'
    ? { Icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-500/15 dark:text-emerald-300', title: 'Payment successful', line: `You are on ${p.planName}. Everything the plan includes is available now.` }
    : p.status === 'settle_failed'
      ? { Icon: AlertTriangle, tone: 'text-rose-600 bg-rose-50 dark:bg-rose-500/15 dark:text-rose-300', title: 'Payment received - activation needs attention', line: 'Your money reached us, but switching the plan on failed. Our team has the details and will fix it. You will not be charged twice.' }
      : abandoned
        ? { Icon: XCircle, tone: 'text-slate-500 bg-slate-100 dark:bg-slate-800 dark:text-slate-300', title: 'Payment not completed', line: 'Nothing was charged and your plan is unchanged. You can try again from the billing page.' }
        : stillPolling
          ? { Icon: Clock, tone: 'text-amber-600 bg-amber-50 dark:bg-amber-500/15 dark:text-amber-300', title: 'Confirming your payment…', line: 'This usually takes a few seconds. You can stay on this page.' }
          : { Icon: Clock, tone: 'text-amber-600 bg-amber-50 dark:bg-amber-500/15 dark:text-amber-300', title: 'Still confirming', line: 'Razorpay has not confirmed this payment yet. If money left your account, it is matched automatically - check back in a few minutes. You will not be charged twice.' };

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-5 py-4">
      <Card>
        <CardBody>
          <div className="flex flex-col items-center text-center">
            <span className={`flex h-14 w-14 items-center justify-center rounded-full ${head.tone}`}>
              {stillPolling ? <Spinner /> : <head.Icon size={28} aria-hidden />}
            </span>
            <h1 className="mt-4 text-lg font-extrabold tracking-tight dark:text-slate-100">{head.title}</h1>
            <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">{head.line}</p>
            <div className="mt-4 text-3xl font-extrabold tabular-nums dark:text-slate-100">{formatPaise(p.total)}</div>
            <div className="text-xs text-slate-400">incl. GST</div>
          </div>

          <dl className="mt-6 border-t border-eos-line text-sm dark:border-slate-800">
            <Item label="Plan" value={`${p.planName}, billed ${p.period === 'annual' ? 'annually' : 'monthly'}`} />
            {p.status === 'paid' && p.subscription && (
              <Item
                label="Plan period"
                value={`${formatDate(p.subscription.current_period_start)} – ${formatDate(p.subscription.current_period_end)}`}
              />
            )}
            {p.discount > 0 && <Item label={`Coupon ${p.couponCode ?? ''}`.trim()} value={`- ${formatPaise(p.discount)}`} />}
            <Item label={p.status === 'paid' ? 'Paid on' : 'Started on'} value={formatDate(p.paidAt ?? p.createdAt)} />
            {p.paymentId && <Item label="Payment reference" value={p.paymentId} mono />}
            {p.invoiceNumber && <Item label="Invoice" value={p.invoiceNumber} mono />}
            <Item label="Order" value={p.orderId} mono />
          </dl>

          {p.status === 'settle_failed' && (
            <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              Need it sooner? Write to <a className="font-semibold underline" href={`mailto:play@sportagon.in?subject=Payment ${p.paymentId ?? p.orderId}`}>play@sportagon.in</a> with
              the payment reference above.
            </p>
          )}
        </CardBody>
      </Card>

      <div className="flex flex-wrap justify-center gap-2">
        <Link to={withView('overview')}><Button>{p.status === 'paid' ? 'Done' : 'Back to billing'}</Button></Link>
        <Link to={withView('payments')}><Button variant="outline">All payments</Button></Link>
      </div>
    </div>
  );
}

function Item({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4 border-b border-eos-line py-2.5 last:border-b-0 dark:border-slate-800">
      <dt className="shrink-0 text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className={`min-w-0 break-all text-right dark:text-slate-200 ${mono ? 'font-mono text-xs' : ''}`}>{value}</dd>
    </div>
  );
}
