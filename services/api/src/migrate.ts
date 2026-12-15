import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(
  databaseUrl: string,
  migrationsDir: string = path.resolve(import.meta.dirname, "../migrations")
): Promise<MigrationResult> {
  const pool = new Pool({ connectionString: databaseUrl });
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const sql = readFileSync(path.join(migrationsDir, file), "utf8");
      const sha256 = createHash("sha256").update(sql).digest("hex");

      const existing = await pool.query<{ sha256: string }>(
        "SELECT sha256 FROM schema_migrations WHERE filename = $1",
        [file]
      );

      if (existing.rows.length > 0) {
        if (existing.rows[0]?.sha256 !== sha256) {
          throw new Error(`Migration checksum mismatch for already-applied file: ${file}`);
        }
        skipped.push(file);
        continue;
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename, sha256) VALUES ($1, $2)", [
          file,
          sha256
        ]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    return { applied, skipped };
  } finally {
    await pool.end();
  }
}

const isMain =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMain) {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    console.error("DATABASE_URL is required to run migrations");
    process.exit(1);
  }
  runMigrations(databaseUrl)
    .then((result) => {
      console.warn(
        `Migrations complete. applied=${result.applied.length} skipped=${result.skipped.length}`
      );
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}
