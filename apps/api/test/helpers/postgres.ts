import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

export interface TestPostgresInstance {
  databaseUrl: string;
  stop: () => Promise<void>;
}

export async function acquireTestPostgres(): Promise<TestPostgresInstance> {
  const existingUrl = process.env.DATABASE_URL;
  if (existingUrl) {
    return {
      databaseUrl: existingUrl,
      stop: async () => undefined,
    };
  }

  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'postgres:16-alpine',
  ).start();

  return {
    databaseUrl: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}
