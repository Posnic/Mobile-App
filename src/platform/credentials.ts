export const credentials = {
  deviceId: async () => (await import("./vault")).vault.deviceId(),
  get: async (server?: string) => {
    const { vault } = await import("./vault");
    return server
      ? (await import("../services/travel")).verifiedToken(
          await vault.accountFor(server),
          server,
        )
      : vault.token();
  },
  set: async (token: string) => (await import("./vault")).vault.setToken(token),
};
