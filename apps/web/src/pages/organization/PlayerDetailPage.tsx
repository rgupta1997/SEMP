import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, BadgeCheck, Building2, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, Copy, Fingerprint, Hash, Layers, Lock, Mail, Medal, PenLine, Phone, Swords, Trophy, UserRound } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { useApi } from '../../lib/hooks';
import { usePageTitle } from '../../lib/pageTitle';
import { titleCase } from '../../lib/format';
import { EmptyState, cn, toast } from '../../components/ui';
import { ORG_CARD, OrgCardHead } from '../../features/organization/OrgParts';

// One player, as their institution sees them (PG-21b).
//
// The page is built around a line the product cannot afford to blur: what the
// player says about themselves, and what locked scorecards said about them. The
// first is editable and belongs to them. The second is not editable by anybody -
// not the player, not the institution, not an administrator who would rather it
// read differently - and the page says so in as many words.

interface Profile {
  person: {
    id: string; name: string; email: string | null; phone: string | null;
    sportagon_id: string | null; handle: string | null; tagline: string | null;
    preferred_sports: string[]; avatar_url: string | null;
  };
  // Matches records.routes.ts's loadProfile().
  stats?: {
    medals?: { gold: number; silver: number; bronze: number };
    awards?: number;
    won?: number; lost?: number; drew?: number;
    events?: number;
  };
  timeline?: Array<{ id: string; date: string; title: string; kind: string; verified: boolean }>;
}

const MEDAL = {
  gold: 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950',
  silver: 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800',
  bronze: 'bg-gradient-to-br from-orange-300 to-orange-500 text-orange-950',
} as const;
const RESULT: Record<string, string> = {
  won: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30',
  lost: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30',
  drew: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
};
const PAGE = 12;

/** Timeline titles end " - Won" / " - Lost" / " - Drew"; split so the result can be a chip. */
function splitEntry(title: string) {
  const m = title.match(/^(.*)\s-\s(Won|Lost|Drew|Drawn)$/i);
  if (!m) return { text: title, result: null as string | null };
  const r = m[2].toLowerCase();
  return { text: m[1], result: r === 'drawn' ? 'drew' : r };
}

function Line({ icon: Icon, label, children }: { icon: typeof Mail; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" aria-hidden><Icon size={14} /></span>
      <span className="w-28 shrink-0 text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{children}</span>
    </div>
  );
}
const NotSet = ({ children = 'Not set' }: { children?: ReactNode }) => <span className="font-medium text-slate-400">{children}</span>;

