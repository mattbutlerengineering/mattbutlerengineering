import { useTranslation } from "react-i18next";
import {
  Alert,
  Badge,
  Card,
  Divider,
  EmptyState,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  Toggle,
} from "@mattbutlerengineering/rialto";
import type { TeamMember, TeamRole, VenueTeam } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useDelayedLoading } from "../../hooks/useDelayedLoading.js";
import { useIsManager } from "../../hooks/useIsManager.js";
import {
  useSetHostEmergencyClose,
  useSetTeamRole,
  useVenueTeam,
} from "../../hooks/useVenueTeam.js";
import { blocksPage } from "../../lib/blocks-page.js";
import { useVenueSave } from "../../hooks/useVenueSave.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../RefreshFailedBanner.js";
import styles from "./TeamRolesCard.module.css";

const ROLE_KEYS = {
  manager: "settings.team.roleManager",
  host: "settings.team.roleHost",
} as const satisfies Record<TeamRole, string>;

interface MemberRowProps {
  readonly member: TeamMember;
  readonly editable: boolean;
  readonly disabled: boolean;
  readonly onRoleChange: (member: TeamMember, role: TeamRole) => void;
}

/**
 * Label shown for a venue member: their display name when present and safe
 * (never blank, never an email), falling back to their sign-in ID.
 */
function memberLabel(member: TeamMember): string {
  const name = member.displayName?.trim();
  if (!name || /@/.test(name)) return member.userSub;
  return name;
}

/** One member: their role as a Select when the viewer may change it, otherwise as a badge. */
function MemberRow({ member, editable, disabled, onRoleChange }: MemberRowProps) {
  const { t } = useTranslation();
  const label = memberLabel(member);
  const options = (Object.keys(ROLE_KEYS) as TeamRole[]).map((role) => ({
    value: role,
    label: t(ROLE_KEYS[role]),
  }));

  return (
    <li className={styles.member}>
      <Text as="div" className={styles.identity}>
        <Text as="span" variant="body" color="primary">
          {label}
        </Text>
        {member.isViewer && (
          <Badge size="sm" variant="accent">
            {t("settings.team.you")}
          </Badge>
        )}
      </Text>
      {editable ? (
        <Select
          aria-label={t("settings.team.roleLabel", { member: label })}
          options={options}
          value={member.role}
          onChange={(value) => onRoleChange(member, value as TeamRole)}
          disabled={disabled}
        />
      ) : (
        <Badge size="sm" data-testid={`team-role-${member.userSub}`}>
          {t(ROLE_KEYS[member.role])}
        </Badge>
      )}
    </li>
  );
}

interface TeamBodyProps {
  readonly venueId: string;
  readonly team: VenueTeam;
  readonly saving: ReturnType<typeof useVenueSave>;
}

function TeamBody({ venueId, team, saving }: TeamBodyProps) {
  const { t } = useTranslation();
  const setRole = useSetTeamRole();
  const setGrant = useSetHostEmergencyClose();
  const { isSaving, saveError, save } = saving;
  const isManager = useIsManager();

  const handleRoleChange = (member: TeamMember, role: TeamRole) => {
    if (role === member.role) return;
    void save(() => setRole.mutateAsync({ venueId, userSub: member.userSub, role }));
  };

  return (
    <Stack gap="md">
      {saveError && (
        <Alert variant="error" title={t("alertTitle.saveFailed")}>
          {saveError}
        </Alert>
      )}
      {team.members.length === 0 ? (
        <EmptyState
          illustration="settings"
          size="sm"
          heading={t("settings.team.empty")}
          description={t("settings.team.description")}
        />
      ) : (
        <ul className={styles.members}>
          {team.members.map((member) => (
            <MemberRow
              key={member.userSub}
              member={member}
              // Only an owner or admin may change an owner's role (the API
              // answers 403 otherwise), so other Managers see it as text.
              editable={isManager && (!member.isOwner || team.viewerCanChangeOwners)}
              disabled={isSaving}
              onRoleChange={handleRoleChange}
            />
          ))}
        </ul>
      )}
      <Divider spacing="compact" />
      {isManager ? (
        <div className={styles.toggleRow}>
          <Toggle
            label={t("settings.team.emergencyClose")}
            checked={team.hostEmergencyClose}
            onCheckedChange={(enabled) =>
              void save(() => setGrant.mutateAsync({ venueId, enabled }))
            }
            disabled={isSaving}
          />
          <Text variant="caption" color="secondary">
            {t("settings.team.emergencyCloseHint")}
          </Text>
        </div>
      ) : (
        <Stack gap="xs">
          <Text variant="body" color="primary">
            {team.hostEmergencyClose
              ? t("settings.team.emergencyCloseOn")
              : t("settings.team.emergencyCloseOff")}
          </Text>
          <Text variant="caption" color="secondary">
            {t("settings.team.readOnly")}
          </Text>
        </Stack>
      )}
    </Stack>
  );
}

/**
 * Settings → Team (venue-availability, #7510): who is a Manager or a Host,
 * and whether Hosts can close the venue in an emergency. A Manager edits both;
 * a Host sees the same facts with nothing to edit (no disabled controls).
 */
export function TeamRolesCard() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const saving = useVenueSave(selectedVenueId);
  const { data: team, isLoading, error, refetch } = useVenueTeam({ venueId: selectedVenueId });
  const showLoading = useDelayedLoading(isLoading);

  let body;
  if (!selectedVenueId) {
    body = (
      <Text variant="body" color="secondary">
        {t("settings.team.noVenue")}
      </Text>
    );
  } else if (isLoading) {
    body = showLoading ? (
      <SkeletonGroup>
        <Skeleton variant="text" width="100%" height={96} />
      </SkeletonGroup>
    ) : null;
  } else if (blocksPage(error, team) || !team) {
    const failure = describeApiError(error);
    body = (
      <ErrorRetryBanner
        title={t("settings.team.loadError")}
        error={failure.detail}
        details={failure.raw}
        onRetry={() => void refetch()}
      />
    );
  } else {
    body = <TeamBody venueId={selectedVenueId} team={team} saving={saving} />;
  }

  return (
    <Card title={t("settings.team.title")}>
      <Stack gap="md">
        <Text variant="caption" color="secondary">
          {t("settings.team.description")}
        </Text>
        <RefreshFailedBanner error={error} data={team} onRetry={() => void refetch()} />
        {body}
      </Stack>
    </Card>
  );
}
