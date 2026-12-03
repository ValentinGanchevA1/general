import { OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { resolvePostgresConnection } from './postgres-ssl';
import { validateRestrictedTarget } from './restricted-postgres-target';
import { assertRestrictedRole } from './restricted-postgres-role';

export class RestrictedDatabase implements OnModuleDestroy {
  private connection?: { url: string; database: Promise<DataSource> };

  constructor(
    private readonly variable: string,
    private readonly role: string,
    private readonly operation: string,
  ) {}

  async get(): Promise<DataSource> {
    const url = process.env[this.variable]?.trim();
    try {
      if (!url) throw new Error('Missing restricted target');
      validateRestrictedTarget(process.env.DATABASE_URL ?? '', url, this.role);
      if (this.connection && this.connection.url !== url) throw new Error('Restricted target changed');
      this.connection ??= {
        url,
        database: this.connect(url).catch((error: unknown) => {
          this.connection = undefined;
          throw error;
        }),
      };
      return await this.connection.database;
    } catch {
      throw new ServiceUnavailableException({
        code: `${this.operation}.unavailable`,
        message: 'This operation is temporarily unavailable.',
      });
    }
  }

  private async connect(url: string): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(url, process.env),
      synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      await assertRestrictedRole(db, this.role);
      return db;
    } catch (error) {
      if (db.isInitialized) await db.destroy();
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    const db = await this.connection?.database.catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
  }
}
