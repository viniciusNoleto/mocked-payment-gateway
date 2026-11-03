import type { ISimulationTick } from '#shared/resources/simulation/models/SimulationTick';

const mocks = vi.hoisted(() => ({
  autoPayDueCharges: vi.fn(),
  expireDueCharges: vi.fn(),
  deliverDueWebhooks: vi.fn(),
}));

vi.mock('../../../server/domain/charges', () => ({ autoPayDueCharges: mocks.autoPayDueCharges, expireDueCharges: mocks.expireDueCharges }));
vi.mock('../../../server/domain/webhooks', () => ({ deliverDueWebhooks: mocks.deliverDueWebhooks }));

const { runWorkerTick } = await import('../../../server/domain/worker');
const EXPECTED_TICK: ISimulationTick = { auto_paid: 1, expired: 2, webhooks_attempted: 3 };

function deferred() {
  let resolve!: (value: number) => void;
  const promise = new Promise<number>(done => (resolve = done));
  return { promise, resolve };
}

describe('runWorkerTick', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.autoPayDueCharges.mockResolvedValue(1);
    mocks.expireDueCharges.mockResolvedValue(2);
    mocks.deliverDueWebhooks.mockResolvedValue(3);
  });

  it('runs auto-pay, expiration and delivery in this order', async () => {
    const order: string[] = [];
    mocks.autoPayDueCharges.mockImplementation(async () => (order.push('pay'), 1));
    mocks.expireDueCharges.mockImplementation(async () => (order.push('expire'), 2));
    mocks.deliverDueWebhooks.mockImplementation(async () => (order.push('deliver'), 3));

    expect(await runWorkerTick({ wait: false })).toEqual(EXPECTED_TICK);
    expect(order).toEqual(['pay', 'expire', 'deliver']);
  });

  it('skips a round while another is running (wait: false)', async () => {
    const slow = deferred();
    mocks.autoPayDueCharges.mockReturnValueOnce(slow.promise);

    const first = runWorkerTick({ wait: false });
    expect(await runWorkerTick({ wait: false })).toBeNull();

    slow.resolve(1);
    expect(await first).toEqual({ auto_paid: 1, expired: 2, webhooks_attempted: 3 });
    expect(mocks.autoPayDueCharges).toHaveBeenCalledTimes(1);
  });

  it('queues the round after the current one (wait: true)', async () => {
    const slow = deferred();
    mocks.autoPayDueCharges.mockReturnValueOnce(slow.promise);

    const first = runWorkerTick({ wait: false });
    const second = runWorkerTick({ wait: true });
    await Promise.resolve();
    expect(mocks.autoPayDueCharges).toHaveBeenCalledTimes(1);

    slow.resolve(5);
    expect(await first).toMatchObject({ auto_paid: 5 });
    expect(await second).toMatchObject({ auto_paid: 1 });
    expect(mocks.autoPayDueCharges).toHaveBeenCalledTimes(2);
  });

  it('releases the lock when a round fails', async () => {
    mocks.expireDueCharges.mockRejectedValueOnce(new Error('db down'));

    await expect(runWorkerTick({ wait: false })).rejects.toThrow('db down');
    expect(await runWorkerTick({ wait: false })).not.toBeNull();
  });
});
