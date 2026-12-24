import pg from "pg";
import { createSynthesisStore, synthesisSchema } from "./synthesis-store.js";

const schema = `
  CREATE TABLE IF NOT EXISTS announcements (
    source text NOT NULL DEFAULT 'cninfo',
    source_id text NOT NULL,
    symbol text NOT NULL,
    company text NOT NULL,
    title text NOT NULL,
    published_at timestamptz NOT NULL,
    source_url text NOT NULL,
    body_text text,
    excerpt text,
    parse_status text NOT NULL DEFAULT 'pending',
    fetched_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source, source_id)
  );
  ALTER TABLE announcements ADD COLUMN IF NOT EXISTS cleaning_version integer NOT NULL DEFAULT 1;
  CREATE INDEX IF NOT EXISTS announcements_by_symbol ON announcements (symbol, published_at DESC);
  CREATE INDEX IF NOT EXISTS announcements_by_date ON announcements (published_at DESC);
  CREATE TABLE IF NOT EXISTS announcement_fetches (
    query_key text PRIMARY KEY,
    resolved_symbol text,
    keyword text NOT NULL,
    attempted_at timestamptz NOT NULL DEFAULT now(),
    succeeded_at timestamptz,
    result_count integer,
    error text
  );
`;

export function createAnnouncementStore({ production }) {
  let opening;
  async function open() {
    if (!opening) {
      opening = (async () => {
        const connectionString = process.env.DATABASE_URL;
        const db = connectionString
          ? new pg.Pool({ connectionString, max: 4, connectionTimeoutMillis: 6000 })
          : new (await import("@electric-sql/pglite")).PGlite(".announcement-db");
        try {
          if (connectionString) {
            db.on("error", (error) => console.error("Announcement database idle client:", error.message));
            await db.query(schema + synthesisSchema);
          } else {
            await db.exec(schema + synthesisSchema);
          }
          return db;
        } catch (error) {
          if (connectionString) await db.end();
          else await db.close();
          throw error;
        }
      })().catch((error) => {
        opening = undefined;
        throw error;
      });
    }
    return opening;
  }

  const query = async (text, args) => (await (await open()).query(text, args)).rows;
  return {
    enabled: !production || Boolean(process.env.DATABASE_URL),
    synthesis: createSynthesisStore(query),
    async getFetch(key) {
      const [row] = await query("SELECT * FROM announcement_fetches WHERE query_key = $1", [key]);
      return row;
    },
    async saveFetch(key, { symbol, keyword }, count, error = null) {
      await query(`
        INSERT INTO announcement_fetches (query_key, resolved_symbol, keyword, result_count, error, succeeded_at)
        VALUES ($1, $2, $3, $4, $5::text, CASE WHEN $5::text IS NULL THEN now() END)
        ON CONFLICT (query_key) DO UPDATE SET attempted_at = now(), error = EXCLUDED.error,
          resolved_symbol = CASE WHEN EXCLUDED.error IS NULL THEN EXCLUDED.resolved_symbol ELSE announcement_fetches.resolved_symbol END,
          keyword = CASE WHEN EXCLUDED.error IS NULL THEN EXCLUDED.keyword ELSE announcement_fetches.keyword END,
          result_count = COALESCE(EXCLUDED.result_count, announcement_fetches.result_count),
          succeeded_at = COALESCE(EXCLUDED.succeeded_at, announcement_fetches.succeeded_at)
      `, [key, symbol, keyword, count, error]);
    },
    async saveMetadata(item) {
      const [row] = await query(`
        INSERT INTO announcements (source_id, symbol, company, title, published_at, source_url)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (source, source_id) DO UPDATE SET symbol = EXCLUDED.symbol, company = EXCLUDED.company,
          title = EXCLUDED.title, published_at = EXCLUDED.published_at, fetched_at = now(),
          body_text = CASE WHEN announcements.source_url = EXCLUDED.source_url THEN announcements.body_text END,
          excerpt = CASE WHEN announcements.source_url = EXCLUDED.source_url THEN announcements.excerpt END,
          parse_status = CASE WHEN announcements.source_url = EXCLUDED.source_url THEN announcements.parse_status ELSE 'pending' END,
          cleaning_version = CASE WHEN announcements.source_url = EXCLUDED.source_url THEN announcements.cleaning_version ELSE 1 END,
          source_url = EXCLUDED.source_url
        RETURNING parse_status AS "parseStatus", cleaning_version AS "cleaningVersion"
      `, [item.id, item.symbol, item.company, item.title, item.publishedAt, item.url]);
      return row;
    },
    async saveText({ id, url }, { status, body = null, excerpt = null }, version) {
      await query(`
        UPDATE announcements SET parse_status = $1, body_text = $2, excerpt = $3, cleaning_version = $6
        WHERE source = 'cninfo' AND source_id = $4 AND source_url = $5
          AND (parse_status <> 'ready' OR ($1 = 'ready' AND cleaning_version < $6))
      `, [status, body, excerpt, id, url, version]);
    },
    async getById(id) {
      const [row] = await query(`
        SELECT source_id AS id, symbol, company, title, published_at AS "publishedAt",
          source_url AS url, body_text AS "bodyText", excerpt, parse_status AS "parseStatus",
          fetched_at AS "fetchedAt", cleaning_version AS "cleaningVersion"
        FROM announcements WHERE source = 'cninfo' AND source_id = $1
      `, [id]);
      return row ?? null;
    },
    async list({ symbol, keyword, from, to, page }) {
      const pageSize = 10;
      const rows = await query(`
        SELECT source_id AS id, symbol, company, title, published_at AS "publishedAt",
          source_url AS url, excerpt, parse_status AS "parseStatus"
        FROM announcements
        WHERE ($1::text IS NULL OR symbol = $1)
          AND ($2 = '' OR strpos(lower(title), lower($2)) > 0)
          AND published_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Shanghai')
          AND published_at < (($4::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')
        ORDER BY CASE WHEN lower(title) = lower($2) THEN 0 WHEN strpos(lower(title), lower($2)) = 1 THEN 1 ELSE 2 END,
          published_at DESC, source_id DESC
        LIMIT $5::integer OFFSET $6::integer
      `, [symbol, keyword, from, to, pageSize + 1, (page - 1) * pageSize]);
      return { items: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
    },
  };
}
