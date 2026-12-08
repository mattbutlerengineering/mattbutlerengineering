/** security.txt (RFC 9116), served for every host the router owns. */
export const SECURITY_TXT_PATH = "/.well-known/security.txt";

// RFC 9116 treats the file as stale after `Expires`: bump it before then.
const BODY = [
  "Contact: https://github.com/mattbutlerengineering/mattbutlerengineering/security/advisories/new",
  "Expires: 2027-12-01T00:00:00Z",
  "Preferred-Languages: en",
  "",
].join("\n");

export function securityTxtResponse() {
  return new Response(BODY, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
