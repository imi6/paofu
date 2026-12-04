const fallbackAdminPath = "/replace-this-with-a-random-path";
const reservedPaths = ["/admin", "/api", "/_next", "/stations", "/robots.txt", "/favicon.ico"];

export function getAdminPath(): string {
  const configuredPath = process.env.ADMIN_PATH?.trim() ?? "";
  const normalizedPath = configuredPath.startsWith("/")
    ? configuredPath
    : "/" + configuredPath;
  const adminPath = normalizedPath.replace(/\/+$/, "");

  if (!/^\/[A-Za-z0-9][A-Za-z0-9/_-]{0,127}$/.test(adminPath) || adminPath.includes("//")) {
    return fallbackAdminPath;
  }

  if (reservedPaths.some((reservedPath) =>
    adminPath === reservedPath || adminPath.startsWith(reservedPath + "/"),
  )) {
    return fallbackAdminPath;
  }

  return adminPath;
}
