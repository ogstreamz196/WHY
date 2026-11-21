// Which database schema Why? reads and writes.
//
// "public" on Lovable Cloud (the default, so nothing changes there).
// "why" in the OGSTREAMZ HUB Supabase project, where each app has its own
// schema and accounts are shared. Set VITE_SUPABASE_DB_SCHEMA (browser) and
// SUPABASE_DB_SCHEMA (server) to "why" when hosting against the hub.
//
// Typed as "public" because the generated types describe that schema; the
// tables are identical in "why".
const fromVite =
  typeof import.meta !== "undefined"
    ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SUPABASE_DB_SCHEMA
    : undefined;
const fromNode = typeof process !== "undefined" ? process.env?.SUPABASE_DB_SCHEMA : undefined;

export const DB_SCHEMA = (fromVite || fromNode || "public") as "public";

/** True when running against the OGSTREAMZ HUB (shared accounts, `why` schema). */
export const IN_HUB = (DB_SCHEMA as string) !== "public";
