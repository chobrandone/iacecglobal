import { seedImagePath, seedImages, type SeedImageKey } from './images';

/**
 * Real photographs from an IACEC teacher-training event, in public/media/photos.
 * They replace the AI images wherever the picture fits the text. Pages about children,
 * families and sponsorship keep the AI images, because none of these photos show children.
 */
export const photos = {
  'training-event-01': 'Participants holding their certificates with members of the IACEC team',
  'training-event-02': 'Group photo of the IACEC team and participants at a training event',
  'training-event-03': 'Participants listening during an IACEC training session',
  'training-event-04': 'A full room of participants at an IACEC training event',
  'training-event-05': 'Participants following a session and taking notes at an IACEC training event',
  'training-event-06': 'Teachers taking notes during an IACEC training workshop',
  'training-event-07': 'A wide view of the room during an IACEC conference session',
  'training-event-08': 'Participants showing their certificates at the end of an IACEC training',
  'training-event-09': 'Teachers listening to a speaker at an IACEC training workshop',
  'training-event-10': 'Members of the IACEC team in their team shirts',
  'training-event-11': 'Parents and teachers attending an IACEC forum',
  'training-event-12': 'The IACEC team standing together at a training event',
  'training-event-13': 'Participants seated during an IACEC conference session',
  'training-event-14': 'The IACEC team in a semicircle at the close of a training',
  'training-event-15': 'Participants celebrating with their certificates at an IACEC training',
  'training-event-16': 'Group photo of the IACEC team in their team shirts',
  'training-event-17': 'A participant speaking during an IACEC workshop',
  'training-event-18': 'A speaker addressing teachers at an IACEC training',
  'training-event-19': 'A speaker sharing with participants at an IACEC training',
  'training-event-20': 'Two speakers leading a session at an IACEC training',
  'training-event-21': 'A participant sharing her experience during an IACEC training',
  'training-event-22': 'Members of the IACEC team at the facilitators’ table',
  'training-event-23': 'Participants and facilitators with their certificates after an IACEC training',
  'training-event-24': 'Certificate presentation at an IACEC training',
  'training-event-25': 'IACEC volunteers and team members at a training event',
} as const;

export type PhotoKey = keyof typeof photos;

export const photoPath = (key: PhotoKey) => `/media/photos/${key}.webp`;

/** Which AI image each page swaps for a photo. '' is the home page. */
export const pagePhotos: Record<string, Partial<Record<SeedImageKey, PhotoKey>>> = {
  // A group photo leads the home page. Its frame is portrait, so it takes the portrait one.
  '': { hero: 'training-event-02', educator: 'training-event-16', training: 'training-event-06' },
  about: { community: 'training-event-04', educator: 'training-event-19' },
  'mission-vision-values': { educator: 'training-event-20' },
  programmes: { training: 'training-event-03' },
  educators: { training: 'training-event-05', educator: 'training-event-22' },
  partners: { conference: 'training-event-15', volunteers: 'training-event-23' },
  volunteer: { volunteers: 'training-event-25' },
  contact: { community: 'training-event-10' },
  // The newsroom pages share one banner.
  news: { conference: 'training-event-13' },
  events: { conference: 'training-event-13' },
  resources: { conference: 'training-event-13' },
};

/** Programme cover photos, by programme slug. */
export const programmePhotos: Record<string, PhotoKey> = {
  'teacher-training-in-biblical-integration': 'training-event-09',
  'lifestyle-evangelism-workshop': 'training-event-17',
  'christian-parents-and-teachers-forum': 'training-event-11',
  'conferences-and-seminars': 'training-event-07',
  'school-and-church-partnerships': 'training-event-01',
};

/** News article cover photos, by article slug. */
export const newsPhotos: Record<string, PhotoKey> = {
  'teacher-training-biblical-integration': 'training-event-05',
};

/**
 * Returns a copy of section content with each swapped image replaced. An alt text is only
 * replaced when it is still the AI image's own, so wording an admin changed is kept.
 */
export function swapImages<T>(content: T, swaps: Partial<Record<SeedImageKey, PhotoKey>>): T {
  const bySrc = new Map(Object.entries(swaps).map(([from, to]) => [seedImagePath(from as SeedImageKey), { from: from as SeedImageKey, to: to as PhotoKey }]));
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const entries = Object.entries(node).map(([k, v]) => [k, walk(v)] as const);
    const copy = Object.fromEntries(entries) as Record<string, unknown>;
    const swap = typeof copy.src === 'string' ? bySrc.get(copy.src) : undefined;
    if (swap) {
      copy.src = photoPath(swap.to);
      if (!copy.alt || copy.alt === seedImages[swap.from].alt) copy.alt = photos[swap.to];
    }
    return copy;
  };
  return walk(content) as T;
}
