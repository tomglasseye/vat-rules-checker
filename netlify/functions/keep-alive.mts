// Keeps the free Supabase project from being auto-paused for inactivity (it pauses after 7 days
// without activity). Runs a trivial query every 3 days. Safe to delete once the project is on Pro
// or has regular traffic: just remove this file and deploy.
import pg from "pg";
import { pgConfig } from "../../db/connection";

export default async () => {
  const url = process.env.DATABASE_URL;
  if (!url) return new Response("DATABASE_URL not set", { status: 500 });
  const client = new pg.Client(pgConfig(url));
  try {
    await client.connect();
    await client.query("select count(*) from app_migrations");
    return new Response("ok");
  } finally {
    await client.end().catch(() => {});
  }
};

export const config = { schedule: "0 9 */3 * *" };
