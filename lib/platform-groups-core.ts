import type { PlatformGroupPreset } from "./types";

export const MAX_PLATFORM_GROUPS = 30;
export const MAX_PLATFORM_GROUP_NAME_LENGTH = 20;
export const MAX_PLATFORM_GROUP_TAGS = 20;
export const MAX_PLATFORM_TAG_LENGTH = 20;

function cloneDefaults(): PlatformGroupPreset[] {
  return DEFAULT_PLATFORM_GROUPS.map(group => ({ name: group.name, tags: [...group.tags] }));
}

export const DEFAULT_PLATFORM_GROUPS: readonly PlatformGroupPreset[] = [
  { name: "Gemini", tags: ["pro", "ultra", "team", "5x", "20x"] },
  { name: "Claude", tags: ["pro", "max", "team", "5x", "20x"] },
  { name: "ChatGPT", tags: ["plus", "pro", "team", "5x", "20x"] },
  { name: "OpenAI", tags: ["plus", "pro", "team", "5x", "20x"] },
  { name: "GCP300", tags: ["gcp300", "team", "5x", "20x"] },
];

export const DEFAULT_PLATFORM_GROUP_NAMES: readonly string[] = DEFAULT_PLATFORM_GROUPS.map(group => group.name);

export class PlatformGroupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformGroupValidationError";
  }
}

export function defaultPlatformGroupPresets(): PlatformGroupPreset[] {
  return cloneDefaults();
}

const nameSeparatorPattern = /[:：,，、]/;
const tagSeparatorPattern = /[,，、]/;
const controlPattern = /[\u0000-\u001f\u007f]/;

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw new PlatformGroupValidationError("平台分组格式无效。");
  const name = value.trim();
  if (!name) throw new PlatformGroupValidationError("平台分组名称不能为空。");
  if (controlPattern.test(name) || nameSeparatorPattern.test(name)) {
    throw new PlatformGroupValidationError("平台分组名称不能包含冒号、逗号或顿号。");
  }
  if (Array.from(name).length > MAX_PLATFORM_GROUP_NAME_LENGTH) {
    throw new PlatformGroupValidationError(`平台分组名称不能超过${MAX_PLATFORM_GROUP_NAME_LENGTH}个字符。`);
  }
  return name;
}

function cleanTags(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new PlatformGroupValidationError("平台分组格式无效。");
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") throw new PlatformGroupValidationError("平台分组格式无效。");
    const tag = raw.trim();
    if (!tag) continue;
    if (controlPattern.test(tag) || tagSeparatorPattern.test(tag)) {
      throw new PlatformGroupValidationError("套餐标签不能包含逗号或顿号。");
    }
    if (Array.from(tag).length > MAX_PLATFORM_TAG_LENGTH) {
      throw new PlatformGroupValidationError(`套餐标签不能超过${MAX_PLATFORM_TAG_LENGTH}个字符。`);
    }
    const key = tag.toLocaleLowerCase("zh-CN");
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length > MAX_PLATFORM_GROUP_TAGS) {
      throw new PlatformGroupValidationError(`每个分组最多预设${MAX_PLATFORM_GROUP_TAGS}个套餐标签。`);
    }
  }
  return tags;
}

export function normalizePlatformGroupPresets(value: unknown): PlatformGroupPreset[] {
  if (!Array.isArray(value)) throw new PlatformGroupValidationError("平台分组格式无效。");
  if (value.length === 0) throw new PlatformGroupValidationError("至少保留一个平台分组。");
  if (value.length > MAX_PLATFORM_GROUPS) {
    throw new PlatformGroupValidationError(`平台分组最多${MAX_PLATFORM_GROUPS}个。`);
  }
  const seen = new Set<string>();
  const groups: PlatformGroupPreset[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") throw new PlatformGroupValidationError("平台分组格式无效。");
    const record = item as { name?: unknown; tags?: unknown };
    const name = cleanName(record.name);
    const key = name.toLocaleLowerCase("zh-CN");
    if (seen.has(key)) throw new PlatformGroupValidationError("平台分组名称不能重复。");
    seen.add(key);
    groups.push({ name, tags: cleanTags(record.tags) });
  }
  return groups;
}

/** Parse the admin textarea: one group per line, optionally followed by ": tag1, tag2". */
export function parsePlatformGroupPresetsText(text: string): PlatformGroupPreset[] {
  if (typeof text !== "string") throw new PlatformGroupValidationError("平台分组格式无效。");
  const entries: PlatformGroupPreset[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.search(/[:：]/);
    const name = separator === -1 ? line : line.slice(0, separator).trim();
    const tagsText = separator === -1 ? "" : line.slice(separator + 1);
    const tags = tagsText.split(tagSeparatorPattern).map(tag => tag.trim()).filter(Boolean);
    entries.push({ name, tags });
  }
  return normalizePlatformGroupPresets(entries);
}

export function formatPlatformGroupPresetsText(groups: readonly PlatformGroupPreset[]): string {
  return groups
    .map(group => group.tags.length ? `${group.name}: ${group.tags.join(", ")}` : group.name)
    .join("\n");
}

export function platformGroupNames(groups: readonly PlatformGroupPreset[]): string[] {
  return groups.map(group => group.name);
}

/** Configured order first, then any legacy groups still stored on stations. */
export function mergePlatformGroupOrder(
  configured: readonly PlatformGroupPreset[] | undefined,
  used: readonly string[],
): string[] {
  return Array.from(new Set([
    ...(configured ?? []).map(group => group.name),
    ...used,
  ]));
}
