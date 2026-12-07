/**
 * Local development sign-in (contracts/identity-provider.md): pick one of the
 * configured test accounts, no password. Refused in production (FR-009) and from any
 * non-loopback origin, so a dev tunnel never exposes a password-less admin sign-in.
 */
const { AuthError } = require("../errors.cjs");
const { isLoopbackOrigin } = require("../csrf.cjs");

module.exports = {
  id: "local",
  kind: "picker",
  label: "Local development sign-in",

  validate(config) {
    if (config.isProduction) {
      throw new Error(
        "The local development sign-in method (STORYMOTION_AUTH_PROVIDER=local) cannot run in production. Configure a production sign-in method.",
      );
    }
    if (!config.localAccounts.length) throw new Error("No local test accounts are configured (STORYMOTION_LOCAL_ACCOUNTS).");
  },

  describe(config) {
    return {
      provider: { id: this.id, kind: this.kind, label: this.label },
      accounts: config.localAccounts.map(({ id, displayName, email, role }) => ({ id, displayName, email, role })),
    };
  },

  async signIn({ body, origin, config }) {
    if (!isLoopbackOrigin(origin)) {
      throw new AuthError("forbidden_origin", 403, "Local sign-in only works from this computer.");
    }
    const account = config.localAccounts.find((a) => a.id === (body && body.accountId));
    if (!account) throw new AuthError("unknown_account", 400, "Unknown test account.");
    return {
      subject: `local:${account.id}`,
      displayName: account.displayName,
      email: account.email,
      isAdmin: account.role === "admin",
    };
  },
};
