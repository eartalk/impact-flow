import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('reports ok after checking the database', async () => {
    const query = jest.fn().mockResolvedValue([[]]);
    const database = {
      connection: jest.fn().mockResolvedValue({ query }),
    };
    const controller = new HealthController(database as never);

    await expect(controller.getHealth()).resolves.toEqual(
      expect.objectContaining({ status: 'ok', database: 'ok' }),
    );
    expect(query).toHaveBeenCalledWith('SELECT 1');
  });

  it('returns 503 when the database is unavailable', async () => {
    const database = {
      connection: jest.fn().mockRejectedValue(new Error('connect ETIMEDOUT')),
    };
    const controller = new HealthController(database as never);

    await expect(controller.getHealth()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
