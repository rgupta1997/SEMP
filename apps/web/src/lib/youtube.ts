// YouTube links arrive in whatever shape someone copied: the address bar, the Share
// button, a Short, a live page, or the bare id. Everything downstream needs only the id.

const ID = /^[\w-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

/** The 11-character video id, or null when the value is empty or not a YouTube video. */
export function youtubeId(value: string | null | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (ID.test(v)) return v;
  let url: URL;
  try { url = new URL(v); } catch { return null; }
  const parts = url.pathname.split('/').filter(Boolean);
  const id = url.hostname === 'youtu.be' ? parts[0]
    : !HOSTS.has(url.hostname) ? null
      : parts[0] === 'watch' ? url.searchParams.get('v')
        : ['embed', 'shorts', 'live'].includes(parts[0] ?? '') ? parts[1] : null;
  return id && ID.test(id) ? id : null;
}

/** Player address: no tracking cookie until play, and "more videos" kept to our own channel. */
export const youtubeEmbed = (id: string) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
/** `hqdefault` exists for every video; the sharper `maxresdefault` does not. */
export const youtubePoster = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
