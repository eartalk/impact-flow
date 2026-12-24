import { AuditService } from './audit.service';

describe('AuditService', () => {
  it('forwards audit queries to the repository', async () => {
    const repository = {
      list: jest.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        totalPages: 1,
      }),
    };
    const service = new AuditService(repository as never);
    const query = { action: 'USER_LOGIN', page: 1, pageSize: 20 };

    await service.list(query);

    expect(repository.list).toHaveBeenCalledWith(query);
  });
});
