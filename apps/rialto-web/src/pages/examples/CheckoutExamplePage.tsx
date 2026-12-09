import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataList,
  Divider,
  Input,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { useInvalidSubmitFocus } from "../auth/use-invalid-submit-focus";
import { CompositionNote, ExamplePageLayout } from "./ExamplePageLayout";
import styles from "./CheckoutExamplePage.module.css";

/* ── Domain ──────────────────────────────────── */

export interface OrderLineItem extends Record<string, unknown> {
  id: string;
  label: string;
  quantity: number;
  /** Unit price in integer minor units (cents) — never a float dollar amount. */
  unitPriceCents: number;
}

export interface PaymentDetails {
  cardName: string;
  cardNumber: string;
  expiry: string;
  cvc: string;
}

export type PaymentFieldErrors = Partial<Record<keyof PaymentDetails, string>>;

export type CheckoutStatus = "idle" | "pending" | "success" | "error";

/* ── Fixture data (no service calls) ─────────── */

export const ORDER_LINE_ITEMS: OrderLineItem[] = [
  { id: "room", label: "Suite 402 · 3 nights", quantity: 1, unitPriceCents: 174000 },
  { id: "resort-fee", label: "Resort fee", quantity: 3, unitPriceCents: 3500 },
  { id: "transfer", label: "Airport transfer", quantity: 2, unitPriceCents: 4500 },
];

/** Flat demo rate — not tied to any real jurisdiction. */
const TAX_RATE = 0.0875;

export const EMPTY_PAYMENT: PaymentDetails = { cardName: "", cardNumber: "", expiry: "", cvc: "" };

/**
 * Publicly-documented card-network test number that always declines. It only
 * flips this local demo's status to "error" — this page has no network calls
 * and never sends card details anywhere.
 */
export const DECLINE_CARD_NUMBER = "4000 0000 0000 0002";

/* ── Pure money + validation helpers (exported for direct testing) ─── */

export function lineItemTotalCents(item: OrderLineItem): number {
  return item.quantity * item.unitPriceCents;
}

export function subtotalCents(items: OrderLineItem[]): number {
  return items.reduce((sum, item) => sum + lineItemTotalCents(item), 0);
}

export function taxCents(items: OrderLineItem[]): number {
  return Math.round(subtotalCents(items) * TAX_RATE);
}

export function totalCents(items: OrderLineItem[]): number {
  return subtotalCents(items) + taxCents(items);
}

/** Integer minor units (cents) → localized USD string, e.g. `formatMoney(174000)` → `"$1,740.00"`. */
export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

const EXPIRY_PATTERN = /^(0[1-9]|1[0-2])\/(\d{2})$/;

/**
 * True when MM/YY names a real month that has already ended.
 * The card stays valid through the last day of its expiry month.
 * Two-digit years are 2000–2099. Comparison uses the local calendar month of `now`.
 */
function isCardExpiryPast(expiry: string, now: Date = new Date()): boolean {
  const match = EXPIRY_PATTERN.exec(expiry.trim());
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const todayYear = now.getFullYear();
  const todayMonth = now.getMonth() + 1;
  return year < todayYear || (year === todayYear && month < todayMonth);
}

/** Validates the payment form; returns one message per invalid field. */
export function validatePayment(
  payment: PaymentDetails,
  now: Date = new Date()
): PaymentFieldErrors {
  const errors: PaymentFieldErrors = {};
  if (!payment.cardName.trim()) errors.cardName = "Name on card is required";
  if (!/^\d{16}$/.test(payment.cardNumber.replace(/\s+/g, ""))) {
    errors.cardNumber = "Enter a 16-digit card number";
  }
  const expiry = payment.expiry.trim();
  if (!EXPIRY_PATTERN.test(expiry)) errors.expiry = "Enter expiry as MM/YY";
  else if (isCardExpiryPast(expiry, now)) errors.expiry = "Expiry date is in the past";
  // Surrounding whitespace only. A security code has no internal spaces, unlike
  // the card number, which is grouped and has every space stripped above.
  if (!/^\d{3,4}$/.test(payment.cvc.trim())) {
    errors.cvc = "Enter a 3 or 4-digit security code";
  }
  return errors;
}

/* ── Source snippet + composition notes ──────── */

