import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from './infrastructure/persistence/database.service';
import { Public } from './modules/auth/auth.decorators';

@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @Public()
  async getHealth() {
    try {
      const connection = await this.database.connection();
      await connection.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'impact-flow-api',
        database: 'unavailable',
        timestamp: new Date().toISOString(),
      });
    }
    return {
      status: 'ok',
      service: 'impact-flow-api',
      database: 'ok',
      timestamp: new Date().toISOString(),
    };
  }
}
