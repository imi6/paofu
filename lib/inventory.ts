import "server-only";

import { randomBytes, randomUUID } from "node:crypto";
import { DataValidationError, type AdminStation } from "./db";
import { apiHubAccountHash, bykeyAccountHash, g1AccountHash, gateway8088AccountHash, hotkeyAccountHash, kangarooAccountHash, nonoapiAccountHash, oaiAccountHash, one19AccountHash, supperAccountHash, tmdAccountHash, xlinkAccountHash, lk999AccountHash } from "./apihub-account";
import { memberBykeyStationId } from "./binding-types";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import type { Assignment, AvailableSeat, Stock } from "./portal-types";

export type AutoProvisionProvider = "g1" | "apihub" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "bykey" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";

export interface InventoryAutoProvision {
  provider: AutoProvisionProvider;
  enabled: boolean;
  targetStock: number;
  usernamePrefix: string;
  gasRate: number;
  gcpRate: number;
  status: string;
  error: string;
  lastRunAt: string | null;
  lastCreatedAt: string | null;
}

export interface InventoryStation extends Stock {
  id: string;
  name: string;
  publicationStatus: AdminStation["publicationStatus"];
  revision: number;
  withdrawalEnabled: boolean;
  withdrawalDailyLimit: number | null;
  autoProvision: InventoryAutoProvision;
}

export interface InventoryInput {
  stationId: string;
  revision: number;
  mode: string;
  message: string;
  codes: string;
  credentialProvider?: "apihub" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";
  withdrawalEnabled?: boolean;
  withdrawalDailyLimit?: number | null;
  autoProvision?: { provider?: AutoProvisionProvider; enabled: boolean; targetStock: number; usernamePrefix?: string; gasRate?: number; gcpRate?: number };
}

export interface SeatAccount {
  username: string;
  password?: string;
}

export interface SeatCredentials extends SeatAccount {
  password: string;
}

export interface ClaimedSeat {
  code: string;
  accountName?: string;
  stationId: string;
  stationName: string;
  memberId: string;
  memberName?: string;
  claimedAt: string;
}

type ParsedCredential = { code: string; line: number; credentials?: SeatCredentials; accountHash?: string };

// Provider-issued logins may be e-mail shaped (TMD uses e.g. 1234-567-89@host.tld).
const accountPattern = /^[A-Za-z0-9._%+@-]{1,128}$/;
const credentialContext = (seatId: string, stationId: string) => JSON.stringify(["inventory-seat-credential", seatId, stationId]);
const bindingContext = (id: string, memberId: string, stationId: string) => JSON.stringify(["station-binding", id, memberId, stationId]);
const bindingPasswordContext = (id: string) => JSON.stringify(["station-binding-password", id]);
const accountHash = apiHubAccountHash;
const allowedAccountHashes = [apiHubAccountHash, g1AccountHash, kangarooAccountHash, one19AccountHash, supperAccountHash, tmdAccountHash, nonoapiAccountHash, bykeyAccountHash, hotkeyAccountHash, oaiAccountHash, gateway8088AccountHash, xlinkAccountHash, lk999AccountHash];

interface AllocationRecord extends Assignment {
  memberId: string;
  accountName?: string;
}

const stockFields = `
  COALESCE(i.mode, 'paused') AS mode, COALESCE(i.message, '') AS message,
  i.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM inventory_seats WHERE available_station_id = s.id) AS available
`;

export async function getStocks(): Promise<Record<string, Stock>> {
  const rows = await getDatabase().prepare(`
    SELECT s.id, ${stockFields}
    FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
    WHERE s.publication_status = 'published'
  `).all<Stock & { id: string }>();
  return Object.fromEntries(rows.map(({ id, ...stock }) => [id, stock] as const));
}

/** Whether members may submit platform-side withdrawal requests for a station. Defaults to enabled. */
export async function isStationWithdrawalEnabled(stationId: string): Promise<boolean> {
  validateId(stationId, "号台");
  const row = await getDatabase().prepare(
    "SELECT enabled FROM station_withdrawal_settings WHERE station_id = ?",
  ).get<{ enabled: number | boolean }>(stationId);
  return row ? Boolean(row.enabled) : true;
}

/** Station-level withdrawal switches keyed by station id. Missing rows mean enabled. */
export async function getStationWithdrawalSettings(): Promise<Record<string, boolean>> {
  const rows = await getDatabase().prepare(
    "SELECT station_id AS stationId, enabled FROM station_withdrawal_settings",
  ).all<{ stationId: string; enabled: number | boolean }>();
  return Object.fromEntries(rows.map(row => [row.stationId, Boolean(row.enabled)]));
}

/** Unassigned seats at published stations. Pausing does not discard stock. */
export async function inventoryCount(): Promise<number> {
  const row = await getDatabase().prepare(`
    SELECT COUNT(*) AS total FROM stations s
    JOIN inventory_seats seat ON seat.available_station_id = s.id
    WHERE s.publication_status = 'published'
  `).get<{ total: number }>();
  return row?.total ?? 0;
}

