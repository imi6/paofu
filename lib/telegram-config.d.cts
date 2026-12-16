export const commands: Array<{ command: string; description: string }>;
export const commandsEn: typeof commands;
export function readTelegramConfig(env: NodeJS.ProcessEnv): {
  username: string | null;
  secret: string | null;
  origin: string | null;
  webhookUrl: string | null;
};
