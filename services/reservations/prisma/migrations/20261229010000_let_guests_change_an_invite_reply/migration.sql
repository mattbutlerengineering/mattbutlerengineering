-- A guest who changes their answer on a party invite edits their own reply (#14679).
-- Until now replies were only added, so the app role held SELECT and INSERT alone.
-- Only the two answer columns; ids, venue, invite and created_at stay fixed. No DELETE.
-- Row access is still limited to the venue by "reservation_rsvp_isolation" (FOR ALL).
GRANT UPDATE ("first_name", "status") ON TABLE "reservation_rsvps" TO app_reservations;
