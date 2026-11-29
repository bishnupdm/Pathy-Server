import { Injectable, Logger } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

export type HealthStatus = "ok" | "degraded";

export interface DependencyCheck {
  readonly status: "up" | "down";
  readonly latencyMs?: number;
}

export interface HealthReport {
  readonly status: HealthStatus;
  readonly uptimeSeconds: number;
  readonly timestamp: string;
  readonly checks: {
    readonly database: DependencyCheck;
  };
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Reports liveness plus the state of every dependency the API cannot serve
   * without.
   *
   * The database check issues a real query rather than reading the driver's
   * connection flag: a pool can hold handles to a server that has stopped
   * answering, and a health check that passes in that state is worse than no
   * health check at all.
   */
  async check(): Promise<HealthReport> {
    const database = await this.checkDatabase();

    return {
      status: database.status === "up" ? "ok" : "degraded",
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { database },
    };
  }

  private async checkDatabase(): Promise<DependencyCheck> {
    const startedAt = process.hrtime.bigint();

    try {
      if (!this.dataSource.isInitialized) return { status: "down" };
      await this.dataSource.query("SELECT 1");

      return {
        status: "up",
        latencyMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
      };
    } catch (error) {
      // Logged, never returned: the driver message can name hosts and roles.
      this.logger.error(
        "Database health check failed",
        error instanceof Error ? error.stack : String(error),
      );
      return { status: "down" };
    }
  }
}
