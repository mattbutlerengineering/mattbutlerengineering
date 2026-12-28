import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@mattbutlerengineering/rialto";
import { parseAmountToCents } from "../events/parse-amount.js";
import { formatCentsForInput } from "./price.js";

interface PriceInputProps {
  /** Visible label, already localized. */
  label: string;
  /** The saved price, in the venue currency's integer minor units. */
  valueCents: number | null;
  /** The venue's currency code (ISO 4217); decides the minor-unit scale. */
  currency: string;
  /** Called with integer minor units when the text is a valid amount, null while it is not. */
  onChange: (cents: number | null) => void;
}

/**
 * A price field that edits in major units ("12.50", or "1200" for a
 * zero-decimal currency like JPY) and reports integer minor units. It owns
 * the text so a half-typed "12." is never rewritten under the cursor.
 */
export function PriceInput({ label, valueCents, currency, onChange }: PriceInputProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(() =>
    valueCents === null ? "" : formatCentsForInput(valueCents, currency)
  );
  const [touched, setTouched] = useState(false);
  const invalid = touched && parseAmountToCents(text, currency) === null;

  return (
    <Input
      label={label}
      inputMode="decimal"
      value={text}
      error={invalid}
      hint={invalid ? t("menus.editor.priceInvalid") : undefined}
      onChange={(event) => {
        setText(event.target.value);
        setTouched(true);
        onChange(parseAmountToCents(event.target.value, currency));
      }}
    />
  );
}
