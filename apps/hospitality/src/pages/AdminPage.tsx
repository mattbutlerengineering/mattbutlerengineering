import { useVenueFormat, type VenueFormat } from "../hooks/useVenueFormat.js";
import { useState, useMemo, useCallback, Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  Input,
  Pagination,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  Stat,
  Text,
} from "@mattbutlerengineering/rialto";
import type { User } from "@mbe/types";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { RefreshFailedBanner } from "../components/RefreshFailedBanner";
import { blocksPage } from "../lib/blocks-page.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { useUsers } from "../hooks/useUsers.js";
import { searchText } from "../utils/search-text.js";
import styles from "./AdminPage.module.css";

type StatusFilter = "all" | "verified" | "unverified";

const SearchIcon = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  </svg>
);

const statusSegments = (t: TFunction) => [
  { id: "all", label: t("admin.filter.all") },
  { id: "verified", label: t("admin.filter.verified") },
  { id: "unverified", label: t("admin.filter.unverified") },
];

function themeText(t: TFunction, theme: string): string {
  if (theme === "system") return t("settings.theme.system");
  if (theme === "light") return t("settings.theme.light");
  if (theme === "dark") return t("settings.theme.dark");
  return theme;
}

function formatFullDate(dateString: string, fmt: VenueFormat): string {
  return fmt.formatInstant(dateString, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDate(dateString: string, fmt: VenueFormat): string {
  return fmt.formatInstant(dateString, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function LoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("admin.title")} description={t("admin.loading")} />
      <PageBody>
        <SkeletonGroup className={styles.statsRow}>
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} variant="rect" width="100%" height={72} />
          ))}
        </SkeletonGroup>
        <Card>
          <SkeletonGroup>
            <div className={styles.skeletonTable}>
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className={styles.skeletonRow}>
                  <Skeleton variant="circle" width={32} />
                  <Skeleton variant="text" width="40%" />
                  <Skeleton variant="rect" width={64} height={22} />
                  <Skeleton variant="text" width="15%" />
                </div>
              ))}
            </div>
          </SkeletonGroup>
        </Card>
      </PageBody>
    </>
  );
}

