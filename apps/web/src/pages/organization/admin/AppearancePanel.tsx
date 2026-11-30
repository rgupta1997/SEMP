import { useEffect, useRef, useState } from 'react';
import { Check, Eye, Info, LayoutDashboard, Paintbrush, Palette, RotateCcw, Save, Trophy, Users } from 'lucide-react';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useApi } from '../../../lib/hooks';
import { usePermissions } from '../../../lib/permissions';
import {
  applyTenantTheme, contrastsWithWhite, hexToHsl, BRAND_PRESETS, DEFAULT_BRAND, type TenantTheme,
} from '../../../lib/tenant-theme';
import { Input, Skeleton, cn, toast } from '../../../components/ui';
import { QueryState } from '../../../components/primitives';
import { ORG_CARD, ORG_ICON_TILE, ORG_PINSTRIPE, OrgCardHead, OrgCrest } from '../../../features/organization/OrgParts';

/**
 * Administration → Appearance.
 *
 * An institution picks ONE colour and the whole workspace follows it: the sidebar,
 * the active nav item, primary buttons, focus rings, links, chips, the bottom tab
 * bar. Everything is derived from that colour by index.css, which expresses every
 * `--color-brand-*` step as an hsl() of three seed variables - so this screen
 * writes three numbers and the product rebrands.
 *
 * WHY NOT A TEN-STOP PALETTE EDITOR. A school is choosing their colour, not
 * authoring a design system. Deriving the ramp keeps the lightness relationships
 * the interface was drawn against, which is what makes the same screens legible in
 * maroon, forest green and orange rather than only in a blue of the same value. Ten
 * free-hand steps would let somebody set a 400 darker than their 600 and break
 * contrast everywhere at once, with no way to see it until a customer complained.
 *
 * THE PREVIEW IS THE PAGE. Picking a swatch repaints the live interface
 * immediately - the sidebar beside you, the button under your cursor - rather than
 * a postage-stamp mock. Leaving without saving puts it back. A colour picker whose
 * result you cannot see until you commit is how tenants end up with a workspace
 * nobody likes and nobody will admit to choosing.
 */

const PILL_PRIMARY = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_SECONDARY = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700';
const LABEL = 'text-[11px] font-black uppercase tracking-[0.12em] text-slate-400';
const PREVIEW_ORG = 'Your organisation';

