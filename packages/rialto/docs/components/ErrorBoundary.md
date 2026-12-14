# ErrorBoundary

Catches a render error below it and shows a fallback, instead of a blank screen.

## When to use

Wrap a route or a major region once, near the top. It catches unhandled React render errors, not failed requests or event handler errors. A failed request: [Alert](Alert.md) or an error banner next to the data. A lost network: [Banner](Banner.md).

## Content

The default fallback uses locale strings (title, message, refresh button). A custom `fallback` should say what broke in plain words and offer one next step, per [component text](../content/component-text.md). No stack traces or error codes in guest-facing text.

## States

No error: renders `children`. Error: renders `fallback`, or the default title, message and a refresh button. Loading and empty do not apply. There is no retry-in-place; the default button reloads the page.

## Accessibility

- The default fallback is `role="alert"`, so it is announced when it replaces the page.
- The title is a Heading at `headingLevel` (default 1). Set it so the page keeps one h1 and no skipped level.
- The refresh control is a native `<button>`: Enter or Space.
- Focus is not moved to the fallback. When the boundary replaces focused content, focus is lost to the document; a custom fallback may move it.
- Reduced motion and touch target: none specific; the button follows its own styles.

## Consistency

Use `onError` to report to the error service; do not log in the fallback. One boundary per route, plus one around isolated widgets such as a chart, so one failure does not take the page.

## Do and don't

| Do                                                  | Don't                               |
| --------------------------------------------------- | ----------------------------------- |
| `<ErrorBoundary onError={report}>` around the route | Expect it to catch a rejected fetch |
| Set `headingLevel` to fit the page outline          | Leave two h1s on the page           |

## Gaps

- No focus management on the fallback; keyboard users can land back at the top of the document.
- The default button reloads the whole page; there is no reset of the boundary state.
