import type { Request } from 'express';

/**
 * The visitor's own address, for limits that count per address.
 *
 * On Render `req.ip` is one of the proxies in between, and a different one from request to request,
 * so a limit keyed on it never fills up. Cloudflare sits in front of every Render service and states
 * the visitor in `CF-Connecting-IP`, refusing requests that arrive with that header already set.
 * Anywhere else nothing vouches for the header, so it is ignored (Render sets `RENDER` itself).
 */
export function clientIp(req: Request): string {
  const stated = process.env.RENDER ? req.get('cf-connecting-ip') : undefined;
  return stated ?? req.ip ?? 'unknown';
}
