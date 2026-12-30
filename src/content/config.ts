import { defineCollection, z } from 'astro:content';

// Keep civil dates and clocks as text. UTC midnight can fall on the previous Lee County day.
const localClock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const eventSession = z.object({
  date: z.string().date(), start: localClock.optional(), end: localClock.optional()
}).strict().refine(row => !row.end || (!!row.start && row.start !== row.end), {
  message: 'A session end needs a distinct start time'
});

const articles = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    newsEndsOn: z.string().date().optional(),
    updatedDate: z.coerce.date().optional(),
    draft: z.boolean().default(false),
    featured: z.boolean().default(false),
    pinned: z.boolean().default(false),
    ticker: z.boolean().default(false),
    tickerRank: z.number().int().min(1).max(5).optional(),
    category: z.string(),
    tags: z.array(z.string()).default([]),
    excerpt: z.string(),
    coverImage: z.string().optional().nullable(),
    author: z.string().default('LeeScoop'),

    // LeeScoop keeps one collection for now. `contentKind` controls display.
    contentKind: z.enum(['event', 'news']).default('event'),
    sourceType: z.enum(['official', 'community', 'news', 'local']).default('official'),
    contentType: z.enum(['brief', 'standard', 'guide']).default('brief'),

    // Event fields.
    eventDate: z.coerce.date().optional(),
    eventEndDate: z.coerce.date().optional(),
    eventTime: z.string().optional(),
    eventSchedule: z.enum(['select', 'continuous']).optional(),
    eventStatus: z.enum(['sold-out', 'cancelled']).optional(),
    eventSessions: z.array(eventSession).min(1).refine(rows => rows.every((row, index) => {
      const previous = rows[index - 1];
      return !previous || previous.date < row.date ||
        (previous.date === row.date && !!previous.start && !!row.start && previous.start < row.start);
    }), 'Sessions must be ordered, with unique dates and start times').optional(),
    city: z.string().optional(),
    location: z.string().optional(),
    venue: z.string().optional(),
    address: z.string().optional(),
    mapStops: z.array(z.object({
      venue: z.string().min(1), town: z.string().min(1), address: z.string().min(1),
      label: z.string().min(1), sourceUrl: z.string().url().startsWith('https://'),
      date: z.string().date().optional(), time: z.string().optional(), cost: z.string().optional()
    })).optional(),
    audience: z.string().optional(),
    cost: z.string().optional(),

    // Source fields.
    sourceName: z.string().optional(),
    sourceUrl: z.string().url().optional(),
    sourceImageUrl: z.string().url().optional(),
    sourceUrlScope: z.enum(['item', 'collection']).optional(),
    sourceEventTitle: z.string().optional(),
    sourceEventStart: z.string().optional(),
    verificationUrl: z.string().url().optional()
  })
});

export const collections = { articles };
