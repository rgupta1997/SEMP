import { describe, expect, it } from 'vitest';
import { youtubeId } from './youtube';

const ID = 'aB3-_xYz019';

describe('youtubeId', () => {
  it.each([
    ID,
    `  ${ID} `,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?app=desktop&v=${ID}&t=12s`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=share-token`,
    `https://www.youtube.com/embed/${ID}`,
    `https://youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
  ])('reads %s', (v) => expect(youtubeId(v)).toBe(ID));

  it.each([undefined, null, '', 'not a link', 'https://vimeo.com/12345678901', `https://evil.example/watch?v=${ID}`,
    'https://www.youtube.com/@sportagon', 'https://www.youtube.com/watch?v=short'])('rejects %s', (v) => expect(youtubeId(v)).toBeNull());
});
