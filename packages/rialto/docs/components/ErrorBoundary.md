# ErrorBoundary

Catches a render error below it and shows a fallback, instead of a blank screen.

## When to use

Wrap a route or a major region once, near the top. It catches unhandled React render errors, not failed requests or event handler errors. A failed request: [Alert](Alert.md) or an error banner next to the data. A lost network: [Banner](Banner.md).

## Content

The default fallback uses locale strings (title, message, and either a "Try again" button when `onReset` is set or a "Refresh page" button otherwise). A custom `fallback` should say what broke in plain words and offer one next step, per [component text](../content/component-text.md). No stack traces or error codes in guest-facing text.

## States

No error: renders `children`. Error: renders `fallback`, or the default title, message and action button. Loading and empty do not apply. When `onReset` is provided, clicking "Try again" clears the error state and calls `onReset` without reloading; otherwise "Refresh page" reloads the page.

## Accessibility

- The default fallback is `role="alert"`, so it is announced when it replaces the page.
- The title is a Heading at `headingLevel` (default 1). Set it so the page keeps one h1 and no skipped level.
- The action control ("Try again" or "Refresh page") is a native `<button>`: Enter or Space.
- The default fallback container (`tabIndex={-1}`) receives programmatic focus on mount so keyboard users can `Tab` directly to the action button instead of restarting at the top of the document. Custom fallbacks manage their own focus.
- Reduced motion and touch target: none specific; the button follows its own styles.

## Consistency

Use `onError` to report to the error service; do not log in the fallback. One boundary per route, plus one around isolated widgets such as a chart, so one failure does not take the page.

## Do and don't

| Do                                                  | Don't                               |
| --------------------------------------------------- | ----------------------------------- |
| `<ErrorBoundary onError={report}>` around the route | Expect it to catch a rejected fetch |
| Set `headingLevel` to fit the page outline          | Leave two h1s on the page           |

## Gaps

None found.
