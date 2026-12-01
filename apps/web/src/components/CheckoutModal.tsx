import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Info, Lock, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { CheckoutCancelled, payWithRazorpay, type RazorpayOrderHandoff } from '../lib/razorpay';
import { useApi } from '../lib/hooks';
import {
  formatPaise,
  type BillingContact,
  type BillingPeriod,
  type PlanView,
  type Quote,
} from '../lib/billing';
import { Button, Field, Input, Modal, Spinner, toast } from './ui';

// Checkout.
//
// The total is quoted by the server, the GST is the GST that will appear on the
// invoice, and the buyer details are the ones it will be issued to.
//
// The quote says which gateway is live. 'razorpay': confirming asks the server
// for an order (`.../checkout`), opens Razorpay's modal for exactly that amount,
// and posts the signed result to `/billing/checkout/verify`, which grants the
// plan. 'none': there is no payment step, and the screen says so rather than
// miming one - confirming activates at once and records the invoice.

export interface CheckoutModalProps {
  plan: PlanView;
  period: BillingPeriod;
  ladder: 'org' | 'personal';
  /** Present on the org ladder: the billing contact the invoice is issued to. */
  contact?: BillingContact | null;
  /** Where to POST. The two ladders differ only in this. `.../checkout` sits beside it. */
  subscribePath: string;
  /** Where to PATCH the billing contact, when it can be edited from here. */
  contactPath?: string;
  /** Paying for another period of the plan already held, rather than buying one. */
  renewal?: boolean;
  onClose: () => void;
  onDone: () => void;
}