export function PlayerDetailPage() {
  const { orgId = '', userId = '' } = useParams();
  const { ctx } = useAuth();
  const { data, isLoading, error } = useApi<Profile>(userId ? `/people/${userId}/profile` : null);
  // The membership row carries what the INSTITUTION knows: roll number, units,
  // whether they have been verified. That is org-scoped and does not belong on the
  // person's own record.
  const { data: people = [] } = useApi<any[]>(orgId ? `/organizations/${orgId}/people` : null);
  const member = people.find((p) => p.user_id === userId);
  const [shown, setShown] = useState(PAGE);
  usePageTitle(data?.person.name ?? 'Player');
  const back = `/organizations/${orgId}/students`;

  const BackLink = (
    <Link to={back} aria-label="Back to people" title="Back to people"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
      <ChevronLeft size={17} aria-hidden />
    </Link>
  );

  if (isLoading) return <PlayerSkeleton />;
  if (error) {
    return (
      <div className="space-y-4">
        {BackLink}
        <EmptyState icon="🔒" title="You cannot open this record"
          description={(error as any).message ?? 'You can only open the record of someone in an institution you belong to.'} />
      </div>
    );
  }
  if (!data) return null;

  const p = data.person;
  const medals = data.stats?.medals ?? { gold: 0, silver: 0, bronze: 0 };
  const o = { won: data.stats?.won ?? 0, lost: data.stats?.lost ?? 0, drew: data.stats?.drew ?? 0 };
  const played = o.won + o.lost + o.drew;
  const winPct = played ? Math.round((o.won / played) * 100) : null;
  const medalCount = medals.gold + medals.silver + medals.bronze;
  const isSelf = ctx?.user?.id === userId;
  const initials = p.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const verification: string | undefined = member?.verification;
  // Campus first; the rest fold behind "+N more" so a busy player doesn't push the page down.
  const units: Array<{ id: string; name: string; type: string }> = [...(member?.units ?? [])].sort((a: any, b: any) => Number(b.type === 'campus') - Number(a.type === 'campus'));
  const timeline = data.timeline ?? [];

  return (
    <div className="space-y-4 pb-16">
      {/* ---- header: where this sits in the org, and the quick actions ---- */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {BackLink}
        <nav className="min-w-0 flex-1 text-xs font-semibold text-slate-500 dark:text-slate-400" aria-label="Breadcrumb">
          <Link to={back} className="hover:text-brand-700 dark:hover:text-brand-300">People</Link>
          <span className="mx-1.5 text-slate-300 dark:text-slate-600">/</span>
          <span className="text-slate-800 dark:text-slate-200">{p.name}</span>
        </nav>
        {p.email && (
          <a href={`mailto:${p.email}`} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
            <Mail size={14} aria-hidden />Email
          </a>
        )}
      </div>

      {/* ---- the member record: who they are to this organisation ---- */}
      <section className={cn(ORG_CARD, 'grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]')}>
        <div className="relative flex items-center gap-3 overflow-hidden bg-gradient-to-br from-brand-50 via-white to-white px-4 py-3 sm:px-5 dark:from-brand-500/15 dark:via-slate-900 dark:to-slate-900">
          <div className="pointer-events-none absolute inset-0 opacity-80 [background-image:radial-gradient(var(--color-brand-300,#93c5fd)_1.2px,transparent_1.2px)] [background-size:14px_14px] dark:opacity-20" aria-hidden />
          <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-base font-black text-white shadow-md shadow-brand-900/20 ring-2 ring-white dark:ring-slate-900" aria-hidden>
            {p.avatar_url ? <img src={p.avatar_url} alt="" className="h-full w-full rounded-xl object-cover" /> : initials}
            {verification === 'verified' && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-emerald-500 text-white ring-2 ring-white dark:ring-slate-900" title="Verified"><BadgeCheck size={11} /></span>}
          </span>
          <div className="relative min-w-0 flex-1">
            <h1 className="truncate text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">{p.name}</h1>
            {p.tagline && <p className="truncate text-[13px] italic text-slate-500 dark:text-slate-400">"{p.tagline}"</p>}
            <div className="mt-1 flex flex-wrap gap-1.5">
              {member?.role && <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-brand-700 ring-1 ring-brand-200 dark:bg-slate-900 dark:text-brand-200 dark:ring-brand-500/30"><UserRound size={11} aria-hidden />{titleCase(member.role)}</span>}
              {member?.status && <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"><span className={cn('h-1.5 w-1.5 rounded-full', member.status === 'active' ? 'bg-emerald-500' : 'bg-amber-500')} aria-hidden />{titleCase(member.status)}</span>}
              {verification && verification !== 'verified' && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 ring-1 ring-amber-200">{titleCase(verification)}</span>}
            </div>
          </div>
        </div>
        {/* Facts the institution holds about them, not things the player wrote. */}
        <dl className="grid grid-cols-2 content-center gap-x-4 gap-y-3 border-slate-100 px-4 py-3 max-lg:border-t sm:px-5 lg:border-l dark:border-slate-800">
          <Fact icon={Fingerprint} label="Sportagon ID">
            {p.sportagon_id ? (
              <button type="button" title="Copy" onClick={async () => { try { await navigator.clipboard.writeText(p.sportagon_id!); toast.success('ID copied'); } catch { /* clipboard blocked */ } }}
                className="inline-flex items-center gap-1 font-mono text-[12px] font-bold text-brand-700 hover:underline dark:text-brand-300">{p.sportagon_id}<Copy size={10} aria-hidden /></button>
            ) : <NotSet>-</NotSet>}
          </Fact>
          <Fact icon={Hash} label="Member code">{member?.member_code ? <span className="font-mono text-[12px]">{member.member_code}</span> : <NotSet>Not given</NotSet>}</Fact>
          <Fact icon={Phone} label="Phone">{p.phone ?? <NotSet>-</NotSet>}</Fact>
          <Fact icon={Trophy} label="Plays">{member?.sports ? `${member.sports} ${member.sports === 1 ? 'sport' : 'sports'}` : <NotSet>-</NotSet>}</Fact>
          <Fact icon={Mail} label="Email" wide>{p.email ? <a href={`mailto:${p.email}`} className="truncate hover:text-brand-700 hover:underline dark:hover:text-brand-300">{p.email}</a> : <NotSet>-</NotSet>}</Fact>
        </dl>
        {units.length > 0 && <UnitStrip units={units} />}
      </section>

      {/* ---- headline numbers: locked results only ---- */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Tile icon={CalendarRange} tone="bg-sky-500 text-white" value={data.stats?.events ?? 0} label="Events played" />
        <Tile icon={Swords} tone="bg-brand-600 text-white" value={played} label="Matches">
          {played > 0 && (
            <span className="flex h-1.5 overflow-hidden rounded-full" title={`${o.won} won, ${o.drew} drawn, ${o.lost} lost`}>
              <span className="bg-emerald-500" style={{ width: `${(o.won / played) * 100}%` }} />
              <span className="bg-slate-300 dark:bg-slate-600" style={{ width: `${(o.drew / played) * 100}%` }} />
              <span className="bg-rose-400" style={{ width: `${(o.lost / played) * 100}%` }} />
            </span>
          )}
          {played > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-x-2.5 text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />{o.won} won</span>
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600" aria-hidden />{o.drew} drawn</span>
              <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden />{o.lost} lost</span>
            </span>
          )}
        </Tile>
        <Tile icon={Trophy} tone="bg-emerald-500 text-white" value={winPct === null ? '-' : `${winPct}%`} label={`Win rate · ${o.won}W ${o.lost}L ${o.drew}D`} />
        <Tile icon={Medal} tone="bg-amber-400 text-amber-950" value={medalCount} label="Medals">
          <span className="flex gap-1">
            {(['gold', 'silver', 'bronze'] as const).map((m) => (
              <span key={m} title={`${medals[m]} ${m}`} className={cn('grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-black tabular-nums', medals[m] ? MEDAL[m] : 'bg-slate-100 text-slate-300 dark:bg-slate-800 dark:text-slate-600')}>{medals[m]}</span>
            ))}
          </span>
        </Tile>
      </div>
      <p className="-mt-1 px-1 text-[11px] text-slate-400">From locked results only. Being entered into an event is not the same as playing in it, so these can read lower than the directory.</p>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* What the player says about themselves. */}
        <section className={ORG_CARD}>
          <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200" aria-hidden><PenLine size={16} /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Their profile</h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">{isSelf ? 'Yours to change, from your sports profile' : 'Theirs to change - you can see it, not edit it'}</p>
            </div>
            <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">Player edits</span>
          </div>
          <div className="divide-y divide-slate-100 px-4 sm:px-5 dark:divide-slate-800">
            <Line icon={PenLine} label="Tagline">{p.tagline || <NotSet />}</Line>
            <Line icon={Trophy} label="Favourite sports">{p.preferred_sports?.length ? p.preferred_sports.join(', ') : <NotSet />}</Line>
            <Line icon={Award} label="Public page">{p.handle ? <span className="font-mono text-xs">/p/{p.handle}</span> : <NotSet>Not published</NotSet>}</Line>
            <Line icon={Mail} label="Email">{p.email || <NotSet />}</Line>
            <Line icon={Phone} label="Phone">{p.phone || <NotSet />}</Line>
          </div>
        </section>

        {/* What locked scorecards say about them. */}
        <section className={ORG_CARD}>
          <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300" aria-hidden><Lock size={16} /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Verified record</h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">Written by locked scorecards - nobody can edit it</p>
            </div>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">Locked</span>
          </div>
          <div className="grid grid-cols-3 gap-2 p-4 sm:p-5">
            {(['gold', 'silver', 'bronze'] as const).map((m) => (
              <div key={m} className="flex flex-col items-center gap-1.5 rounded-xl bg-slate-50 py-3 dark:bg-slate-800/40">
                <span className={cn('grid h-10 w-10 place-items-center rounded-full text-base font-black tabular-nums shadow-sm', MEDAL[m])}>{medals[m]}</span>
                <span className="text-[11px] font-bold capitalize text-slate-500 dark:text-slate-400">{m}</span>
              </div>
            ))}
          </div>
          <div className="space-y-2 border-t border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-bold text-slate-700 dark:text-slate-200">Match record</span>
              <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">{o.won}W · {o.lost}L · {o.drew}D</span>
            </div>
            <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              {played > 0 && <>
                <span className="rounded-l-full bg-emerald-500" style={{ width: `${(o.won / played) * 100}%` }} title={`${o.won} won`} />
                <span className="bg-slate-300 dark:bg-slate-600" style={{ width: `${(o.drew / played) * 100}%` }} title={`${o.drew} drawn`} />
                <span className="rounded-r-full bg-rose-400" style={{ width: `${(o.lost / played) * 100}%` }} title={`${o.lost} lost`} />
              </>}
            </div>
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-bold text-slate-700 dark:text-slate-200">Awards</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-black tabular-nums text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"><Award size={11} aria-hidden />{data.stats?.awards ?? 0}</span>
            </div>
          </div>
        </section>
      </div>

      {/* ---- the entries themselves ---- */}
      <section className={ORG_CARD}>
        <OrgCardHead icon={Swords} title="Match history" sub={`${timeline.length} ${timeline.length === 1 ? 'entry' : 'entries'}, written when each scorecard locked`} />
        {timeline.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">Nothing yet. Entries appear when a scorecard locks.</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {timeline.slice(0, shown).map((e) => {
                const { text, result } = splitEntry(e.title);
                const d = new Date(e.date);
                return (
                  <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-slate-50/70 sm:px-5 dark:hover:bg-slate-800/30">
                    <span className="w-11 shrink-0 overflow-hidden rounded-lg text-center ring-1 ring-slate-200 dark:ring-slate-700" aria-hidden>
                      <span className="block bg-slate-100 py-px text-[9px] font-black uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-400">{d.toLocaleString('en-GB', { month: 'short' })}</span>
                      <span className="block py-0.5 text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{d.getDate()}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100" title={text}>{text}</span>
                      {/* Provisional rows sit on the same list, badged - hiding them would make
                          the page disagree with what the player saw on their own profile. */}
                      <span className={cn('text-[10px] font-bold uppercase tracking-wide', e.verified ? 'text-slate-400' : 'text-amber-600 dark:text-amber-400')}>{e.verified ? 'Verified' : 'Provisional'} · {d.getFullYear()}</span>
                    </span>
                    {result && <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-black capitalize ring-1', RESULT[result])}>{result === 'drew' ? 'Drew' : result}</span>}
                  </li>
                );
              })}
            </ul>
            {timeline.length > shown && (
              <div className="border-t border-slate-100 p-3 text-center dark:border-slate-800">
                <button type="button" onClick={() => setShown((n) => n + PAGE)}
                  className="rounded-full px-4 py-1.5 text-xs font-bold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-50 dark:text-brand-200 dark:ring-brand-500/30">
                  Show {Math.min(PAGE, timeline.length - shown)} more of {timeline.length - shown}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Tile({ icon: Icon, tone, value, label, children }: { icon: typeof Mail; tone: string; value: ReactNode; label: string; children?: ReactNode }) {
  return (
    <div className={cn(ORG_CARD, 'p-3 sm:p-4')}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xl font-black tabular-nums tracking-tight text-slate-900 sm:text-3xl dark:text-slate-100">{value}</span>
        <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg sm:h-9 sm:w-9 sm:rounded-xl', tone)} aria-hidden><Icon size={16} /></span>
      </div>
      <div className="mt-1 truncate text-[11px] font-bold text-slate-500 sm:text-xs dark:text-slate-400">{label}</div>
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}

function Fact({ icon: Icon, label, children, wide }: { icon: typeof Mail; label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2.5', wide && 'col-span-2')}>
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" aria-hidden><Icon size={13} /></span>
      <div className="min-w-0">
        <dt className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">{label}</dt>
        <dd className="flex min-w-0 truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{children}</dd>
      </div>
    </div>
  );
}

/** Every unit up front; only when they overflow two lines does a "Show all" toggle appear. */
/** Units as campus + its teams. Teams follow the campus listed before them (the list is campus-first). */
function campusGroups(units: Array<{ id: string; name: string; type: string }>) {
  const out: Array<{ key: string; campus: string | null; teams: string[] }> = [];
  for (const u of units) {
    if (u.type === 'campus') out.push({ key: u.id, campus: u.name, teams: [] });
    else if (out.length) out[out.length - 1].teams.push(u.name);
    else out.push({ key: u.id, campus: null, teams: [u.name] });
  }
  return out;
}

function UnitStrip({ units }: { units: Array<{ id: string; name: string; type: string }> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflows(el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [units.length]);
  return (
    <div className="flex items-start gap-2 border-t border-slate-100 px-4 py-2.5 sm:px-5 lg:col-span-2 dark:border-slate-800">
      <span className="mt-1 shrink-0 text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Placed in</span>
      <div ref={ref} className={cn('min-w-0 flex-1 space-y-1.5', !open && 'max-h-[3.6rem] overflow-hidden')}>
        {campusGroups(units).map((g) => (
          <div key={g.key} className="flex min-w-0 items-start gap-2 text-[13px]">
            {g.campus && (
              <span className="inline-flex shrink-0 items-center gap-1 font-bold text-slate-900 dark:text-slate-100">
                <Building2 size={13} className="text-brand-600 dark:text-brand-300" aria-hidden />{g.campus}
              </span>
            )}
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-slate-600 dark:text-slate-300">
              {g.teams.map((t, i) => (
                <span key={t + i} className="inline-flex items-center gap-1.5">
                  {i > 0 && <span className="h-1 w-1 rounded-full bg-slate-300 dark:bg-slate-600" aria-hidden />}{t}
                </span>
              ))}
              {g.teams.length === 0 && <span className="text-slate-400">Whole {g.campus ? 'campus' : 'organisation'}</span>}
            </span>
          </div>
        ))}
      </div>
      {(overflows || open) && (
        <button type="button" onClick={() => setOpen((v) => !v)}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-300 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-600">
          {open ? 'Less' : 'Show all'}<ChevronDown size={11} className={cn('transition', open && 'rotate-180')} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Loading stand-in shaped like the page: header, member record, four figures, two cards, history. */
function PlayerSkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="space-y-4 pb-16" aria-label="Loading the player">
      <div className="flex items-center gap-3"><span className="h-9 w-9 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" /><span className={cn('h-3 w-40', bar)} /></div>
      <div className={cn(ORG_CARD, 'grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]')}>
        <div className="flex items-center gap-3 bg-brand-50/60 px-5 py-4 dark:bg-brand-500/10">
          <span className="h-12 w-12 animate-pulse rounded-xl bg-brand-200/70 dark:bg-brand-500/30" />
          <span className="flex-1 space-y-2"><span className={cn('block h-4 w-40', bar)} /><span className={cn('block h-3 w-56 max-w-full', bar)} /><span className={cn('block h-4 w-32 rounded-full', bar)} /></span>
        </div>
        <div className="grid grid-cols-2 gap-3 px-5 py-4 sm:grid-cols-3">
          {[0, 1, 2, 3, 4].map((i) => <span key={i} className="flex items-center gap-2"><span className="h-7 w-7 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" /><span className="flex-1 space-y-1.5"><span className={cn('block h-2 w-14', bar)} /><span className={cn('block h-3 w-20', bar)} /></span></span>)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={cn(ORG_CARD, 'h-24 animate-pulse')} />)}</div>
      <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((i) => <div key={i} className={cn(ORG_CARD, 'h-64 animate-pulse')} />)}</div>
      <div className={cn(ORG_CARD, 'p-5')}>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 py-2.5"><span className="h-10 w-11 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" /><span className={cn('h-3.5 flex-1', bar)} /><span className={cn('h-5 w-12 rounded-full', bar)} /></div>
        ))}
      </div>
    </div>
  );
}