export async function getAdminInventory(): Promise<InventoryStation[]> {
  const rows = await getDatabase().prepare(`
    SELECT s.id, s.name, s.publication_status AS publicationStatus,
      COALESCE(i.revision, 0) AS revision, COALESCE(w.enabled, 1) AS withdrawalEnabled,
      l.daily_limit AS withdrawalDailyLimit, ${stockFields},
      a.station_id AS g1ConfigStationId, COALESCE(a.enabled, 0) AS g1Enabled,
      COALESCE(a.target_stock, 0) AS g1TargetStock,
      COALESCE(a.username_prefix, 'xgzzs') AS g1UsernamePrefix,
      COALESCE(a.last_status, '') AS g1Status, COALESCE(a.last_error, '') AS g1Error,
      a.last_run_at AS g1LastRunAt, a.last_created_at AS g1LastCreatedAt, a.updated_at AS g1UpdatedAt,
      b.station_id AS apiConfigStationId, COALESCE(b.enabled, 0) AS apiEnabled,
      COALESCE(b.target_stock, 0) AS apiTargetStock,
      COALESCE(b.username_prefix, 'apihub') AS apiUsernamePrefix,
      COALESCE(b.last_status, '') AS apiStatus, COALESCE(b.last_error, '') AS apiError,
      b.last_run_at AS apiLastRunAt, b.last_created_at AS apiLastCreatedAt, b.updated_at AS apiUpdatedAt,
      c.station_id AS kangarooConfigStationId, COALESCE(c.enabled, 0) AS kangarooEnabled,
      COALESCE(c.target_stock, 0) AS kangarooTargetStock,
      COALESCE(c.username_prefix, 'dsmt') AS kangarooUsernamePrefix,
      COALESCE(c.last_status, '') AS kangarooStatus, COALESCE(c.last_error, '') AS kangarooError,
      c.last_run_at AS kangarooLastRunAt, c.last_created_at AS kangarooLastCreatedAt, c.updated_at AS kangarooUpdatedAt,
      d.station_id AS supperConfigStationId, COALESCE(d.enabled, 0) AS supperEnabled,
      COALESCE(d.target_stock, 0) AS supperTargetStock,
      COALESCE(d.username_prefix, 'supper') AS supperUsernamePrefix,
      COALESCE(d.last_status, '') AS supperStatus, COALESCE(d.last_error, '') AS supperError,
      d.last_run_at AS supperLastRunAt, d.last_created_at AS supperLastCreatedAt, d.updated_at AS supperUpdatedAt,
      e.station_id AS tmdConfigStationId, COALESCE(e.enabled, 0) AS tmdEnabled,
      COALESCE(e.target_stock, 0) AS tmdTargetStock,
      COALESCE(e.username_prefix, 'tmd') AS tmdUsernamePrefix,
      COALESCE(e.last_status, '') AS tmdStatus, COALESCE(e.last_error, '') AS tmdError,
      e.last_run_at AS tmdLastRunAt, e.last_created_at AS tmdLastCreatedAt, e.updated_at AS tmdUpdatedAt,
      f.station_id AS nonoapiConfigStationId, COALESCE(f.enabled, 0) AS nonoapiEnabled,
      COALESCE(f.target_stock, 0) AS nonoapiTargetStock,
      COALESCE(f.username_prefix, 'nono') AS nonoapiUsernamePrefix,
      COALESCE(f.last_status, '') AS nonoapiStatus, COALESCE(f.last_error, '') AS nonoapiError,
      f.last_run_at AS nonoapiLastRunAt, f.last_created_at AS nonoapiLastCreatedAt, f.updated_at AS nonoapiUpdatedAt,
      COALESCE(r.gas_rate, 76) AS nonoapiGasRate, COALESCE(r.gcp_rate, 34) AS nonoapiGcpRate,
      g.station_id AS bykeyConfigStationId, COALESCE(g.enabled, 0) AS bykeyEnabled,
      COALESCE(g.target_stock, 0) AS bykeyTargetStock,
      COALESCE(g.username_prefix, 'bykey') AS bykeyUsernamePrefix,
      COALESCE(g.last_status, '') AS bykeyStatus, COALESCE(g.last_error, '') AS bykeyError,
      g.last_run_at AS bykeyLastRunAt, g.last_created_at AS bykeyLastCreatedAt, g.updated_at AS bykeyUpdatedAt,
      h.station_id AS hotkeyConfigStationId, COALESCE(h.enabled, 0) AS hotkeyEnabled,
      COALESCE(h.target_stock, 0) AS hotkeyTargetStock,
      COALESCE(h.username_prefix, 'hotkey') AS hotkeyUsernamePrefix,
      COALESCE(h.last_status, '') AS hotkeyStatus, COALESCE(h.last_error, '') AS hotkeyError,
      h.last_run_at AS hotkeyLastRunAt, h.last_created_at AS hotkeyLastCreatedAt, h.updated_at AS hotkeyUpdatedAt,
      j.station_id AS oaiConfigStationId, COALESCE(j.enabled, 0) AS oaiEnabled,
      COALESCE(j.target_stock, 0) AS oaiTargetStock,
      COALESCE(j.username_prefix, 'oai') AS oaiUsernamePrefix,
      COALESCE(j.last_status, '') AS oaiStatus, COALESCE(j.last_error, '') AS oaiError,
      j.last_run_at AS oaiLastRunAt, j.last_created_at AS oaiLastCreatedAt, j.updated_at AS oaiUpdatedAt,
      k.station_id AS g8088ConfigStationId, COALESCE(k.enabled, 0) AS g8088Enabled,
      COALESCE(k.target_stock, 0) AS g8088TargetStock,
      COALESCE(k.username_prefix, '8088') AS g8088UsernamePrefix,
      COALESCE(k.last_status, '') AS g8088Status, COALESCE(k.last_error, '') AS g8088Error,
      k.last_run_at AS g8088LastRunAt, k.last_created_at AS g8088LastCreatedAt, k.updated_at AS g8088UpdatedAt,
      m.station_id AS xlinkConfigStationId, COALESCE(m.enabled, 0) AS xlinkEnabled,
      COALESCE(m.target_stock, 0) AS xlinkTargetStock,
      COALESCE(m.username_prefix, 'xlink') AS xlinkUsernamePrefix,
      COALESCE(m.last_status, '') AS xlinkStatus, COALESCE(m.last_error, '') AS xlinkError,
      m.last_run_at AS xlinkLastRunAt, m.last_created_at AS xlinkLastCreatedAt, m.updated_at AS xlinkUpdatedAt,
      n.station_id AS lk999ConfigStationId, COALESCE(n.enabled, 0) AS lk999Enabled,
      COALESCE(n.target_stock, 0) AS lk999TargetStock,
      COALESCE(n.username_prefix, 'lk999') AS lk999UsernamePrefix,
      COALESCE(n.last_status, '') AS lk999Status, COALESCE(n.last_error, '') AS lk999Error,
      n.last_run_at AS lk999LastRunAt, n.last_created_at AS lk999LastCreatedAt, n.updated_at AS lk999UpdatedAt
    FROM stations s LEFT JOIN station_inventory i ON i.station_id = s.id
    LEFT JOIN station_withdrawal_settings w ON w.station_id = s.id
    LEFT JOIN station_withdrawal_limits l ON l.station_id = s.id
    LEFT JOIN station_auto_provision a ON a.station_id = s.id
    LEFT JOIN station_apihub_auto_provision b ON b.station_id = s.id
    LEFT JOIN station_kangaroo_auto_provision c ON c.station_id = s.id
    LEFT JOIN station_supper_auto_provision d ON d.station_id = s.id
    LEFT JOIN station_tmd_auto_provision e ON e.station_id = s.id
    LEFT JOIN station_nonoapi_auto_provision f ON f.station_id = s.id
    LEFT JOIN station_nonoapi_provision_rates r ON r.station_id = s.id
    LEFT JOIN station_bykey_auto_provision g ON g.station_id = s.id
    LEFT JOIN station_hotkey_auto_provision h ON h.station_id = s.id
    LEFT JOIN station_oai_auto_provision j ON j.station_id = s.id
    LEFT JOIN station_8088_auto_provision k ON k.station_id = s.id
    LEFT JOIN station_xlink_auto_provision m ON m.station_id = s.id
    LEFT JOIN station_lk999_auto_provision n ON n.station_id = s.id
    ORDER BY s.is_pinned DESC, s.sort_order, s.name COLLATE utf8mb4_unicode_ci, s.id
  `).all<Omit<InventoryStation, "withdrawalEnabled" | "withdrawalDailyLimit"> & {
    withdrawalEnabled: number | boolean;
    withdrawalDailyLimit: number | string | null;
    g1ConfigStationId: string | null;
    g1Enabled: number | boolean;
    g1TargetStock: number;
    g1UsernamePrefix: string;
    g1Status: string;
    g1Error: string;
    g1LastRunAt: string | null;
    g1LastCreatedAt: string | null;
    g1UpdatedAt: string | null;
    apiConfigStationId: string | null;
    apiEnabled: number | boolean;
    apiTargetStock: number;
    apiUsernamePrefix: string;
    apiStatus: string;
    apiError: string;
    apiLastRunAt: string | null;
    apiLastCreatedAt: string | null;
    apiUpdatedAt: string | null;
    kangarooConfigStationId: string | null;
    kangarooEnabled: number | boolean;
    kangarooTargetStock: number;
    kangarooUsernamePrefix: string;
    kangarooStatus: string;
    kangarooError: string;
    kangarooLastRunAt: string | null;
    kangarooLastCreatedAt: string | null;
    kangarooUpdatedAt: string | null;
    supperConfigStationId: string | null;
    supperEnabled: number | boolean;
    supperTargetStock: number;
    supperUsernamePrefix: string;
    supperStatus: string;
    supperError: string;
    supperLastRunAt: string | null;
    supperLastCreatedAt: string | null;
    supperUpdatedAt: string | null;
    tmdConfigStationId: string | null;
    tmdEnabled: number | boolean;
    tmdTargetStock: number;
    tmdUsernamePrefix: string;
    tmdStatus: string;
    tmdError: string;
    tmdLastRunAt: string | null;
    tmdLastCreatedAt: string | null;
    tmdUpdatedAt: string | null;
    nonoapiConfigStationId: string | null;
    nonoapiEnabled: number | boolean;
    nonoapiTargetStock: number;
    nonoapiUsernamePrefix: string;
    nonoapiStatus: string;
    nonoapiError: string;
    nonoapiLastRunAt: string | null;
    nonoapiLastCreatedAt: string | null;
    nonoapiUpdatedAt: string | null;
    nonoapiGasRate: number;
    nonoapiGcpRate: number;
    bykeyConfigStationId: string | null;
    bykeyEnabled: number | boolean;
    bykeyTargetStock: number;
    bykeyUsernamePrefix: string;
    bykeyStatus: string;
    bykeyError: string;
    bykeyLastRunAt: string | null;
    bykeyLastCreatedAt: string | null;
    bykeyUpdatedAt: string | null;
    hotkeyConfigStationId: string | null;
    hotkeyEnabled: number | boolean;
    hotkeyTargetStock: number;
    hotkeyUsernamePrefix: string;
    hotkeyStatus: string;
    hotkeyError: string;
    hotkeyLastRunAt: string | null;
    hotkeyLastCreatedAt: string | null;
    hotkeyUpdatedAt: string | null;
    oaiConfigStationId: string | null;
    oaiEnabled: number | boolean;
    oaiTargetStock: number;
    oaiUsernamePrefix: string;
    oaiStatus: string;
    oaiError: string;
    oaiLastRunAt: string | null;
    oaiLastCreatedAt: string | null;
    oaiUpdatedAt: string | null;
    g8088ConfigStationId: string | null;
    g8088Enabled: number | boolean;
    g8088TargetStock: number;
    g8088UsernamePrefix: string;
    g8088Status: string;
    g8088Error: string;
    g8088LastRunAt: string | null;
    g8088LastCreatedAt: string | null;
    g8088UpdatedAt: string | null;
    xlinkConfigStationId: string | null;
    xlinkEnabled: number | boolean;
    xlinkTargetStock: number;
    xlinkUsernamePrefix: string;
    xlinkStatus: string;
    xlinkError: string;
    xlinkLastRunAt: string | null;
    xlinkLastCreatedAt: string | null;
    xlinkUpdatedAt: string | null;
    lk999ConfigStationId: string | null;
    lk999Enabled: number | boolean;
    lk999TargetStock: number;
    lk999UsernamePrefix: string;
    lk999Status: string;
    lk999Error: string;
    lk999LastRunAt: string | null;
    lk999LastCreatedAt: string | null;
    lk999UpdatedAt: string | null;
  }>();
  return rows.map(({
    withdrawalEnabled, withdrawalDailyLimit,
    g1ConfigStationId, g1Enabled, g1TargetStock, g1UsernamePrefix, g1Status, g1Error,
    g1LastRunAt, g1LastCreatedAt, g1UpdatedAt,
    apiConfigStationId, apiEnabled, apiTargetStock, apiUsernamePrefix, apiStatus, apiError,
    apiLastRunAt, apiLastCreatedAt, apiUpdatedAt,
    kangarooConfigStationId, kangarooEnabled, kangarooTargetStock, kangarooUsernamePrefix,
    kangarooStatus, kangarooError, kangarooLastRunAt, kangarooLastCreatedAt, kangarooUpdatedAt,
    supperConfigStationId, supperEnabled, supperTargetStock, supperUsernamePrefix,
    supperStatus, supperError, supperLastRunAt, supperLastCreatedAt, supperUpdatedAt,
    tmdConfigStationId, tmdEnabled, tmdTargetStock, tmdUsernamePrefix,
    tmdStatus, tmdError, tmdLastRunAt, tmdLastCreatedAt, tmdUpdatedAt,
    nonoapiConfigStationId, nonoapiEnabled, nonoapiTargetStock, nonoapiUsernamePrefix,
    nonoapiStatus, nonoapiError, nonoapiLastRunAt, nonoapiLastCreatedAt, nonoapiUpdatedAt,
    nonoapiGasRate, nonoapiGcpRate,
    bykeyConfigStationId, bykeyEnabled, bykeyTargetStock, bykeyUsernamePrefix,
    bykeyStatus, bykeyError, bykeyLastRunAt, bykeyLastCreatedAt, bykeyUpdatedAt,
    hotkeyConfigStationId, hotkeyEnabled, hotkeyTargetStock, hotkeyUsernamePrefix,
    hotkeyStatus, hotkeyError, hotkeyLastRunAt, hotkeyLastCreatedAt, hotkeyUpdatedAt,
    oaiConfigStationId, oaiEnabled, oaiTargetStock, oaiUsernamePrefix,
    oaiStatus, oaiError, oaiLastRunAt, oaiLastCreatedAt, oaiUpdatedAt,
    g8088ConfigStationId, g8088Enabled, g8088TargetStock, g8088UsernamePrefix,
    g8088Status, g8088Error, g8088LastRunAt, g8088LastCreatedAt, g8088UpdatedAt,
    xlinkConfigStationId, xlinkEnabled, xlinkTargetStock, xlinkUsernamePrefix,
    xlinkStatus, xlinkError, xlinkLastRunAt, xlinkLastCreatedAt, xlinkUpdatedAt,
    lk999ConfigStationId, lk999Enabled, lk999TargetStock, lk999UsernamePrefix,
    lk999Status, lk999Error, lk999LastRunAt, lk999LastCreatedAt, lk999UpdatedAt,
    ...station
  }) => {
    type ProvisionChoice = {
      provider: AutoProvisionProvider;
      enabled: boolean;
      targetStock: number;
      usernamePrefix: string;
      status: string;
      error: string;
      lastRunAt: string | null;
      lastCreatedAt: string | null;
      updatedAt: string;
    };
    const candidates: Array<ProvisionChoice | null> = [
      g1ConfigStationId !== null ? {
        provider: "g1" as const, enabled: Boolean(g1Enabled), targetStock: Number(g1TargetStock),
        usernamePrefix: g1UsernamePrefix, status: g1Status, error: g1Error,
        lastRunAt: g1LastRunAt, lastCreatedAt: g1LastCreatedAt, updatedAt: String(g1UpdatedAt ?? ""),
      } : null,
      apiConfigStationId !== null && (g1ConfigStationId === null || String(apiUpdatedAt ?? "") > String(g1UpdatedAt ?? "")) ? {
        provider: "apihub" as const, enabled: Boolean(apiEnabled), targetStock: Number(apiTargetStock),
        usernamePrefix: apiUsernamePrefix, status: apiStatus, error: apiError,
        lastRunAt: apiLastRunAt, lastCreatedAt: apiLastCreatedAt, updatedAt: String(apiUpdatedAt ?? ""),
      } : null,
    ];
    let chosen = candidates[0] ?? candidates[1];
    if (kangarooConfigStationId !== null &&
        (!chosen || String(kangarooUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "kangaroo" as const, enabled: Boolean(kangarooEnabled), targetStock: Number(kangarooTargetStock),
        usernamePrefix: kangarooUsernamePrefix, status: kangarooStatus, error: kangarooError,
        lastRunAt: kangarooLastRunAt, lastCreatedAt: kangarooLastCreatedAt, updatedAt: String(kangarooUpdatedAt ?? ""),
      };
    }
    if (supperConfigStationId !== null &&
        (!chosen || String(supperUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "supper" as const, enabled: Boolean(supperEnabled), targetStock: Number(supperTargetStock),
        usernamePrefix: supperUsernamePrefix, status: supperStatus, error: supperError,
        lastRunAt: supperLastRunAt, lastCreatedAt: supperLastCreatedAt, updatedAt: String(supperUpdatedAt ?? ""),
      };
    }
    if (tmdConfigStationId !== null &&
        (!chosen || String(tmdUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "tmd" as const, enabled: Boolean(tmdEnabled), targetStock: Number(tmdTargetStock),
        usernamePrefix: tmdUsernamePrefix, status: tmdStatus, error: tmdError,
        lastRunAt: tmdLastRunAt, lastCreatedAt: tmdLastCreatedAt, updatedAt: String(tmdUpdatedAt ?? ""),
      };
    }
    if (nonoapiConfigStationId !== null &&
        (!chosen || String(nonoapiUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "nonoapi" as const, enabled: Boolean(nonoapiEnabled), targetStock: Number(nonoapiTargetStock),
        usernamePrefix: nonoapiUsernamePrefix, status: nonoapiStatus, error: nonoapiError,
        lastRunAt: nonoapiLastRunAt, lastCreatedAt: nonoapiLastCreatedAt, updatedAt: String(nonoapiUpdatedAt ?? ""),
      };
    }
    if (bykeyConfigStationId !== null &&
        (!chosen || String(bykeyUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "bykey" as const, enabled: Boolean(bykeyEnabled), targetStock: Number(bykeyTargetStock),
        usernamePrefix: bykeyUsernamePrefix, status: bykeyStatus, error: bykeyError,
        lastRunAt: bykeyLastRunAt, lastCreatedAt: bykeyLastCreatedAt, updatedAt: String(bykeyUpdatedAt ?? ""),
      };
    }
    if (hotkeyConfigStationId !== null &&
        (!chosen || String(hotkeyUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "hotkey" as const, enabled: Boolean(hotkeyEnabled), targetStock: Number(hotkeyTargetStock),
        usernamePrefix: hotkeyUsernamePrefix, status: hotkeyStatus, error: hotkeyError,
        lastRunAt: hotkeyLastRunAt, lastCreatedAt: hotkeyLastCreatedAt, updatedAt: String(hotkeyUpdatedAt ?? ""),
      };
    }
    if (oaiConfigStationId !== null &&
        (!chosen || String(oaiUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "oai" as const, enabled: Boolean(oaiEnabled), targetStock: Number(oaiTargetStock),
        usernamePrefix: oaiUsernamePrefix, status: oaiStatus, error: oaiError,
        lastRunAt: oaiLastRunAt, lastCreatedAt: oaiLastCreatedAt, updatedAt: String(oaiUpdatedAt ?? ""),
      };
    }
    if (g8088ConfigStationId !== null &&
        (!chosen || String(g8088UpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "8088" as const, enabled: Boolean(g8088Enabled), targetStock: Number(g8088TargetStock),
        usernamePrefix: g8088UsernamePrefix, status: g8088Status, error: g8088Error,
        lastRunAt: g8088LastRunAt, lastCreatedAt: g8088LastCreatedAt, updatedAt: String(g8088UpdatedAt ?? ""),
      };
    }
    if (xlinkConfigStationId !== null &&
        (!chosen || String(xlinkUpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "xlink" as const, enabled: Boolean(xlinkEnabled), targetStock: Number(xlinkTargetStock),
        usernamePrefix: xlinkUsernamePrefix, status: xlinkStatus, error: xlinkError,
        lastRunAt: xlinkLastRunAt, lastCreatedAt: xlinkLastCreatedAt, updatedAt: String(xlinkUpdatedAt ?? ""),
      };
    }
    if (lk999ConfigStationId !== null &&
        (!chosen || String(lk999UpdatedAt ?? "") > chosen.updatedAt)) {
      chosen = {
        provider: "lk999" as const, enabled: Boolean(lk999Enabled), targetStock: Number(lk999TargetStock),
        usernamePrefix: lk999UsernamePrefix, status: lk999Status, error: lk999Error,
        lastRunAt: lk999LastRunAt, lastCreatedAt: lk999LastCreatedAt, updatedAt: String(lk999UpdatedAt ?? ""),
      };
    }
    if (!chosen) {
      chosen = {
        provider: "g1" as const, enabled: Boolean(g1Enabled), targetStock: Number(g1TargetStock),
        usernamePrefix: g1UsernamePrefix, status: g1Status, error: g1Error,
        lastRunAt: g1LastRunAt, lastCreatedAt: g1LastCreatedAt, updatedAt: String(g1UpdatedAt ?? ""),
      };
    }
    return {
      ...station,
      withdrawalEnabled: Boolean(withdrawalEnabled),
      withdrawalDailyLimit: withdrawalDailyLimit === null || withdrawalDailyLimit === undefined
        ? null : Number(withdrawalDailyLimit),
      autoProvision: {
        provider: chosen.provider,
        enabled: chosen.enabled,
        targetStock: chosen.targetStock,
        usernamePrefix: chosen.usernamePrefix,
        gasRate: Number(nonoapiGasRate ?? 76),
        gcpRate: Number(nonoapiGcpRate ?? 34),
        status: chosen.status,
        error: chosen.error,
        lastRunAt: chosen.lastRunAt,
        lastCreatedAt: chosen.lastCreatedAt,
      },
    };
  });
}

function validateId(value: string, label: string): void {
  if (typeof value !== "string" || !value || value.length > 128 || /\s/.test(value) || value.includes("\0")) {
    throw new DataValidationError(`${label}无效。`);
  }
}

// Seat identifiers are public labels, not a field for third-party credentials.
const credentialPattern = /@|:\/\/|(?:^|[^A-Za-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16}|password|passwd|api[-_ ]?key|(?:access[-_ ]?)?token|secret)|(?:密码|密钥|账号)\s*[:=：]/i;

function isSeatCode(code: string): boolean {
  return typeof code === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(code) && /[A-Za-z0-9]/.test(code);
}

function parseCredentials(text: string, provider: "apihub" | "hotkey" | "oai" | "8088" | "xlink" | "lk999" = "apihub"): ParsedCredential[] {
  const label = provider === "hotkey" ? "Hotkey" : provider === "oai" ? "OAI" : provider === "8088" ? "8088" : provider === "xlink" ? "Xlink" : provider === "lk999" ? "lk999" : "APIHub";
  const hashOf = provider === "hotkey" ? hotkeyAccountHash : provider === "oai" ? oaiAccountHash : provider === "8088" ? gateway8088AccountHash : provider === "xlink" ? xlinkAccountHash : provider === "lk999" ? lk999AccountHash : apiHubAccountHash;
  if (typeof text !== "string" || text.length > 200000) {
    throw new DataValidationError("账号列表过长，请分批录入。");
  }
  const credentials: ParsedCredential[] = [];
  const seenAccounts = new Set<string>();
  const seenCodes = new Set<string>();
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue;
    const separator = line.indexOf("|");
    if (separator < 0) {
      const code = line.trim();
      if (!isSeatCode(code) || credentialPattern.test(code)) {
        throw new DataValidationError(`第 ${index + 1} 行格式无效，请使用“${label}账号|密码”。`);
      }
      const normalized = code.toLowerCase();
      if (seenCodes.has(normalized)) throw new DataValidationError(`第 ${index + 1} 个编号重复，本次更改未保存。`);
      seenCodes.add(normalized);
      credentials.push({ code, line: index + 1 });
      continue;
    }
    const username = separator < 0 ? "" : line.slice(0, separator).trim();
    const password = separator < 0 ? "" : line.slice(separator + 1);
    if (!accountPattern.test(username) || !/[A-Za-z0-9]/.test(username) ||
        /^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16})/i.test(username) ||
        !password || password.length > 256 || /[\p{Cc}\p{Cf}]/u.test(password)) {
      throw new DataValidationError(`第 ${index + 1} 行格式无效，请使用“${label}账号|密码”。`);
    }
    const hash = hashOf(username);
    if (seenAccounts.has(hash)) throw new DataValidationError(`第 ${index + 1} 行账号重复，本次更改未保存。`);
    seenAccounts.add(hash);
    credentials.push({
      credentials: { username, password },
      code: `SEAT-${randomBytes(12).toString("hex").toUpperCase()}`,
      accountHash: hash,
      line: index + 1,
    });
  }
  if (credentials.length > 500) throw new DataValidationError("每次最多录入 500 个账号。");
  return credentials;
}

// Lock the parent first: even a station with no inventory row serializes first saves,
// claims and station deletion. A missing row cannot serve as a lock at READ COMMITTED.
async function lockStation(stationId: string) {
  const db = getDatabase();
  const station = await db.prepare(`
    SELECT name, publication_status AS publicationStatus FROM stations WHERE id = ? FOR UPDATE
  `).get<Pick<InventoryStation, "name" | "publicationStatus">>(stationId);
  if (!station) return undefined;
  const stock = await db.prepare(`
    SELECT mode, revision FROM station_inventory WHERE station_id = ? FOR UPDATE
  `).get<Pick<InventoryStation, "mode" | "revision">>(stationId);
  return { ...station, mode: stock?.mode ?? "paused", revision: stock?.revision ?? 0 };
}

async function insertBatch(stationId: string, credentials: ParsedCredential[], now: string) {
  if (!credentials.length) return;
  const db = getDatabase();
  const hashes = credentials.flatMap(item => item.accountHash ? [item.accountHash] : []);
  if (hashes.length) {
    const linked = await db.prepare(`
      SELECT account_hash AS accountHash FROM inventory_seat_credentials
      WHERE account_hash IN (${hashes.map(() => "?").join(", ")})
      UNION
      SELECT account_hash AS accountHash FROM station_bindings
      WHERE account_hash IN (${hashes.map(() => "?").join(", ")}) AND status IN ('pending', 'approved')
    `).all<{ accountHash: string }>(...hashes, ...hashes);
    if (linked.length) throw new DataValidationError("账号已录入或已绑定，本次更改未保存。");
  }
  const codes = credentials.filter(item => !item.credentials);
  if (codes.length) {
    const existing = await db.prepare(`SELECT code FROM inventory_seats
      WHERE code IN (${codes.map(() => "?").join(", ")})`).all<{ code: string }>(...codes.map(item => item.code));
    const seen = new Set(existing.map(item => item.code.toLowerCase()));
    const duplicate = codes.find(item => {
      const normalized = item.code.toLowerCase();
      if (seen.has(normalized)) return true;
      seen.add(normalized);
      return false;
    });
    if (duplicate) throw new DataValidationError(`第 ${duplicate.line} 个编号重复或已录入，本次更改未保存。`);
  }
  try {
    await db.prepare(`
      INSERT INTO inventory_seats (available_station_id, code, added_at)
      VALUES ${credentials.map(() => "(?, ?, ?)").join(", ")}
    `).run(...credentials.flatMap(item => [stationId, item.code, now]));
    const saved = await db.prepare(`SELECT id, code FROM inventory_seats WHERE code IN (${credentials.map(() => "?").join(", ")})`)
      .all<{ id: string; code: string }>(...credentials.map(item => item.code));
    const ids = new Map(saved.map(row => [row.code, String(row.id)]));
    const protectedCredentials = credentials.filter((item): item is ParsedCredential & {
      credentials: SeatCredentials;
      accountHash: string;
    } => Boolean(item.credentials && item.accountHash));
    if (protectedCredentials.length) await db.prepare(`
      INSERT INTO inventory_seat_credentials (seat_id, station_id, account_hash, credential_box)
      VALUES ${protectedCredentials.map(() => "(?, ?, ?, ?)").join(", ")}
    `).run(...protectedCredentials.flatMap(item => {
      const id = ids.get(item.code);
      if (!id) throw new Error("INVENTORY_SEAT_INSERT_FAILED");
      const plain = Buffer.from(JSON.stringify(item.credentials), "utf8");
      try { return [id, stationId, item.accountHash, seal(plain, credentialContext(id, stationId))]; }
      finally { plain.fill(0); }
    }));
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_DUP_ENTRY") throw error;
    throw new DataValidationError("账号已录入或已绑定，本次更改未保存。");
  }
}

/** Save the settings and the entire batch together, or roll them both back. */
export async function saveInventory(input: InventoryInput): Promise<number> {
  const { stationId, revision, mode } = input;
  validateId(stationId, "号台");
  if (mode !== "open" && mode !== "paused" && mode !== "legacy") {
    throw new DataValidationError("请选择有效的领取模式。");
  }
  if (typeof input.message !== "string" || input.message.length > 200 || input.message.includes("\0")) {
    throw new DataValidationError("公开说明不能超过 200 个字符。");
  }
  const message = input.message.trim();
  if (credentialPattern.test(message)) throw new DataValidationError("公开说明中请勿填写外站账号、密码或密钥。");
  if (input.withdrawalEnabled !== undefined && typeof input.withdrawalEnabled !== "boolean") {
    throw new DataValidationError("站内提现开关无效。");
  }
  if (input.withdrawalDailyLimit !== undefined && input.withdrawalDailyLimit !== null &&
      (!Number.isSafeInteger(input.withdrawalDailyLimit) || input.withdrawalDailyLimit < 1 || input.withdrawalDailyLimit > 99)) {
    throw new DataValidationError("每日提现申请次数必须是 1–99 的整数，留空则使用全局默认。");
  }
  const credentialProvider = input.credentialProvider === undefined ? "apihub" : input.credentialProvider;
  if (credentialProvider !== "apihub" && credentialProvider !== "hotkey" && credentialProvider !== "oai" && credentialProvider !== "8088" && credentialProvider !== "xlink" && credentialProvider !== "lk999") {
    throw new DataValidationError("请选择有效的子账号平台。");
  }
  const credentials = parseCredentials(input.codes, credentialProvider);
  let autoProvision: { provider: AutoProvisionProvider; enabled: boolean; targetStock: number; usernamePrefix: string; gasRate: number; gcpRate: number } | undefined;
  if (input.autoProvision !== undefined) {
    const candidate = input.autoProvision;
    if (!candidate || typeof candidate.enabled !== "boolean" ||
        !Number.isSafeInteger(candidate.targetStock) || candidate.targetStock < 0 || candidate.targetStock > 500) {
      throw new DataValidationError("自动开号目标库存必须为 0–500 的整数。");
    }
    if (candidate.enabled && candidate.targetStock < 1) {
      throw new DataValidationError("开启自动开号时，目标库存必须为 1–500。");
    }
    const provider = candidate.provider === undefined ? "g1" : candidate.provider;
    if (provider !== "g1" && provider !== "apihub" && provider !== "kangaroo" && provider !== "supper" &&
        provider !== "tmd" && provider !== "nonoapi" && provider !== "bykey" && provider !== "hotkey" && provider !== "oai" && provider !== "8088" && provider !== "xlink" && provider !== "lk999") {
      throw new DataValidationError("请选择有效的自动开号平台。");
    }
    const defaultPrefix = provider === "apihub" ? "apihub" : provider === "kangaroo" ? "dsmt"
      : provider === "supper" ? "supper" : provider === "tmd" ? "tmd"
        : provider === "nonoapi" ? "nono" : provider === "bykey" ? "bykey"
          : provider === "hotkey" ? "hotkey" : provider === "oai" ? "oai" : provider === "8088" ? "8088" : provider === "xlink" ? "xlink" : provider === "lk999" ? "lk999" : "xgzzs";
    const prefix = candidate.usernamePrefix === undefined ? defaultPrefix
      : typeof candidate.usernamePrefix === "string" ? candidate.usernamePrefix.trim() : "";
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(prefix)) {
      throw new DataValidationError("子账号前缀必须为 1–16 位英文字母、数字、连字符或下划线，且以字母开头。");
    }
    const gasRate = candidate.gasRate === undefined ? 76 : candidate.gasRate;
    const gcpRate = candidate.gcpRate === undefined ? 34 : candidate.gcpRate;
    if (!Number.isInteger(gasRate) || gasRate < 0 || gasRate > 100) {
      throw new DataValidationError("Google AI Studio (AS) 结算比例必须为 0–100 的整数。");
    }
    if (!Number.isInteger(gcpRate) || gcpRate < 0 || gcpRate > 100) {
      throw new DataValidationError("GCP 结算比例必须为 0–100 的整数。");
    }
    autoProvision = { provider, enabled: candidate.enabled, targetStock: candidate.targetStock, usernamePrefix: prefix, gasRate, gcpRate };
  }
  const db = getDatabase();
  const save = async () => {
    const current = await lockStation(stationId);
    if (!current) throw new DataValidationError("号台不存在，请刷新后重试。");
    if (!Number.isSafeInteger(revision) || current.revision !== revision) {
      throw new DataValidationError("库存设置已变更，请刷新后重新核对。");
    }
    const now = new Date().toISOString();
    await db.prepare(`
      INSERT INTO station_inventory (station_id, mode, message, updated_at) VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE mode = VALUES(mode), message = VALUES(message),
        updated_at = VALUES(updated_at), revision = station_inventory.revision + 1
    `).run(stationId, mode, message, now);
    if (input.withdrawalEnabled !== undefined) {
      await db.prepare(`INSERT INTO station_withdrawal_settings (station_id, enabled, updated_at)
        VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE enabled=VALUES(enabled), updated_at=VALUES(updated_at)`)
        .run(stationId, input.withdrawalEnabled ? 1 : 0, now);
    }
    if (input.withdrawalDailyLimit !== undefined) {
      if (input.withdrawalDailyLimit === null) {
        await db.prepare("DELETE FROM station_withdrawal_limits WHERE station_id=?").run(stationId);
      } else {
        await db.prepare(`INSERT INTO station_withdrawal_limits (station_id, daily_limit, updated_at)
          VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE daily_limit=VALUES(daily_limit), updated_at=VALUES(updated_at)`)
          .run(stationId, input.withdrawalDailyLimit, now);
      }
    }
    await insertBatch(stationId, credentials, now);
    if (credentialProvider === "hotkey" && credentials.some(item => item.accountHash)) {
      await db.prepare(`INSERT INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
        VALUES ('hotkey-accounts', 0, 0) ON DUPLICATE KEY UPDATE next_sync_ms = 0`).run();
    }
    if (credentialProvider === "oai" && credentials.some(item => item.accountHash)) {
      await db.prepare(`INSERT INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
        VALUES ('oai', 0, 0) ON DUPLICATE KEY UPDATE next_sync_ms = 0`).run();
    }
    if (credentialProvider === "8088" && credentials.some(item => item.accountHash)) {
      await db.prepare(`INSERT INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
        VALUES ('8088', 0, 0) ON DUPLICATE KEY UPDATE next_sync_ms = 0`).run();
    }
    if (credentialProvider === "xlink" && credentials.some(item => item.accountHash)) {
      await db.prepare(`INSERT INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
        VALUES ('xlink', 0, 0) ON DUPLICATE KEY UPDATE next_sync_ms = 0`).run();
    }
    if (credentialProvider === "lk999" && credentials.some(item => item.accountHash)) {
      await db.prepare(`INSERT INTO admin_supplier_sync_state (provider, next_sync_ms, leased_until)
        VALUES ('lk999', 0, 0) ON DUPLICATE KEY UPDATE next_sync_ms = 0`).run();
    }
    if (autoProvision) {
      await db.prepare(`
        INSERT INTO station_nonoapi_provision_rates (station_id, gas_rate, gcp_rate, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE gas_rate = VALUES(gas_rate), gcp_rate = VALUES(gcp_rate), updated_at = VALUES(updated_at)
      `).run(stationId, autoProvision.gasRate, autoProvision.gcpRate, now);
      const allOtherJobs: Array<[AutoProvisionProvider, string, string]> = [
        ["g1", "inventory_auto_provision_jobs", "G1"],
        ["apihub", "inventory_apihub_auto_provision_jobs", "APIHub"],
        ["kangaroo", "inventory_kangaroo_auto_provision_jobs", "袋鼠总供货商"],
        ["supper", "inventory_supper_auto_provision_jobs", "Supper 总供应商"],
        ["tmd", "inventory_tmd_auto_provision_jobs", "TMD 总供应商"],
        ["nonoapi", "inventory_nonoapi_auto_provision_jobs", "NonoAPI 总供应商"],
        ["bykey", "inventory_bykey_auto_provision_jobs", "量序云"],
        ["hotkey", "inventory_hotkey_auto_provision_jobs", "Hotkey 总供应商"],
        ["oai", "inventory_oai_auto_provision_jobs", "OAI 总供应商"],
        ["8088", "inventory_8088_auto_provision_jobs", "8088 总供货商"],
        ["xlink", "inventory_xlink_auto_provision_jobs", "Xlink 总供应商"],
        ["lk999", "inventory_lk999_auto_provision_jobs", "lk999 总供应商"],
      ];
      const otherJobs = allOtherJobs
        .filter(([provider]) => provider !== autoProvision.provider)
        .map(([, table, label]) => [
          table, `该号台仍有未完成的 ${label} 自动开号任务，请稍后再切换开号平台。`,
        ]);
      for (const [table, message] of otherJobs) {
        const pendingFilter = table === "inventory_auto_provision_jobs"
          ? "station_id = ? AND provider = 'g1' AND status = 'pending'"
          : "station_id = ? AND status = 'pending'";
        if (await db.prepare(`SELECT 1 AS found FROM ${table} WHERE ${pendingFilter} LIMIT 1`).get(stationId)) {
          throw new DataValidationError(message);
        }
      }
      const tables: Record<AutoProvisionProvider, string> = {
        g1: "station_auto_provision",
        apihub: "station_apihub_auto_provision",
        kangaroo: "station_kangaroo_auto_provision",
        supper: "station_supper_auto_provision",
        tmd: "station_tmd_auto_provision",
        nonoapi: "station_nonoapi_auto_provision",
        bykey: "station_bykey_auto_provision",
        hotkey: "station_hotkey_auto_provision",
        oai: "station_oai_auto_provision",
        "8088": "station_8088_auto_provision",
        xlink: "station_xlink_auto_provision",
        lk999: "station_lk999_auto_provision",
      };
      for (const [provider, table] of Object.entries(tables) as Array<[AutoProvisionProvider, string]>) {
        if (provider === autoProvision.provider) continue;
        await db.prepare(`DELETE FROM ${table} WHERE station_id = ?`).run(stationId);
      }
      if (autoProvision.provider === "g1") {
        await db.prepare(`
          INSERT INTO station_auto_provision
            (station_id, provider, enabled, target_stock, username_prefix, next_run_ms, leased_until,
              lease_token, last_status, last_error, created_at, updated_at)
          VALUES (?, 'g1', ?, ?, ?, 0, 0, '', '', '', ?, ?)
          ON DUPLICATE KEY UPDATE provider = 'g1', enabled = VALUES(enabled),
            target_stock = VALUES(target_stock), username_prefix = VALUES(username_prefix),
            next_run_ms = 0, last_status = '', last_error = '', updated_at = VALUES(updated_at)
        `).run(stationId, autoProvision.enabled ? 1 : 0, autoProvision.targetStock,
          autoProvision.usernamePrefix, now, now);
      } else {
        const table = tables[autoProvision.provider];
        await db.prepare(`
          INSERT INTO ${table}
            (station_id, enabled, target_stock, username_prefix, next_run_ms, leased_until,
              lease_token, last_status, last_error, created_at, updated_at)
          VALUES (?, ?, ?, ?, 0, 0, '', '', '', ?, ?)
          ON DUPLICATE KEY UPDATE enabled = VALUES(enabled),
            target_stock = VALUES(target_stock), username_prefix = VALUES(username_prefix),
            next_run_ms = 0, last_status = '', last_error = '', updated_at = VALUES(updated_at)
        `).run(stationId, autoProvision.enabled ? 1 : 0, autoProvision.targetStock,
          autoProvision.usernamePrefix, now, now);
      }
    }
    return credentials.length;
  };
  try {
    return await db.transaction(save);
  } catch (error) {
    // Different stations may import overlapping codes in opposite FIFO order.
    // Retry only a whole transaction, never a savepoint in a deadlock victim.
    if (db.inTransaction || (error as { code?: string }).code !== "ER_LOCK_DEADLOCK") throw error;
    return await db.transaction(save);
  }
}

const assignmentFields = `
  CAST(id AS CHAR) AS id, claimed_station_id AS stationId,
  claimed_station_name AS stationName, code, claimed_at AS claimedAt
`;

type AssignmentRow = Assignment & {
  seatId: string;
  credentialsBox: Buffer | null;
  accountHash: string | null;
  credentialStationId: string | null;
  bindingId: string | null;
  bindingAccountBox: Buffer | null;
  bindingPasswordBox: Buffer | null;
};

function readCredentials(box: Buffer, seatId: string, stationId: string, expectedHash?: string | null): SeatCredentials {
  const plain = open(box, credentialContext(seatId, stationId));
  try {
    const value = JSON.parse(plain.toString("utf8")) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_SEAT_CREDENTIALS");
    const row = value as Record<string, unknown>;
    const username = row.username;
    const password = row.password;
    if (typeof username !== "string" || typeof password !== "string") throw new Error("INVALID_SEAT_CREDENTIALS");
    if (expectedHash && !allowedAccountHashes.some(hash => hash(username) === expectedHash)) {
      throw new Error("INVALID_SEAT_CREDENTIALS");
    }
    return { username, password };
  } finally { plain.fill(0); }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

function openText(box: Buffer, contextValue: string): string | null {
  try {
    const plain = open(box, contextValue);
    try { return utf8.decode(plain); } finally { plain.fill(0); }
  } catch { return null; }
}

// Auto-linked APIHub bindings keep the account in station_bindings and the
// password (when saved) in station_binding_secrets. Legacy rows may lack a
// secret or contain older opaque bytes: show the account and omit the password.
function readBindingLogin(box: Buffer, passwordBox: Buffer | null, bindingId: string, memberId: string, stationId: string): SeatAccount | undefined {
  const username = openText(box, bindingContext(bindingId, memberId, stationId));
  if (!username) return undefined;
  const password = passwordBox ? openText(passwordBox, bindingPasswordContext(bindingId)) : null;
  if (password && password.length <= 256 && !/\p{Cc}/u.test(password)) return { username, password };
  return { username };
}

export async function getAssignments(memberId: string, includeCredentials = false): Promise<Array<Assignment & { credentials?: SeatAccount }>> {
  validateId(memberId, "会员");
  if (!includeCredentials) {
    return await getDatabase().prepare(`
      SELECT ${assignmentFields} FROM inventory_seats
      WHERE member_id = ? ORDER BY claimed_at DESC, inventory_seats.id DESC
    `).all<Assignment>(memberId);
  }
  const rows = await getDatabase().prepare(`
    SELECT CAST(seat.id AS CHAR) AS id, seat.claimed_station_id AS stationId,
      seat.claimed_station_name AS stationName, seat.code, seat.claimed_at AS claimedAt,
      CAST(seat.id AS CHAR) AS seatId, secret.credential_box AS credentialsBox,
      secret.account_hash AS accountHash, secret.station_id AS credentialStationId,
      binding.id AS bindingId, binding.account_box AS bindingAccountBox,
      bindingSecret.password_box AS bindingPasswordBox
    FROM inventory_seats seat
    LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
    LEFT JOIN station_bindings binding ON binding.member_id = seat.member_id
      AND binding.station_id = seat.claimed_station_id AND binding.status = 'approved' AND binding.station_id <> ?
    LEFT JOIN station_binding_secrets bindingSecret ON bindingSecret.binding_id = binding.id
    WHERE seat.member_id = ? ORDER BY seat.claimed_at DESC, seat.id DESC
  `).all<AssignmentRow>(memberBykeyStationId, memberId);
  return rows.map(({ seatId, credentialsBox, accountHash: hash, credentialStationId, bindingId, bindingAccountBox,
    bindingPasswordBox, ...assignment }) => {
    const credentials = credentialsBox && credentialStationId === assignment.stationId
      ? readCredentials(credentialsBox, seatId, credentialStationId, hash)
      : bindingId && bindingAccountBox
        ? readBindingLogin(bindingAccountBox, bindingPasswordBox, bindingId, memberId, assignment.stationId)
        : undefined;
    return { ...assignment, ...(credentials ? { credentials } : {}) };
  });
}

/** Unassigned seats for one station, decrypted for the admin inventory dialog only. */
export async function listAvailableSeats(stationId: string): Promise<AvailableSeat[]> {
  validateId(stationId, "号台");
  const rows = await getDatabase().prepare(`
    SELECT CAST(seat.id AS CHAR) AS seatId, seat.code,
      secret.credential_box AS credentialsBox, secret.station_id AS credentialStationId,
      secret.account_hash AS accountHash
    FROM inventory_seats seat
    LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
    WHERE seat.available_station_id = ?
    ORDER BY seat.id
  `).all<{
    seatId: string;
    code: string;
    credentialsBox: Buffer | null;
    credentialStationId: string | null;
    accountHash: string | null;
  }>(stationId);
  return rows.map(({ seatId, code, credentialsBox, credentialStationId, accountHash: hash }) => {
    if (!credentialsBox || credentialStationId !== stationId) return { code };
    const credentials = readCredentials(credentialsBox, seatId, stationId, hash);
    return { code, username: credentials.username, password: credentials.password };
  });
}

export interface AvailableSeatChanges {
  username?: string;
  password?: string;
  newCode?: string;
}

export function validateSeatUsername(username: string): void {
  if (typeof username !== "string" || !accountPattern.test(username) || !/[A-Za-z0-9]/.test(username) ||
      /^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16})/i.test(username)) {
    throw new DataValidationError("账号格式无效，请使用 1–128 位英文字母、数字、连字符或下划线。");
  }
}

function validateSeatPassword(password: string): void {
  if (typeof password !== "string" || !password || password.length > 256 || /[\p{Cc}\p{Cf}]/u.test(password)) {
    throw new DataValidationError("密码不能为空，最多 256 位，且不能包含控制字符。");
  }
}

/** Edit one unassigned seat: credentials for account seats, or the code for legacy code-only seats. */
export async function updateAvailableSeat(stationId: string, seatCode: string, changes: AvailableSeatChanges): Promise<void> {
  validateId(stationId, "号台");
  if (!isSeatCode(seatCode)) throw new DataValidationError("该账号不在可领取余量中，请刷新后重试。");
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await lockStation(stationId)) throw new DataValidationError("号台不存在，请刷新后重试。");
    const seat = await db.prepare(`
      SELECT CAST(seat.id AS CHAR) AS seatId, seat.code, secret.account_hash AS accountHash,
        secret.credential_box AS credentialsBox
      FROM inventory_seats seat LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
      WHERE seat.code = ? AND seat.available_station_id = ? AND seat.member_id IS NULL AND seat.claimed_at IS NULL
      FOR UPDATE
    `).get<{ seatId: string; code: string; accountHash: string | null; credentialsBox: Buffer | null }>(seatCode, stationId);
    if (!seat) throw new DataValidationError("该账号不在可领取余量中，请刷新后重试。");
    if (seat.accountHash) {
      const username = typeof changes.username === "string" ? changes.username.trim() : "";
      const password = typeof changes.password === "string" ? changes.password : "";
      validateSeatUsername(username);
      validateSeatPassword(password);
      let hashOf = accountHash;
      if (seat.credentialsBox) {
        const previous = readCredentials(seat.credentialsBox, seat.seatId, stationId, seat.accountHash);
        hashOf = [g1AccountHash, kangarooAccountHash, one19AccountHash, apiHubAccountHash, supperAccountHash, tmdAccountHash, nonoapiAccountHash, bykeyAccountHash, hotkeyAccountHash]
          .find(hash => hash(previous.username) === seat.accountHash) ?? accountHash;
      }
      const hash = hashOf(username);
      const conflict = await db.prepare(`
        SELECT 1 AS found FROM inventory_seat_credentials WHERE account_hash = ? AND seat_id <> ?
        UNION ALL
        SELECT 1 AS found FROM station_bindings WHERE account_hash = ? AND status IN ('pending', 'approved')
        LIMIT 1
      `).get(hash, seat.seatId, hash);
      if (conflict) throw new DataValidationError("账号已录入或已绑定，本次更改未保存。");
      const plain = Buffer.from(JSON.stringify({ username, password }), "utf8");
      try {
        await db.prepare(`
          UPDATE inventory_seat_credentials SET account_hash = ?, credential_box = ?
          WHERE seat_id = ? AND station_id = ?
        `).run(hash, seal(plain, credentialContext(seat.seatId, stationId)), seat.seatId, stationId);
      } finally { plain.fill(0); }
    } else {
      const newCode = typeof changes.newCode === "string" ? changes.newCode.trim() : "";
      if (!isSeatCode(newCode)) {
        throw new DataValidationError("账号编号格式无效，请使用 1–32 位英文字母、数字、连字符或下划线。");
      }
      if (newCode !== seat.code) {
        const duplicate = await db.prepare(
          "SELECT 1 FROM inventory_seats WHERE LOWER(code) = LOWER(?) AND code <> ? LIMIT 1",
        ).get(newCode, seat.code);
        if (duplicate) throw new DataValidationError("账号编号已存在，请换一个。");
        await db.prepare("UPDATE inventory_seats SET code = ? WHERE id = ? AND available_station_id = ? AND member_id IS NULL")
          .run(newCode, seat.seatId, stationId);
      }
    }
    await db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(new Date().toISOString(), stationId);
  });
}

/** Delete one unassigned seat from available stock. Claimed seats are never touched. */
export async function deleteAvailableSeat(stationId: string, seatCode: string): Promise<void> {
  validateId(stationId, "号台");
  if (!isSeatCode(seatCode)) throw new DataValidationError("该账号不在可领取余量中，请刷新后重试。");
  const db = getDatabase();
  await db.transaction(async () => {
    if (!await lockStation(stationId)) throw new DataValidationError("号台不存在，请刷新后重试。");
    const seat = await db.prepare(`
      SELECT CAST(seat.id AS CHAR) AS seatId FROM inventory_seats seat
      WHERE seat.code = ? AND seat.available_station_id = ? AND seat.member_id IS NULL AND seat.claimed_at IS NULL
      FOR UPDATE
    `).get<{ seatId: string }>(seatCode, stationId);
    if (!seat) throw new DataValidationError("该账号不在可领取余量中，请刷新后重试。");
    await db.prepare("DELETE FROM inventory_seats WHERE id = ? AND available_station_id = ? AND member_id IS NULL")
      .run(seat.seatId, stationId);
    await db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(new Date().toISOString(), stationId);
  });
}

/** Claimed seats grouped by member, using one batch query for the whole page. */
export async function getAssignmentsForMembers(memberIds: string[]): Promise<Map<string, Array<Assignment & { accountName?: string }>>> {
  const ids = [...new Set(memberIds)];
  for (const id of ids) validateId(id, "会员");
  const result = new Map<string, Array<Assignment & { accountName?: string }>>();
  const batchSize = 1000;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    if (!batch.length) continue;
    const rows = await getDatabase().prepare(`
      SELECT CAST(seat.id AS CHAR) AS id, seat.claimed_station_id AS stationId,
        seat.claimed_station_name AS stationName, seat.code, seat.claimed_at AS claimedAt,
        seat.member_id AS memberId, CAST(seat.id AS CHAR) AS seatId,
        secret.credential_box AS credentialsBox, secret.station_id AS credentialStationId,
        secret.account_hash AS accountHash,
        binding.id AS bindingId, binding.account_box AS bindingAccountBox
      FROM inventory_seats seat
      LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
      LEFT JOIN station_bindings binding ON binding.member_id = seat.member_id
        AND binding.station_id = seat.claimed_station_id AND binding.status = 'approved' AND binding.station_id <> ?
      WHERE seat.member_id IN (${batch.map(() => "?").join(", ")})
      ORDER BY seat.claimed_at DESC, seat.id DESC
    `).all<{
      id: string; stationId: string; stationName: string; code: string; claimedAt: string;
      memberId: string; seatId: string; credentialsBox: Buffer | null;
      credentialStationId: string | null; accountHash: string | null;
      bindingId: string | null; bindingAccountBox: Buffer | null;
    }>(memberBykeyStationId, ...batch);
    for (const row of rows) {
      const { memberId, seatId, credentialsBox, credentialStationId, accountHash: hash,
        bindingId, bindingAccountBox, ...assignment } = row;
      let accountName: string | undefined;
      try {
        if (credentialsBox && credentialStationId === assignment.stationId) {
          accountName = readCredentials(credentialsBox, seatId, credentialStationId, hash).username;
        } else if (bindingId && bindingAccountBox) {
          accountName = readBindingLogin(bindingAccountBox, null, bindingId, memberId, assignment.stationId)?.username;
        }
      } catch {
        // Unreadable credentials fall back to showing only the seat code.
      }
      const item = accountName ? { ...assignment, accountName } : assignment;
      const list = result.get(memberId);
      if (list) list.push(item);
      else result.set(memberId, [item]);
    }
  }
  return result;
}

