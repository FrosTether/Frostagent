import type { Direction, Message, Source, Thread } from "./types";

const STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS threads (phone TEXT PRIMARY KEY, opted_out INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, phone TEXT NOT NULL, direction TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS messages_phone_created ON messages (phone, created_at)",
];

export class Store {
  constructor(private readonly db: D1Database) {}

  async ready(): Promise<void> {
    for (const sql of STATEMENTS) {
      await this.db.prepare(sql).run();
    }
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
           ORDER BY created_at DESC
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
           ORDER BY created_at DESC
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
         ORDER BY created_at DESC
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
}