const SOURCE_JSX = `const [payment, setPayment] = useState(EMPTY_PAYMENT);
const [errors, setErrors] = useState({});
const [status, setStatus] = useState("idle");

function handleSubmit(event) {
  event.preventDefault();
  const fieldErrors = validatePayment(payment);
  setErrors(fieldErrors);
  if (Object.keys(fieldErrors).length > 0) return;

  setStatus("pending");
  window.setTimeout(() => {
    setStatus(payment.cardNumber.trim() === DECLINE_CARD_NUMBER ? "error" : "success");
  }, 600);
}

<DataList items={lineItems} /> {/* subtotal, tax, total — all in integer cents */}
<Input label="Card number" error={!!errors.cardNumber} hint={errors.cardNumber ?? demoHint} />
<Button type="submit" isLoading={status === "pending"} loadingText="Processing…">
  Pay {formatMoney(total)}
</Button>`;

const COMPOSITION_NOTES: ReactNode = (
  <Stack gap="sm">
    <CompositionNote>
      Every price on the page — line items, subtotal, tax, total, and the submit button&apos;s own
      label — is derived from a single fixture of integer-cent amounts by pure, directly-tested
      functions, so no two numbers on the page can silently drift apart.
    </CompositionNote>
    <CompositionNote>
      Validation runs on submit, not on every keystroke, and reuses the same <code>Input</code>{" "}
      <code>error</code>/<code>hint</code> pair every other form example uses — each message is
      wired to its field via <code>aria-describedby</code> for free.
    </CompositionNote>
    <CompositionNote>
      A failed submit moves focus to the first invalid field, the same way the sign-up form does, so
      the error is announced next and stays on screen at a narrow width.
    </CompositionNote>
    <CompositionNote>
      Submitting flips through pending (via <code>Button</code>&apos;s own <code>isLoading</code>),
      then success or error. Entering the well-known test-network decline number swaps the outcome
      to error so both terminal states are reachable without leaving the page — no Stripe, no
      network call, no dependency added.
    </CompositionNote>
  </Stack>
);

/* ── Order summary ───────────────────────────── */

function OrderSummary() {
  const subtotal = subtotalCents(ORDER_LINE_ITEMS);
  const tax = taxCents(ORDER_LINE_ITEMS);
  const total = totalCents(ORDER_LINE_ITEMS);

  return (
    <Card title="Order summary" headingLevel={2}>
      <Stack gap="md">
        <DataList
          orientation="horizontal"
          items={ORDER_LINE_ITEMS.map((item) => ({
            label: item.quantity > 1 ? `${item.label} × ${item.quantity}` : item.label,
            value: formatMoney(lineItemTotalCents(item)),
          }))}
        />
        <Divider />
        <DataList
          orientation="horizontal"
          striped
          items={[
            { label: "Subtotal", value: formatMoney(subtotal) },
            { label: "Tax", value: formatMoney(tax) },
            { label: "Total", value: formatMoney(total) },
          ]}
        />
      </Stack>
    </Card>
  );
}

/* ── Success / payment form ──────────────────── */

interface SuccessPanelProps {
  amount: string;
  onReset: () => void;
  resultRef: Ref<HTMLElement>;
}

function SuccessPanel({ amount, onReset, resultRef }: SuccessPanelProps) {
  return (
    <Stack gap="md">
      <div className={styles.statusRegion} role="status">
        <Badge variant="success" dot>
          Payment received
        </Badge>
      </div>
      <Text
        variant="display"
        as="h2"
        ref={resultRef}
        tabIndex={-1}
        className={styles.resultHeading}
      >
        You&apos;re all set
      </Text>
      <Text variant="body" color="secondary">
        {amount} was charged to your card. This is a demo — no real payment was processed.
      </Text>
      <Stack direction="row" justify="end">
        <Button variant="secondary" onClick={onReset}>
          Start a new order
        </Button>
      </Stack>
    </Stack>
  );
}

interface PaymentFormProps {
  payment: PaymentDetails;
  errors: PaymentFieldErrors;
  status: CheckoutStatus;
  total: string;
  onChange: (patch: Partial<PaymentDetails>) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  resultRef: Ref<HTMLDivElement>;
  formRef: Ref<HTMLFormElement>;
}

