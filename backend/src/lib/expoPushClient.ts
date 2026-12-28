import { Expo } from 'expo-server-sdk';
import type { ExpoPushErrorReceipt } from 'expo-server-sdk';
import { prisma } from '../db/prisma.js';

const expo = new Expo();

interface PushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  priority?: 'default' | 'high';
  categoryId?: string;
  /** Seconds the push stays worth delivering to a phone that is off. */
  ttl?: number;
}

interface SentPush {
  /** Expo's id for the message, which its delivery receipt is looked up by. */
  id: string;
  token: string;
  type: string;
  sentAt: Date;
}

/** When to ask Expo what became of a push. Usually known within a minute or two; the second look is
 * for stragglers. Kept in memory: a restart in between loses only the log line. */
const RECEIPT_CHECK_DELAYS_MS = [2 * 60 * 1000, 10 * 60 * 1000];

export async function sendPushNotifications(messages: PushMessage[]) {
  const validMessages = messages.filter((m) => Expo.isExpoPushToken(m.to));
  if (validMessages.length === 0) return;

  const chunks = expo.chunkPushNotifications(
    validMessages.map((m) => ({
      to: m.to,
      sound: 'default' as const,
      title: m.title,
      body: m.body,
      data: m.data,
      priority: m.priority ?? 'default',
      categoryId: m.categoryId,
      ttl: m.ttl,
    })),
  );

  const sent: SentPush[] = [];
  for (const chunk of chunks) {
    try {
      const sentAt = new Date();
      const tickets = await expo.sendPushNotificationsAsync(chunk);
      // One ticket per message, in the order they were sent.
      for (const [i, ticket] of tickets.entries()) {
        const message = chunk[i]!;
        const push = { token: message.to as string, type: String(message.data?.type), sentAt };
        if (ticket.status === 'ok') sent.push({ ...push, id: ticket.id });
        else await handleRejected(push, ticket);
      }
    } catch (err) {
      console.error('[push] failed to send chunk', err);
    }
  }
  scheduleReceiptCheck(sent, 0);
}

function scheduleReceiptCheck(sent: SentPush[], attempt: number) {
  const delay = RECEIPT_CHECK_DELAYS_MS[attempt];
  if (sent.length === 0 || delay === undefined) return;
  setTimeout(() => {
    checkReceipts(sent)
      .then((unknown) => scheduleReceiptCheck(unknown, attempt + 1))
      .catch((err) => console.error('[push] failed to check delivery', err));
  }, delay).unref();
}

/**
 * Accepted by Expo is not delivered: a removed app or a bad Firebase key only shows up in the
 * receipt. Returns the pushes that have none yet.
 */
export async function checkReceipts(sent: SentPush[]): Promise<SentPush[]> {
  const unknown: SentPush[] = [];
  const byId = new Map(sent.map((push) => [push.id, push]));
  for (const ids of expo.chunkPushNotificationReceiptIds([...byId.keys()])) {
    const receipts = await expo.getPushNotificationReceiptsAsync(ids);
    for (const id of ids) {
      const push = byId.get(id)!;
      const receipt = receipts[id];
      if (!receipt) unknown.push(push);
      else if (receipt.status === 'error') await handleRejected(push, receipt);
    }
  }
  return unknown;
}

async function handleRejected(push: Omit<SentPush, 'id'>, error: ExpoPushErrorReceipt) {
  const code = error.details?.error ?? 'unknown';
  if (code !== 'DeviceNotRegistered') {
    // Expo's text can quote the token, which is all it takes to push to that phone.
    const reason = error.message.replace(/Expo(nent)?PushToken\[[^\]]*\]/g, '<token>');
    console.error(`[push] ${push.type} rejected (${code}): ${reason}`);
    return;
  }
  // The app was removed from that phone, or its token replaced. A phone that has registered again
  // since the push went out keeps its token.
  try {
    const { count } = await prisma.pushToken.deleteMany({
      where: { expoPushToken: push.token, updatedAt: { lt: push.sentAt } },
    });
    console.warn(
      `[push] ${push.type} not delivered: the app is gone from that phone (${count} forgotten)`,
    );
  } catch (err) {
    console.error('[push] could not forget a phone that is gone', err);
  }
}
