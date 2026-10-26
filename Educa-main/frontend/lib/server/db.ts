
import mysql, { type Pool, type PoolConnection } from "mysql2/promise";

const globalForDb = globalThis as unknown as {
  mysqlPool?: Pool;
};

export function getPool(): Pool {
  if (!globalForDb.mysqlPool) {
    const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } =
      process.env;

    if (!DB_USER || !DB_NAME) {
      throw new Error(
        "Configure DB_USER e DB_NAME em frontend/.env.local."
      );
    }

    globalForDb.mysqlPool = mysql.createPool({
      host: DB_HOST || "localhost",
      port: Number(DB_PORT || 3306),
      user: DB_USER,
      password: DB_PASSWORD || "",
      database: DB_NAME,
      charset: "utf8mb4",
      waitForConnections: true,
      connectionLimit: 10,
      dateStrings: true,
    });
  }

  return globalForDb.mysqlPool;
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await getPool().query(sql, params);
  return rows as T[];
}

export async function withTransaction<T>(
  work: (connection: PoolConnection) => Promise<T>,
): Promise<T> {
  const connection = await getPool().getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const result = await work(connection);

    await connection.commit();
    transactionStarted = false;

    return result;
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback();
    }

    throw error;
  } finally {
    connection.release();
  }
}

