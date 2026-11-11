import { runtimeConfig } from '../../support/nitro';

const mocks = vi.hoisted(() => ({
  runWorkerTick: vi.fn(),
  drainWorker: vi.fn(),
  closeDb: vi.fn(),
  startRealtimeListener: vi.fn(),
}));

vi.mock('../../../server/domain/worker', () => ({ runWorkerTick: mocks.runWorkerTick, drainWorker: mocks.drainWorker }));
vi.mock('../../../server/utils/db', () => ({ closeDb: mocks.closeDb }));
vi.mock('../../../server/domain/realtime', () => ({ startRealtimeListener: mocks.startRealtimeListener }));

type Hook = () => unknown;
const fakeNitro = () => {
  const hooks: Record<string, Hook[]> = {};
  return { hooks: { hook: (name: string, fn: Hook) => ((hooks[name] ??= []).push(fn)) }, close: () => Promise.all((hooks.close ?? []).map(fn => fn())) };
};

describe('nitro plugins', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.runWorkerTick.mockResolvedValue(null);
  });

  afterEach(() => vi.useRealTimers());

  it('worker plugin ticks on the configured interval and stops on close', async () => {
    runtimeConfig.workerEnabled = true;
    runtimeConfig.workerIntervalMs = 250;
    const { default: plugin } = await import('../../../server/plugins/worker');
    const nitro = fakeNitro();

    (plugin as unknown as (app: unknown) => void)(nitro);
    vi.advanceTimersByTime(1000);
    expect(mocks.runWorkerTick).toHaveBeenCalledTimes(4);
    expect(mocks.runWorkerTick).toHaveBeenCalledWith({ wait: false });

    await nitro.close();
    vi.advanceTimersByTime(1000);
    expect(mocks.runWorkerTick).toHaveBeenCalledTimes(4);
    // Desligamento gracioso: espera a rodada em andamento e só depois fecha o pool.
    expect(mocks.drainWorker).toHaveBeenCalledOnce();
    expect(mocks.closeDb).toHaveBeenCalledOnce();
    expect(mocks.drainWorker.mock.invocationCallOrder[0]).toBeLessThan(mocks.closeDb.mock.invocationCallOrder[0]!);
  });

  it('worker plugin does not tick when the worker is disabled, but still closes the pool', async () => {
    runtimeConfig.workerEnabled = false;
    const { default: plugin } = await import('../../../server/plugins/worker');
    const nitro = fakeNitro();

    (plugin as unknown as (app: unknown) => void)(nitro);
    vi.advanceTimersByTime(5000);

    expect(mocks.runWorkerTick).not.toHaveBeenCalled();
    await nitro.close();
    expect(mocks.closeDb).toHaveBeenCalledOnce();
  });

  it('realtime plugin starts the listener and stops it on close', async () => {
    const stop = vi.fn();
    mocks.startRealtimeListener.mockReturnValue(stop);
    const { default: plugin } = await import('../../../server/plugins/realtime');
    const nitro = fakeNitro();

    (plugin as unknown as (app: unknown) => void)(nitro);
    expect(mocks.startRealtimeListener).toHaveBeenCalledOnce();

    await nitro.close();
    expect(stop).toHaveBeenCalledOnce();
  });
});
