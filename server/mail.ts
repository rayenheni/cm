import nodemailer from 'nodemailer';
import type { Config } from './config.js';
import type { DatabaseSync } from 'node:sqlite';
import type { Reservation } from '../src/lib/api-types.js';
import { getReservation, transaction } from './db.js';
import { firmNotification, visitorReceipt, replyToVisitor } from './mail-templates.js';

export type OutboxKind = 'firm' | 'visitor' | 'reply';
export const OUTBOX_KINDS: readonly OutboxKind[] = ['firm', 'visitor', 'reply'];
export interface OutgoingMessage { subject: string; text: string; html: string }
export interface Mailer { send: (reservation: Reservation, kind: OutboxKind) => Promise<void> }

const single = (value: string) => value.replace(/[\r\n\0]+/g, ' ').trim();

/** Builds the message for an outbox row. `reply` rows use the admin reply body. */
export function messageFor(reservation: Reservation, kind: OutboxKind, replyBody?: string): OutgoingMessage {
  if (kind === 'visitor') return visitorReceipt(reservation);
  if (kind === 'reply') return replyToVisitor(reservation, replyBody ?? '');
  return firmNotification(reservation);
}

export function createMailer(config: Config['smtp']): Mailer | null {
  if (!config) return null;
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  });
  return { async send(r, kind) {
    if (kind !== 'firm' && !r.email) throw new Error('No visitor address for this message.');
    const reply = kind === 'reply' ? lastReplyBody(r.id) : undefined;
    const message = messageFor(r, kind, reply);
    const result = await transport.sendMail({
      from: config.from,
      to: kind === 'firm' ? config.to : single(r.email),
      // Visitor messages should be answered by the cabinet, not by the automated sender.
      ...(kind === 'firm' && r.email ? { replyTo: single(r.email) } : kind !== 'firm' ? { replyTo: config.to } : {}),
      subject: single(message.subject), text: message.text, html: message.html,
    });
    if (!result.accepted.length) throw new Error('SMTP did not accept the message.');
  } };
}

// The reply body is read lazily from the database attached to the worker at start.
let replyReader: ((reservationId: string) => string | undefined) | null = null;
function lastReplyBody(reservationId: string): string | undefined { return replyReader?.(reservationId); }
export function setReplyReader(reader: (reservationId: string) => string | undefined): void { replyReader = reader; }

interface OutboxRow { reservation_id: string; kind: OutboxKind; attempts: number }

export class NotificationWorker {
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private pending: Promise<void> = Promise.resolve();
  constructor(private db: DatabaseSync, private mailer: Mailer | null) {}
  start(): void {
    if (!this.mailer || this.timer || this.stopped) return;
    setReplyReader(id => (this.db.prepare("SELECT body FROM reservation_replies WHERE reservation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1").get(id) as { body: string } | undefined)?.body);
    for (const kind of OUTBOX_KINDS) this.resetOutbox(kind);
    const schedule = () => { this.pending = this.tick().catch(() => console.error('Notification queue tick failed.')); };
    schedule();
    this.timer = setInterval(schedule, 10000);
    this.timer.unref();
  }
  /** Reactivates rows that were waiting for SMTP configuration or an address. */
  private resetOutbox(kind: OutboxKind): void {
    this.db.prepare("UPDATE outbox SET status='pending',next_attempt_at=0 WHERE status='disabled' AND kind=?").run(kind);
  }
  private inFlight: Promise<void> | null = null;
  /** Runs one batch; a concurrent caller waits for the batch already in progress. */
  async tick(): Promise<void> {
    if (!this.mailer || this.stopped) return;
    if (!this.inFlight) this.inFlight = this.drain().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }
  private async drain(): Promise<void> {
    const mailer = this.mailer;
    if (!mailer) return;
    try {
      for (let i = 0; i < 10; i++) {
        const row = this.db.prepare("SELECT reservation_id,kind FROM outbox WHERE status='pending' AND next_attempt_at<=? ORDER BY next_attempt_at,rowid LIMIT 1").get(Date.now()) as OutboxRow | undefined;
        if (!row || this.stopped) break;
        const claimed = transaction(this.db, () => {
          const result = this.db.prepare("UPDATE outbox SET status='sending',attempts=attempts+1 WHERE reservation_id=? AND kind=? AND status='pending'").run(row.reservation_id, row.kind);
          return result.changes > 0;
        });
        if (!claimed) continue;
        const reservation = getReservation(this.db, row.reservation_id);
        try {
          if (!reservation) throw new Error('Request no longer exists.');
          await mailer.send(reservation, row.kind);
          this.db.prepare("UPDATE outbox SET status='sent',sent_at=?,last_error=NULL WHERE reservation_id=? AND kind=?").run(new Date().toISOString(), row.reservation_id, row.kind);
        } catch {
          const attempts = (this.db.prepare("SELECT attempts FROM outbox WHERE reservation_id=? AND kind=?").get(row.reservation_id, row.kind) as { attempts: number }).attempts;
          const delay = Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(attempts, 20));
          this.db.prepare("UPDATE outbox SET status=?,next_attempt_at=?,last_error=? WHERE reservation_id=? AND kind=?").run(attempts >= 8 ? 'failed' : 'pending', delay, 'SMTP delivery failed. Check the server SMTP configuration.', row.reservation_id, row.kind);
        }
      }
    } finally { /* batch finished; tick() clears inFlight */ }
  }
  async stop(): Promise<void> { this.stopped = true; if (this.timer) clearInterval(this.timer); await this.pending; }
}
