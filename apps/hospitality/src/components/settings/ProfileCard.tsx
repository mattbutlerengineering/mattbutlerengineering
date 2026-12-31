import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import {
  Alert,
  Avatar,
  Button,
  Card,
  Divider,
  Input,
  Stack,
  Text,
  Toggle,
  useToast,
} from "@mattbutlerengineering/rialto";
import { describeApiError } from "../../lib/describe-api-error.js";
import { useArrivalChimeMuted } from "../../hooks/useArrivalAlerts.js";
import { setArrivalChimeMuted } from "../../lib/arrival-chime.js";
import { useCurrentUser, useUpdateCurrentUser } from "../../hooks/useUsers.js";
import styles from "./ProfileCard.module.css";

interface ProfileFormData {
  name: string;
  picture: string;
}

/**
 * Staff profile and per-device arrival chime settings, consolidated into Settings -> You (#15351).
 */
export function ProfileCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const arrivalChimeMuted = useArrivalChimeMuted();
  const { user: authUser } = useAuth();
  const { data: user } = useCurrentUser();
  const updateMutation = useUpdateCurrentUser();

  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const { handleSubmit, watch, reset, setValue } = useForm<ProfileFormData>({
    defaultValues: { name: "", picture: "" },
  });

  const watchedName = watch("name");
  const watchedPicture = watch("picture");
  const isNameEmpty = watchedName.trim().length === 0;

  async function onFormSubmit(data: ProfileFormData) {
    if (!user || savingRef.current) return;

    savingRef.current = true;
    try {
      setIsSaving(true);
      setSaveError(null);
      await updateMutation.mutateAsync({
        id: user.id,
        data: {
          name: data.name || undefined,
          // null removes the picture; an omitted field would leave the old one.
          picture: data.picture || null,
        },
      });
      setIsEditing(false);
      toast({
        title: t("profile.saved.title"),
        description: t("profile.saved.body"),
        variant: "success",
      });
    } catch (err) {
      setSaveError(describeApiError(err).detail);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function handleCancel() {
    reset({
      name: user?.name ?? "",
      picture: user?.picture ?? "",
    });
    setIsEditing(false);
    setSaveError(null);
  }

  function handleEdit() {
    reset({
      name: user?.name ?? "",
      picture: user?.picture ?? "",
    });
    setIsEditing(true);
  }

  const displayName = user?.name ?? authUser?.name ?? t("profile.fallbackName");
  const displayEmail = user?.email ?? authUser?.email ?? "";
  const avatarSrc = user?.picture ?? authUser?.picture;

  return (
    <>
      <Card id="profile" tabIndex={-1} title={t("profile.title")}>
        <Stack gap="md">
          {saveError && (
            <Alert variant="error" title={t("profile.saveError")}>
              {saveError}
            </Alert>
          )}

          <div className={styles.hero}>
            <div className={styles.heroAvatar}>
              <Avatar src={avatarSrc} name={displayName} size="lg" />
            </div>

            <div className={styles.heroInfo}>
              <Text variant="label" color="primary">
                {displayName}
              </Text>
              {displayEmail && (
                <Text variant="caption" color="secondary">
                  {displayEmail}
                </Text>
              )}
            </div>

            {!isEditing && (
              <div className={styles.heroAction}>
                <Button variant="secondary" onClick={handleEdit}>
                  {t("profile.edit")}
                </Button>
              </div>
            )}
          </div>

          {isEditing && (
            <form
              noValidate
              className={styles.editForm}
              onSubmit={(e) => void handleSubmit(onFormSubmit)(e)}
            >
              <Stack gap="md">
                <Divider spacing="compact" />
                <Input
                  label={t("profile.form.name")}
                  value={watchedName}
                  onChange={(e) => setValue("name", e.target.value)}
                  placeholder={t("profile.form.namePlaceholder")}
                  error={isNameEmpty}
                  hint={isNameEmpty ? t("profile.form.nameRequired") : undefined}
                />
                <Input
                  label={t("profile.form.pictureUrl")}
                  type="url"
                  value={watchedPicture}
                  onChange={(e) => setValue("picture", e.target.value)}
                  placeholder={t("profile.form.picturePlaceholder")}
                  showOptional
                />
                <Stack gap="sm" direction="row" wrap>
                  <Button variant="primary" type="submit" disabled={isSaving || isNameEmpty}>
                    {isSaving ? t("profile.form.saving") : t("profile.form.save")}
                  </Button>
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={handleCancel}
                    disabled={isSaving}
                  >
                    {t("profile.form.cancel")}
                  </Button>
                </Stack>
              </Stack>
            </form>
          )}
        </Stack>
      </Card>

      <Card id="arrival-alerts" tabIndex={-1} title={t("arrivalAlerts.settingsTitle")}>
        <Stack gap="xs">
          <Toggle
            label={t("arrivalAlerts.muteLabel")}
            checked={arrivalChimeMuted}
            onCheckedChange={setArrivalChimeMuted}
          />
          <Text variant="caption" color="secondary">
            {t("arrivalAlerts.muteHint")}
          </Text>
        </Stack>
      </Card>
    </>
  );
}
