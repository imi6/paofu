import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createPool, type Pool, type PoolConnection, type ResultSetHeader } from "mysql2/promise";
import { poolOptions, schemaVersion } from "./mysql-config.cjs";

type Binding = string | number | boolean | bigint | null | Buffer | Date;
type Row = Record<string, unknown>;
type Transaction = { connection: PoolConnection; open: boolean; child: boolean; failed: boolean };

// mysql2 errors may include a statement, duplicate value, host or user. Expose only
// machine-readable codes to callers, including ER_DUP_ENTRY for business conflicts.
function databaseError(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  const safe = typeof code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : "DB_ERROR";
  return Object.assign(new Error(`Database operation failed (${safe})`), { code: safe });
}

function bind(value: unknown): Binding {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "bigint" ||
      (typeof value === "number" && Number.isFinite(value)) || Buffer.isBuffer(value) || value instanceof Date) return value;
  throw new TypeError("Invalid database parameter");
}

export class Database {
  private pool?: Pool;
  private readonly context = new AsyncLocalStorage<Transaction>();
  private readonly ready = new WeakSet<object>();
  private nextSavepoint = 0;

  get inTransaction() { return this.context.getStore()?.open === true; }

  private async acquire() {
    this.pool ??= createPool(poolOptions(process.env));
    let connection: PoolConnection | undefined;
    try {
      connection = await this.pool.getConnection();
      // The promise wrapper is new for each checkout, its physical connection is stable.
      const socket = connection.connection;
      if (!this.ready.has(socket)) {
        const unknownVariable = (error: unknown) =>
          (error as { code?: unknown })?.code === "ER_UNKNOWN_SYSTEM_VARIABLE";
        try {
          await connection.query("SET SESSION transaction_isolation='READ-COMMITTED'");
        } catch (error) {
          // MySQL 5.7 的早期小版本只暴露 tx_isolation，使用旧名称重试一次。
          if (!unknownVariable(error)) throw error;
          await connection.query("SET SESSION tx_isolation='READ-COMMITTED'");
        }
        await connection.query(`SET SESSION time_zone='+00:00', innodb_lock_wait_timeout=8,
          sql_mode='STRICT_TRANS_TABLES,ONLY_FULL_GROUP_BY,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'`);
        try {
          await connection.query("SET SESSION max_execution_time=15000");
        } catch (error) {
          // max_execution_time 在较早的 5.7 小版本中不存在，客户端执行超时仍会生效。
          if (!unknownVariable(error)) throw error;
        }
        this.ready.add(socket);
      }
      return connection;
    } catch (error) {
      connection?.destroy();
      throw databaseError(error);
    }
  }

  private async execute(sql: string, parameters: unknown[]) {
    const values = parameters.map(bind);
    const tx = this.context.getStore();
    if (tx && (!tx.open || tx.failed)) throw new Error("Transaction no longer active");
    const conn = tx?.connection ?? await this.acquire();
    try {
      const [rows] = await conn.execute({ sql, timeout: 20000 }, values);
      return rows;
    } catch (error) {
      const failure = databaseError(error);
      if (failure.code === "PROTOCOL_SEQUENCE_TIMEOUT") conn.destroy();
      if (tx && ["ER_LOCK_DEADLOCK", "PROTOCOL_SEQUENCE_TIMEOUT", "PROTOCOL_CONNECTION_LOST"].includes(failure.code)) tx.failed = true;
      throw failure;
    } finally {
      if (!tx) conn.release();
    }
  }

  prepare(sql: string) {
    const all = async <T = Row>(...params: unknown[]): Promise<T[]> => {
      const rows = await this.execute(sql, params);
      if (!Array.isArray(rows)) throw new Error("Expected rows from database");
      return rows as T[];
    };
    return {
      all,
      get: async <T = Row>(...params: unknown[]): Promise<T | undefined> => (await all<T>(...params))[0],
      run: async (...params: unknown[]) => {
        const result = await this.execute(sql, params) as ResultSetHeader;
        return { changes: result.affectedRows, lastInsertRowid: result.insertId };
      },
    };
  }

  async exec(sql: string): Promise<void> { await this.execute(sql, []); }

  /** Pin all repository calls to one connection. Never retry a callback with external side effects. */
  async transaction<T>(work: () => T | Promise<T>): Promise<T> {
    const parent = this.context.getStore();
    if (parent && (!parent.open || parent.failed || parent.child)) throw new Error("Invalid transaction scope");
    if (parent) parent.child = true;
    const connection = parent?.connection ?? await this.acquire();
    const tx: Transaction = { connection, open: true, child: false, failed: false };
    const point = `nested_${++this.nextSavepoint}`;
    const control = async (sql: string) => {
      try { await connection.query({ sql, timeout: 20000 }); }
      catch (error) { throw databaseError(error); }
    };
    try {
      await control(parent ? `SAVEPOINT ${point}` : "START TRANSACTION");
      const value = await this.context.run(tx, work);
      tx.open = false;
      if (tx.failed || tx.child) throw new Error("Incomplete database transaction");
      await control(parent ? `RELEASE SAVEPOINT ${point}` : "COMMIT");
      return value;
    } catch (error) {
      tx.open = false;
      try {
        if (parent) {
          await control(`ROLLBACK TO SAVEPOINT ${point}`);
          await control(`RELEASE SAVEPOINT ${point}`);
        } else await control("ROLLBACK");
      } catch {
        if (parent) parent.failed = true;
        connection.destroy();
      }
      throw error;
    } finally {
      if (parent) parent.child = false;
      else connection.release();
    }
  }

  async close() {
    const pool = this.pool;
    this.pool = undefined;
    await pool?.end();
  }
}

// Also shared by Next's instrumentation and route bundles, including during HMR.
const runtime = globalThis as typeof globalThis & { paofuMySQL?: Database };
export function getDatabase(): Database { return runtime.paofuMySQL ??= new Database(); }

export async function checkDatabase(): Promise<void> {
  const row = await getDatabase().prepare("SELECT COUNT(*) AS n, MAX(version) AS version FROM schema_migrations")
    .get<{ n: number; version: number }>();
  if (row?.n !== schemaVersion || row.version !== schemaVersion) throw new Error("Incompatible MySQL schema. Run npm run db:migrate.");
}