export async function getAllocationHistory(page: number): Promise<{ records: AllocationRecord[]; hasMore: boolean }> {
  const size = 50;
  const offset = (page - 1) * size;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
    throw new DataValidationError("页码无效。");
  }
  const rows = await getDatabase().prepare(`
    SELECT CAST(seat.id AS CHAR) AS id, CAST(seat.id AS CHAR) AS seatId,
      seat.claimed_station_id AS stationId, seat.claimed_station_name AS stationName,
      seat.code, seat.claimed_at AS claimedAt, seat.member_id AS memberId,
      secret.credential_box AS credentialsBox, secret.station_id AS credentialStationId,
      secret.account_hash AS accountHash,
      binding.id AS bindingId, binding.account_box AS bindingAccountBox
    FROM inventory_seats seat
    LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
    LEFT JOIN station_bindings binding ON binding.member_id = seat.member_id
      AND binding.station_id = seat.claimed_station_id AND binding.status = 'approved'
    WHERE seat.claimed_at IS NOT NULL ORDER BY seat.claimed_at DESC, seat.id DESC LIMIT ? OFFSET ?
  `).all<{
    id: string; seatId: string; stationId: string; stationName: string; code: string; claimedAt: string;
    memberId: string; credentialsBox: Buffer | null; credentialStationId: string | null;
    accountHash: string | null; bindingId: string | null; bindingAccountBox: Buffer | null;
  }>(String(size + 1), String(offset));
  const records = rows.slice(0, size).map(({ seatId, credentialsBox, credentialStationId, accountHash: hash,
    bindingId, bindingAccountBox, ...record }) => {
    let accountName: string | undefined;
    try {
      if (credentialsBox && credentialStationId === record.stationId) {
        accountName = readCredentials(credentialsBox, seatId, record.stationId, hash).username;
      } else if (bindingId && bindingAccountBox) {
        accountName = readBindingLogin(bindingAccountBox, null, bindingId, record.memberId, record.stationId)?.username;
      }
    } catch {
      // Missing or unreadable credentials fall back to showing no account name.
    }
    return accountName ? { ...record, accountName } : record;
  });
  return { records, hasMore: rows.length > size };
}

