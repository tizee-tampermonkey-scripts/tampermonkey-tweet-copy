# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Project shape

`user.js` is a single-file Tampermonkey userscript for x.com. It is also the release artifact: the `@downloadURL` and `@updateURL` metadata point at the raw `user.js` on `main`. There is no build, bundler, package manager, lint config, or automated test suite. Edit `user.js` directly and do not create a generated copy.

Because the raw `main` file is the install source, pushing to `main` publishes the script. Bump `@version` when releasing so installed copies see an update.

`README.md` is user-facing documentation. `fixtures/` is gitignored and contains local DOM snapshots only.

## Commands

No build, lint, or test commands exist.

- Syntax check: `node --check user.js`
- Running one test: not applicable; there is no test runner.

Manual smoke test, the only behavioral verification:

1. Load the edited script in Tampermonkey or Violentmonkey, then reload a logged-in x.com tab.
2. Test a normal tweet, a tweet with image(s), a tweet with a video, a tweet with a link-preview card, a quoted tweet with media, a long-form article, and a `/photo/N` detail page where the opened image is rendered in the viewer outside the tweet article.
3. Click the copy button and paste into both a rich-text editor and a plain-text editor. Verify the main text, media links, URLs, quote separation, and the 1.5 s checkmark. Image links should use `pbs.twimg.com`; video links should resolve to `video.twimg.com` or an X `/video/N` page.
4. Check the DevTools console for `[Tweet Copy]` diagnostics, warnings, and `Failed to copy` errors.

The copy path uses `ClipboardItem` plus `navigator.clipboard.write`, which need a secure context and a user gesture. Fixtures cannot exercise it.

## Runtime flow

All logic is inside one IIFE at the end of `user.js`.

1. `GM_addStyle` injects CSS for `.tm-copy-button` and the checkmark animation.
2. Startup calls `processExistingGroups()`, then a `MutationObserver` watches `document.body` for added `div[role="group"]` action bars and calls `addCopyButtonToGroup`.
3. Each action bar gets at most one `.tm-copy-button`. It is appended to the trailing `shrink-0 items-center` cluster when that cluster exists, otherwise to the group itself.
4. A click builds `text/html` and `text/plain` payloads, appends a `Media:` section when images or videos are attached, writes one `ClipboardItem` with both MIME types, and swaps the icon to a checkmark for 1.5 seconds.

Long-form articles take a separate branch inside the click handler and include cover and inline media links. Regular tweets and quoted tweets share the other branch.

## DOM compatibility

X markup changes often and the script deliberately supports both the current layout and the legacy `data-testid` layout. Keep both paths unless the task explicitly drops old X versions.

- Container: `article`, via `findTweetContainer`.
- Tweet text: legacy `[data-testid="tweetText"]` when present; otherwise `div[dir="auto"]` blocks filtered by the `text-body`/`text-lead`, `font-normal`, and `text-primary` class tokens. Blocks are scoped to the correct article or quote card. If no class-token match remains, the code falls back to every non-excluded block.
- Long article: current `[data-article-part="title"]` plus `[data-article-body-html]`; legacy `twitter-article-title` plus `longformRichTextComponent`.
- Quoted tweet: current `[data-slot="embedded-tweet-frame"]`; legacy nested `div[role="link"]` that contains tweet markers. Separate articles in a timeline cell are replies, not quotes.
- Tweet URL: wrapper `[data-href*="/status/"]` first, then a status anchor. `toStatusUrl` strips a trailing `/photo/N` or `/video/N`. Links inside a quoted card must be excluded from the main tweet URL.
- Quoted URL: status anchor or `data-href` first, then a walk up React fiber props looking for `link` and `tweet` objects.
- External links: X stores t.co redirects in `href`; `resolveAnchorUrl` recovers the full destination from the anchor text when possible.
- Link previews: X removes the trailing URL from tweet text when it renders a card. `findCardUrl` re-adds the card URL unless the same link is already in the text.
- Media: images come from photo anchors, `tweetPhoto`, and `pbs.twimg.com/media/` URLs; videos come from `<video>` or `<source>` URLs. A blob-only video falls back to the X `/video/N` page. Avatars, link-card images, and quote-card media are excluded from the main block.
- Photo detail pages: on `/status/<id>/photo/<n>`, the opened image lives in a viewer carousel outside the tweet article. `findPhotoViewerMedia` reads the carousel, current slide, dialog, or visible image fallback and merges it by media ID. It runs only when the copied tweet ID matches the photo URL, so quoted tweets and replies do not inherit the viewer image.

Quoted content must stay separate from the main tweet. `findTweetTextElements` and `findTweetUrl` implement that separation. Do not collapse quote text into the main block. `findMediaLinks` keeps quoted media out of the main media list and still emits a quoted media block when the quoted tweet has no text.

## Firefox sandbox

Tampermonkey runs the script in a sandbox where Firefox wraps DOM nodes in Xray wrappers that hide React fiber expandos. `findQuotedUrl` therefore reads `quoteCard.wrappedJSObject` before walking the fiber. The property is undefined in Chrome, where the node is used directly. Keep `@sandbox JavaScript` and test both browsers when touching this path.

The fiber walk is best-effort: it is capped at 50 ancestors and logs `[Tweet Copy]` warnings when the URL cannot be found.

## Fixtures

`fixtures/new-tl.html`, `fixtures/new-article.html`, and `fixtures/new-quoted-tweet.html` are captured live DOM snapshots. Nothing loads them and they are not tests. Use them to inspect selector assumptions, especially `data-article-part`, `data-article-body-html`, `data-slot="embedded-tweet-frame"`, `data-href`, and `role="group"`.

The snapshots contain the current layout but no legacy `data-testid` markup, so legacy branches have no fixture coverage. The directory is gitignored; recapture fragments when X markup changes, and do not make the script depend on fixture files.