function PaymentForm({
  payment,
  errors,
  status,
  total,
  onChange,
  onSubmit,
  resultRef,
  formRef,
}: PaymentFormProps) {
  const field = (key: keyof PaymentDetails) => (event: ChangeEvent<HTMLInputElement>) =>
    onChange({ [key]: event.target.value });

  return (
    <form ref={formRef} onSubmit={onSubmit}>
      <Stack gap="md">
        {status === "error" && (
          <div ref={resultRef} tabIndex={-1} className={styles.resultTarget}>
            <Alert variant="error" title="Payment declined">
              Your card was declined. Check the details and try again — nothing was charged.
            </Alert>
          </div>
        )}
        <Input
          label="Name on card"
          value={payment.cardName}
          onChange={field("cardName")}
          error={Boolean(errors.cardName)}
          hint={errors.cardName}
        />
        <Input
          label="Card number"
          inputMode="numeric"
          placeholder="4242 4242 4242 4242"
          value={payment.cardNumber}
          onChange={field("cardNumber")}
          error={Boolean(errors.cardNumber)}
          hint={errors.cardNumber ?? `Try ${DECLINE_CARD_NUMBER} to preview a declined payment`}
        />
        <div className={styles.fieldGrid}>
          <Input
            label="Expiry (MM/YY)"
            placeholder="08/28"
            value={payment.expiry}
            onChange={field("expiry")}
            error={Boolean(errors.expiry)}
            hint={errors.expiry}
          />
          <Input
            label="Security code"
            inputMode="numeric"
            placeholder="123"
            value={payment.cvc}
            onChange={field("cvc")}
            error={Boolean(errors.cvc)}
            hint={errors.cvc}
          />
        </div>
        <Text variant="caption" color="tertiary">
          This is a mock form — no card details are sent anywhere.
        </Text>
        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            isLoading={status === "pending"}
            loadingText="Processing…"
          >
            Pay {total}
          </Button>
        </div>
      </Stack>
    </form>
  );
}

/* ── Page ────────────────────────────────────── */

export function CheckoutExamplePage() {
  const [payment, setPayment] = useState<PaymentDetails>(EMPTY_PAYMENT);
  const [errors, setErrors] = useState<PaymentFieldErrors>({});
  const [status, setStatus] = useState<CheckoutStatus>("idle");
  const successHeadingRef = useRef<HTMLElement>(null);
  const declinePanelRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const announcedStatusRef = useRef(status);
  // A failed validation leaves status at "idle", so the result effect below
  // does not run. This moves focus to the first aria-invalid field after
  // paint, including a repeat submit, and scrolls that field into view.
  const focusFirstInvalid = useInvalidSubmitFocus(formRef);

  // Pay is disabled while the charge is pending — browsers move focus to
  // document.body when the focused control is disabled — and the button
  // unmounts when success replaces the form. Move focus to the result once
  // it is on screen: the success heading, or the decline panel. The refs
  // start in sync, so the first render is left alone.
  // preventScroll keeps a pointer click from jumping the page to the result.
  useEffect(() => {
    if (announcedStatusRef.current === status) return;
    announcedStatusRef.current = status;
    if (status === "success") successHeadingRef.current?.focus({ preventScroll: true });
    else if (status === "error") declinePanelRef.current?.focus({ preventScroll: true });
  }, [status]);

  const total = totalCents(ORDER_LINE_ITEMS);

  const patchPayment = (patch: Partial<PaymentDetails>) => {
    setPayment((prev) => ({ ...prev, ...patch }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fieldErrors = validatePayment(payment);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      focusFirstInvalid();
      return;
    }

    setStatus("pending");
    const declined = payment.cardNumber.trim() === DECLINE_CARD_NUMBER;
    window.setTimeout(() => {
      setStatus(declined ? "error" : "success");
    }, 600);
  };

  const handleReset = () => {
    setPayment(EMPTY_PAYMENT);
    setErrors({});
    setStatus("idle");
  };

  return (
    <ExamplePageLayout
      name="Checkout"
      description="Payment form with an order summary, inline validation, and simulated submitting/success/error states"
      sourceJsx={SOURCE_JSX}
      compositionNotes={COMPOSITION_NOTES}
    >
      <div className={styles.frame}>
        <div className={styles.layout}>
          <OrderSummary />
          <Card title="Payment details" headingLevel={2}>
            {status === "success" ? (
              <SuccessPanel
                amount={formatMoney(total)}
                onReset={handleReset}
                resultRef={successHeadingRef}
              />
            ) : (
              <PaymentForm
                payment={payment}
                errors={errors}
                status={status}
                total={formatMoney(total)}
                onChange={patchPayment}
                onSubmit={handleSubmit}
                resultRef={declinePanelRef}
                formRef={formRef}
              />
            )}
          </Card>
        </div>
      </div>
    </ExamplePageLayout>
  );
}

CheckoutExamplePage.displayName = "CheckoutExamplePage";