export async function listClaimedSeats(stationId?: string, limit = 200): Promise<ClaimedSeat[]> {
  if (stationId !== undefined) validateId(stationId, "号台");
  const count = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.trunc(limit))) : 200;
  const rows = await getDatabase().prepare(`
    SELECT CAST(seat.id AS CHAR) AS seatId, seat.code,
      seat.claimed_station_id AS stationId, seat.claimed_station_name AS stationName,
      seat.member_id AS memberId, m.name AS memberName, seat.claimed_at AS claimedAt,
      secret.credential_box AS credentialsBox, secret.station_id AS credentialStationId,
      secret.account_hash AS accountHash,
      binding.id AS bindingId, binding.account_box AS bindingAccountBox
    FROM inventory_seats seat
    LEFT JOIN members m ON m.id = seat.member_id
    LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
    LEFT JOIN station_bindings binding ON binding.member_id = seat.member_id
      AND binding.station_id = seat.claimed_station_id AND binding.status = 'approved'
    WHERE seat.claimed_at IS NOT NULL ${stationId ? "AND seat.claimed_station_id = ?" : ""}
    ORDER BY seat.claimed_at DESC, seat.id DESC LIMIT ?
  `).all<{
    seatId: string; code: string; stationId: string; stationName: string; memberId: string;
    memberName: string | null; claimedAt: string; credentialsBox: Buffer | null;
    credentialStationId: string | null; accountHash: string | null;
    bindingId: string | null; bindingAccountBox: Buffer | null;
  }>(...(stationId ? [stationId] : []), String(count));
  return rows.map(({ memberName, seatId, credentialsBox, credentialStationId, accountHash: hash,
    bindingId, bindingAccountBox, ...seat }) => {
    let accountName: string | undefined;
    try {
      if (credentialsBox && credentialStationId === seat.stationId) {
        accountName = readCredentials(credentialsBox, seatId, seat.stationId, hash).username;
      } else if (bindingId && bindingAccountBox) {
        accountName = readBindingLogin(bindingAccountBox, null, bindingId, seat.memberId, seat.stationId)?.username;
      }
    } catch {
      // Missing or unreadable credentials fall back to the seat code in the admin list.
    }
    return {
      ...seat,
      ...(memberName ? { memberName } : {}),
      ...(accountName ? { accountName } : {}),
    };
  });
}

