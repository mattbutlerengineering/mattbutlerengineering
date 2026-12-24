import { useState } from "react";
import {
  Card,
  CopyButton,
  Input,
  InputGroup,
  Select,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import styles from "../components/ComponentPageLayout.module.css";

type CopyButtonVariant = "primary" | "secondary" | "ghost";
type CopyButtonSize = "sm" | "md" | "lg";

function CopyButtonPlayground() {
  const [variant, setVariant] = useState<CopyButtonVariant>("ghost");
  const [size, setSize] = useState<CopyButtonSize>("md");
  const [lastCopied, setLastCopied] = useState<string | null>(null);

  return (
    <Stack gap="lg">
      <Card variant="flat" style={{ padding: "var(--rialto-space-xl)", textAlign: "center" }}>
        <Stack direction="row" gap="md" align="center" justify="center" wrap>
          <CopyButton
            value="RES-4821"
            label="Copy confirmation code"
            variant={variant}
            size={size}
            onCopy={setLastCopied}
          />
          <CopyButton
            value="https://rialto.example/invite/osteria"
            copiedLabel="Link copied"
            variant={variant}
            size={size}
            onCopy={setLastCopied}
          >
            Copy link
          </CopyButton>
        </Stack>
        {lastCopied && (
          <Text variant="caption" color="secondary" style={{ marginTop: "var(--rialto-space-sm)" }}>
            Last copied: <code>{lastCopied}</code>
          </Text>
        )}
      </Card>
      <div className={styles.row}>
        <Select
          label="Variant"
          value={variant}
          onChange={(v) => setVariant(v as CopyButtonVariant)}
          options={[
            { value: "primary", label: "primary" },
            { value: "secondary", label: "secondary" },
            { value: "ghost", label: "ghost" },
          ]}
        />
        <Select
          label="Size"
          value={size}
          onChange={(v) => setSize(v as CopyButtonSize)}
          options={[
            { value: "sm", label: "sm" },
            { value: "md", label: "md" },
            { value: "lg", label: "lg" },
          ]}
        />
      </div>
    </Stack>
  );
}

export function CopyButtonPage() {
  return (
    <ComponentPageLayout
      name="CopyButton"
      description="Copies a string or async value to the clipboard with animated confirmation feedback, tooltip status updates, and a polite live-region announcement. Composes IconButton (icon-only) or Button (with visible label) and IconSwap."
    >
      <Section title="Icon-only & Labeled">
        <div className={styles.row}>
          <CopyButton value="RES-4821" label="Copy confirmation code" />
          <CopyButton value="RES-4821" variant="secondary" label="Copy confirmation code" />
          <CopyButton value="https://rialto.example/invite/osteria" variant="secondary">
            Copy link
          </CopyButton>
          <CopyButton value="RES-4821" variant="primary">
            Copy code
          </CopyButton>
        </div>
        <Text variant="caption" color="secondary">
          Omit children for an icon-only ghost button with a state-aware tooltip. Pass children for
          a labeled Button whose text updates while copied.
        </Text>
      </Section>

      <Section title="Sizes">
        <div className={styles.row}>
          <CopyButton value="RES-4821" size="sm" variant="secondary" label="Copy small" />
          <CopyButton value="RES-4821" size="md" variant="secondary" label="Copy medium" />
          <CopyButton value="RES-4821" size="lg" variant="secondary" label="Copy large" />
        </div>
        <Text variant="caption" color="secondary">
          Matches IconButton and Button sizing (28 / 36 / 44px on fine pointers, 44px minimum on
          coarse touch devices).
        </Text>
      </Section>

      <Section title="Common Uses">
        <Stack gap="md">
          <InputGroup>
            <Input
              aria-label="Share URL"
              defaultValue="https://rialto.example/r/osteria-4821"
              readOnly
            />
            <CopyButton
              value="https://rialto.example/r/osteria-4821"
              label="Copy share URL"
              variant="secondary"
            />
          </InputGroup>
          <Card variant="flat" style={{ padding: "var(--rialto-space-md)" }}>
            <Stack direction="row" gap="sm" align="center" justify="between" wrap>
              <Stack gap="2xs">
                <Text variant="caption" color="secondary">
                  Confirmation code
                </Text>
                <Text>
                  <code>RES-4821</code>
                </Text>
              </Stack>
              <CopyButton value="RES-4821" label="Copy confirmation code" />
            </Stack>
          </Card>
        </Stack>
      </Section>

      <Section title="Interactive Playground">
        <CopyButtonPlayground />
      </Section>

      <Section title="Props">
        <PropsTable component="CopyButton" />
      </Section>

      <Section title="Accessibility">
        <Stack gap="sm">
          <Text variant="caption" color="secondary">
            Icon-only mode defaults to the localized copy label and enables a hover/focus tooltip
            that updates from Copy to Copied (or Copy failed). Screen readers receive confirmation
            through a polite <code>aria-live=&quot;polite&quot;</code> status region without moving
            focus.
          </Text>
          <Text variant="caption" color="secondary">
            The copy-to-checkmark transition resolves through <code>useMotionPreset()</code> and
            swaps instantly when <code>prefers-reduced-motion: reduce</code> is active.
          </Text>
        </Stack>
      </Section>
    </ComponentPageLayout>
  );
}

CopyButtonPage.displayName = "CopyButtonPage";
