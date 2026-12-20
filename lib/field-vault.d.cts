export function seal(plaintext: Buffer | string, context: string): Buffer;
export function open(envelope: Buffer, context: string): Buffer;
export function fingerprint(purpose: string, value: string): string;
export function activeKeyId(): string;
export function envelopeKeyId(envelope: Buffer): string;
export function createBinding(): Buffer;
export function assertBinding(probe: Buffer): void;
export function vaultMode(): "PFV2" | "PFV3";
