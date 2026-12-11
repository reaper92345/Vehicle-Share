const { Pool } = require("pg");

// Provide sensible defaults for local development when .env does not define PG* variables.
process.env.PGHOST = process.env.PGHOST || "localhost";
process.env.PGPORT = process.env.PGPORT || "5432";
process.env.PGUSER = process.env.PGUSER || "postgres";
if (!process.env.PGPASSWORD) { throw new Error('PGPASSWORD environment variable is required'); }
process.env.PGDATABASE = process.env.PGDATABASE || "postgres";
process.env.PGSSL = process.env.PGSSL || "false";

const connectionConfig = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL }
  : {
      host: process.env.PGHOST,
      port: process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE,
    };

const pool = new Pool({
  ...connectionConfig,
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: true } : false,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL pool error:", error);
});

function assertValidQueryArgs(queryTextOrConfig, values) {
  if (typeof queryTextOrConfig === "string") {
    if (queryTextOrConfig.trim().length === 0) {
      throw new TypeError("pool.query received an empty SQL query string.");
    }
  } else if (
    queryTextOrConfig &&
    typeof queryTextOrConfig === "object" &&
    typeof queryTextOrConfig.text === "string"
  ) {
    if (queryTextOrConfig.text.trim().length === 0) {
      throw new TypeError("pool.query received an empty SQL config.text string.");
    }
  } else {
    throw new TypeError(
      `pool.query received an invalid or undefined query (${String(queryTextOrConfig)}). Check for a missing comma between a SQL template literal and its parameter array.`
    );
  }

  if (values !== undefined && typeof values !== "function" && !Array.isArray(values)) {
    throw new TypeError(
      "pool.query received non-array query parameters; expected an array of parameter values."
    );
  }
}

const rawQuery = pool.query.bind(pool);
pool.query = function safePoolQuery(queryTextOrConfig, values, callback) {
  assertValidQueryArgs(queryTextOrConfig, values);
  if (values === undefined) {
    return rawQuery(queryTextOrConfig);
  }
  if (callback === undefined) {
    return rawQuery(queryTextOrConfig, values);
  }
  return rawQuery(queryTextOrConfig, values, callback);
};

module.exports = { pool, assertValidQueryArgs };
