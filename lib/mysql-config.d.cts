import type { ConnectionOptions, PoolOptions } from "mysql2/promise";

export const schemaVersion: number;
export function connectionOptions(env: NodeJS.ProcessEnv): ConnectionOptions;
export function poolOptions(env: NodeJS.ProcessEnv): PoolOptions;
export function isSupportedMysqlVersion(version: unknown): boolean;
