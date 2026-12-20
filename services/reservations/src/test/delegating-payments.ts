import type { PaymentsPort } from "../transitions/ports.js";

/**
 * A `PaymentsPort` whose every call goes to whatever `current()` returns at
 * call time. Lets one Fastify app, built once per file in `beforeAll`, hold a
 * single payments reference while each test gets a brand-new
 * `createInMemoryPayments()` in `beforeEach`: recorded calls, scripted
 * responses, queued failures and the deterministic id counters all start from
 * zero, exactly as a fresh app would give.
 *
 * The returned object literal is typed `PaymentsPort`, so adding an op to the
 * port without forwarding it here fails typecheck: an op can never silently
 * bypass the per-test fake.
 */
export function delegatingPayments(current: () => PaymentsPort): PaymentsPort {
  const forward = <Op extends keyof PaymentsPort>(op: Op): PaymentsPort[Op] =>
    ((...args: unknown[]) =>
      (current()[op] as (...callArgs: unknown[]) => unknown)(...args)) as PaymentsPort[Op];

  return {
    createCustomer: forward("createCustomer"),
    createPaymentIntent: forward("createPaymentIntent"),
    createSetupIntent: forward("createSetupIntent"),
    cancelSetupIntent: forward("cancelSetupIntent"),
    chargeOffSession: forward("chargeOffSession"),
    capturePaymentIntent: forward("capturePaymentIntent"),
    cancelPaymentIntent: forward("cancelPaymentIntent"),
    createPartialRefund: forward("createPartialRefund"),
    retrievePaymentIntent: forward("retrievePaymentIntent"),
    findDepositRefund: forward("findDepositRefund"),
    getChargeAmounts: forward("getChargeAmounts"),
    countFailedDepositRefunds: forward("countFailedDepositRefunds"),
  };
}
