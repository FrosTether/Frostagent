import type { Direction, Message, Source, Thread } from "./types";

const STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS threads (phone TEXT PRIMARY KEY, opted_out INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, phone TEXT NOT NULL, direction TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS messages_phone_created ON messages (phone, created_at)",
  "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS blocked (phone TEXT PRIMARY KEY, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS admin_sessions (phone TEXT PRIMARY KEY, until TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS admin_events (id TEXT PRIMARY KEY, phone TEXT NOT NULL, event TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS admin_events_phone_created ON admin_events (phone, created_at)",
  "CREATE TABLE IF NOT EXISTS ai_usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS facebook_seen (mid TEXT PRIMARY KEY, created_at TEXT NOT NULL)",
];

export class Store {
  constructor(private readonly db: D1Database) {}

  async ready(): Promise<void> {
    // One round trip, because this runs on every request.
    await this.db.batch(STATEMENTS.map((sql) => this.db.prepare(sql)));
  }

  async listThreads(): Promise<Thread[]> {
    const rows = await this.db
      .prepare(
        `SELECT t.phone, t.opted_out, t.updated_at,
                COALESCE(m.body, '') AS last_body,
                COALESCE(m.direction, 'in') AS last_direction
         FROM threads t
         LEFT JOIN messages m ON m.id = (
           SELECT id FROM messages
           WHERE phone = t.phone
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1
         )
         ORDER BY t.updated_at DESC`,
      )
      .all<{
        phone: string;
        opted_out: number;
        updated_at: string;
        last_body: string;
        last_direction: Direction;
      }>();

    return (rows.results ?? []).map((row) => ({
      phone: row.phone,
      optedOut: row.opted_out === 1,
      updatedAt: row.updated_at,
      lastBody: row.last_body,
      lastDirection: row.last_direction,
    }));
  }

  async getThread(phone: string): Promise<Thread | null> {
    const row = await this.db
      .prepare(
        `SELECT t.phone, t.opted_out, t.updated_at,
                COALESCE(m.body, '') AS last_body,
                COALESCE(m.direction, 'in') AS last_direction
         FROM threads t
         LEFT JOIN messages m ON m.id = (
           SELECT id FROM messages
           WHERE phone = t.phone
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1
         )
         WHERE t.phone = ?`,
      )
      .bind(phone)
      .first<{
        phone: string;
        opted_out: number;
        updated_at: string;
        last_body: string;
        last_direction: Direction;
      }>();

    if (!row) return null;
    return {
      phone: row.phone,
      optedOut: row.opted_out === 1,
      updatedAt: row.updated_at,
      lastBody: row.last_body,
      lastDirection: row.last_direction,
    };
  }

