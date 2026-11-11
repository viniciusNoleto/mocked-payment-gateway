import type { ISimulationTick } from '#shared/resources/simulation/models/SimulationTick';

const mocks = vi.hoisted(() => ({
  autoPayDueCharges: vi.fn(),
  expireDueCharges: vi.fn(),
  deliverDueWebhooks: vi.fn(),
  purgeOldRecordsIfDue: vi.fn(),
}));

vi.mock('../../../server/domain/charges', () => ({ autoPayDueCharges: mocks.autoPayDueCharges, expireDueCharges: mocks.expireDueCharges }));
vi.mock('../../../server/domain/webhooks', () => ({ deliverDueWebhooks: mocks.deliverDueWebhooks }));
vi.mock('../../../server/domain/retention', () => ({ purgeOldRecordsIfDue: mocks.purgeOldRecordsIfDue }));

const { drainWorker, runWorkerTick, workerHeartbeat } = await import('../../../server/domain/worker');
const EXPECTED_TICK: ISimulationTick = { auto_paid: 1, expired: 2, webhooks_attempted: 3, errors: [] };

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
    mocks.purgeOldRecordsIfDue.mockResolvedValue(null);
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
    expect(await first).toEqual(EXPECTED_TICK);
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

  it('a failing step is reported and does not stop the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.expireDueCharges.mockRejectedValueOnce(new Error('db down'));

    const result = await runWorkerTick({ wait: false });

    expect(result).toEqual({ auto_paid: 1, expired: 0, webhooks_attempted: 3, errors: ['expire: db down'] });
    expect(mocks.deliverDueWebhooks).toHaveBeenCalledOnce();
    expect(workerHeartbeat()).toMatchObject({ last_errors: ['expire: db down'] });
    expect(await runWorkerTick({ wait: false })).toEqual(EXPECTED_TICK);
    expect(workerHeartbeat().last_errors).toEqual([]);
    expect(Date.parse(workerHeartbeat().last_tick_at!)).not.toBeNaN();
  });

  it('drainWorker waits for the round in progress', async () => {
    const slow = deferred();
    mocks.autoPayDueCharges.mockReturnValueOnce(slow.promise);
    let drained = false;

    const round = runWorkerTick({ wait: false });
    const drain = drainWorker().then(() => (drained = true));
    await Promise.resolve();
    expect(drained).toBe(false);

    slow.resolve(1);
    await round;
    await drain;
    expect(drained).toBe(true);
  });
});
