interface __BaseEnv_Env {
  /** payhub's private Accounts entrypoint (EDUW Account). */
  ACCOUNTS: {
    exchange(body: { client_id: string; code: string; code_verifier: string; redirect_uri: string }): Promise<{
      error?: string;
      account?: { id: string; email: string; email_verified: boolean; name: string };
    }>;
    seen(accountId: string, site: string): Promise<void>;
    exists(accountId: string): Promise<boolean>;
    plan(accountId: string): Promise<{ tier: string | null; unlocks: string[]; ultra: boolean; member?: boolean; max?: boolean }>;
    notify(accountId: string, message: { subject: string; text: string }): Promise<{ sent: boolean }>;
  };
}
