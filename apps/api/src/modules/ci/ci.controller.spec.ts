import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { CiController } from './ci.controller';

describe('CiController', () => {
  function controller(token = 'secret-token') {
    const config = { get: jest.fn().mockReturnValue(token) };
    const projects = { inspectVersion: jest.fn() };
    const analyses = { get: jest.fn(), create: jest.fn(), createRange: jest.fn() };
    return {
      config,
      projects,
      analyses,
      controller: new CiController(config as never, projects as never, analyses as never),
    };
  }

  it('requires the configured CI token', () => {
    const { controller: instance } = controller();
    expect(() => instance.getAnalysis('task-1', 'wrong')).toThrow(UnauthorizedException);
  });

  it('returns 503 when CI access is disabled', () => {
    const { controller: instance } = controller('');
    expect(() => instance.getAnalysis('task-1', 'anything')).toThrow(
      ServiceUnavailableException,
    );
  });

  it('creates an analysis only after a successful inspection with pending changes', async () => {
    const { controller: instance, projects, analyses } = controller();
    projects.inspectVersion.mockResolvedValue({
      name: '订单服务',
      checkStatus: 'SUCCESS',
      pendingCommitCount: 2,
      checkError: null,
    });
    analyses.create.mockResolvedValue({ id: 'task-1', status: 'READY' });

    const result = await instance.inspectAndAnalyze('project-1', 'secret-token');

    expect(projects.inspectVersion).toHaveBeenCalledWith('project-1', 'MANUAL');
    expect(analyses.create).toHaveBeenCalledWith('project-1');
    expect(result.analysis).toEqual({ id: 'task-1', status: 'READY' });
  });

  it('creates an explicit range analysis from CI inputs', async () => {
    const { controller: instance, analyses } = controller();
    analyses.createRange.mockResolvedValue({ id: 'range-task', status: 'READY' });

    const result = await instance.createRangeAnalysis(
      'project-1',
      { baseCommit: 'abcdef1234567', targetCommit: '1234567abcdef' },
      'secret-token',
    );

    expect(analyses.createRange).toHaveBeenCalledWith(
      'project-1',
      'abcdef1234567',
      '1234567abcdef',
    );
    expect(result.analysis.id).toBe('range-task');
  });
});
