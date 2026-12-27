export const AUTH_THROTTLE_LIMIT = {
  default: {
    limit: 10,
    ttl: 60_000,
  },
} as const;
