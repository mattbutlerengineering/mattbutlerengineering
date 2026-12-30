# Hospitality page audit: guest and public routes

> Status, 2026-12-30: every issue this report cites, other than #15215, has since been closed. Findings and screenshots predate some of those fixes, so recheck against `main` before filing anything.

Half of [#15215](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15215).
Staff dashboard routes are audited separately. Routes come from
`apps/hospitality/src/main.tsx` and the signed-out screens in `App.tsx`, judged
against [PRODUCT.md](../../../PRODUCT.md) (guests on the public booking widget;
close the guest-facing loop).

## How the screenshots were made

- Production build served by `vite preview`, the API mocked with the e2e mocks
  (`apps/hospitality/e2e/api-mocks.ts`) plus route overrides. No real backend.
- Desktop 1280x800 and phone 390x844, scale 1, JPEG, `en-US`, New York time,
  reduced motion. Full page, cut off at 2400px (desktop) and 3200px (phone).
- Mock data is not coherent. The confirmation shows a fixed date and name that
  do not match what was chosen, and some slot times are odd (a 12:15 AM dinner).
  Ignore the data and judge the layout.

Not rendered, so not judged: the Stripe payment form (no publishable key), the
deposit and table-choice steps, the exact-time waitlist views inside the booking
widget, the guest concierge, time-upgrade and venue-cancelled cards, the loading,
busy, sign-out, route-error and auth-config screens, dark theme, other locales.
The dev-only identity sheet route is not in a production build.

## Summary

| Route                               | Verdict | Change   |
| ----------------------------------- | ------- | -------- |
| `book/:venueSlug`                   | improve | 1, 3, 9  |
| `v/:venueSlug`                      | keep    | none     |
| `book/:venueSlug/checkout`          | improve | 12       |
| `menu/:venueSlug`                   | keep    | none     |
| `menu/:venueSlug/:menuSlug`         | keep    | none     |
| `reservations/manage`               | improve | 4, 7, 10 |
| `slot-alerts/manage`                | improve | 1, 2, 7  |
| `i/:token`                          | improve | 6, 7, 8  |
| `p/:token`                          | improve | 5, 7     |
| `feedback/:token`                   | improve | 6, 7     |
| `/` signed out (landing)            | improve | 13       |
| Signed-out deep link (sign-in gate) | improve | 11       |
| Session ended                       | keep    | none     |
| `callback`                          | keep    | none     |
| `*` (not found)                     | keep    | none     |

No route should be removed or merged.

---

## `book/:venueSlug`

**Why it exists:** the guest books a table. It is the most guest-felt page in the
product. It also takes waitlist claims (`?waitlistClaim=`), slot-alert claims
(`?claim=`) and member links (`?member=`).

**Primary action:** pick date and party size, then "Find Available Times". Clear
on desktop. **Not obvious on a phone:** the button starts at y=1185 on an 844px
screen, under a venue header, a language picker, a second title ("Make a
Reservation"), a stepper, a six-week calendar (four weeks of it past days in this
capture) and a 13-button party-size grid.

**Improve:**

- Shorten the first phone screen (change 3).
- Drop "Make a Reservation" and the stepper once the booking is confirmed; they
  sit above "Reservation Confirmed!" (change 9).
- The exact-time waitlist, shown inside this page, had bugs, since fixed:
  #15177, #15204, #15212.

| State                  | Desktop                                        | Phone                                        |
| ---------------------- | ---------------------------------------------- | -------------------------------------------- |
| Start                  | ![](img/guest/book-desktop.jpg)                | ![](img/guest/book-phone.jpg)                |
| Times                  | ![](img/guest/book-slots-desktop.jpg)          | ![](img/guest/book-slots-phone.jpg)          |
| Details                | ![](img/guest/book-details-desktop.jpg)        | ![](img/guest/book-details-phone.jpg)        |
| Confirmed              | ![](img/guest/book-confirmed-desktop.jpg)      | ![](img/guest/book-confirmed-phone.jpg)      |
| No times               | ![](img/guest/book-full-desktop.jpg)           | ![](img/guest/book-full-phone.jpg)           |
| Expired waitlist claim | ![](img/guest/book-waitlist-claim-desktop.jpg) | ![](img/guest/book-waitlist-claim-phone.jpg) |
| Unknown venue          | ![](img/guest/book-notfound-desktop.jpg)       | ![](img/guest/book-notfound-phone.jpg)       |

## `v/:venueSlug`

**Why it exists:** a short share link to the booking page (#12537). It renders the
same component as `book/:venueSlug`, so there are no separate screenshots.

**Primary action:** same as above. **Verdict: keep.** It costs one route entry.

## `book/:venueSlug/checkout`

**Why it exists:** a guest pays the deposit for a table already held, from a link
(#13694).

**Primary action:** pay the deposit. The page heading says so. The payment form
was not rendered. What was rendered: the incomplete-link state, and the
"deposit unavailable" state, which tells the guest to call but prints the number
as plain text.

**Improve:** make that number a `tel:` link (change 12).

| State               | Desktop                                     | Phone                                     |
| ------------------- | ------------------------------------------- | ----------------------------------------- |
| Deposit unavailable | ![](img/guest/checkout-pay-desktop.jpg)     | ![](img/guest/checkout-pay-phone.jpg)     |
| Incomplete link     | ![](img/guest/checkout-missing-desktop.jpg) | ![](img/guest/checkout-missing-phone.jpg) |

## `menu/:venueSlug`

**Why it exists:** the venue's public menus, often opened from a QR code at the
table. With one menu it shows that menu directly; with several it lists them.

**Primary action:** read the menu (or pick one). Clear. "Book a table" is a quiet
link, which suits a guest who may already be seated.

**Verdict: keep.** Short, readable, no wasted space.

| State         | Desktop                               | Phone                               |
| ------------- | ------------------------------------- | ----------------------------------- |
| Several menus | ![](img/guest/menu-index-desktop.jpg) | ![](img/guest/menu-index-phone.jpg) |

## `menu/:venueSlug/:menuSlug`

**Why it exists:** one menu, with a link a venue can share or print.

**Primary action:** read it. Clear. A missing menu offers "Back to menus".

**Verdict: keep.** The index and this page already share `PublicMenuDocument`, so
there is nothing to merge.

| State | Desktop                              | Phone                              |
| ----- | ------------------------------------ | ---------------------------------- |
| Menu  | ![](img/guest/menu-one-desktop.jpg)  | ![](img/guest/menu-one-phone.jpg)  |
| Gone  | ![](img/guest/menu-gone-desktop.jpg) | ![](img/guest/menu-gone-phone.jpg) |

## `reservations/manage`

**Why it exists:** the guest checks, changes or cancels a booking from the email
link, and on the night says they are late or have arrived.

**Primary action:** depends on the moment. Tonight it is "We're here", styled
primary and obvious. Before that no action is primary, which is right for a page
people mostly read. The date, time and status lead well.

**Improve:**

- A cancelled booking ends at "Call" and "This reservation has been cancelled".
  Only a booking whose time has passed gets "Book again" (change 4).
- Two cards of add-ons follow the booking: "Invite your party" with a large
  envelope drawing, and "Connect your AI assistant" with a list of connections.
  The second is a niche need on a guest's page (change 10).
- Cards are padded twice on phones (change 7).

| State     | Desktop                                     | Phone                                     |
| --------- | ------------------------------------------- | ----------------------------------------- |
| Confirmed | ![](img/guest/manage-desktop.jpg)           | ![](img/guest/manage-phone.jpg)           |
| Tonight   | ![](img/guest/manage-tonight-desktop.jpg)   | ![](img/guest/manage-tonight-phone.jpg)   |
| Cancelled | ![](img/guest/manage-cancelled-desktop.jpg) | ![](img/guest/manage-cancelled-phone.jpg) |
| No link   | ![](img/guest/manage-notoken-desktop.jpg)   | ![](img/guest/manage-notoken-phone.jpg)   |

## `slot-alerts/manage`

**Why it exists:** a guest who asked to hear about openings sees the request, and
claims or declines an offer. The offer lasts 15 minutes.

**Primary action:** "Claim table", styled primary. Obvious once visible.

**Improve:**

- **No venue name anywhere.** A guest with requests at two restaurants cannot
  tell which table this is (change 1).
- The display-size heading breaks into four lines on a phone inside the padded
  card, and pushes "Decline offer" off the first screen (changes 2 and 7).
- Since fixed: the time on offer was not shown (#15178), and the heading still
  said "A table is available" after a refused claim (#15202).

| State    | Desktop                                 | Phone                                 |
| -------- | --------------------------------------- | ------------------------------------- |
| Offer    | ![](img/guest/slot-offer-desktop.jpg)   | ![](img/guest/slot-offer-phone.jpg)   |
| Waiting  | ![](img/guest/slot-waiting-desktop.jpg) | ![](img/guest/slot-waiting-phone.jpg) |
| Bad link | ![](img/guest/slot-nolink-desktop.jpg)  | ![](img/guest/slot-nolink-phone.jpg)  |

## `i/:token`

**Why it exists:** a friend of the booker says whether they are coming.

**Primary action:** type a name, tap "I'm in". The layout leads there, but "I'm
in" and "Can't make it" look the same: both use the default secondary button.

**Improve:**

- Make "I'm in" primary (change 6).
- The invitee is a new guest for the venue and gets no way forward: no menu, no
  "book your own table". The `ref` parameter is only stamped on the page as `data-ref` (change 8).

| State      | Desktop                               | Phone                               |
| ---------- | ------------------------------------- | ----------------------------------- |
| Invitation | ![](img/guest/invite-desktop.jpg)     | ![](img/guest/invite-phone.jpg)     |
| Not found  | ![](img/guest/invite-bad-desktop.jpg) | ![](img/guest/invite-bad-phone.jpg) |

## `p/:token`

**Why it exists:** a large party reviews a private-event proposal and pays the
deposit to accept (the Big Table).

**Primary action:** "Accept & pay deposit". Primary and obvious.

**Improve:** the guest is asked for money with no word on whether the deposit is
refundable, and no venue phone number to ask. The proposal strings hold neither
(change 5). The floor plan was empty in the mock and was not judged.

| State     | Desktop                                 | Phone                                 |
| --------- | --------------------------------------- | ------------------------------------- |
| Sent      | ![](img/guest/proposal-desktop.jpg)     | ![](img/guest/proposal-phone.jpg)     |
| Not found | ![](img/guest/proposal-bad-desktop.jpg) | ![](img/guest/proposal-bad-phone.jpg) |

## `feedback/:token`

**Why it exists:** the guest rates the visit; the venue hears problems privately
and happy guests are asked back.

**Primary action:** pick a star, send. The stars lead well. "Send feedback" looks
like any secondary button.

**Improve:** make it primary (change 6). The thank-you state with "Book again" and
the Regulars Club note is good.

| State    | Desktop                                  | Phone                                  |
| -------- | ---------------------------------------- | -------------------------------------- |
| Form     | ![](img/guest/feedback-desktop.jpg)      | ![](img/guest/feedback-phone.jpg)      |
| Sent     | ![](img/guest/feedback-done-desktop.jpg) | ![](img/guest/feedback-done-phone.jpg) |
| Bad link | ![](img/guest/feedback-bad-desktop.jpg)  | ![](img/guest/feedback-bad-phone.jpg)  |

## `/` signed out (landing)

**Why it exists:** shows a venue operator what the product does, as one night of
service. Staff sign in from here.

**Primary action:** muddled. The hero's primary button is "Sign In", which serves
people who already have a venue. The new-venue actions ("Open your venue", "Tell
Matt about your venue") sit at the very bottom of a page more than 8000px tall on
a phone.

**Improve:** put the new-venue action in the hero (change 13). The screenshots
show only the top of the page.

| Desktop                            | Phone                            |
| ---------------------------------- | -------------------------------- |
| ![](img/guest/landing-desktop.jpg) | ![](img/guest/landing-phone.jpg) |

## Signed-out deep link (sign-in gate)

**Why it exists:** staff opening a dashboard link sign in. Also shown after
sign-out.

**Primary action:** "Sign In". Obvious.

**Improve:** a guest who follows a wrong or shortened link to a dashboard path
(for example `/reservations`) meets a staff sign-in with no way out (change 11).

| State     | Desktop                          | Phone                          |
| --------- | -------------------------------- | ------------------------------ |
| Deep link | ![](img/guest/login-desktop.jpg) | ![](img/guest/login-phone.jpg) |

## Session ended

**Why it exists:** a lapsed staff session says so, and keeps the page address.
Not a route; the auth gate shows it in place.

**Primary action:** "Sign back in". Obvious. **Verdict: keep.**

| Desktop                            | Phone                            |
| ---------------------------------- | -------------------------------- |
| ![](img/guest/expired-desktop.jpg) | ![](img/guest/expired-phone.jpg) |

## `callback`

**Why it exists:** Auth0 returns here after sign-in.

**Primary action:** none on success; "Try again" on failure, and it is obvious.
Visiting it bare shows the signed-out sign-in card. The in-progress handshake
screen was not captured, because the mocked exchange fails at once.
**Verdict: keep.**

| State  | Desktop                                   | Phone                                   |
| ------ | ----------------------------------------- | --------------------------------------- |
| Failed | ![](img/guest/callback-error-desktop.jpg) | ![](img/guest/callback-error-phone.jpg) |
| Bare   | ![](img/guest/callback-bare-desktop.jpg)  | ![](img/guest/callback-bare-phone.jpg)  |

## `*` (not found)

**Why it exists:** an unknown address, often a mistyped guest link (#9990).

**Primary action:** "Go to the home page". Clear. Plain copy, no sign-in demand.
**Verdict: keep.**

| Desktop                             | Phone                             |
| ----------------------------------- | --------------------------------- |
| ![](img/guest/notfound-desktop.jpg) | ![](img/guest/notfound-phone.jpg) |

---

## Ranked changes

Guest-felt first. Duplicates were searched in this repository's issues on
2026-12-30. "Related" means a nearby open issue that does not cover the change.

The offer bugs found alongside this list (#15177, #15178, #15202, #15204,
#15212) are now closed.

1. **Name the venue on the opening-alert page.** Duplicate: none. Related:
   #15178, #15202.
   - Every state with a valid link (waiting, offer, claimed, declined, expired,
     cancelled) shows the venue's name above the status heading.
   - The document title includes the venue's name.
   - If the venue cannot be loaded, the page still works without the name.
2. **Fit an offer and both its answers on a phone screen.** Duplicate: none.
   - At 390x844, "Claim table" and "Decline offer" are fully visible without
     scrolling.
   - The status heading takes at most two lines in all four languages.
3. **Get to "Find Available Times" sooner on a phone.** Duplicate: none.
   - At 390x844, with the default party size, the button is fully visible on the
     first screen, or stays fixed in view.
   - Every control keeps a 44px touch target.
   - Desktop layout does not change.
4. **Offer "Book again" on a cancelled booking.** Duplicate: none.
   - A cancelled booking on `reservations/manage` links to the venue's booking
     page.
   - A venue-cancelled booking that already offers replacement times keeps those
     as the main action.
5. **State the deposit terms and a venue contact on a proposal.** Duplicate:
   none. The Owner or venue must say what the terms are.
   - Before "Accept & pay deposit", the page says whether and when the deposit is
     refunded.
   - The page gives the venue's phone or email when the venue has one.
6. **Make the main answer look like the main answer.** Duplicate: none.
   - "I'm in" on `i/:token` and "Send feedback" on `feedback/:token` use the
     primary button style.
   - "Can't make it" stays secondary.
7. **Remove the doubled card padding on guest pages at phone width.** Duplicate:
   none.
   - At 390px, card content on `reservations/manage`, `slot-alerts/manage`,
     `i/:token`, `p/:token` and `feedback/:token` is at least 300px wide (about
     215px on the manage page now, measured from the screenshot).
   - Desktop spacing does not change.
8. **Give an invitee a next step.** Duplicate: none.
   - `i/:token` links to the venue's booking page, and to its menu when one is
     published.
   - The RSVP stays above those links.
9. **Let the confirmation stand alone.** Duplicate: none.
   - After confirming, "Make a Reservation", its subtitle and the stepper are
     gone, and "Reservation Confirmed!" is the widget's first heading.
10. **Fold away the AI assistant on the manage page.** Duplicate: none (#14002,
    closed, only hides it when there is no guest profile). Owner decides.
    - By default it is one closed row; opening it shows today's controls.
    - A guest with an active connection can still find and revoke it.
11. **Point a lost guest home from the staff sign-in.** Duplicate: none.
    - The sign-in gate has one line telling a guest to use the link in their
      booking email.
    - "Sign In" stays the only button, with the same name (e2e depends on it).
12. **Make the phone number tappable when a deposit cannot be taken.** Duplicate:
    none.
    - The number in the "Online deposit unavailable" state is a `tel:` link.
13. **Put the new-venue action in the landing hero.** Duplicate: none. Owner
    decides.
    - The first screen at 390x844 offers opening a venue as well as "Sign In".
    - "Sign In" keeps its name and `login-prompt` test id.
