import { enUS, type RialtoMessages } from "../messages";

/** English (UK). Reuses en-US wording; override only entries that differ. */
export const enGB: RialtoMessages = {
  ...enUS,
  paymentCard: {
    ...enUS.paymentCard,
    authorizedSignature: "Authorised signature",
  },
};
