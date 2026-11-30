import { useEffect, useState } from 'react';
import { Award, BadgeCheck, CalendarCheck, Lock, Medal, ShieldCheck, Swords, Trophy } from 'lucide-react';
import { api } from '../../lib/api';
import { BrandMark } from '../../components/BrandMark';
import { cn } from '../../components/ui';
import { PlayerBadge } from '../../features/personal/PlayerBadge';
import { ThemeToggle } from '../../components/ThemeToggle';

// Public sports profile (F-026 extension) - outside the app shell and outside auth,
// same reasoning as VerifyCertificatePage: a profile someone chose to make public is
// only actually public if a stranger with no account can open it.
//
// Built from the SAME Card/StatCard/Badge components the authenticated Sports
// Profile page uses, rather than a bespoke look - a public mirror of a page should
// look like it came from the same product, not a different one.
//
// v1 ships one fixed set of fields, chosen by us rather than the profile owner -
// identity plus the verified record, nothing that belongs to anyone else (no
// roster, no opponents' contacts) and nothing private (no email/phone). Letting the
// owner pick per-field is a v2, tracked as follow-up rather than built here.

interface PublicProfile {
  name: string;
  handle: string;
  sportagon_id: string | null;
  tagline: string | null;
  avatar_url: string | null;
  preferred_sports: string[];
  officiates: boolean;
  verified_contact: boolean;
  // Present only when the owner has also turned on "Show my stats publicly" -
  // public_profile alone gets you the identity card, not the playing record.
  stats?: {
    events: number; won: number; lost: number; drew: number;
    medals: { gold: number; silver: number; bronze: number };
    total_medals: number; awards: number;
  };
  achievements?: Array<{ title: string; medal: 'gold' | 'silver' | 'bronze' | null; date: string; sport: string | null }>;
}

const MEDAL_RING = {
  gold: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
  silver: 'bg-slate-200 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300',
  bronze: 'bg-orange-100 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400',
} as const;

const MEDAL_DISC = {
  gold: 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950',
  silver: 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800',
  bronze: 'bg-gradient-to-br from-orange-300 to-orange-500 text-orange-950',
} as const;
const MEDAL_TAG = {
  gold: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  silver: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  bronze: 'bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
} as const;
const HONOURS_PAGE = 8;

/** Titles read "7th place - Event - Sport · Discipline": split so the label is a chip and the event leads. */
function splitHonour(title: string, sport: string | null) {
  const parts = title.split(' - ').map((x) => x.trim()).filter(Boolean);
  const label = parts.length > 1 ? parts[0] : title;
  const event = parts.length > 2 ? parts.slice(1, -1).join(' - ') : parts[1] ?? title;
  const detail = parts.length > 2 ? parts[parts.length - 1] : sport ?? '';
  const rank = label.match(/^(\d+)(st|nd|rd|th)\b/i)?.[1] ?? null;
  return { label, event, detail, rank };
}

function RecordTile({ icon: Icon, tone, value, label, children }: { icon: typeof Medal; tone: string; value: React.ReactNode; label: string; children?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <span className={cn('absolute inset-x-0 top-0 h-1', tone)} aria-hidden />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[26px] font-black leading-none tabular-nums text-slate-900 dark:text-slate-100">{value}</span>
        <span className={cn('grid h-8 w-8 place-items-center rounded-lg text-white', tone)} aria-hidden><Icon size={15} /></span>
      </div>
      <div className="mt-1 text-[12px] font-bold text-slate-500 dark:text-slate-400">{label}</div>
      {children}
    </div>
  );
}

const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

