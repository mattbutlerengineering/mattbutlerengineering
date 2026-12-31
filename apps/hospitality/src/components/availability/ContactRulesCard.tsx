import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  Input,
  Stack,
  Text,
  Toggle,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { VenueSettings } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./ScheduleFormParts.module.css";

export interface ContactRulesCardProps {
  /** Tells the page's leave guard when this card has unsaved changes. */
  readonly onDirtyChange?: (dirty: boolean) => void;
}

interface ContactRulesDraft {
  readonly requireEmail: boolean;
  readonly requirePhone: boolean;
  readonly phone: string;
}

/** The longest phone the service stores. */
const MAX_PHONE_LENGTH = 40;

function toDraft(settings: VenueSettings | null | undefined): ContactRulesDraft {
  return {
    requireEmail: settings?.requireEmail === true,
    requirePhone: settings?.requirePhone === true,
    phone: settings?.phone ?? "",
  };
}

const sameDraft = (a: ContactRulesDraft, b: ContactRulesDraft) =>
  a.requireEmail === b.requireEmail &&
  a.requirePhone === b.requirePhone &&
  a.phone.trim() === b.phone.trim();

/**
 * What a guest must leave to book online, and the number they can reach the venue on. Saves on
 * its own, like the deposit card beside it.
 */
export function ContactRulesCard({ onDirtyChange }: ContactRulesCardProps = {}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const update = useUpdateVenue();
  const [saved, setSaved] = useState(() => toDraft(selectedVenue?.settings));
  const [draft, setDraft] = useState(saved);
  const [failure, setFailure] = useState<string | null>(null);
  const savingRef = useRef(false);

  if (!selectedVenueId) return null;

  const phoneTooLong = draft.phone.trim().length > MAX_PHONE_LENGTH;
  const dirty = !sameDraft(draft, saved);

  const change = (patch: Partial<ContactRulesDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    setFailure(null);
    onDirtyChange?.(!sameDraft(next, saved));
  };

  const save = async () => {
    if (phoneTooLong || savingRef.current) return;
    savingRef.current = true;
    setFailure(null);
    const { requireEmail, requirePhone } = draft;
    // Only what changed: another manager or the assistant may have set the rest since this opened.
    const settingsPatch = {
      ...(requireEmail !== saved.requireEmail && { requireEmail }),
      ...(requirePhone !== saved.requirePhone && { requirePhone }),
      ...(draft.phone.trim() !== saved.phone.trim() && { phone: draft.phone.trim() || null }),
    };
    try {
      await update.mutateAsync({
        venueId: selectedVenueId,
        data: { settingsPatch },
      });
      setSaved(draft);
      onDirtyChange?.(false);
      toast({ title: t("availability.contactRules.saved"), variant: "success" });
    } catch (error) {
      setFailure(describeApiError(error).detail);
    } finally {
      savingRef.current = false;
    }
  };

  return (
    <Card
      title={t("availability.contactRules.title")}
      subtitle={t("availability.contactRules.description")}
      data-testid="contact-rules-card"
    >
      <Stack gap="md">
        {failure && (
          <Alert variant="error" title={t("availability.contactRules.saveError")}>
            {failure}
          </Alert>
        )}
        <Toggle
          label={t("availability.contactRules.requireEmail")}
          checked={draft.requireEmail}
          disabled={update.isPending}
          onCheckedChange={(requireEmail) => change({ requireEmail })}
        />
        <Toggle
          label={t("availability.contactRules.requirePhone")}
          checked={draft.requirePhone}
          disabled={update.isPending}
          onCheckedChange={(requirePhone) => change({ requirePhone })}
        />
        {!draft.requireEmail && !draft.requirePhone && (
          <Text variant="caption" color="secondary">
            {t("availability.contactRules.either")}
          </Text>
        )}
        <Input
          type="tel"
          label={t("availability.contactRules.phone")}
          value={draft.phone}
          disabled={update.isPending}
          error={phoneTooLong}
          hint={
            phoneTooLong
              ? t("availability.contactRules.phoneTooLong")
              : t("availability.contactRules.phoneHint")
          }
          showOptional
          onChange={(e) => change({ phone: e.target.value })}
        />
        <div className={styles.footer}>
          <Button
            variant="secondary"
            disabled={!dirty || phoneTooLong}
            isLoading={update.isPending}
            onClick={() => void save()}
          >
            {t("availability.contactRules.save")}
          </Button>
        </div>
      </Stack>
    </Card>
  );
}