export async function releaseSeat(
  seatCode: string,
  actor: string,
  expected?: Pick<ClaimedSeat, "stationId" | "memberId" | "claimedAt">,
): Promise<{ stationId: string; stationName: string; memberId: string }> {
  if (!isSeatCode(seatCode)) throw new DataValidationError("SEAT_NOT_FOUND");
  const db = getDatabase();
  return await db.transaction(async () => {
    const query = `SELECT seat.code, seat.claimed_station_id AS stationId, seat.claimed_station_name AS stationName,
      seat.member_id AS memberId, seat.claimed_at AS claimedAt, secret.account_hash AS accountHash
      FROM inventory_seats seat LEFT JOIN inventory_seat_credentials secret ON secret.seat_id=seat.id
      WHERE seat.code = ?`;
    type SeatState = ClaimedSeat & { accountHash?: string | null } | {
      code: string; stationId: null; stationName: null; memberId: null; claimedAt: null; accountHash?: string | null;
    };
    const snapshot = expected ?? await db.prepare(query).get<SeatState>(seatCode);
    if (snapshot?.memberId && await db.prepare("SELECT id FROM members WHERE id = ?").get(snapshot.memberId)) {
      await db.prepare("SELECT id FROM members WHERE id = ? FOR UPDATE").get(snapshot.memberId);
    }
    // Lock in the same member → station → seat order as allocation. Only the locked seat decides the destination.
    const station = snapshot?.stationId ? await lockStation(snapshot.stationId) : undefined;
    const seat = await db.prepare(`${query} FOR UPDATE`).get<SeatState>(seatCode);
    if (!seat) throw new DataValidationError("SEAT_NOT_FOUND");
    if (seat.stationId === null) throw new DataValidationError("SEAT_NOT_CLAIMED");
    const { stationId, stationName, memberId, claimedAt, code } = seat;
    // A stale confirmation must not release a subsequent claim, even by the same member.
    if (snapshot?.stationId !== stationId || snapshot.memberId !== memberId || snapshot.claimedAt !== claimedAt) {
      throw new DataValidationError("SEAT_CHANGED");
    }
    // A claim can outlive the station, but available seats require an inventory row.
    if (!station?.revision) throw new DataValidationError("SEAT_STATION_MISSING");
    const result = await db.prepare(`
      UPDATE inventory_seats SET available_station_id = claimed_station_id, member_id = NULL,
        claimed_station_id = NULL, claimed_station_name = NULL, claimed_at = NULL
      WHERE code = ? AND member_id = ? AND claimed_station_id = ? AND claimed_at = ?
    `).run(code, memberId, stationId, claimedAt);
    if (result.changes !== 1) throw new DataValidationError("SEAT_CHANGED");
    if (seat.accountHash) {
      await db.prepare(`DELETE FROM station_bindings
        WHERE account_hash=? AND member_id=? AND station_id=? AND status='approved'`)
        .run(seat.accountHash, memberId, stationId);
    }
    const now = new Date().toISOString();
    await db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(now, stationId);
    const changes = {
      seatCode: { oldValue: code, newValue: null },
      memberId: { oldValue: memberId, newValue: null },
    };
    const log = await db.prepare(`
      INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(stationId, stationName, "换号释放账号 / Seat released", actor, JSON.stringify(changes), now);
    if (log.changes !== 1) throw new Error("SEAT_LOG_FAILED");
    return { stationId, stationName, memberId };
  });
}

/** Release every claimed seat of the selected members back to its original platform. */
export async function releaseSeatsForMembers(
  memberIds: string[],
  actor: string,
): Promise<{ released: number; failed: number }> {
  let released = 0;
  let failed = 0;
  for (const memberId of memberIds) {
    let assignments: Assignment[];
    try {
      assignments = await getAssignments(memberId);
    } catch {
      failed++;
      continue;
    }
    for (const seat of assignments) {
      try {
        await releaseSeat(seat.code, actor, { stationId: seat.stationId, memberId, claimedAt: seat.claimedAt });
        released++;
      } catch {
        failed++;
      }
    }
  }
  return { released, failed };
}

async function allocateSeat(memberId: string, stationId: string, allowRetry: boolean): Promise<Assignment & { credentials?: SeatCredentials }> {
  validateId(memberId, "会员");
  validateId(stationId, "号台");
  const db = getDatabase();
  return await db.transaction(async () => {
    if (await db.prepare("SELECT id FROM members WHERE id = ?").get(memberId)) {
      await db.prepare("SELECT id FROM members WHERE id = ? FOR UPDATE").get(memberId);
    }
    const station = await lockStation(stationId);
    // Receipts survive both sell-out and deletion. Only a direct claim may reuse one.
    const existing = await db.prepare(`
      SELECT ${assignmentFields}, CAST(seat.id AS CHAR) AS seatId, secret.credential_box AS credentialsBox,
        secret.account_hash AS accountHash, secret.station_id AS credentialStationId
      FROM inventory_seats seat LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
      WHERE seat.member_id = ? AND seat.claimed_station_id = ? FOR UPDATE
    `).get<AssignmentRow>(memberId, stationId);
    if (existing) {
      if (allowRetry) return {
        id: existing.id,
        stationId: existing.stationId,
        stationName: existing.stationName,
        code: existing.code,
        claimedAt: existing.claimedAt,
        ...(existing.credentialsBox && existing.credentialStationId === existing.stationId
          ? { credentials: readCredentials(existing.credentialsBox, existing.seatId, existing.credentialStationId, existing.accountHash) }
          : {}),
      };
      throw new DataValidationError("该会员已领取此号台的账号。");
    }
    if (station?.publicationStatus !== "published") throw new DataValidationError("该号台不存在或尚未发布。");
    if (station.mode !== "open") throw new DataValidationError("该号台暂不开放领取。");

    const seat = await db.prepare(`
      SELECT CAST(seat.id AS CHAR) AS id, seat.code, secret.account_hash AS accountHash,
        secret.credential_box AS credentialsBox
      FROM inventory_seats seat LEFT JOIN inventory_seat_credentials secret ON secret.seat_id = seat.id
      WHERE seat.available_station_id = ? ORDER BY seat.id LIMIT 1 FOR UPDATE
    `).get<Pick<Assignment, "id" | "code"> & { accountHash: string | null; credentialsBox: Buffer | null }>(stationId);
    if (!seat) throw new DataValidationError("该号台暂无可领取的账号。");
    const credentials = seat.credentialsBox ? readCredentials(seat.credentialsBox, seat.id, stationId, seat.accountHash) : undefined;
    if (credentials && seat.accountHash) {
      const existing = await db.prepare(`SELECT 1 FROM station_bindings
        WHERE account_hash = ? AND status IN ('pending', 'approved') LIMIT 1`).get(seat.accountHash);
      if (existing) throw new DataValidationError("该子账号已有绑定申请或绑定记录，暂时无法分配。");
    }
    const now = new Date().toISOString();
    const result = await db.prepare(`
      UPDATE inventory_seats SET member_id = ?, claimed_station_name = ?, claimed_at = ?,
        claimed_station_id = ?, available_station_id = NULL
      WHERE id = ? AND available_station_id = ? AND member_id IS NULL
    `).run(memberId, station.name, now, stationId, seat.id, stationId);
    if (result.changes !== 1) throw new DataValidationError("该号台暂无可领取的账号。");
    if (credentials && seat.accountHash) {
      const bindingId = randomUUID();
      const usernameBox = seal(credentials.username, bindingContext(bindingId, memberId, stationId));
      const password = Buffer.from(credentials.password, "utf8");
      try {
        await db.prepare(`INSERT INTO station_bindings
          (id, member_id, station_id, station_name, account_hash, account_box, status, created_at, reviewed_at)
          VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`)
          .run(bindingId, memberId, stationId, station.name, seat.accountHash, usernameBox, now, now);
        await db.prepare("INSERT INTO station_binding_secrets (binding_id, password_box) VALUES (?, ?)")
          .run(bindingId, seal(password, bindingPasswordContext(bindingId)));
      } catch (error) {
        if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
          throw new DataValidationError("该子账号已有绑定申请或绑定记录，暂时无法分配。");
        }
        throw error;
      } finally { password.fill(0); }
    }
    await db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(now, stationId);
    return {
      id: seat.id,
      stationId,
      stationName: station.name,
      code: seat.code,
      claimedAt: now,
      ...(credentials ? { credentials } : {}),
    };
  });
}

/** Inserts one auto-created subaccount into available stock, hashed for its provider. */
export async function saveAutoProvisionedSeat(
  stationId: string,
  username: string,
  password: string,
  addedAt: string,
  provider: AutoProvisionProvider = "g1",
): Promise<"created" | "exists"> {
  validateId(stationId, "号台");
  validateSeatUsername(username);
  validateSeatPassword(password);
  const hash = provider === "apihub" ? apiHubAccountHash(username)
    : provider === "kangaroo" ? kangarooAccountHash(username)
      : provider === "supper" ? supperAccountHash(username)
        : provider === "tmd" ? tmdAccountHash(username)
          : provider === "nonoapi" ? nonoapiAccountHash(username)
            : provider === "bykey" ? bykeyAccountHash(username)
              : provider === "hotkey" ? hotkeyAccountHash(username)
                : provider === "oai" ? oaiAccountHash(username) : provider === "8088" ? gateway8088AccountHash(username) : provider === "xlink" ? xlinkAccountHash(username) : provider === "lk999" ? lk999AccountHash(username) : g1AccountHash(username);
  const db = getDatabase();
  return await db.transaction(async () => {
    const station = await db.prepare("SELECT id FROM stations WHERE id = ? FOR UPDATE").get<{ id: string }>(stationId);
    if (!station) throw new DataValidationError("号台不存在，请刷新后重试。");
    if (await db.prepare("SELECT 1 AS found FROM inventory_seat_credentials WHERE account_hash = ? LIMIT 1").get(hash)) {
      return "exists";
    }
    if (await db.prepare(`SELECT 1 AS found FROM station_bindings
      WHERE account_hash = ? AND status IN ('pending', 'approved') LIMIT 1`).get(hash)) {
      throw new DataValidationError("账号已绑定，无法录入库存。");
    }
    const code = `SEAT-${randomBytes(12).toString("hex").toUpperCase()}`;
    const inserted = await db.prepare(
      "INSERT INTO inventory_seats (available_station_id, code, added_at) VALUES (?, ?, ?)",
    ).run(stationId, code, addedAt);
    const seatId = String(inserted.lastInsertRowid);
    const plain = Buffer.from(JSON.stringify({ username, password }), "utf8");
    try {
      await db.prepare(`INSERT INTO inventory_seat_credentials (seat_id, station_id, account_hash, credential_box)
        VALUES (?, ?, ?, ?)`).run(seatId, stationId, hash, seal(plain, credentialContext(seatId, stationId)));
    } finally { plain.fill(0); }
    await db.prepare("UPDATE station_inventory SET updated_at = ? WHERE station_id = ?").run(addedAt, stationId);
    return "created";
  });
}

/** memberId must come from the authenticated member session, never form input. */
export async function claimSeat(memberId: string, stationId: string): Promise<Assignment & { credentials?: SeatCredentials }> {
  return await allocateSeat(memberId, stationId, true);
}
