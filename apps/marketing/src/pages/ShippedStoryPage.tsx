import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Card, Badge, Heading, Text } from "@mattbutlerengineering/rialto";
import { findShippedSummary } from "../data/shipped-features.js";
import { loadShippedStory } from "../data/shipped-story.js";
import { findShippedVideo } from "../data/shipped-videos.js";
import { SafeMarkdown } from "../components/safe-markdown.js";
import { ShippedVideo } from "../components/ShippedVideo.js";
import type { ShippedFeature, ShippedPr } from "../data/shipped-features.js";
import { formatDate, formatWallClock } from "../utils/formatters.js";
import { useRouteMetaOverride } from "../utils/route-meta.js";
import { NOT_FOUND_ROUTE, SITE_NAME } from "../utils/route-meta-data.js";
import { NotFoundPage } from "./NotFoundPage.js";
import { notFoundCopy } from "./not-found-copy.js";
import styles from "./ShippedStoryPage.module.css";

const REPO_URL = "https://github.com/mattbutlerengineering/mattbutlerengineering";

function ExternalLink({ href, children }: { readonly href: string; readonly children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={styles.link}>
      {children}
    </a>
  );
}

function verdictVariant(verdict: ShippedPr["reviewVerdict"]): "success" | "warning" | "neutral" {
  if (verdict === "pass") return "success";
  return verdict === "flag" ? "warning" : "neutral";
}

function ciVariant(ci: ShippedPr["ciGate"]): "success" | "error" | "neutral" {
  if (ci === "success") return "success";
  return ci === "failure" ? "error" : "neutral";
}

type StoryResult =
  | { readonly story: ShippedFeature; readonly error?: undefined }
  | { readonly story?: undefined; readonly error: unknown };

/** Loads one story's detail. A failed load is thrown to the app's error boundary. */
function useShippedStory(slug: string): ShippedFeature | undefined {
  const [result, setResult] = useState<StoryResult>();
  useEffect(() => {
    let current = true;
    loadShippedStory(slug).then(
      (story) => current && setResult({ story }),
      (error: unknown) => current && setResult({ error })
    );
    return () => {
      current = false;
    };
  }, [slug]);
  if (result?.error !== undefined) throw result.error;
  return result?.story;
}

function StoryDetail({ slug }: { readonly slug: string }) {
  const feature = useShippedStory(slug);
  if (feature === undefined) {
    return (
      <div role="status">
        <Text>Loading story…</Text>
      </div>
    );
  }

  const video = findShippedVideo(feature.slug);
  const prs = feature.children.flatMap((child) => child.prs);
  const proposalExcerpt =
    typeof feature.proposalEvidence === "string" && feature.proposalEvidence.trim() !== ""
      ? feature.proposalEvidence
      : null;

  return (
    <>
      <Text className={styles.subtitle}>
        {feature.proposedAt !== null && (
          <>
            Proposed <time dateTime={feature.proposedAt}>{formatDate(feature.proposedAt)}</time>{" "}
            →{" "}
          </>
        )}
        {feature.proposedAt !== null ? "shipped in" : "Shipped in"}{" "}
        {formatWallClock(feature.wallClockHours)}, last merged{" "}
        <time dateTime={feature.lastMergedAt}>{formatDate(feature.lastMergedAt)}</time>
      </Text>

      {video !== undefined && (
        <section className={styles.section}>
          <Heading level={2}>Watch the demo</Heading>
          <ShippedVideo video={video} />
        </section>
      )}

      {proposalExcerpt !== null && (
        <section className={styles.section}>
          <Heading level={2}>Proposal</Heading>
          <SafeMarkdown source={proposalExcerpt} />
          {feature.proposalIssue !== null && (
            <ExternalLink href={`${REPO_URL}/issues/${feature.proposalIssue}`}>
              {`Proposal #${feature.proposalIssue} on GitHub`}
            </ExternalLink>
          )}
        </section>
      )}

      <section className={styles.section}>
        <Heading level={2}>Decomposition</Heading>
        <ol className={styles.list}>
          {feature.children.map((child) => (
            <li key={child.issue}>
              <ExternalLink href={`${REPO_URL}/issues/${child.issue}`}>
                {`#${child.issue} ${child.title}`}
              </ExternalLink>
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Pull requests</Heading>
        <ul className={styles.list}>
          {prs.map((pr) => (
            <li key={pr.number}>
              <Card className={styles.prCard}>
                <ExternalLink href={`${REPO_URL}/pull/${pr.number}`}>
                  {`#${pr.number} ${pr.title}`}
                </ExternalLink>
                <div className={styles.badges}>
                  <time dateTime={pr.mergedAt}>Merged {formatDate(pr.mergedAt)}</time>
                  <Badge variant={verdictVariant(pr.reviewVerdict)} size="sm">
                    {`Review: ${pr.reviewVerdict ?? "not recorded"}`}
                  </Badge>
                  <Badge variant={ciVariant(pr.ciGate)} size="sm">
                    {`CI Gate: ${pr.ciGate ?? "not recorded"}`}
                  </Badge>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {feature.liveUrl !== null && (
        <section className={styles.section}>
          <Heading level={2}>See it live</Heading>
          <a href={feature.liveUrl} className={styles.liveLink}>
            See it live
          </a>
        </section>
      )}
    </>
  );
}

export function ShippedStoryPage() {
  const { slug = "" } = useParams();
  const summary = findShippedSummary(slug);
  useRouteMetaOverride(
    summary
      ? {
          title: `${summary.title} — Shipped — ${SITE_NAME}`,
          description: `How "${summary.title}" went from proposal to decomposition to merged pull requests in the software factory.`,
        }
      : {
          title: notFoundCopy().documentTitle,
          description: NOT_FOUND_ROUTE.description,
          indexable: false,
        }
  );
  if (summary === undefined) return <NotFoundPage />;

  return (
    <article className={styles.container}>
      <Link to="/shipped" className={styles.back}>
        Back to all shipped features
      </Link>
      <Heading level={1} className={styles.heading}>
        {summary.title}
      </Heading>
      <StoryDetail key={slug} slug={slug} />
    </article>
  );
}
