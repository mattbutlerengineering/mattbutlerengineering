import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import {
  Alert,
  Avatar,
  Button,
  Card,
  Input,
  Stack,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { User } from "@mbe/types";
import { useUpdateCurrentUser } from "../../hooks/useUsers.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./ProfileCard.module.css";

/** Who is signed in: their name and picture, which they can change, and Sign Out. */
export function ProfileCard({ user }: { readonly user: User }) {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);

  function close() {
    setIsEditing(false);
    // The form took the focus with it: hand it back once Edit is on the page again.
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }

  return (
    <Card title={t("settings.account.title")}>
      <Stack gap="md">
        <div className={styles.person}>
          <Avatar src={user.picture ?? undefined} name={user.name ?? user.email} size="lg" />
          <div className={styles.names}>
            {user.name ? <Text variant="body">{user.name}</Text> : null}
            <Text variant="caption" color="secondary">
              {user.email}
            </Text>
          </div>
        </div>
        {isEditing ? (
          <ProfileForm user={user} onClose={close} />
        ) : (
          <Stack direction="row" gap="sm" wrap>
            <Button ref={editButtonRef} variant="secondary" onClick={() => setIsEditing(true)}>
              {t("profile.edit")}
            </Button>
            <Button variant="secondary" onClick={() => signOut()}>
              {t("settings.account.signOut")}
            </Button>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function ProfileForm({ user, onClose }: { readonly user: User; readonly onClose: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const update = useUpdateCurrentUser();
  const [name, setName] = useState(user.name ?? "");
  const [picture, setPicture] = useState(user.picture ?? "");
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => nameRef.current?.focus(), []);
  const nameMissing = name.trim().length === 0;

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (update.isPending || nameMissing) return;
    update.mutate(
      // null removes the picture; an omitted field would leave the old one.
      { id: user.id, data: { name, picture: picture || null } },
      {
        onSuccess: () => {
          toast({
            title: t("profile.saved.title"),
            description: t("profile.saved.body"),
            variant: "success",
          });
          onClose();
        },
      }
    );
  }

  return (
    <form noValidate onSubmit={save}>
      <Stack gap="md">
        {update.error ? (
          <Alert variant="error" title={t("profile.saveError")}>
            {describeApiError(update.error).detail}
          </Alert>
        ) : null}
        <Input
          ref={nameRef}
          label={t("profile.form.name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t("profile.form.namePlaceholder")}
          error={nameMissing}
          hint={nameMissing ? t("profile.form.nameRequired") : undefined}
        />
        <Input
          label={t("profile.form.pictureUrl")}
          type="url"
          value={picture}
          onChange={(event) => setPicture(event.target.value)}
          placeholder={t("profile.form.picturePlaceholder")}
          showOptional
        />
        <Stack direction="row" gap="sm" wrap>
          <Button
            variant="primary"
            type="submit"
            disabled={update.isPending || nameMissing}
            isLoading={update.isPending}
            loadingText={t("profile.form.saving")}
          >
            {t("profile.form.save")}
          </Button>
          <Button variant="secondary" type="button" onClick={onClose} disabled={update.isPending}>
            {t("profile.form.cancel")}
          </Button>
        </Stack>
      </Stack>
    </form>
  );
}