  async listMessages(phone: string, limit = 40): Promise<Message[]> {
    const rows = await this.db
      .prepare(
        `SELECT id, phone, direction, body, source, created_at
         FROM messages
         WHERE phone = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .bind(phone, limit)
      .all<{
        id: string;
        phone: string;
        direction: Direction;
        body: string;
        source: Source;
        created_at: string;
      }>();

    return (rows.results ?? [])
      .map((row) => ({
        id: row.id,
        phone: row.phone,
        direction: row.direction,
        body: row.body,
        source: row.source,
        createdAt: row.created_at,
      }))
      .reverse();
  }

  async addMessage(input: {
    phone: string;
    direction: Direction;
    body: string;
    source: Source;
  }): Promise<Message> {
    const now = new Date().toISOString();
    const message: Message = {
      id: crypto.randomUUID(),
      phone: input.phone,
      direction: input.direction,
      body: input.body,
      source: input.source,
      createdAt: now,
    };

    await this.db
      .prepare(
        `INSERT INTO threads (phone, opted_out, updated_at)
         VALUES (?, 0, ?)
         ON CONFLICT(phone) DO UPDATE SET updated_at = excluded.updated_at`,
      )
      .bind(input.phone, now)
      .run();

    await this.db
      .prepare(
        `INSERT INTO messages (id, phone, direction, body, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        message.id,
        message.phone,
        message.direction,
        message.body,
        message.source,
        message.createdAt,
      )
      .run();

    return message;
  }

  async setOptOut(phone: string, optedOut: boolean): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO threads (phone, opted_out, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(phone) DO UPDATE SET
           opted_out = excluded.opted_out,
           updated_at = excluded.updated_at`,
      )
      .bind(phone, optedOut ? 1 : 0, now)
      .run();
  }

  async countInbound(phone: string, since: string): Promise<number> {
    return this.count(
      "SELECT COUNT(*) AS n FROM messages WHERE phone = ? AND direction = 'in' AND created_at >= ?",
      phone,
      since,
    );
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .bind(key, value)
      .run();
  }

  async isBlocked(phone: string): Promise<boolean> {
    return (await this.count("SELECT COUNT(*) AS n FROM blocked WHERE phone = ?", phone)) > 0;
  }

  async listBlocked(): Promise<string[]> {
    const rows = await this.db
      .prepare("SELECT phone FROM blocked ORDER BY created_at DESC")
      .all<{ phone: string }>();
    return (rows.results ?? []).map((row) => row.phone);
  }

  async setBlocked(phone: string, blocked: boolean): Promise<void> {
    if (blocked) {
      await this.db
        .prepare("INSERT OR IGNORE INTO blocked (phone, created_at) VALUES (?, ?)")
        .bind(phone, new Date().toISOString())
        .run();
    } else {
      await this.db.prepare("DELETE FROM blocked WHERE phone = ?").bind(phone).run();
    }
  }

  async isAdmin(phone: string): Promise<boolean> {
    return (
      (await this.count(
        "SELECT COUNT(*) AS n FROM admin_sessions WHERE phone = ? AND until > ?",
        phone,
        new Date().toISOString(),
      )) > 0
    );
  }

  async setAdminUntil(phone: string, until: string): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO admin_sessions (phone, until) VALUES (?, ?) ON CONFLICT(phone) DO UPDATE SET until = excluded.until",
      )
      .bind(phone, until)
      .run();
  }

  async logEvent(phone: string, event: string): Promise<void> {
    await this.db
      .prepare("INSERT INTO admin_events (id, phone, event, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), phone, event, new Date().toISOString())
      .run();
  }

  async countEvents(phone: string, event: string, since: string): Promise<number> {
    return this.count(
      "SELECT COUNT(*) AS n FROM admin_events WHERE phone = ? AND event = ? AND created_at >= ?",
      phone,
      event,
      since,
    );
  }

  /** Facebook resends messages it thinks were missed. True only the first time one arrives. */
  async claimFacebookMessage(mid: string): Promise<boolean> {
    const now = new Date().toISOString();
    const row = await this.db
      .prepare("INSERT OR IGNORE INTO facebook_seen (mid, created_at) VALUES (?, ?) RETURNING mid")
      .bind(mid, now)
      .first();
    await this.db
      .prepare("DELETE FROM facebook_seen WHERE created_at < ?")
      .bind(new Date(Date.now() - 2 * 86_400_000).toISOString())
      .run();
    return row !== null;
  }

  async aiCallsToday(): Promise<number> {
    const row = await this.db
      .prepare("SELECT calls FROM ai_usage WHERE day = ?")
      .bind(today())
      .first<{ calls: number }>();
    return row?.calls ?? 0;
  }

  /** Counts one AI call. Returns false, without counting, once the day's limit is reached. */
  async claimAiCall(limit: number, day = today()): Promise<boolean> {
    const row = await this.db
      .prepare(
        `INSERT INTO ai_usage (day, calls) VALUES (?, 1)
         ON CONFLICT(day) DO UPDATE SET calls = calls + 1 WHERE calls < ?
         RETURNING calls`,
      )
      .bind(day, limit)
      .first<{ calls: number }>();
    return row !== null;
  }

  private async count(sql: string, ...values: string[]): Promise<number> {
    const row = await this.db.prepare(sql).bind(...values).first<{ n: number }>();
    return row?.n ?? 0;
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
