import { randomBytes } from "node:crypto";

const READER = "astir_utilities_reader";
const TTL = 60 * 60 * 1000;

export const systemsSQL = `
  SELECT code, name, description, equipment_count, area_count, location_count
  FROM infrastructure.utility_systems
  WHERE current_user = 'astir_utilities_reader' AND session_user = current_user
  ORDER BY length(code), code`;

export function readerConfig(env) {
  if (env.UTILITIES_ENABLED !== "true" || !env.UTILITIES_DATABASE_URL) return null;
  try {
    const url = new URL(env.UTILITIES_DATABASE_URL);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || url.username !== READER ||
        !url.password || !url.hostname || url.search || url.hash || url.pathname !== "/astircmms") return null;
    return {
      host: url.hostname, port: Number(url.port || 5432), database: "astircmms",
      user: READER, password: decodeURIComponent(url.password),
      ssl: { rejectUnauthorized: true }, application_name: "astir-utilities",
      options: "-c default_transaction_read_only=on -c search_path=pg_catalog",
      max: 2, connectionTimeoutMillis: 3500, idleTimeoutMillis: 15000,
      statement_timeout: 4000, query_timeout: 5500
    };
  } catch { return null; }
}

export function mountUtilities(app, identityPool, env = process.env, makePool = async config => {
  const { default: pg } = await import("pg");
  return new pg.Pool(config);
}) {
  const config = readerConfig(env);
  if (!config) return null;
  const sessions = new Map();
  let reader;
  const route = "/api/utilities/systems";
  app.get(route, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
    const session = sessions.get(token);
    if (!session || session.expiry <= Date.now()) {
      sessions.delete(token);
      return res.status(401).json({ error: "Login required" });
    }
    try {
      // Only the existing identity lookup uses the CMMS pool.
      const user = await identityPool.query({
        text: `SELECT 1 FROM public.technicians WHERE id=$1 AND active IS TRUE
          AND is_user IS TRUE AND lower(trim(role::text))='admin'`,
        values: [session.id], query_timeout: 3500
      });
      if (!user.rowCount) {
        sessions.delete(token);
        return res.status(403).json({ error: "Admin only" });
      }
      reader ??= makePool(config).then(pool => {
        pool.on("error", () => console.warn("Utilities reader disconnected"));
        return pool;
      }).catch(error => { reader = undefined; throw error; });
      const { rows } = await (await reader).query(systemsSQL);
      return res.json({ systems: rows });
    } catch {
      return res.status(503).json({ error: "Utilities unavailable" });
    }
  });
  app.delete("/api/utilities/session", (req, res) => {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
    sessions.delete(token);
    res.status(204).end();
  });
  return {
    issue(id) {
      const now = Date.now();
      for (const [key, value] of sessions) if (value.expiry <= now) sessions.delete(key);
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, { id, expiry: now + TTL });
      return { utilitiesToken: token };
    }
  };
}
