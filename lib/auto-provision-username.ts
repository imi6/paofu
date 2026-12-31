import "server-only";

import {
  apiHubAccountHash,
  bykeyAccountHash,
  g1AccountHash,
  hotkeyAccountHash,
  kangarooAccountHash,
  nonoapiAccountHash,
  oaiAccountHash,
  gateway8088AccountHash,
  xlinkAccountHash,
  lk999AccountHash,
  one19AccountHash,
  supperAccountHash,
  tmdAccountHash,
} from "./apihub-account";
import { getDatabase } from "./mysql";

const hashFunctions = [
  apiHubAccountHash,
  g1AccountHash,
  kangarooAccountHash,
  one19AccountHash,
  supperAccountHash,
  tmdAccountHash,
  nonoapiAccountHash,
  bykeyAccountHash,
  hotkeyAccountHash,
  oaiAccountHash,
  gateway8088AccountHash,
  xlinkAccountHash,
  lk999AccountHash,
];

const jobChecks = [
  ["inventory_auto_provision_jobs", g1AccountHash],
  ["inventory_apihub_auto_provision_jobs", apiHubAccountHash],
  ["inventory_kangaroo_auto_provision_jobs", kangarooAccountHash],
  ["inventory_supper_auto_provision_jobs", supperAccountHash],
  ["inventory_tmd_auto_provision_jobs", tmdAccountHash],
  ["inventory_nonoapi_auto_provision_jobs", nonoapiAccountHash],
  ["inventory_bykey_auto_provision_jobs", bykeyAccountHash],
  ["inventory_hotkey_auto_provision_jobs", hotkeyAccountHash],
  ["inventory_oai_auto_provision_jobs", oaiAccountHash],
  ["inventory_8088_auto_provision_jobs", gateway8088AccountHash],
  ["inventory_xlink_auto_provision_jobs", xlinkAccountHash],
  ["inventory_lk999_auto_provision_jobs", lk999AccountHash],
] as const;

/** Checks every provider's hashed seats, bindings and pending jobs for a username collision. */
export async function autoProvisionUsernameIsFree(username: string): Promise<boolean> {
  const hashes = hashFunctions.map(hash => hash(username));
  const placeholders = hashes.map(() => "?").join(", ");
  const jobs = jobChecks.map(([table]) => `SELECT 1 AS found FROM ${table} WHERE username_hash = ?`).join(" UNION ALL ");
  const jobParams = jobChecks.map(([, hash]) => hash(username));
  const found = await getDatabase().prepare(`
    SELECT 1 AS found FROM inventory_seat_credentials WHERE account_hash IN (${placeholders})
    UNION ALL
    SELECT 1 AS found FROM station_bindings WHERE account_hash IN (${placeholders}) AND status IN ('pending', 'approved')
    UNION ALL
    ${jobs}
    LIMIT 1
  `).get(...hashes, ...hashes, ...jobParams);
  return !found;
}
