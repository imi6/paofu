"use strict";
const { readFileSync } = require("node:fs");

const schemaVersion = 60;
function isSupportedMysqlVersion(version) {
  const text = String(version ?? "");
  if (/mariadb/i.test(text)) return false;
  const match = /^(\d+)\.(\d+)\./.exec(text);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return (major === 5 && minor === 7) || major === 8;
}

function numberOption(value, fallback, max, name) {
  if (value == null || value === "") return fallback;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Error(`Invalid ${name}`);
  return Number(value);
}

// Shared with the standalone migration and import programs. Never infer a deployment
// from DATABASE_PATH, development defaults, a URL containing credentials, or root.
function connectionOptions(env) {
  const socketPath = env.MYSQL_SOCKET?.trim();
  const host = env.MYSQL_HOST?.trim() || (socketPath ? "localhost" : "");
  if (socketPath && (!socketPath.startsWith("/") || socketPath.includes("\0"))) throw new Error("Invalid MYSQL_SOCKET");
  const database = env.MYSQL_DATABASE?.trim();
  const user = env.MYSQL_USER?.trim();
  const password = env.MYSQL_PASSWORD;
  if (!host || !/^[A-Za-z0-9_.:-]{1,253}$/.test(host)) throw new Error("Invalid MYSQL_HOST");
  if (!database || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(database) ||
      /^(mysql|sys|information_schema|performance_schema)$/i.test(database)) throw new Error("Invalid MYSQL_DATABASE");
  if (!user || !/^[A-Za-z0-9_.-]{1,32}$/.test(user) || user.toLowerCase() === "root") throw new Error("Invalid MYSQL_USER");
  if (!password || password.trim().length < 16 || /[\r\n\0]/.test(password)) throw new Error("Invalid MYSQL_PASSWORD");
  const loopback = ["127.0.0.1", "::1", "localhost"].includes(host);
  const tls = env.MYSQL_TLS || (loopback ? "local" : "verify");
  if (tls !== "verify" && tls !== "local") throw new Error("Invalid MYSQL_TLS");
  if (tls === "local" && !loopback) throw new Error("Remote MySQL requires verified TLS");
  if (tls === "local" && env.MYSQL_CA_FILE) throw new Error("MYSQL_CA_FILE requires verified TLS");
  if (socketPath && (tls !== "local" || host !== "localhost")) throw new Error("Invalid local MySQL socket settings");
  const serverPublicKey = tls === "local" && !socketPath && env.MYSQL_PUBLIC_KEY_FILE
    ? readFileSync(env.MYSQL_PUBLIC_KEY_FILE, "utf8") : undefined;
  const ssl = tls === "verify" ? {
    rejectUnauthorized: true, verifyIdentity: true, minVersion: "TLSv1.2",
    ...(env.MYSQL_CA_FILE ? { ca: readFileSync(env.MYSQL_CA_FILE, "utf8") } : {}),
  } : undefined;
  return {
    host, database, user, password, ssl, socketPath, serverPublicKey,
    // Loopback only: fetch the MySQL RSA key when a local public-key file is not mounted.
    // Remote database connections always require verified TLS and never retrieve an untrusted key.
    allowPublicKeyRetrieval: tls === "local" && !socketPath && !serverPublicKey,
    port: numberOption(env.MYSQL_PORT, 3306, 65535, "MYSQL_PORT"),
    charset: "UTF8MB4_BIN", timezone: "Z", dateStrings: true, supportBigNumbers: true,
    multipleStatements: false, flags: ["-LOCAL_FILES", "-FOUND_ROWS"], namedPlaceholders: false,
    connectTimeout: 5000, enableKeepAlive: true, disableEval: true, maxPreparedStatements: 256,
  };
}

function poolOptions(env) {
  const connectionLimit = numberOption(env.MYSQL_POOL_SIZE, 200, 200, "MYSQL_POOL_SIZE");
  return { ...connectionOptions(env), connectionLimit, maxIdle: Math.min(4, connectionLimit - 1),
    idleTimeout: 60000, waitForConnections: true, queueLimit: connectionLimit * 4 };
}
module.exports = { connectionOptions, poolOptions, schemaVersion, isSupportedMysqlVersion };
