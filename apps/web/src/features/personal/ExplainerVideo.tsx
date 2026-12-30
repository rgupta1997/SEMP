import { useState } from 'react';
import { Play, X } from 'lucide-react';
import { Modal, cn } from '../../components/ui';
import { collapsedFlag } from '../../lib/browserStorage';
import { youtubeEmbed, youtubeId, youtubePoster } from '../../lib/youtube';
import { PERSONAL_NAVY, PILL_TEAL } from './styles';

// The platform explainer on My Game. VITE_EXPLAINER_VIDEO swaps the video without a code
// change (any YouTube link); set it to an empty value to hide the card. YouTube's player loads only once someone presses play, so
// the landing screen stays as light as it was.

const DEFAULT_VIDEO = 'https://youtu.be/XtT_TvJorrk';
const VIDEO_ID = youtubeId(import.meta.env.VITE_EXPLAINER_VIDEO ?? DEFAULT_VIDEO);
// Keyed by video, so publishing a new explainer shows the card again.
const HIDDEN_KEY = `semp_explainer_hidden:${VIDEO_ID}`;
const TITLE = 'How Sportagon EOS works';

export function useExplainer() {
  const [hidden, setHidden] = useState(() => collapsedFlag.get(HIDDEN_KEY));
  const [playing, setPlaying] = useState(false);
  return {
    available: !!VIDEO_ID,
    showCard: !!VIDEO_ID && !hidden,
    playing,
    play: () => setPlaying(true),
    stop: () => setPlaying(false),
    hide: () => { collapsedFlag.set(HIDDEN_KEY, true); setHidden(true); },
  };
}

export function ExplainerCard({ onPlay, onHide }: { onPlay: () => void; onHide: () => void }) {
  const [posterFailed, setPosterFailed] = useState(false);
  if (!VIDEO_ID) return null;
  return (
    <section aria-label="Platform video"
      className="relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900">
      <button type="button" onClick={onPlay} aria-label={`Play video: ${TITLE}`}
        className={cn('group relative aspect-video w-full shrink-0 overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] sm:w-64', PERSONAL_NAVY)}>
        {!posterFailed && (
          <img src={youtubePoster(VIDEO_ID)} alt="" onError={() => setPosterFailed(true)}
            className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105" />
        )}
        <span className="absolute inset-0 grid place-items-center bg-[#0a1630]/30 transition group-hover:bg-[#0a1630]/15" aria-hidden>
          <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--accent)] text-slate-950 shadow-lg shadow-black/30 transition group-hover:scale-110"><Play size={20} className="ml-0.5 fill-current" /></span>
        </span>
      </button>
      <div className="min-w-0 flex-1 p-4 sm:px-6 sm:pr-14">
        <div className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--accent-deep)] dark:text-[var(--accent)]">Start here</div>
        <h2 className="mt-0.5 text-lg font-black leading-tight text-slate-900 dark:text-slate-100">{TITLE}</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Watch a short walkthrough of the platform.</p>
        <button type="button" onClick={onPlay} className={cn(PILL_TEAL, 'mt-3')}><Play size={13} className="fill-current" aria-hidden />Watch video</button>
      </div>
      <button type="button" onClick={onHide} aria-label="Hide this video" title="Hide"
        className="absolute right-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-full bg-slate-950/50 text-white transition hover:bg-slate-950/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:bg-transparent sm:text-slate-400 sm:hover:bg-slate-100 sm:hover:text-slate-700 dark:sm:hover:bg-slate-800 dark:sm:hover:text-slate-200">
        <X size={16} aria-hidden />
      </button>
    </section>
  );
}

export function ExplainerPlayer({ onClose }: { onClose: () => void }) {
  if (!VIDEO_ID) return null;
  return (
    <Modal title={TITLE} onClose={onClose} size="4xl">
      <div className="aspect-video overflow-hidden rounded-xl bg-black">
        {/* YouTube refuses to play an embed that sends no referrer (error 153). */}
        <iframe src={youtubeEmbed(VIDEO_ID)} title={TITLE} className="h-full w-full border-0"
          referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen />
      </div>
    </Modal>
  );
}
