/**
 * Guest confirm-attendance route, declared once (#10960). The emailed link
 * authenticates with the manage token (`manageTokenScoped`), which the
 * definition deliberately does not model: auth stays a server concern, so the
 * token model is untouched.
 *
 * The 200, the route's own 401, and the 409 are HTML pages (the guest opens
 * the link in a browser). The scope's own denials are RFC 7807 JSON: 400
 * token missing, 401 invalid or malformed, 403 token email does not match,
 * 410 expired. Every status the route answers today is declared, so a
 * handler that sends an undeclared status fails `tsc`.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";

export const CONFIRM_ATTENDANCE_PATH = "/public/v1/reservations/confirm";

const problemBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
});

export const confirmAttendanceEndpoint = defineEndpoint({
  method: "PATCH",
  path: CONFIRM_ATTENDANCE_PATH,
  // Optional on purpose: a missing token is the scope's 400, as before, and
  // the token may instead arrive as a Bearer header.
  query: z.object({ token: z.string().optional() }),
  responses: {
    200: { description: "HTML page: attendance confirmed", body: z.string() },
    400: problem("Manage token missing"),
    401: {
      description:
        "HTML page when the reservation or venue is gone; RFC 7807 problem when the token is invalid or malformed",
      body: z.union([z.string(), problemBody]),
    },
    403: problem("Manage token does not match the reservation"),
    409: {
      description: "HTML page: reservation is cancelled, completed or a no-show",
      body: z.string(),
    },
    410: problem("Manage link has expired"),
  },
});
