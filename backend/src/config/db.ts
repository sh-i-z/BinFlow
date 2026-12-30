import { Pool } from "pg";
import "dotenv/config";

const connectionString = process.env.DATABASE_URL;
const sslEnabled = process.env.DB_SSL === "true" ||
    (Boolean(connectionString) && process.env.DB_SSL !== "false");

export const pool = new Pool(
    connectionString
        ? {
            connectionString,
            ssl: sslEnabled ? { rejectUnauthorized: false } : undefined,
        }
        : {
            host: process.env.DB_HOST || "localhost",
            port: Number(process.env.DB_PORT) || 5432,
            user: process.env.DB_USER || "postgres",
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME || "binflow",
        }
);
