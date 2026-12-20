// Only the public subset may cross the server/client boundary on member pages.
export type EmailMode = "optional" | "required" | "verified";
export interface RegistrationPolicy {
  localEnabled: boolean;
  registrationOpen: boolean;
  emailMode: EmailMode;
  allowDomains: string[];
  denyDomains: string[];
  blockDisposable: boolean;
  revision: number;
}

export type PublicRegistration = Pick<RegistrationPolicy, "localEnabled" | "registrationOpen" | "emailMode" | "allowDomains">;
export type EmailIdentity = { address: string; canonical: string; domain: string };
export type EmailProof = { email?: string; emailCode?: string; emailRef?: string };

export function publicRegistration(policy: RegistrationPolicy): PublicRegistration {
  const { localEnabled, registrationOpen, emailMode, allowDomains, denyDomains } = policy;
  return {
    localEnabled,
    registrationOpen: localEnabled && registrationOpen,
    emailMode: emailMode === "optional" && (allowDomains.length || denyDomains.length) ? "required" : emailMode,
    allowDomains,
  };
}
