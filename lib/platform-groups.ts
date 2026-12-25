import "server-only";

import { getDatabase } from "./mysql";
import {
  DEFAULT_PLATFORM_GROUPS,
  defaultPlatformGroupPresets,
  normalizePlatformGroupPresets,
  PlatformGroupValidationError,
} from "./platform-groups-core";
import type { PlatformGroupPreset } from "./types";

export {
  DEFAULT_PLATFORM_GROUPS,
  MAX_PLATFORM_GROUPS,
  MAX_PLATFORM_GROUP_NAME_LENGTH,
  MAX_PLATFORM_GROUP_TAGS,
  MAX_PLATFORM_TAG_LENGTH,
  PlatformGroupValidationError,
  formatPlatformGroupPresetsText,
  parsePlatformGroupPresetsText,
} from "./platform-groups-core";

export async function getPlatformGroups(): Promise<PlatformGroupPreset[]> {
  const row = await getDatabase().prepare(
    "SELECT groups_json FROM platform_group_settings WHERE id=1",
  ).get<{ groups_json: string }>();
  if (!row) return defaultPlatformGroupPresets();
  try {
    return normalizePlatformGroupPresets(JSON.parse(row.groups_json));
  } catch (error) {
    if (error instanceof PlatformGroupValidationError || error instanceof SyntaxError) {
      return defaultPlatformGroupPresets();
    }
    throw error;
  }
}

export async function savePlatformGroups(input: PlatformGroupPreset[]): Promise<PlatformGroupPreset[]> {
  const groups = normalizePlatformGroupPresets(input);
  await getDatabase().prepare(`INSERT INTO platform_group_settings (id, groups_json, updated_at)
    VALUES (1, ?, ?)
    ON DUPLICATE KEY UPDATE groups_json=VALUES(groups_json), updated_at=VALUES(updated_at)`)
    .run(JSON.stringify(groups), new Date().toISOString());
  return groups;
}