export function AppearancePanel({ orgId }: { orgId: string }) {
  const canManage = usePermissions().hasOrgPermission('org.manage', orgId);
  // The workspace paints the theme from the AUTH CONTEXT, which is a snapshot taken
  // at sign-in. Saving here writes the database and refreshes this panel's own
  // query - but leaves that snapshot holding the old colour, and the workspace
  // effect then re-applies it over the choice that was just made. The swatch showed
  // the new colour, the interface stayed blue, and nothing looked broken enough to
  // explain why. Refreshing the context is what makes the save actually take.
  const { refresh } = useAuth();
  const q = useApi<{ theme: TenantTheme }>(`/organizations/${orgId}/settings/appearance`);

  const saved = q.data?.theme?.brand ?? null;
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The colour on screen is the draft where there is one, the saved value
  // otherwise - so the preview and the controls can never disagree.
  const current = draft ?? saved ?? DEFAULT_BRAND;
  const dirty = draft !== null && draft !== (saved ?? DEFAULT_BRAND);

  // Live preview, and put it back on the way out. The cleanup is what makes it safe
  // to try six colours and walk away: an unsaved choice must not follow you to the
  // next screen.
  //
  // It reads `saved` through a ref rather than closing over it, and depends on
  // `draft` alone. Otherwise saving re-runs the effect with BOTH values changed, and
  // the cleanup - carrying the previous render's `saved` - repaints the OLD colour
  // over the one just committed. That race is why a saved colour appeared to take
  // and then quietly did not.
  const savedRef = useRef(saved);
  savedRef.current = saved;

  useEffect(() => {
    if (draft === null) return;
    applyTenantTheme({ brand: draft });
    return () => applyTenantTheme({ brand: savedRef.current });
  }, [draft]);

  const legible = contrastsWithWhite(current);
  const hsl = hexToHsl(current);
  const preset = BRAND_PRESETS.find((p) => p.hex.toLowerCase() === current.toLowerCase());

  async function save(value: string | null) {
    setBusy(true);
    try {
      await api('PATCH', `/organizations/${orgId}/settings/appearance`, { brand: value });
      // Both, and in this order: the panel's own query so the controls settle, and
      // the auth context so the workspace stops re-applying the previous colour.
      await Promise.all([q.refetch(), refresh()]);
      setDraft(null);
      applyTenantTheme({ brand: value });
      toast.success(value ? 'Workspace colour saved' : 'Back to the Sportagon colour');
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not save that');
    } finally { setBusy(false); }
  }

  return (
    <QueryState query={q} errorTitle="Could not load appearance settings" skeleton={<AppearanceSkeleton />}>
      <section className={ORG_CARD}>
        <OrgCardHead icon={Palette} title="Workspace colour"
          sub={dirty ? 'Unsaved - previewing across the workspace' : 'One colour, and the whole workspace follows it'} />

        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
          {/* ---- controls ---- */}
          <div className="min-w-0 space-y-5">
            <p className="text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
              The sidebar, buttons, links and highlights all take this colour. Everyone in this
              organisation sees it; people in their own space or in someone else’s event do not.
            </p>

            {/* ---- presets ---- */}
            <div className="grid gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className={LABEL}>Pick one</span>
                <span className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">{preset?.name ?? 'Custom colour'}</span>
              </div>
              <div className="grid grid-cols-6 gap-2">
                {BRAND_PRESETS.map((p) => {
                  const on = current.toLowerCase() === p.hex.toLowerCase();
                  return (
                    <button
                      key={p.hex}
                      type="button"
                      disabled={!canManage || busy}
                      onClick={() => setDraft(p.hex)}
                      title={p.name}
                      aria-label={p.name}
                      aria-pressed={on}
                      className={cn(
                        // The check sits inside the swatch - a tick beside it would
                        // double the row height on a phone.
                        'grid aspect-square w-full place-items-center rounded-xl shadow-sm ring-offset-2 transition',
                        'ring-offset-white dark:ring-offset-slate-900',
                        on ? 'ring-2 ring-slate-900 dark:ring-white' : 'hover:scale-105',
                        !canManage && 'cursor-not-allowed opacity-60',
                      )}
                      style={{ backgroundColor: p.hex }}
                    >
                      {on && <Check size={16} className="text-white" strokeWidth={3} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ---- exact value ---- */}
            <div className="grid gap-2">
              <span className={LABEL}>Or enter your own</span>
              <div className="flex items-center gap-2">
                {/* The native picker and the hex field edit the same value. An
                    institution with a brand book types the hex; everyone else drags. */}
                <label
                  className={cn(
                    'relative grid h-10 w-10 shrink-0 place-items-center rounded-full shadow-sm ring-1 ring-slate-200 dark:ring-slate-700',
                    canManage && !busy ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
                  )}
                  style={{ backgroundColor: current }}
                  title="Any colour"
                >
                  <input
                    type="color"
                    value={current}
                    disabled={!canManage || busy}
                    onChange={(e) => setDraft(e.target.value.toUpperCase())}
                    aria-label="Choose a colour"
                    className="absolute inset-0 h-full w-full cursor-[inherit] opacity-0"
                  />
                  <Paintbrush size={14} className="text-white drop-shadow" aria-hidden />
                </label>
                <Input
                  value={current}
                  disabled={!canManage || busy}
                  onChange={(e) => {
                    const v = e.target.value.toUpperCase();
                    setDraft(v.startsWith('#') ? v : `#${v}`);
                  }}
                  className="!w-32 !rounded-full font-mono uppercase"
                  maxLength={7}
                  spellCheck={false}
                  aria-label="Colour hex value"
                />
                {hsl && (
                  <span className="min-w-0 truncate font-mono text-[11px] text-slate-400 max-sm:hidden">
                    H {hsl.h}° · S {Math.round(hsl.s)}% · L {Math.round(hsl.l)}%
                  </span>
                )}
              </div>
            </div>

            {/* The one warning worth giving: every primary surface puts white text
                on this colour, so a pale choice is unreadable rather than merely
                unusual. It is darkened rather than refused, and told why. */}
            {!legible && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                <Info size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                <p className="text-[13px] text-amber-800 dark:text-amber-200">
                  That colour is too light to carry white text, so buttons and the sidebar
                  would be hard to read. We’ll darken it slightly and keep your hue.
                </p>
              </div>
            )}

            {canManage ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800 max-sm:[&>*]:flex-1">
                <button type="button" className={PILL_PRIMARY} onClick={() => save(current)} disabled={!dirty || busy}>
                  <Save size={14} aria-hidden />{busy ? 'Saving…' : 'Save colour'}
                </button>
                {dirty && (
                  <button type="button" className={PILL_SECONDARY} onClick={() => setDraft(null)} disabled={busy}>Cancel</button>
                )}
                {saved && !dirty && (
                  <button type="button" className={PILL_SECONDARY} onClick={() => save(null)} disabled={busy}>
                    <RotateCcw size={14} aria-hidden />Reset to Sportagon blue
                  </button>
                )}
              </div>
            ) : (
              <p className="border-t border-slate-100 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                An owner or administrator of this organisation can change the workspace colour.
              </p>
            )}
          </div>

          {/* ---- live preview: brand-* classes follow the draft, since it is painted onto the page ---- */}
          <WorkspacePreview logo={q.data?.theme?.logo_url ?? null} />
        </div>
      </section>
    </QueryState>
  );
}

/** A miniature org workspace: sidebar, hero band, a card with chip, link and both buttons. */
function WorkspacePreview({ logo }: { logo: string | null }) {
  const nav = [
    { Icon: LayoutDashboard, label: 'Home', on: true },
    { Icon: Trophy, label: 'Events', on: false },
    { Icon: Users, label: 'People', on: false },
  ];
  return (
    <div className="grid min-w-0 content-start gap-2">
      <div className="flex items-center gap-1.5">
        <Eye size={13} className="text-slate-400" aria-hidden />
        <span className={LABEL}>Preview</span>
      </div>
      <div aria-hidden className="flex overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
        {/* sidebar */}
        <div className="flex w-[4.5rem] shrink-0 flex-col gap-1 border-r border-slate-200 p-1.5 dark:border-slate-800" style={{ background: 'var(--sidebar-bg)' }}>
          {nav.map((n) => (
            <span key={n.label} className={cn('flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[9px] font-bold',
              n.on ? 'bg-brand-600 text-white' : 'text-slate-500 dark:text-slate-400')}>
              <n.Icon size={13} />{n.label}
            </span>
          ))}
        </div>
        {/* page */}
        <div className="min-w-0 flex-1 space-y-2 p-2">
          <div className="relative overflow-hidden rounded-xl bg-brand-900 p-2.5 text-white">
            <div className="absolute inset-0" style={ORG_PINSTRIPE} />
            <div className="absolute -bottom-10 -left-6 h-20 w-20 rounded-full bg-brand-500/30 blur-2xl" />
            <div className="relative flex items-center gap-2">
              <OrgCrest name={PREVIEW_ORG} logo={logo} className="h-8 w-8 text-[10px]" />
              <div className="min-w-0">
                <div className="text-[8px] font-bold uppercase tracking-[0.16em] text-brand-200">Workspace</div>
                <div className="truncate text-[13px] font-black leading-tight">{PREVIEW_ORG}</div>
              </div>
            </div>
            <div className="relative mt-2 grid grid-cols-2 gap-1.5">
              {['12 events', '340 people'].map((s) => (
                <span key={s} className="truncate rounded-lg bg-white/10 px-2 py-1 text-[10px] font-bold ring-1 ring-white/15">{s}</span>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <span className={cn(ORG_ICON_TILE, 'h-7 w-7')}><Trophy size={13} /></span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] font-black text-slate-900 dark:text-slate-100">Inter-college meet</div>
                <div className="truncate text-[9px] text-slate-500 dark:text-slate-400">Registrations open</div>
              </div>
              <span className="shrink-0 rounded-full bg-brand-50 px-1.5 py-0.5 text-[9px] font-black text-brand-700 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30">Live</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-brand-600 px-2.5 py-1 text-[10px] font-bold text-white">Primary</span>
              <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">Secondary</span>
              <span className="text-[10px] font-bold text-brand-600 underline-offset-2 dark:text-brand-400">A link</span>
            </div>
          </div>
        </div>
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        The real sidebar, the mobile tab bar and every focus ring follow the same colour as you pick.
      </p>
    </div>
  );
}

function AppearanceSkeleton() {
  return (
    <section className={ORG_CARD} aria-label="Loading appearance">
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
        <Skeleton className="h-9 w-9" rounded="rounded-xl" />
        <span className="flex-1 space-y-1.5"><Skeleton className="h-3.5 w-36" /><Skeleton className="h-2.5 w-56 max-w-full" /></span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="space-y-5">
          <Skeleton className="h-3 w-4/5" />
          <div className="grid grid-cols-6 gap-2">
            {Array.from({ length: BRAND_PRESETS.length }, (_, i) => <Skeleton key={i} className="aspect-square w-full" rounded="rounded-xl" />)}
          </div>
          <div className="flex gap-2"><Skeleton className="h-10 w-10" rounded="rounded-full" /><Skeleton className="h-10 w-32" rounded="rounded-full" /></div>
          <Skeleton className="h-9 w-32" rounded="rounded-full" />
        </div>
        <Skeleton className="h-52 w-full" rounded="rounded-2xl" />
      </div>
    </section>
  );
}
