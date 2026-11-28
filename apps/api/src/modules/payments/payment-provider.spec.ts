import { DisabledPaymentProvider, PaymentsDisabledError } from './payment-provider';

describe('DisabledPaymentProvider', () => {
  const p = new DisabledPaymentProvider();
  it('fails closed on every operation — there is no simulated success path', async () => {
    await expect(p.createCheckout()).rejects.toBeInstanceOf(PaymentsDisabledError);
    expect(() => p.verifyAndParseWebhook()).toThrow(PaymentsDisabledError);
    await expect(p.getPaymentStatus()).rejects.toBeInstanceOf(PaymentsDisabledError);
    await expect(p.refund()).rejects.toBeInstanceOf(PaymentsDisabledError);
    await expect(p.initiatePayout()).rejects.toBeInstanceOf(PaymentsDisabledError);
  });
});
