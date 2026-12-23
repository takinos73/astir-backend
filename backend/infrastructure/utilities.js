import { randomBytes } from "node:crypto";

const READER = "astir_utilities_reader";
const TTL = 60 * 60 * 1000;

// Never print raw driver messages, connection settings, SQL, tokens or stacks.
const failureCodes = new Map([
  ["dns", ["ENOTFOUND", "EAI_AGAIN"]],
  ["network", ["ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "EHOSTUNREACH", "EPIPE", "08006", "08001"]],
  ["connect_timeout", ["ETIMEDOUT"]],
  ["tls", ["ERR_TLS_CERT_ALTNAME_INVALID", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID"]],
  ["password", ["28P01"]],
  ["authorization", ["28000"]],
  ["permissions", ["42501"]],
  ["connection_limit", ["53300"]],
  ["database_unavailable", ["57P03", "57P01", "3D000"]],
  ["query_canceled", ["57014"]],
  ["sql", ["42P01", "42703", "42883", "42601", "3F000"]],
  ["driver", ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"]]
].flatMap(([category, codes]) => codes.map(code => [code, category])));

function logFailure(stage, error, started) {
  const code = error?.code;
  let category = failureCodes.get(code);
  if (!category) {
    const message = typeof error?.message === "string" ? error.message : "";
    if (/connection timeout|timeout expired|timeout exceeded when trying to connect/i.test(message)) category = "connect_timeout";
    else if (/query read timeout/i.test(message)) category = "query_timeout";
    else if (/SSL|TLS|certificate/i.test(message)) category = "tls";
    else if (/connection terminated|connection closed/i.test(message)) category = "disconnected";
    else if (error?.severity) category = "database";
    else category = "unknown";
  }
  const elapsed = started === undefined ? "" : ` elapsed_ms=${Date.now() - started}`;
  console.warn(`[utilities] stage=${stage} category=${category} code=${failureCodes.has(code) ? code : "unlisted"}${elapsed}`);
}

export const systemsSQL = `
  SELECT code, name, description, equipment_count, area_count, location_count
  FROM infrastructure.utility_systems
  WHERE current_user = 'astir_utilities_reader' AND session_user = current_user
  ORDER BY length(code), code`;

export const systemAssetsSQL = `
  SELECT code, kind, name, description, equipment_type, maker, model, serial_number,
         bounds, location_code, location_name, area_name
  FROM infrastructure.utility_assets
  WHERE current_user = 'astir_utilities_reader' AND session_user = current_user
    AND system_code = $1
  ORDER BY kind, length(code), code`;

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
  app.get([route, route + "/:code/assets"], async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
    const session = sessions.get(token);
    if (!session || session.expiry <= Date.now()) {
      sessions.delete(token);
      return res.status(401).json({ error: "Login required" });
    }
    const code = req.params.code;
    if (code !== undefined && !/^U-SYS-[0-9]{3,19}$/.test(code)) {
      return res.status(400).json({ error: "Invalid system code" });
    }
    const started = Date.now();
    let stage = "admin_check";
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
      stage = "reader_init";
      reader ??= makePool(config).then(pool => {
        pool.on("error", error => logFailure("reader_idle", error));
        return pool;
      }).catch(error => { reader = undefined; throw error; });
      const pool = await reader;
      if (code !== undefined) {
        stage = "assets_query";
        const { rows } = await pool.query(systemAssetsSQL, [code]);
        return res.json({ assets: rows });
      }
      stage = "reader_query";
      const { rows } = await pool.query(systemsSQL);
      stage = "response";
      return res.json({ systems: rows });
    } catch (error) {
      logFailure(stage, error, started);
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
