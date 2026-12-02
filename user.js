// ==UserScript==
// @name         X Tweet Copy
// @namespace    https://github.com/tizee-tampermonkey-scripts/tampermonkey-tweet-copy
// @version      1.4.1
// @description  Adds a "Copy" button to each tweet and article that copies the content, link URLs, attached image/video links, and the post URL, then shows a check mark animation. Quoted tweets are labeled separately instead of being merged with the main tweet.
// @author       tizee
// @icon         https://www.google.com/s2/favicons?sz=64&domain=x.com
// @downloadURL  https://raw.githubusercontent.com/tizee-tampermonkey-scripts/tampermonkey-tweet-copy/refs/heads/main/user.js
// @updateURL    https://raw.githubusercontent.com/tizee-tampermonkey-scripts/tampermonkey-tweet-copy/refs/heads/main/user.js
// @match        https://x.com/*
// @grant        GM_addStyle
// @sandbox      JavaScript
// @run-at       document-end
// @license      MIT
// ==/UserScript==

(function () {
    'use strict';

    // Define SVG constants for the copy icon and the check mark.
    const ORIGINAL_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><g><path d="M19.5 2C20.88 2 22 3.12 22 4.5v11c0 1.21-.86 2.22-2 2.45V4.5c0-.28-.22-.5-.5-.5H6.05c.23-1.14 1.24-2 2.45-2h11zm-4 4C16.88 6 18 7.12 18 8.5v11c0 1.38-1.12 2.5-2.5 2.5h-11C3.12 22 2 20.88 2 19.5v-11C2 7.12 3.12 6 4.5 6h11zM4 19.5c0 .28.22.5.5.5h11c.28 0 .5-.22.5-.5v-11c0-.28-.22-.5-.5-.5h-11c-.28 0-.5.22-.5.5v11z"></path></g></svg>`;
    const CHECKMARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
      <path d="M9.9997 15.1709L19.1921 5.97852L20.6063 7.39273L9.9997 17.9993L3.63574 11.6354L5.04996 10.2212L9.9997 15.1709Z"></path>
    </svg>`;

    // Inject CSS styles for the copy button and check mark animation using GM_addStyle.
    GM_addStyle(`
        .tm-copy-button {
            cursor: pointer;
            color: rgb(113, 118, 123);
            font-size: 14px;
            background: transparent;
            border: none;
            padding: 4px;
            margin-left: 8px;
        }
        .tm-copy-button svg {
            fill: currentcolor;
            width: 1.5em;
            height: 1.5em;
            transition: transform 0.3s ease;
        }
        .tm-copy-button:hover svg {
            color: rgb(29, 155, 240);
        }
        /* Animation for the check mark */
        .tm-copy-checkmark {
            animation: checkmark-pop 0.5s ease-in-out;
        }
        @keyframes checkmark-pop {
            0% { transform: scale(0.8); opacity: 0.5; }
            50% { transform: scale(1.2); opacity: 1; }
            100% { transform: scale(1); opacity: 1; }
        }
    `);

    /**
     * Finds the tweet container for the given element. X used to mark the
     * container with data-testid="tweet"; the current layout only uses a
     * plain article element.
     * @param {HTMLElement} element - The element to search from.
     * @returns {HTMLElement|null} The tweet container or null if not found.
     */
    function findTweetContainer(element) {
        return element.closest('article');
    }

    /**
     * Finds the tweet text blocks inside an article. The current layout no
     * longer sets data-testid="tweetText"; the text block is a dir="auto"
     * div. Author lines and the action bar do not use dir="auto".
     * @param {HTMLElement} container - A tweet article or a quote card.
     * @returns {HTMLElement[]} The text blocks.
     */
    function findTweetTextElements(container) {
        const legacy = Array.from(container.querySelectorAll('[data-testid="tweetText"]'));
        if (legacy.length) return legacy;

        // A quote card is a div[role="link"] wrapper around its article. Scope
        // those text blocks to the wrapper itself, not to the main article.
        const quoteScope = container.matches('div[role="link"]') ? container : null;
        const blocks = Array.from(container.querySelectorAll('div[dir="auto"]')).filter(el => {
            if (!el.textContent.trim()) return false;
            if (el.closest('[data-post-avatar], [role="group"], [data-engagement-action], [aria-hidden="true"]')) return false;
            if (quoteScope) return el.closest('div[role="link"]') === quoteScope;
            return el.closest('article') === container;
        });

        // Prefer the tweet text block over other dir="auto" content such as
        // link preview titles. Fall back to every block if the class names
        // change again.
        const tweetBlocks = blocks.filter(el => {
            const c = el.classList;
            return (c.contains('text-body') || c.contains('text-lead')) &&
                c.contains('font-normal') && c.contains('text-primary');
        });
        return tweetBlocks.length ? tweetBlocks : blocks;
    }

    /**
     * Resolves the status URL of a tweet. The current layout wraps the article
     * in a link element that carries the status path in data-href.
     * @param {HTMLElement} article - The tweet container.
     * @param {HTMLElement|null} exclude - Element whose status links are skipped.
     * @returns {string} The status URL or empty string.
     */
    function findTweetUrl(article, exclude) {
        const wrapper = article.closest('[data-href*="/status/"]');
        const wrapperUrl = wrapper ? toStatusUrl(wrapper.getAttribute('data-href')) : '';
        if (wrapperUrl) return wrapperUrl;

        for (const a of article.querySelectorAll('a[href*="/status/"]')) {
            if (exclude && exclude.contains(a)) continue;
            const url = toStatusUrl(a.getAttribute('href') || a.href);
            if (url) return url;
        }
        return '';
    }

    /**
     * Checks if the tweet container is actually a long article.
     * @param {HTMLElement} container - The tweet/article container.
     * @returns {boolean} True if it's a long article.
     */
    function isArticle(container) {
        if (!container) return false;

        // Current layout: the article header and body have data-article-part
        // markers and the body is rendered in a data-article-body-html block.
        // Scope the check to this article so a quoted article is not mistaken
        // for the main article.
        const newTitle = container.querySelector('[data-article-part="title"]');
        const newBody = container.querySelector('[data-article-body-html]');
        if (newTitle && newBody &&
            newTitle.closest('article') === container &&
            newBody.closest('article') === container) return true;

        // Legacy layout: title and content test ids.
        const title = container.querySelector('[data-testid="twitter-article-title"]');
        const content = container.querySelector('[data-testid="longformRichTextComponent"] > [data-contents="true"]');
        return !!title && !!content;
    }

    /**
     * Finds the quoted tweet card inside a tweet container.
     * X renders a quoted tweet as a clickable card (div[role="link"]) nested
     * inside the main article, containing its own author (User-Name) and text.
     * @param {HTMLElement} container - The tweet container.
     * @returns {HTMLElement|null} The quoted tweet card or null if none.
     */
    function findQuotedTweetCard(container) {
        // The current layout marks the quote card explicitly.
        const embedded = container.querySelector('[data-slot="embedded-tweet-frame"]');
        if (embedded) return embedded;

        // Legacy layout: a quote card is a nested div[role="link"] with tweet
        // author/text markers. Separate articles in the same timeline cell are
        // replies in a thread, not quotes.
        const candidates = container.querySelectorAll('div[role="link"]');
        for (const el of candidates) {
            if (el.querySelector('[data-testid="tweetText"], [data-testid="User-Name"], article')) {
                return el;
            }
        }
        return null;
    }

    /**
     * Extracts the @handle from a User-Name element's text.
     * @param {HTMLElement|null} userNameEl - The User-Name element.
     * @returns {string} The @handle (e.g. "@hosseeb") or empty string.
     */
    function extractHandle(userNameEl) {
        if (!userNameEl) return '';
        const match = (userNameEl.innerText || '').match(/@[A-Za-z0-9_]+/);
        return match ? match[0] : '';
    }

    /**
     * Extracts the @handle from a quoted tweet card. The current layout has no
     * User-Name test id; the avatar alt text and profile link keep the handle.
     * @param {HTMLElement} card - The quoted tweet card or article.
     * @returns {string} The @handle or empty string.
     */
    function extractHandleFromCard(card) {
        const legacy = extractHandle(card.querySelector('[data-testid="User-Name"]'));
        if (legacy) return legacy;

        const avatar = card.querySelector('.x-avatar img[alt^="@"], [data-post-avatar] img[alt^="@"]');
        if (avatar) {
            const match = (avatar.getAttribute('alt') || '').match(/@[A-Za-z0-9_]+/);
            if (match) return match[0];
        }

        const profileLink = card.querySelector('[data-post-avatar] a[href^="/"]');
        const handle = profileLink ? profileLink.getAttribute('href').split('/')[1] : '';
        if (handle && handle !== 'i' && /^[A-Za-z0-9_]+$/.test(handle)) return `@${handle}`;

        // Quote cards may show only a compact header with a status link.
        const statusLink = card.querySelector('a[href*="/status/"]');
        const statusHref = card.getAttribute('data-href') ||
            (statusLink ? statusLink.getAttribute('href') : '');
        const statusHandle = statusHref ? statusHref.split('/')[1] : '';
        if (statusHandle && statusHandle !== 'i' && /^[A-Za-z0-9_]+$/.test(statusHandle)) return `@${statusHandle}`;
        return '';
    }

    /**
     * Resolves the URL an anchor points to. External links on X use t.co
     * redirects as href, but the full destination URL is kept in the anchor's
     * text (partly in hidden spans, with a trailing ellipsis).
     * @param {HTMLAnchorElement} a - The anchor element.
     * @returns {string} The best available URL.
     */
    function resolveAnchorUrl(a) {
        if (a.hostname === 't.co') {
            const text = a.textContent.trim().replace(/…$/, '');
            if (/^https?:\/\//.test(text)) return text;
        }
        return a.href;
    }

    /**
     * Finds the link-preview card URL of the main tweet. X hides a trailing
     * URL from the tweet text when it is rendered as a card, so the link only
     * exists in the card.
     * @param {HTMLElement} container - The tweet container.
     * @param {HTMLElement|null} quoteCard - The quoted tweet card to exclude.
     * @returns {string} The card URL (usually t.co) or empty string.
     */
    function findCardUrl(container, quoteCard) {
        const anchors = container.querySelectorAll('[data-testid="card.wrapper"] a[href]');
        for (const a of anchors) {
            if (!quoteCard || !quoteCard.contains(a)) return a.href;
        }
        return '';
    }

    /**
     * Normalizes a downloadable HTTP(S) URL. Returns empty string for blob:,
     * data:, and other values that cannot be opened later.
     * @param {string} value - Absolute or relative URL.
     * @returns {string}
     */
    function normalizeMediaUrl(value) {
        if (typeof value !== 'string' || !value) return '';
        try {
            const url = new URL(value, location.href);
            return /^https?:$/.test(url.protocol) ? url.href : '';
        } catch {
            return '';
        }
    }

    /**
     * Returns the largest candidate from a srcset attribute.
     * @param {string} srcset - The srcset attribute value.
     * @returns {string}
     */
    function largestSrcsetUrl(srcset) {
        let best = '';
        let bestWidth = -1;
        for (const candidate of (srcset || '').split(',')) {
            const [url, descriptor] = candidate.trim().split(/\s+/);
            if (!url) continue;
            const width = parseInt(descriptor, 10) || 0;
            if (width >= bestWidth) {
                best = url;
                bestWidth = width;
            }
        }
        return best;
    }

    /**
     * Picks the best image URL, including lazy-loaded srcset and data-src
     * variants that the current layout may use instead of src.
     * @param {HTMLImageElement} img - Image element inside a tweet.
     * @returns {string}
     */
    function pickImageUrl(img) {
        const candidates = [
            largestSrcsetUrl(img.getAttribute('srcset')),
            img.src,
            img.currentSrc,
            img.getAttribute('data-src'),
        ];
        for (const candidate of candidates) {
            const url = normalizeMediaUrl(candidate);
            if (url) return url;
        }
        return '';
    }

    /**
     * Picks a direct video URL. X exposes HLS playback through blob: URLs in
     * the current layout, so those are skipped and the caller falls back to
     * the X media page.
     * @param {HTMLVideoElement} video - Video element inside a tweet.
     * @returns {string}
     */
    function pickVideoUrl(video) {
        const candidates = [
            video.currentSrc,
            video.src,
            ...Array.from(video.querySelectorAll('source[src]')).map(source => source.src),
            ...['data-src', 'data-url', 'data-mp4', 'data-hls'].map(attr => video.getAttribute(attr)),
        ];
        for (const candidate of candidates) {
            const url = normalizeMediaUrl(candidate);
            if (!url) continue;
            if (/(?:video\.twimg\.com|ext_tw_video|amplify_video|tweet_video)|\.(?:mp4|m3u8)(?:[?#]|$)/i.test(url)) {
                return url;
            }
        }
        return '';
    }

    /**
     * Collects attached image and video links. Media inside the excluded
     * element, avatars, and link preview cards are ignored. A video with only
     * a blob: URL falls back to its X media page.
     * @param {HTMLElement} container - Tweet, quote card, or article container.
     * @param {HTMLElement|null} exclude - Nested quote card to skip.
     * @param {string} fallbackUrl - Tweet URL used to build a video page link.
     * @returns {{kind: string, url: string}[]}
     */
    function findMediaLinks(container, exclude, fallbackUrl) {
        if (!container) return [];
        const media = [];
        const seen = new Set();
        const add = (kind, value) => {
            const url = normalizeMediaUrl(value);
            if (!url || seen.has(url)) return;
            seen.add(url);
            media.push({ kind, url });
        };
        const excluded = el => !!exclude && exclude.contains(el);
        const inAvatarOrCard = el =>
            !!el.closest('[data-post-avatar], .x-avatar, [data-testid="card.wrapper"]');

        const images = container.querySelectorAll(
            'a[href*="/photo/"] img, [data-testid="tweetPhoto"] img, ' +
            'img[src*="pbs.twimg.com/media/"], img[srcset*="pbs.twimg.com/media/"], ' +
            'img[data-src*="pbs.twimg.com/media/"]'
        );
        images.forEach(img => {
            if (excluded(img) || inAvatarOrCard(img)) return;
            const url = pickImageUrl(img);
            if (/pbs\.twimg\.com\/(?:media|ext_tw_video_thumb|amplify_video_thumb)\//.test(url)) {
                add('Image', url);
            }
        });

        let videoIndex = 0;
        container.querySelectorAll('video').forEach(video => {
            if (excluded(video)) return;
            videoIndex += 1;

            const directUrl = pickVideoUrl(video);
            if (directUrl) {
                add('Video', directUrl);
                return;
            }

            const link = video.closest('a[href*="/video/"]');
            const linkUrl = link ? toXUrl(link.getAttribute('href')) : '';
            if (linkUrl) {
                add('Video', linkUrl);
            } else if (fallbackUrl) {
                const base = fallbackUrl.split('?')[0].replace(/\/$/, '');
                add('Video', `${base}/video/${videoIndex}`);
            }
        });

        // Some layouts wrap a video in a link without a <video> element.
        if (!media.some(item => item.kind === 'Video')) {
            container.querySelectorAll('a[href*="/video/"]').forEach(link => {
                if (excluded(link)) return;
                add('Video', toXUrl(link.getAttribute('href')));
            });
        }

        return media;
    }

    /**
     * Returns a stable key for a media URL. The same photo can appear with
     * different size parameters in the article and the photo viewer.
     * @param {string} url - Media URL.
     * @returns {string}
     */
    function mediaKey(url) {
        const match = String(url || '').match(/\/media\/([A-Za-z0-9_-]+)/);
        return match ? match[1] : String(url || '');
    }

    /**
     * Appends media entries that are not already present by media key.
     * @param {{kind: string, url: string}[]} target - Existing media list.
     * @param {{kind: string, url: string}[]} extra - Media to merge.
     */
    function mergeMedia(target, extra) {
        const seen = new Set(target.map(item => mediaKey(item.url)));
        for (const item of extra) {
            const key = mediaKey(item.url);
            if (seen.has(key)) continue;
            seen.add(key);
            target.push(item);
        }
    }

    /**
     * Collects the opened photo on a /status/<id>/photo/<n> page. X renders
     * that image in a carousel or dialog outside the tweet article, so the
     * normal article scan cannot see it. The viewer must belong to the tweet
     * being copied; otherwise a quoted tweet on the same page would inherit
     * the viewer image.
     * @param {string} tweetUrl - URL of the tweet being copied.
     * @returns {{kind: string, url: string}[]}
     */
    function findPhotoViewerMedia(tweetUrl) {
        const match = location.pathname.match(/\/status\/(\d+)\/photo\/(\d+)/);
        if (!match) return [];
        const statusId = match[1];
        if (!tweetUrl.includes(`/status/${statusId}`)) return [];
        const photoIndex = parseInt(match[2], 10) - 1;

        const media = [];
        const seen = new Set();
        const add = value => {
            const url = normalizeMediaUrl(value);
            if (!url || !/pbs\.twimg\.com\/media\//.test(url)) return;
            const key = mediaKey(url);
            if (seen.has(key)) return;
            seen.add(key);
            media.push({ kind: 'Image', url });
        };

        // The photo viewer exposes every slide in a carousel. Prefer a list
        // outside an article so a quoted tweet's carousel does not win.
        const listSelector =
            '[role="dialog"] [aria-roledescription="carousel"] [role="list"], ' +
            '[aria-modal="true"] [aria-roledescription="carousel"] [role="list"], ' +
            '[data-testid="swipe-to-dismiss"] [aria-roledescription="carousel"] [role="list"], ' +
            '[role="dialog"] [role="list"][style*="transform"], ' +
            '[aria-modal="true"] [role="list"][style*="transform"], ' +
            '[data-testid="swipe-to-dismiss"] [role="list"][style*="transform"], ' +
            '[aria-roledescription="carousel"] [role="list"], ' +
            '[role="list"][style*="transform"]';
        const lists = Array.from(document.querySelectorAll(listSelector));
        const list = lists.find(el => !el.closest('article')) || lists[0];
        if (list) {
            list.querySelectorAll(':scope > [role="listitem"]').forEach(item => {
                const img = item.querySelector('img[src*="pbs.twimg.com/media/"]');
                if (img) {
                    add(pickImageUrl(img));
                    return;
                }
                const bg = item.querySelector('[style*="background-image"]');
                if (bg) {
                    const bgMatch = (bg.getAttribute('style') || '').match(
                        /url\(["']?(https:\/\/pbs\.twimg\.com\/media\/[^"')]+)/
                    );
                    if (bgMatch) add(bgMatch[1]);
                }
            });
        }

        // Single-photo layouts may have no carousel list.
        if (!media.length) {
            const currentImages = Array.from(document.querySelectorAll(
                '[role="listitem"]:not([aria-hidden="true"]) img[src*="pbs.twimg.com/media/"], ' +
                '[role="listitem"][tabindex="-1"] img[src*="pbs.twimg.com/media/"], ' +
                '[role="dialog"] img[src*="pbs.twimg.com/media/"], ' +
                '[aria-modal="true"] img[src*="pbs.twimg.com/media/"], ' +
                '[data-testid="sheetDialog"] img[src*="pbs.twimg.com/media/"]'
            ));
            const current = currentImages.find(img => !img.closest('article')) || currentImages[0];
            if (current) add(pickImageUrl(current));
        }

        // Last DOM fallback: the largest visible media image outside an
        // article. Sidebar tweets and replies keep their own article.
        if (!media.length) {
            let best = null;
            let bestArea = 0;
            document.querySelectorAll('img[src*="pbs.twimg.com/media/"]').forEach(img => {
                if (img.closest('article')) return;
                const rect = img.getBoundingClientRect();
                if (rect.width < 120 || rect.height < 120) return;
                const area = rect.width * rect.height;
                if (area > bestArea) {
                    best = img;
                    bestArea = area;
                }
            });
            if (best) add(pickImageUrl(best));
        }

        // Metadata is a single-photo fallback; it points at the first photo
        // even when the URL opens /photo/2 or later.
        if (!media.length && photoIndex === 0) {
            const meta = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
            if (meta) add(meta.getAttribute('content'));
        }

        return media;
    }

    /**
     * Formats media links for the rich-text clipboard payload.
     * @param {{kind: string, url: string}[]} media - Media links.
     * @returns {string}
     */
    function formatMediaHtml(media) {
        if (!media.length) return '';
        const items = media.map(item =>
            `<a href="${item.url}">${item.kind}: ${item.url}</a>`);
        return `<strong>Media:</strong><br>${items.join('<br>')}`;
    }

    /**
     * Formats media links for the plain-text clipboard payload.
     * @param {{kind: string, url: string}[]} media - Media links.
     * @returns {string}
     */
    function formatMediaText(media) {
        if (!media.length) return '';
        return `Media:\n${media.map(item => `- ${item.kind}: ${item.url}`).join('\n')}`;
    }

    /**
     * Clones tweetText elements and rewrites anchors to their full URLs,
     * returning both HTML and plain-text representations.
     * @param {HTMLElement[]} elements - tweetText elements to process.
     * @returns {{html: string, text: string}[]}
     */
    function processTextElements(elements) {
        return elements.map(el => {
            const clone = el.cloneNode(true);
            // New layout adds a "Show more" button inside the text block.
            clone.querySelectorAll('button, [role="button"]').forEach(el => el.remove());
            clone.querySelectorAll('a').forEach(a => {
                if (a.href) a.textContent = resolveAnchorUrl(a);
            });
            return { html: clone.innerHTML, text: clone.innerText };
        });
    }

    /**
     * Extracts the content of a quote card. A quoted tweet exposes tweetText
     * elements. A quoted long-form article exposes only a title and a
     * truncated preview as plain dir="auto" blocks without a data-testid.
     * @param {HTMLElement} quoteCard - The quote card.
     * @param {HTMLElement[]} quotedTextElements - tweetText elements in the card.
     * @returns {{kind: string, html: string, text: string}|null}
     */
    function extractQuotedContent(quoteCard, quotedTextElements) {
        if (quotedTextElements.length) {
            const parts = processTextElements(quotedTextElements);
            return {
                kind: 'tweet',
                html: parts.map(p => p.html).join('<br><br>'),
                text: parts.map(p => p.text).join('\n\n'),
            };
        }

        if (!quoteCard.querySelector('[data-testid="article-cover-image"], [aria-label="Article"]')) {
            return null;
        }
        const blocks = Array.from(quoteCard.querySelectorAll('div[dir="auto"]'))
            .filter(el => !el.closest('[data-testid="User-Name"]') && el.textContent.trim());
        if (!blocks.length) return null;

        const [title, ...rest] = processTextElements(blocks);
        return {
            kind: 'article',
            html: [`<strong>${title.html}</strong>`, ...rest.map(p => p.html)].join('<br><br>'),
            text: [title.text, ...rest.map(p => p.text)].join('\n\n'),
        };
    }

    /**
     * Normalizes an X/Twitter URL or path to https://x.com. Returns empty
     * string for anything that is not an X/Twitter link.
     * @param {string} value - Absolute URL or root-relative path.
     * @returns {string}
     */
    function toXUrl(value) {
        if (typeof value !== 'string' || !value) return '';
        let url;
        try {
            url = new URL(value, 'https://x.com');
        } catch {
            return '';
        }
        if (!/(^|\.)(x|twitter)\.com$/.test(url.hostname)) return '';
        return `https://x.com${url.pathname}${url.search}`;
    }

    /**
     * Normalizes a status URL and strips the /photo/N or /video/N suffix that
     * media overlay anchors add.
     * @param {string} value - Absolute URL or root-relative path.
     * @returns {string}
     */
    function toStatusUrl(value) {
        return toXUrl(value).replace(/\/(?:photo|video)\/\d+(?=$|[?#])/, '');
    }

    /**
     * Builds a status URL from a tweet object found in React props.
     * @param {object} tweet - Tweet entity (legacy shape: id_str, user.screen_name).
     * @returns {string}
     */
    function tweetObjectUrl(tweet) {
        const handle = tweet.user?.screen_name || tweet.core?.user_results?.result?.legacy?.screen_name || 'i';
        return `https://x.com/${handle}/status/${tweet.id_str}`;
    }

    /**
     * Resolves the quoted status URL. The quote card is a div[role="link"]
     * that navigates via JS, so the URL is not in the DOM. Read X's React
     * props instead: walk up the fiber tree from the card. The card's own
     * `link` prop is the navigation target used on click. The first `tweet`
     * prop is the quoted tweet (or, if the walk reaches the main tweet first,
     * the main tweet with quote metadata).
     * @param {HTMLElement} quoteCard - The quote card.
     * @param {string} mainUrl - The main tweet URL, used to tell the two apart.
     * @returns {string} The quoted URL or empty string.
     */
    function findQuotedUrl(quoteCard, mainUrl) {
        const link = quoteCard.querySelector('a[href*="/status/"]');
        if (link) {
            const linkUrl = toXUrl(link.getAttribute('href') || link.href);
            if (linkUrl && linkUrl !== mainUrl) return linkUrl;
        }

        // A quote card may carry its own data-href.
        const ownHref = quoteCard.getAttribute('data-href');
        const ownUrl = toXUrl(ownHref);
        if (ownUrl && ownUrl !== mainUrl) return ownUrl;

        // The current layout marks the quoted article's wrapper with data-href.
        // Only read it from an article: an old-style quote card may be nested
        // under the main tweet's wrapper, which points at the main tweet.
        if (quoteCard.tagName === 'ARTICLE') {
            const wrapper = quoteCard.closest('[data-href*="/status/"]');
            const wrapperUrl = wrapper ? toXUrl(wrapper.getAttribute('data-href')) : '';
            if (wrapperUrl && wrapperUrl !== mainUrl) return wrapperUrl;
        }

        // Firefox runs userscripts in a sandbox where DOM nodes are Xray
        // wrappers that hide page-set expandos such as React's fiber key.
        // wrappedJSObject waives Xray; it is undefined in page context (Chrome).
        const pageNode = quoteCard.wrappedJSObject || quoteCard;
        const fiberKey = Object.keys(pageNode).find(k =>
            k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
        if (!fiberKey) {
            console.warn('[Tweet Copy] React fiber not reachable from the userscript context.');
            return '';
        }

        const mainId = (mainUrl.match(/\/status\/(\d+)/) || [])[1];
        for (let fiber = pageNode[fiberKey], depth = 0; fiber && depth < 50; fiber = fiber.return, depth++) {
            const props = fiber.memoizedProps;
            const link = props?.link;
            const linkUrl = toXUrl(typeof link === 'string' ? link : link?.pathname);
            if (linkUrl) return linkUrl;

            const tweet = props?.tweet;
            if (!tweet?.id_str) continue;

            if (tweet.id_str !== mainId) return tweetObjectUrl(tweet);

            // Reached the main tweet: read its quote metadata.
            const q = tweet.quoted_status;
            if (q && typeof q === 'object' && q.id_str) return tweetObjectUrl(q);
            const permalink = toXUrl(tweet.quoted_status_permalink?.expanded);
            if (permalink) return permalink;
            const qid = tweet.quoted_status_id_str || (typeof q === 'string' ? q : '');
            if (qid) return `https://x.com/i/status/${qid}`;
            break;
        }
        console.warn('[Tweet Copy] Quoted URL not found in React props.');
        return '';
    }

    /**
     * Creates and appends a copy button to the button group element.
     * The button, when clicked, copies the tweet content with styling and tweet URL.
     * @param {HTMLElement} groupEl - The container for tweet action buttons.
     */
    function addCopyButtonToGroup(groupEl) {
        if (!groupEl) return;

        // Retrieve the tweet container for this group.
        const tweetContainer = findTweetContainer(groupEl);
        if (!tweetContainer) return;

        // Check if it's a long article
        const isLongArticle = isArticle(tweetContainer);

        // Avoid adding duplicate copy buttons.
        if (groupEl.querySelector('.tm-copy-button')) return;

        // Create the copy button.
        const copyBtn = document.createElement('button');
        copyBtn.className = 'tm-copy-button';
        copyBtn.innerHTML = ORIGINAL_SVG;

        copyBtn.addEventListener('click', (e) => {
            // Prevent event propagation.
            e.stopPropagation();

            // Debug: log container info
            console.debug('[Tweet Copy] isLongArticle:', isLongArticle);
            console.debug('[Tweet Copy] tweetContainer:', tweetContainer);

            // Handle article content
            if (isLongArticle) {
                // Extract title
                const titleEl = tweetContainer.querySelector('[data-article-part="title"], [data-testid="twitter-article-title"]');
                const title = titleEl ? titleEl.innerText : '';
                console.debug('[Tweet Copy] titleEl:', titleEl, 'title:', title);

                // Extract content - traverse child elements to preserve formatting
                const contentEl = tweetContainer.querySelector('[data-article-body-html]') ||
                    tweetContainer.querySelector('[data-testid="longformRichTextComponent"] > [data-contents="true"]');
                console.debug('[Tweet Copy] contentEl:', contentEl);

                if (contentEl) {
                    const contentClone = contentEl.cloneNode(true);
                    // Remove page styling that is not article content.
                    contentClone.querySelectorAll('style, script').forEach(el => el.remove());
                    // Replace each anchor's visible text with its full URL.
                    contentClone.querySelectorAll('a').forEach(a => {
                        if (a.href) {
                            a.textContent = resolveAnchorUrl(a);
                        }
                    });

                    // Get HTML content as-is
                    const contentHTML = contentClone.innerHTML;

                    // Extract text from each child element to preserve structure
                    const paragraphs = [];
                    contentClone.childNodes.forEach(node => {
                        if (node.nodeType === Node.ELEMENT_NODE) {
                            const text = node.innerText.trim();
                            if (text) {
                                paragraphs.push(text);
                            }
                        } else if (node.nodeType === Node.TEXT_NODE) {
                            const text = node.textContent.trim();
                            if (text) {
                                paragraphs.push(text);
                            }
                        }
                    });
                    const contentText = paragraphs.join('\n\n');

                    console.debug('[Tweet Copy] paragraphs:', paragraphs);
                    console.debug('[Tweet Copy] contentText:', contentText);

                    // Get article URL
                    const articleUrl = findTweetUrl(tweetContainer);

                    // Include the cover and inline media as links, since the
                    // plain-text payload cannot carry <img> elements.
                    const articleMedia = findMediaLinks(tweetContainer);
                    const mediaHTML = formatMediaHtml(articleMedia);
                    const mediaText = formatMediaText(articleMedia);

                    const copyHTML = `<strong>${title}</strong><br><br><pre><code>${contentHTML}</code></pre>` +
                        (mediaHTML ? `<br><br>${mediaHTML}` : '') +
                        `<br><br><strong>Article URL:</strong> <a href="${articleUrl}">${articleUrl}</a>`;
                    const copyText = `${title}\n\n\`\`\`\n${contentText}\n\`\`\`` +
                        (mediaText ? `\n\n${mediaText}` : '') +
                        `\n\nArticle URL: ${articleUrl}`;

                    // Create Blob items for HTML and plain text.
                    const blobHTML = new Blob([copyHTML], { type: 'text/html' });
                    const blobText = new Blob([copyText], { type: 'text/plain' });

                    // Create a ClipboardItem with both formats.
                    const clipboardItem = new ClipboardItem({
                        'text/html': blobHTML,
                        'text/plain': blobText,
                    });

                    navigator.clipboard.write([clipboardItem])
                        .then(() => {
                            copyBtn.innerHTML = CHECKMARK_SVG;
                            copyBtn.classList.add('tm-copy-checkmark');
                            setTimeout(() => {
                                copyBtn.innerHTML = ORIGINAL_SVG;
                                copyBtn.classList.remove('tm-copy-checkmark');
                            }, 1500);
                            console.debug('Article text copied successfully.');
                        })
                        .catch(err => console.error('Failed to copy article text:', err));
                    return;
                }
            }

            // Handle regular tweet content
            // Detect a quoted tweet card so its content can be kept separate
            // from the main tweet instead of being merged together.
            const quoteCard = findQuotedTweetCard(tweetContainer);

            // Split text elements into the main tweet and the quoted tweet.
            const allTextElements = findTweetTextElements(tweetContainer);
            const mainTextElements = allTextElements.filter(el => !quoteCard || !quoteCard.contains(el));
            const quotedTextElements = quoteCard ? findTweetTextElements(quoteCard) : [];

            console.debug('[Tweet Copy] main:', mainTextElements.length, 'quoted:', quotedTextElements.length);

            // Process the main tweet content.
            const mainContent = processTextElements(mainTextElements);
            let mainHTML = mainContent.map(obj => obj.html).join('<br><br>');
            let mainText = mainContent.map(obj => obj.text).join('\n\n');

            // Restore the card link that X strips from the tweet text, unless
            // the same link is already present in the text.
            const cardUrl = findCardUrl(tweetContainer, quoteCard);
            const cardInText = mainTextElements.some(el =>
                Array.from(el.querySelectorAll('a')).some(a => a.href === cardUrl));
            if (cardUrl && !cardInText) {
                mainHTML += `<br><br><a href="${cardUrl}">${cardUrl}</a>`;
                mainText += `\n\n${cardUrl}`;
            }

            // Retrieve the main tweet URL. Skip links inside a quoted card
            // that is nested in the main article.
            const tweetUrl = findTweetUrl(tweetContainer, quoteCard);

            // Media attached to the main tweet. Exclude the quote card so its
            // media stays inside the quoted block. On a /photo/N page the
            // opened image lives in a viewer outside the article.
            const mainMedia = findMediaLinks(tweetContainer, quoteCard, tweetUrl);
            mergeMedia(mainMedia, findPhotoViewerMedia(tweetUrl));

            // Build the base payload for the main tweet.
            let copyHTML = `<pre><code>${mainHTML}</code></pre>`;
            let copyText = `\`\`\`\n${mainText}\n\`\`\``;
            if (mainMedia.length) {
                copyHTML += `<br><br>${formatMediaHtml(mainMedia)}`;
                copyText += `\n\n${formatMediaText(mainMedia)}`;
            }

            // Append the quoted tweet or article as a clearly labeled, separate block.
            const quoted = quoteCard ? extractQuotedContent(quoteCard, quotedTextElements) : null;
            const quotedUrl = quoteCard ? findQuotedUrl(quoteCard, tweetUrl) : '';
            const quotedMedia = quoteCard ? findMediaLinks(quoteCard, null, quotedUrl) : [];
            if (quoted || quotedMedia.length) {
                let quotedHTML = quoted ? quoted.html : '';
                let quotedText = quoted ? quoted.text : '';

                const quotedHandle = extractHandleFromCard(quoteCard);
                const quotedLabel = quoted
                    ? (quotedHandle ? `Quoted ${quoted.kind} from ${quotedHandle}` : `Quoted ${quoted.kind}`)
                    : (quotedHandle ? `Quoted tweet from ${quotedHandle}` : 'Quoted tweet');

                if (quotedMedia.length) {
                    quotedHTML += `${quotedHTML ? '<br><br>' : ''}${formatMediaHtml(quotedMedia)}`;
                    quotedText += `${quotedText ? '\n\n' : ''}${formatMediaText(quotedMedia)}`;
                }
                if (quotedUrl) {
                    quotedHTML += `${quotedHTML ? '<br><br>' : ''}<strong>Quoted URL:</strong> <a href="${quotedUrl}">${quotedUrl}</a>`;
                    quotedText += `${quotedText ? '\n\n' : ''}Quoted URL: ${quotedUrl}`;
                }

                copyHTML += `<br><br><strong>${quotedLabel}:</strong><blockquote>${quotedHTML}</blockquote>`;
                copyText += `\n\n${quotedLabel}:\n${quotedText.split('\n').map(line => `> ${line}`).join('\n')}`;
            }

            // Append the main tweet URL.
            copyHTML += `<br><br><strong>Tweet URL:</strong> <a href="${tweetUrl}">${tweetUrl}</a>`;
            copyText += `\n\nTweet URL: ${tweetUrl}`;

            // Create Blob items for HTML and plain text.
            const blobHTML = new Blob([copyHTML], { type: 'text/html' });
            const blobText = new Blob([copyText], { type: 'text/plain' });

            // Create a ClipboardItem with both formats.
            const clipboardItem = new ClipboardItem({
                'text/html': blobHTML,
                'text/plain': blobText,
            });

            // Write both formats to the clipboard.
            navigator.clipboard.write([clipboardItem])
                .then(() => {
                    // Show check mark animation on successful copy.
                    copyBtn.innerHTML = CHECKMARK_SVG;
                    copyBtn.classList.add('tm-copy-checkmark');
                    setTimeout(() => {
                        copyBtn.innerHTML = ORIGINAL_SVG;
                        copyBtn.classList.remove('tm-copy-checkmark');
                    }, 1500);
                    console.debug('Tweet text copied successfully.');
                })
                .catch(err => console.error('Failed to copy tweet text:', err));
        });

        // Append the button to the right hand cluster of the action group when
        // the current layout provides one, so the layout stays balanced.
        const rightCluster = Array.from(groupEl.children).reverse().find(
            el => el.classList.contains('shrink-0') && el.classList.contains('items-center'));
        (rightCluster || groupEl).appendChild(copyBtn);
    }

    /**
     * Process all existing button group containers on the page.
     */
    function processExistingGroups() {
        const groups = document.querySelectorAll('div[role="group"]');
        groups.forEach(groupEl => addCopyButtonToGroup(groupEl));
    }

    /**
     * MutationObserver callback to handle dynamically added nodes.
     * @param {MutationRecord[]} mutations - The list of mutations observed.
     */
    function handleMutations(mutations) {
        mutations.forEach(mutation => {
            mutation.addedNodes.forEach(node => {
                if (node.nodeType !== Node.ELEMENT_NODE) return;

                // Gather all elements that match the group selector (tweets and articles).
                let groupEls = node.querySelectorAll('div[role="group"]');
                // If the node itself is a group element, include it as well.
                if (node.matches && node.matches('div[role="group"]')) {
                    groupEls = [node, ...groupEls];
                }
                groupEls.forEach(el => addCopyButtonToGroup(el));
            });
        });
    }

    // Initialize MutationObserver to monitor dynamic content changes.
    const observer = new MutationObserver(handleMutations);
    observer.observe(document.body, { childList: true, subtree: true });

    // Process groups present on page load.
    processExistingGroups();
})();
