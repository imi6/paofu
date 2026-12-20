const fallbackAdminPath = "/manage";
const reservedPaths = [
  "/admin", "/api", "/_next", "/stations", "/robots.txt", "/favicon.ico", "/platforms",
  "/updates", "/partner", "/claim", "/me", "/bills", "/unsettled", "/tools", "/member-auth", "/member-profile",
];

export function isValidAdminPath(configuredPath: string): boolean {
  const trimmedPath = configuredPath.trim();
  const normalizedPath = trimmedPath.startsWith("/")
    ? trimmedPath
    : "/" + trimmedPath;
  const adminPath = normalizedPath.replace(/\/+$/, "");

  return /^\/[A-Za-z0-9][A-Za-z0-9/_-]{0,127}$/.test(adminPath) &&
    !adminPath.includes("//") &&
    !reservedPaths.some((reservedPath) =>
    adminPath === reservedPath || adminPath.startsWith(reservedPath + "/"),
  );
}

export function getAdminPath(requestPath?: string | null): string {
  const configuredPath = requestPath?.trim() || process.env.ADMIN_PATH?.trim() || "";
  const normalizedPath = configuredPath.startsWith("/")
    ? configuredPath
    : "/" + configuredPath;
  const adminPath = normalizedPath.replace(/\/+$/, "");

  return isValidAdminPath(adminPath) ? adminPath : fallbackAdminPath;
}
