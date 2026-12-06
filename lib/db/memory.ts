import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import type { ConversationSummary, StoredMessage } from "@/lib/types";

export interface ConversationMemoryStore {
  listConversations(limit?: number): Promise<ConversationSummary[]>;
  getMessages(conversationId: string): Promise<StoredMessage[]>;
  appendMessage(message: StoredMessage): Promise<void>;
  deleteConversation(conversationId: string): Promise<void>;
}

class SqliteMemoryStore implements ConversationMemoryStore {
  private readonly dbPath: string;
  private initialized = false;

  constructor(dbPath?: string) {
    this.dbPath =
      dbPath ?? path.resolve(process.cwd(), "./data/conversations.sqlite");
  }

  private open(): DatabaseSync {
    const dir = path.dirname(this.dbPath);
    if (dir && dir !== "." && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const db = new DatabaseSync(this.dbPath);
    if (!this.initialized) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS conversations (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          payload_json TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
      `);
      this.initialized = true;
    }
    return db;
  }

  async listConversations(limit = 20): Promise<ConversationSummary[]> {
    const db = this.open();
    try {
      const rows = db
        .prepare(
          `SELECT c.id, c.title, c.updated_at, COUNT(m.id) as message_count
           FROM conversations c
           LEFT JOIN messages m ON m.conversation_id = c.id
           GROUP BY c.id
           ORDER BY c.updated_at DESC
           LIMIT ?`,
        )
        .all(limit) as Array<{
        id: string;
        title: string;
        updated_at: string;
        message_count: number;
      }>;

      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        updatedAt: r.updated_at,
        messageCount: r.message_count,
      }));
    } finally {
      db.close();
    }
  }

  async getMessages(conversationId: string): Promise<StoredMessage[]> {
    const db = this.open();
    try {
      const rows = db
        .prepare(
          `SELECT id, conversation_id, role, content, payload_json, created_at
           FROM messages
           WHERE conversation_id = ?
           ORDER BY created_at ASC`,
        )
        .all(conversationId) as Array<{
        id: string;
        conversation_id: string;
        role: "user" | "assistant";
        content: string;
        payload_json: string | null;
        created_at: string;
      }>;

      return rows.map((r) => {
        const extra = r.payload_json
          ? (JSON.parse(r.payload_json) as Partial<StoredMessage>)
          : {};
        return {
          id: r.id,
          conversationId: r.conversation_id,
          role: r.role,
          content: r.content,
          createdAt: r.created_at,
          trace: extra.trace,
          sqlResults: extra.sqlResults,
          chart: extra.chart,
          review: extra.review,
          usage: extra.usage,
        };
      });
    } finally {
      db.close();
    }
  }

  async appendMessage(message: StoredMessage): Promise<void> {
    const db = this.open();
    try {
      const existing = db
        .prepare("SELECT id FROM conversations WHERE id = ?")
        .get(message.conversationId);

      if (!existing) {
        const title =
          message.role === "user"
            ? message.content.slice(0, 72)
            : "Analytics Conversation";
        db.prepare(
          "INSERT INTO conversations (id, title, updated_at) VALUES (?, ?, ?)",
        ).run(message.conversationId, title, message.createdAt);
      } else {
        db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(
          message.createdAt,
          message.conversationId,
        );
      }

      const payload = JSON.stringify({
        trace: message.trace,
        sqlResults: message.sqlResults,
        chart: message.chart,
        review: message.review,
        usage: message.usage,
      });

      db.prepare(
        `INSERT INTO messages (id, conversation_id, role, content, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        message.id,
        message.conversationId,
        message.role,
        message.content,
        payload,
        message.createdAt,
      );
    } finally {
      db.close();
    }
  }

  async deleteConversation(conversationId: string): Promise<void> {
    const db = this.open();
    try {
      db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(conversationId);
      db.prepare("DELETE FROM conversations WHERE id = ?").run(conversationId);
    } finally {
      db.close();
    }
  }
}

class PostgresMemoryStore implements ConversationMemoryStore {
  private readonly pool: Pool;
  private initialized = false;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 5 });
  }

  private async ensureTables(): Promise<void> {
    if (this.initialized) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        payload_json JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
    `);
    this.initialized = true;
  }

  async listConversations(limit = 20): Promise<ConversationSummary[]> {
    await this.ensureTables();
    const res = await this.pool.query<{
      id: string;
      title: string;
      updated_at: Date;
      message_count: string;
    }>(
      `SELECT c.id, c.title, c.updated_at, COUNT(m.id)::text AS message_count
       FROM conversations c
       LEFT JOIN messages m ON m.conversation_id = c.id
       GROUP BY c.id
       ORDER BY c.updated_at DESC
       LIMIT $1`,
      [limit],
    );
    return res.rows.map((r) => ({
      id: r.id,
      title: r.title,
      updatedAt: r.updated_at.toISOString(),
      messageCount: Number.parseInt(r.message_count, 10),
    }));
  }

  async getMessages(conversationId: string): Promise<StoredMessage[]> {
    await this.ensureTables();
    const res = await this.pool.query<{
      id: string;
      conversation_id: string;
      role: "user" | "assistant";
      content: string;
      payload_json: Partial<StoredMessage> | null;
      created_at: Date;
    }>(
      `SELECT id, conversation_id, role, content, payload_json, created_at
       FROM messages
       WHERE conversation_id = $1
       ORDER BY created_at ASC`,
      [conversationId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      role: r.role,
      content: r.content,
      createdAt: r.created_at.toISOString(),
      trace: r.payload_json?.trace,
      sqlResults: r.payload_json?.sqlResults,
      chart: r.payload_json?.chart,
      review: r.payload_json?.review,
      usage: r.payload_json?.usage,
    }));
  }

  async appendMessage(message: StoredMessage): Promise<void> {
    await this.ensureTables();
    const title =
      message.role === "user"
        ? message.content.slice(0, 72)
        : "Analytics Conversation";

    await this.pool.query(
      `INSERT INTO conversations (id, title, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
      [message.conversationId, title, message.createdAt],
    );

    await this.pool.query(
      `INSERT INTO messages (id, conversation_id, role, content, payload_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        message.id,
        message.conversationId,
        message.role,
        message.content,
        JSON.stringify({
          trace: message.trace,
          sqlResults: message.sqlResults,
          chart: message.chart,
          review: message.review,
          usage: message.usage,
        }),
        message.createdAt,
      ],
    );
  }

  async deleteConversation(conversationId: string): Promise<void> {
    await this.ensureTables();
    await this.pool.query("DELETE FROM conversations WHERE id = $1", [
      conversationId,
    ]);
  }
}

let cachedMemoryStore: ConversationMemoryStore | null = null;

export function getMemoryStore(): ConversationMemoryStore {
  if (cachedMemoryStore) return cachedMemoryStore;
  if (process.env.DATABASE_URL) {
    cachedMemoryStore = new PostgresMemoryStore(process.env.DATABASE_URL);
  } else {
    cachedMemoryStore = new SqliteMemoryStore();
  }
  return cachedMemoryStore;
}