function UserDetailRow({ user }: { readonly user: User }) {
  const fmt = useVenueFormat();
  const { t } = useTranslation();
  return (
    <tr className={styles.detailRow}>
      <td colSpan={4}>
        <div className={styles.detailContent}>
          <div className={styles.detailGrid}>
            <div className={styles.detailField}>
              <Text variant="caption" color="secondary">
                {t("admin.detail.userId")}
              </Text>
              <Text variant="detail" color="primary">
                {user.id}
              </Text>
            </div>
            <div className={styles.detailField}>
              <Text variant="caption" color="secondary">
                {t("admin.detail.created")}
              </Text>
              <Text variant="detail" color="primary">
                {formatFullDate(user.createdAt, fmt)}
              </Text>
            </div>
            <div className={styles.detailField}>
              <Text variant="caption" color="secondary">
                {t("admin.detail.updated")}
              </Text>
              <Text variant="detail" color="primary">
                {formatFullDate(user.updatedAt, fmt)}
              </Text>
            </div>
            <div className={styles.detailField}>
              <Text variant="caption" color="secondary">
                {t("admin.detail.theme")}
              </Text>
              <Text variant="detail" color="primary">
                {themeText(t, user.preferences.theme ?? "system")}
              </Text>
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}

export function AdminPage() {
  const fmt = useVenueFormat();
  const { t } = useTranslation();
  const [currentPage, setCurrentPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  // The search box and status filter only match against the one page of
  // users the hook has fetched (filteredUsers below filters in memory, not
  // on the server). Filtering a single 10-row page silently misses matches
  // on any other page, so fetch the widest page the API allows whenever a
  // filter is active instead of the normal page size.
  const isFiltering = searchQuery.trim() !== "" || statusFilter !== "all";

  const {
    data,
    pagination,
    // Aggregate counts across every user, not the `users` page above -- a
    // page-local `.filter()` here silently undercounted "Verified" and "New
    // this month" for any venue with more than one page of users.
    stats = { total: 0, verified: 0, newThisMonth: 0 },
    isLoading,
    error,
    refetch,
  } = useUsers({ page: isFiltering ? 1 : currentPage, limit: isFiltering ? 100 : 10 });
  const users = useMemo(() => data ?? [], [data]);

  const filteredUsers = useMemo(() => {
    const query = searchText(searchQuery.trim());
    return users.filter((user) => {
      const matchesSearch =
        query === "" ||
        searchText(user.name ?? "").includes(query) ||
        searchText(user.email).includes(query);

      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "verified" && user.emailVerified) ||
        (statusFilter === "unverified" && !user.emailVerified);

      return matchesSearch && matchesStatus;
    });
  }, [users, searchQuery, statusFilter]);

  const handleToggleExpand = useCallback((userId: string) => {
    setExpandedUserId((prev) => (prev === userId ? null : userId));
  }, []);

  const handleStatusFilterChange = useCallback((id: string) => {
    setStatusFilter(id as StatusFilter);
  }, []);

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
  }, []);

  if (isLoading) {
    return <LoadingSkeleton />;
  }

  if (blocksPage(error, data)) {
    const loadFailure = describeApiError(error);
    return (
      <>
        <PageHeader title={t("admin.title")} description={t("admin.management")} />
        <PageBody>
          <ErrorRetryBanner
            title={t("admin.loadError")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={refetch}
          />
        </PageBody>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t("admin.title")} description={t("admin.description")} />

      <PageBody>
        <RefreshFailedBanner error={error} data={data} onRetry={refetch} />

        <div className={styles.statsRow}>
          <Stat label={t("admin.stats.total")} value={stats.total} size="sm" />
          <Stat label={t("admin.stats.verified")} value={stats.verified} size="sm" />
          <Stat label={t("admin.stats.newThisMonth")} value={stats.newThisMonth} size="sm" />
        </div>

        <Card className={styles.card}>
          <div className={styles.toolbar}>
            <Input
              className={styles.search}
              aria-label={t("admin.search.label")}
              placeholder={t("admin.search.placeholder")}
              value={searchQuery}
              onChange={handleSearchChange}
              startIcon={SearchIcon}
            />
            <SegmentedControl
              className={styles.status}
              segments={statusSegments(t)}
              value={statusFilter}
              onChange={handleStatusFilterChange}
              size="sm"
            />
          </div>

          <div className={styles.tableWrapper}>
            {/* eslint-disable-next-line mbe-local/prefer-rialto-components -- Rialto Table requires columns/data/rowKey API; this table uses expandable detail rows via Fragment which is unsupported */}
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.th}>{t("admin.col.user")}</th>
                  <th className={styles.th}>{t("admin.col.email")}</th>
                  <th className={styles.th}>{t("admin.col.status")}</th>
                  <th className={styles.th}>{t("admin.col.joined")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user, index) => (
                  <Fragment key={user.id}>
                    <tr
                      className={[
                        styles.row,
                        index % 2 === 1 ? styles.rowAlt : "",
                        expandedUserId === user.id ? styles.rowExpanded : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <td className={styles.td}>
                        <div className={styles.userCell}>
                          {/* eslint-disable-next-line mbe-local/prefer-rialto-components -- full-row-clickable "stretched link" control requires a native, unstyled button element positioned over the <tr> */}
                          <button
                            type="button"
                            className={styles.rowButton}
                            onClick={() => handleToggleExpand(user.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                handleToggleExpand(user.id);
                              }
                            }}
                            aria-expanded={expandedUserId === user.id}
                            aria-label={t(
                              expandedUserId === user.id
                                ? "admin.row.collapse"
                                : "admin.row.expand",
                              { name: user.name ?? user.email }
                            )}
                          />
                          <Avatar
                            src={user.picture ?? undefined}
                            name={user.name ?? user.email}
                            size="sm"
                          />
                          <Text variant="body" color="primary">
                            {user.name ?? "—"}
                          </Text>
                        </div>
                      </td>
                      <td className={styles.td}>
                        <Text variant="body" color="secondary">
                          {user.email}
                        </Text>
                      </td>
                      <td className={styles.td}>
                        {user.emailVerified ? (
                          <Badge variant="success" size="sm" dot>
                            {t("admin.filter.verified")}
                          </Badge>
                        ) : (
                          <Badge variant="neutral" size="sm">
                            {t("admin.filter.unverified")}
                          </Badge>
                        )}
                      </td>
                      <td className={styles.td}>
                        <Text variant="detail" color="secondary">
                          {formatShortDate(user.createdAt, fmt)}
                        </Text>
                      </td>
                    </tr>
                    {expandedUserId === user.id && (
                      <UserDetailRow key={`${user.id}-detail`} user={user} />
                    )}
                  </Fragment>
                ))}
              </tbody>
              {/* eslint-disable-next-line mbe-local/prefer-rialto-components */}
            </table>
          </div>

          <Text className={styles.srOnly} aria-live="polite" role="status">
            {t("admin.shown", { count: filteredUsers.length })}
          </Text>

          {filteredUsers.length === 0 && (
            <div aria-live="polite" role="status">
              <EmptyState
                size="sm"
                description={
                  searchQuery || statusFilter !== "all"
                    ? t("admin.empty.filtered")
                    : t("admin.empty.none")
                }
              />
            </div>
          )}

          {/* Paging through filtered results isn't supported — searching only
            widens the fetch to the first 100 rows, so the control has
            nothing to page through while a filter is active. */}
          {!isFiltering && pagination && pagination.totalPages > 1 && (
            <div className={styles.paginationRow}>
              <Pagination
                page={currentPage}
                totalPages={pagination.totalPages}
                onChange={setCurrentPage}
              />
            </div>
          )}
        </Card>
      </PageBody>
    </>
  );
}