// The handle arrives as a PROP, not from useParams: this page renders outside the
// <Route> tree (ahead of every auth check), so there is no route context to read
// params from - useParams would silently hand back undefined.
export function PublicProfilePage({ handle }: { handle?: string }) {
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!handle) return;
    let live = true;
    setProfile(null); setNotFound(false); setFailed(false);
    api<PublicProfile>('GET', `/public/profiles/${handle}`)
      .then((p) => { if (live) setProfile(p); })
      .catch((e) => { if (!live) return; if (e?.status === 404) setNotFound(true); else setFailed(true); });
    return () => { live = false; };
  }, [handle]);

  // The chrome around it - logo, theme toggle - renders the same way whatever
  // state the page is in, so a slow connection reads as "this app is loading a
  // page" rather than "did this link even go anywhere real". Only the content
  // underneath it changes. Backgrounds use the app's own --canvas token in light
  // mode (that token has no dark variant of its own, so dark mode falls back to
  // the same slate-950 every other Tailwind-styled page in this product uses).
  const Shell = ({ children }: { children: React.ReactNode }) => (
    <div className="flex min-h-screen flex-col bg-[var(--canvas)] dark:bg-slate-950">
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--line)] bg-white px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <BrandMark height={22} />
        <ThemeToggle />
      </header>
      {children}
    </div>
  );

  if (!handle || notFound) {
    return (
      <Shell>
        <main className="mx-auto flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <ShieldCheck size={24} aria-hidden />
          </div>
          <h1 className="mt-5 text-xl font-bold text-[var(--ink-2)] dark:text-slate-100">Profile not found</h1>
          <p className="mt-2 max-w-sm text-sm text-[var(--muted)] dark:text-slate-300">
            Either this handle does not exist, or its owner has not made their profile public.
          </p>
        </main>
      </Shell>
    );
  }

  if (failed) {
    return (
      <Shell>
        <main className="mx-auto flex flex-1 items-center justify-center px-6 text-center">
          <p className="max-w-sm text-sm text-[var(--muted)] dark:text-slate-300">
            We could not reach the profile service. That is a problem at our end - please try again shortly.
          </p>
        </main>
      </Shell>
    );
  }

  if (!profile) {
    return (
      <Shell>
        <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8 sm:px-6" aria-label="Loading profile">
          <div className="h-64 animate-pulse rounded-3xl bg-[#0a1630]/90" />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />)}</div>
          <div className="h-72 animate-pulse rounded-2xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />
        </main>
      </Shell>
    );
  }

  const p = profile;

  const st = p.stats;
  const played = st ? st.won + st.lost + st.drew : 0;
  const winPct = st && played ? Math.round((st.won / played) * 100) : null;
  const honours = p.achievements ?? [];
  const shownHonours = showAll ? honours : honours.slice(0, HONOURS_PAGE);

  return (
    <Shell>
      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
        {/* ---- the athlete card: who they are, as a player ---- */}
        <section className="relative overflow-hidden rounded-3xl bg-[#0a1630] text-white shadow-xl shadow-slate-900/20">
          {/* Kit stripes and a soft glow, the player-side look used on My Game. */}
          <svg aria-hidden viewBox="0 0 200 100" preserveAspectRatio="xMaxYMid slice" className="pointer-events-none absolute inset-0 h-full w-full">
            <polygon points="118,100 142,100 192,0 168,0" fill="#5CE1E6" opacity=".08" />
            <polygon points="148,100 155,100 205,0 198,0" fill="#5CE1E6" opacity=".16" />
          </svg>
          <div className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-[#5CE1E6]/15 blur-3xl" aria-hidden />
          <div className="relative flex flex-col items-center gap-4 px-5 pb-6 pt-8 text-center sm:flex-row sm:items-end sm:gap-6 sm:px-8 sm:text-left">
            {/* The player in the Sportagon hexagon, the same badge the app uses everywhere. */}
            <span className="relative shrink-0">
              <PlayerBadge name={p.name} photo={p.avatar_url} size="lg" />
              {p.verified_contact && <span className="absolute -bottom-0.5 left-1/2 grid h-6 w-6 -translate-x-1/2 place-items-center rounded-full bg-emerald-500 text-white ring-[3px] ring-[#0a1630]" title="Verified contact"><BadgeCheck size={12} /></span>}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-black uppercase tracking-[0.2em] text-[#5CE1E6]">{p.officiates ? 'Athlete · Official' : 'Athlete'}</div>
              <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-4xl">{p.name}</h1>
              {p.tagline && <p className="mt-1 text-sm italic text-white/70">"{p.tagline}"</p>}
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                {p.sportagon_id && <span className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-[11px] font-bold tracking-wide text-white ring-1 ring-white/15">{p.sportagon_id}</span>}
                {p.officiates && <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-200 ring-1 ring-amber-300/30"><Swords size={11} aria-hidden />Official</span>}
                {p.verified_contact && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-bold text-emerald-200 ring-1 ring-emerald-300/30"><ShieldCheck size={11} aria-hidden />Verified contact</span>}
              </div>
            </div>
          </div>
          {p.preferred_sports.length > 0 && (
            <div className="relative flex flex-wrap justify-center gap-1.5 border-t border-white/10 bg-black/15 px-5 py-3 sm:justify-start sm:px-8">
              <span className="mr-1 self-center text-[10px] font-black uppercase tracking-[0.16em] text-white/50">Plays</span>
              {p.preferred_sports.map((sp) => <span key={sp} className="rounded-full bg-white/10 px-2.5 py-0.5 text-[12px] font-semibold text-white/90 ring-1 ring-white/10">{sp}</span>)}
            </div>
          )}
        </section>

        {st && p.achievements ? (
          <>
            {/* ---- the verified record ---- */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <RecordTile icon={CalendarCheck} tone="bg-sky-500" value={st.events} label="Verified events" />
              <RecordTile icon={Swords} tone="bg-brand-600" value={winPct === null ? '-' : `${winPct}%`} label="Win rate">
                {played > 0 && (
                  <>
                    <span className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" title={`${st.won} won, ${st.drew} drawn, ${st.lost} lost`}>
                      <span className="bg-emerald-500" style={{ width: `${(st.won / played) * 100}%` }} />
                      <span className="bg-slate-300 dark:bg-slate-600" style={{ width: `${(st.drew / played) * 100}%` }} />
                      <span className="bg-rose-400" style={{ width: `${(st.lost / played) * 100}%` }} />
                    </span>
                    <span className="mt-1 block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">{st.won}W · {st.drew}D · {st.lost}L</span>
                  </>
                )}
              </RecordTile>
              <RecordTile icon={Medal} tone="bg-amber-400" value={st.total_medals} label="Medals">
                <span className="mt-2 flex gap-1">
                  {(['gold', 'silver', 'bronze'] as const).map((m) => (
                    <span key={m} title={`${st.medals[m]} ${m}`} className={cn('grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-black tabular-nums', st.medals[m] ? MEDAL_DISC[m] : 'bg-slate-100 text-slate-300 dark:bg-slate-800 dark:text-slate-600')}>{st.medals[m]}</span>
                  ))}
                </span>
              </RecordTile>
              <RecordTile icon={Award} tone="bg-violet-500" value={st.awards} label="Awards" />
            </div>

            {/* ---- honours: medals and placings, each tied to a verified result ---- */}
            <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
              <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300" aria-hidden><Trophy size={17} /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Honours</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{honours.length} on record, each tied to a verified result</p>
                </div>
              </div>
              {honours.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-slate-400"><Trophy size={22} aria-hidden />Nothing verified yet.</div>
              ) : (
                <>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {shownHonours.map((h, i) => {
                      const t = splitHonour(h.title, h.sport);
                      return (
                        <li key={i} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                          <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-full shadow-sm', h.medal ? MEDAL_DISC[h.medal] : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300')} aria-hidden>
                            {h.medal ? <Medal size={17} /> : <span className="text-[11px] font-black">{t.rank ?? '★'}</span>}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide', h.medal ? MEDAL_TAG[h.medal] : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>{t.label}</span>
                              <span className="truncate text-[13.5px] font-bold text-slate-900 dark:text-slate-100" title={t.event}>{t.event}</span>
                            </div>
                            <div className="mt-0.5 truncate text-[11.5px] text-slate-500 dark:text-slate-400">
                              {[t.detail, new Date(h.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {honours.length > HONOURS_PAGE && (
                    <div className="border-t border-slate-100 p-3 text-center dark:border-slate-800">
                      <button type="button" onClick={() => setShowAll((v) => !v)}
                        className="rounded-full px-4 py-1.5 text-xs font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800">
                        {showAll ? 'Show fewer' : `Show all ${honours.length}`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        ) : (
          <div className="flex items-center gap-3 rounded-2xl bg-white p-4 text-sm text-slate-500 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800">
            <Lock size={16} className="shrink-0 text-slate-400" aria-hidden />This player keeps their verified stats private.
          </div>
        )}

        <p className="flex items-center justify-center gap-1.5 pt-1 text-center text-[11px] text-slate-400 dark:text-slate-500">
          <ShieldCheck size={12} aria-hidden />This record is verified by Sportagon and cannot be edited by its owner.
        </p>
      </main>
    </Shell>
  );
}
