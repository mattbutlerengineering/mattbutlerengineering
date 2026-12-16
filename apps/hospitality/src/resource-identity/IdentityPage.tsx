import type { ReactElement } from "react";
import { ConceptSheet } from "./ConceptSheet.js";
import { IdentitySheet } from "./IdentitySheet.js";

/** The dev route's page: the unlabelled recall sheet, then the labelled concept review sheet. */
export function IdentityPage(): ReactElement {
  return (
    <IdentitySheet>
      <ConceptSheet />
    </IdentitySheet>
  );
}