export function CheckoutModal({
  plan, period, ladder, contact, subscribePath, contactPath, renewal, onClose, onDone,
}: CheckoutModalProps) {
  const navigate = useNavigate();
  const location = useLocation();
  // The total comes from the server. The client never computes a price - see the
  // note in lib/billing.ts for why that is not merely tidiness.
  // A coupon is checked by the quote (never redeemed there) and redeemed by the
  // purchase itself, inside its transaction.
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState('');
  const quote = useApi<{ gateway?: 'razorpay' | 'none'; quote: Quote | null; listPrice?: number; coupon?: { code: string; discount: number; error: string | null } | null }>(
    `/billing/quote?ladder=${ladder}&plan=${plan.tier}&period=${period}${coupon ? `&coupon=${encodeURIComponent(coupon)}` : ''}`,
  );
  const couponState = quote.data?.coupon ?? null;
  const couponOk = !!couponState && !couponState.error;

  const [gstin, setGstin] = useState(contact?.billing_gstin ?? '');
  const [billingName, setBillingName] = useState(contact?.billing_name ?? '');
  const [billingEmail, setBillingEmail] = useState(contact?.billing_email ?? '');
  const [busy, setBusy] = useState(false);

  const q = quote.data?.quote ?? null;
  const online = quote.data?.gateway === 'razorpay' && !!q && q.total > 0;
  const [stage, setStage] = useState<'idle' | 'paying' | 'confirming'>('idle');

  async function confirm() {
    setBusy(true);
    try {
      // The contact is saved BEFORE the subscription, so the invoice this
      // purchase issues carries the details just typed. Saved after, it would
      // apply from the next invoice onward and the first one would be wrong -
      // which is the one somebody actually looks at.
      if (contactPath && ladder === 'org') {
        const changed: Record<string, string | null> = {};
        if (billingName !== (contact?.billing_name ?? '')) changed.billing_name = billingName || null;
        if (billingEmail !== (contact?.billing_email ?? '')) changed.billing_email = billingEmail || null;
        if (gstin !== (contact?.billing_gstin ?? '')) changed.billing_gstin = gstin || null;
        if (Object.keys(changed).length > 0) await api('PATCH', contactPath, changed);
      }

      const body = { plan: plan.tier, period, coupon: couponOk ? coupon : null };
      if (online) {
        const out = await api<{ mode: 'granted' } | ({ mode: 'razorpay' } & RazorpayOrderHandoff)>(
          'POST', subscribePath.replace(/\/subscribe$/, '/checkout'), body,
        );
        if (out.mode === 'razorpay') {
          setStage('paying');
          const paid = await payWithRazorpay(out);
          setStage('confirming');
          // Money has moved. Whatever verify says, the result page is where the
          // buyer goes next: it shows the receipt on success, and on a failed or
          // lost confirmation it keeps checking with Razorpay and says so -
          // far better than a toast that vanishes over a payment that went out.
          await api('POST', '/billing/checkout/verify', paid).catch(() => undefined);
          onDone();
          const back = encodeURIComponent(location.pathname + location.search);
          navigate(`/billing/payment/${encodeURIComponent(paid.orderId)}?back=${back}`);
          return;
        }
      } else {
        await api('POST', subscribePath, body);
      }
      toast.success(`You are on ${plan.name}`, 'Everything the plan includes is available now.');
      onDone();
    } catch (e: any) {
      if (e instanceof CheckoutCancelled) {
        toast.info('Payment cancelled', 'Nothing was charged. Your plan is unchanged.');
      } else {
        toast.error('That did not go through', e?.message ?? 'Please try again.');
      }
    } finally {
      setBusy(false);
      setStage('idle');
    }
  }

  return (
    <Modal
      title={renewal ? `Renew ${plan.name}` : `Subscribe to ${plan.name}`}
      onClose={onClose}
      dismissible={!busy}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {q ? `${formatPaise(q.total)} including GST` : ' '}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={confirm} disabled={busy || quote.isLoading || !q}>
              {stage === 'paying' ? 'Waiting for payment…'
                : stage === 'confirming' ? 'Confirming payment…'
                : busy ? (online ? 'Opening payment…' : 'Activating…')
                : online ? `Pay ${formatPaise(q!.total)}` : 'Confirm & activate'}
            </Button>
          </div>
        </div>
      }
    >
      {quote.isLoading ? <Spinner label="Pricing…" /> : (
        <div className="flex flex-col gap-5">
          {/* What is being bought, and for how long. */}
          <div className="rounded-xl border border-eos-line p-4 dark:border-slate-800">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-sm font-bold dark:text-slate-100">{plan.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Billed {period === 'annual' ? 'once a year' : 'every month'}
                </div>
              </div>
              <div className="text-right text-sm font-semibold tabular-nums dark:text-slate-100">
                {q ? formatPaise(q.subtotal) : '-'}
              </div>
            </div>

            {q && (
              <dl className="mt-3 border-t border-eos-line pt-3 text-xs dark:border-slate-800">
                {couponOk && quote.data?.listPrice !== undefined && (
                  <>
                    <Row label="List price" value={formatPaise(quote.data.listPrice)} />
                    <Row label={`Coupon ${couponState!.code}`} value={`- ${formatPaise(couponState!.discount)}`} />
                  </>
                )}
                <Row label="Subtotal" value={formatPaise(q.subtotal)} />
                <Row label={`GST (${(q.taxRateBp / 100).toFixed(0)}%)`} value={formatPaise(q.tax)} />
                <div className="mt-2 flex items-center justify-between border-t border-eos-line pt-2 text-sm font-bold dark:border-slate-800 dark:text-slate-100">
                  <span>Total</span>
                  <span className="tabular-nums">{formatPaise(q.total)}</span>
                </div>
              </dl>
            )}
          </div>

          {/* Coupon */}
          <div>
            <div className="flex gap-2">
              <Input value={couponInput} placeholder="Coupon code" onChange={(e) => setCouponInput(e.target.value.toUpperCase())} />
              <Button variant="outline" disabled={!couponInput.trim() || quote.isFetching} onClick={() => setCoupon(couponInput.trim())}>Apply</Button>
              {coupon && <Button variant="ghost" onClick={() => { setCoupon(''); setCouponInput(''); }}>Remove</Button>}
            </div>
            {couponState?.error && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{couponState.error}</p>}
            {couponOk && <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">Coupon applied.</p>}
          </div>

          {/* The invoice is issued to these. Editable here because the moment
              somebody is buying is the moment they have their GSTIN to hand. */}
          {ladder === 'org' && contactPath && (
            <div className="flex flex-col gap-3">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Invoice details
              </h4>
              <Field label="Billed to" hint="Leave blank to use the institution's name">
                <Input value={billingName} onChange={(e) => setBillingName(e.target.value)} placeholder="Finance office" />
              </Field>
              <Field label="Billing email">
                <Input type="email" value={billingEmail} onChange={(e) => setBillingEmail(e.target.value)} placeholder="accounts@institution.edu" />
              </Field>
              <Field label="GSTIN" hint="Optional. Needed to claim input credit on this invoice.">
                <Input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
                  maxLength={15}
                  className="font-mono uppercase"
                />
              </Field>
            </div>
          )}

          {online ? (
            <div className="flex gap-2.5 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              <Lock size={15} className="mt-0.5 shrink-0" aria-hidden />
              <div>
                Payment is handled by <strong className="font-semibold">Razorpay</strong> - UPI, cards,
                netbanking and wallets. The plan activates as soon as the payment is confirmed, and the
                invoice is issued for {formatPaise(q!.total)}.
              </div>
            </div>
          ) : (
          /* Said plainly. Somebody agreeing to this should know exactly what
              they are agreeing to, and "no card is charged" is the thing they
              would most want to have been told. */
          <div className="flex gap-2.5 rounded-xl bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <Info size={15} className="mt-0.5 shrink-0" aria-hidden />
            <div>
              <strong className="font-semibold">No payment is taken.</strong> Online
              payment is not connected yet. Confirming activates the plan immediately and
              records an invoice for {q ? formatPaise(q.total) : 'the amount above'}, which
              our team will settle with you directly.
            </div>
          </div>
          )}

          <p className="flex gap-2 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              You can move to a lower plan whenever you like. It takes effect at the end of
              the period you have paid for, and nothing you have created is deleted.
            </span>
          </p>
        </div>
      )}
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-1 text-slate-600 dark:text-slate-300">
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
