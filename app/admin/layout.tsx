import type { ReactNode } from "react";

export const dynamic = "force-dynamic";

// Shared layouts persist across client navigations. Business pages and actions
// enforce the admin gate before reading or changing data (lib/admin-access).
export default function AdminLayout({ children }: Readonly<{ children: ReactNode }>) {
  return children;
}
