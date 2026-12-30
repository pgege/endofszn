import { BadRequestException, Injectable } from '@nestjs/common';
import { CATALOGUE, EVENT_TYPES, type Channel, type EventType, type Frequency } from '@endofszn/messaging-contract';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';
import type { Rule } from '../generated/prisma/client';

export interface EffectivePreference {
  inApp: boolean;
  email: boolean;
  frequency: Frequency;
}

const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 22:00');
export const quietHoursInput = z.object({
  start: TIME,
  end: TIME,
  timeZone: z.string().refine(zone => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Use a time zone such as America/Toronto'),
});

export const preferenceInput = z.object({
  eventType: z.enum(EVENT_TYPES as [EventType, ...EventType[]]).refine(type => CATALOGUE[type].alertable, 'You can’t be notified about this event'),
  inApp: z.boolean(),
  email: z.boolean(),
  frequency: z.enum(['instant', 'hourly', 'daily']),
});

/** Each person's choices about how they hear about each kind of event, and their quiet hours, per store. */
@Injectable()
export class PreferencesService {
  constructor(private prisma: PrismaService) {}

  /**
   * How a rule reaches one person. For the built-in alerts (each person's own, in Settings > Notifications) their
   * choice decides, or the rule when they haven't chosen. A store alert someone set up keeps its channels and
   * frequency: a person can switch a channel off for themselves (their choice for that event), never add one.
   */
  async effective(store: string, userId: string, rule: Rule): Promise<EffectivePreference> {
    const saved = await this.prisma.preference.findUnique({ where: { store_userId_eventType: { store, userId, eventType: rule.eventType } } });
    const channels = rule.channels as Channel[];
    if (!rule.builtInKey) {
      return { inApp: channels.includes('in_app') && (saved?.inApp ?? true), email: channels.includes('email') && (saved?.email ?? true), frequency: rule.frequency as Frequency };
    }
    if (saved) return { inApp: saved.inApp, email: saved.email, frequency: saved.frequency as Frequency };
    return { inApp: channels.includes('in_app'), email: channels.includes('email'), frequency: rule.frequency as Frequency };
  }

  /** Every alertable event with the person's choice, or the default built-in rules give. */
  async settings(store: string, userId: string) {
    const [saved, quiet] = await Promise.all([this.prisma.preference.findMany({ where: { store, userId } }), this.prisma.quietHours.findUnique({ where: { store_userId: { store, userId } } })]);
    const preferences = EVENT_TYPES.filter(type => CATALOGUE[type].alertable).map(type => {
      const own = saved.find(row => row.eventType === type);
      if (own) return { eventType: type, inApp: own.inApp, email: own.email, frequency: own.frequency as Frequency };
      const builtIn = CATALOGUE[type].builtIn.find(rule => rule.recipients.kind !== 'contact');
      return { eventType: type, inApp: builtIn ? builtIn.channels.includes('in_app') : true, email: builtIn ? builtIn.channels.includes('email') : false, frequency: builtIn?.frequency ?? 'instant' };
    });
    return { preferences, quietHours: quiet ? { start: quiet.start, end: quiet.end, timeZone: quiet.timeZone } : null };
  }

  async set(store: string, userId: string, input: unknown) {
    const result = preferenceInput.safeParse(input);
    if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.message).join('; '));
    const value = result.data;
    const row = await this.prisma.preference.upsert({
      where: { store_userId_eventType: { store, userId, eventType: value.eventType } },
      create: { store, userId, ...value },
      update: { inApp: value.inApp, email: value.email, frequency: value.frequency },
    });
    return { eventType: row.eventType, inApp: row.inApp, email: row.email, frequency: row.frequency as Frequency };
  }

  async setQuietHours(store: string, userId: string, input: unknown | null) {
    if (input === null || input === undefined) {
      await this.prisma.quietHours.deleteMany({ where: { store, userId } });
    } else {
      const result = quietHoursInput.safeParse(input);
      if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.message).join('; '));
      await this.prisma.quietHours.upsert({ where: { store_userId: { store, userId } }, create: { store, userId, ...result.data }, update: result.data });
    }
    return this.settings(store, userId);
  }

  /** When an email to this person may go out: now, or when their quiet hours end. */
  async sendAfter(store: string, userId: string, now = new Date()): Promise<Date> {
    const quiet = await this.prisma.quietHours.findUnique({ where: { store_userId: { store, userId } } });
    return quiet ? quietHoursEnd(quiet, now) : now;
  }
}

/** The end of the quiet hours `now` falls in, or `now` itself. Handles hours that cross midnight. */
export function quietHoursEnd(quiet: { start: string; end: string; timeZone: string }, now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: quiet.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const minutesNow = Number(parts.find(p => p.type === 'hour')!.value) * 60 + Number(parts.find(p => p.type === 'minute')!.value);
  const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start === end) return now;
  const inside = start < end ? minutesNow >= start && minutesNow < end : minutesNow >= start || minutesNow < end;
  if (!inside) return now;
  const wait = (end - minutesNow + 24 * 60) % (24 * 60);
  const at = new Date(now.getTime() + wait * 60_000);
  at.setSeconds(0, 0);
  return at;
}
