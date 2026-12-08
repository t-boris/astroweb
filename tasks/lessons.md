# Lessons

## Cloud Functions return 429 "Rate exceeded" / "no available instance" right after enabling billing

**Symptom:** After enabling Blaze billing on `astroweb-dev` and deploying, every callable
(`listProfiles`, `createProfile`, ...) returned HTTP 429 "Rate exceeded" from Google Frontend.
In the browser this surfaced as a misleading **CORS error**
("No 'Access-Control-Allow-Origin' header is present") because the 429 is rejected at the edge
before the function runs, so no CORS header is attached. Cloud Run logs showed
`The request was aborted because there was no available instance`.

**Root cause:** Cloud Run revisions built during the billing-disabled → propagating window got
wedged on infra that still treated billing as off. Quota was healthy (cpu_allocation = 200000
in us-central1) and billing was linked — so it was NOT a quota/budget cap, and a plain
`firebase deploy --only functions` did nothing ("No changes detected" — it dedupes on source hash).

**Fix:** Force a brand-new Cloud Run revision out-of-band (a label change is enough):
```
gcloud run services update <service> --region us-central1 --update-labels forceredeploy=t$(date +%s) --quiet
```
Service names are the lowercased function names (createProfile -> createprofile). Recovery is
immediate (HTTP 200 within ~15s). Do this for all services the frontend calls.

**Diagnostic tells:**
- 429 from `server: Google Frontend` = edge throttle, request never reaches the function.
- Cloud Run "no available instance" warnings *stop* appearing while probes still 429 = requests
  blocked at the edge, not the backend.
- Verify recovery with an OPTIONS preflight (expect 204 + `access-control-allow-origin`) and a
  real createProfile -> getProfile -> deleteProfile round-trip.

## Firestore rejects `undefined` field values

`.add()` / `.set()` / `.update()` throw "Cannot use undefined as a Firestore value" if any field
(including nested array/object fields) is `undefined`. Helpers that return `string | undefined`
(e.g. `optionalString`) must have their result OMITTED from the doc when undefined — do not write
the key. Seen when storing premium PDF report sections (`category`/`detail`) in `pdfJobs`.

## Long callables (>70 s) need the async job pattern, not a bigger timeout

Premium PDF generation (4 parallel Claude narratives ~140 s) exceeded the Firebase callable
client default of 70 s, so the browser aborted with "Failed to generate PDF" while the server
kept working. Fix = async job: client `enqueuePremiumPdf` → `pdfJobs/{jobId}` doc →
`processPdfJob` Firestore trigger (timeoutSeconds 540, memory 1GiB, secret ANTHROPIC_API_KEY)
renders + uploads to GCS bucket `astroweb-dev-premium-pdfs` → client polls `getPremiumPdfJob`
which returns the PDF as base64. Storage was NOT provisioned by default — created the bucket via
gcloud and granted the compute SA `roles/storage.objectAdmin`. Also: per-section
`maxOutputTokens` was 3000, which truncates Russian (~2.5-3.5 tok/word) and triggered the slow
continuation loop — raised to 8000 for a single clean pass.

## Stripe webhook must point at the FUNCTION URL, not the website

Symptom: payments succeeded (Stripe `payment_status=paid`) but nothing unlocked and `purchases`
was empty; Stripe showed `pending_webhooks=0` (looked "delivered"). Cause: the webhook endpoint
URL was `https://natalmystic.com/stripeWebhook` — the Firebase Hosting domain, which serves
`index.html` (HTTP 200) for any path, so Stripe thought it delivered but the function never ran.
Fix: point the endpoint at the Cloud Run function URL
`https://stripewebhook-kwzmv6ni5q-uc.a.run.app` (updated via Stripe API, keeps the same signing
secret). To restore already-paid sessions: read `checkout/sessions` from Stripe, grant
entitlements, and write idempotent `purchases/{session.id}` docs. Recovery scripts: /tmp/*.mjs
pattern (Stripe API + Firestore REST with `gcloud auth print-access-token`).

## Enforce paywalls on the backend + refund consumable credits on failure

Two billing bugs found in the AI endpoints:
- `askRelationship` (compatibility) enforced the paywall only in the UI — the function never
  checked `hasPremiumCompatibility`, so it ran for free. Fix: check the flag right after
  `resolveOwnedChart` (which returns `profile`), before any token spend.
- `askOracle` deducted the credit BEFORE generating, and the catch didn't refund — a Claude
  failure cost the user a credit with no answer. Fix: refund `oracleCredits` (+1, best-effort)
  in the catch. Pre-deduct is kept (prevents races/negative balances); refund covers failures.
General rule: never trust the frontend for entitlement checks; charge consumables so a failed
generation is not billed.

## Never regenerate identical AI output — cache it (token cost)

Premium PDF and "dig deeper" (deepenInterpretation) are expensive Claude calls. Both now cache
server-side keyed by a sha256 of all inputs that affect output (profile birth identity + relocation
+ language + sections / focusTopic + baseInterpretation):
- PDF: `premiumPdfCache/{key}` doc → PDF at stable path `premium-pdfs/cache/{key}.pdf`. enqueue
  returns a pre-`completed` job on hit (worker guard `if status !== "pending" return`). Cache miss
  also verifies the storage object still exists (bucket has 7-day lifecycle).
- Deepen: `deepInterpretationCache/{key}` doc → `{ text, model }`. Ownership checked via
  getProfileById BEFORE cache read so a hit still can't leak across owners.
Helper: `services/aiCache.ts` `hashCacheKey(parts)`. Verified: 2nd identical call = 0 Claude calls.

## Local dev requires the Firebase emulators running

`web/src/lib/firebase.ts` forces all calls to emulators when `import.meta.env.DEV` is true
(functions :5001, firestore :8080). Running `vite` alone (web on :5173) without the emulators
makes every profile save fail with the generic "Failed to save profile" (the fallback for ANY
error, not just validation). Start emulators alongside Vite:
`firebase emulators:start --only functions,firestore`. The root `npm run dev`
(= `firebase emulators:start`) serves hosting on :5173 and collides with Vite.

## Opus 4.8 (and newer models) reject the `temperature` parameter

Pinning the Oracle to `claude-opus-4-8` broke it with HTTP 400
`temperature is deprecated for this model` (surfaced in-browser as the generic
"Не удалось получить ответ от AI"; tokens were correctly refunded). `callClaudeOnce` used to
always send `temperature: input.temperature ?? 0.5`. Fix: only include `temperature` in the
payload when the caller explicitly sets it, and omit it from `buildOraclePrompt` (Opus 4.8
manages sampling itself). Sonnet 4.6 builders (premium PDF, deepen, relationship) still set
`temperature` explicitly, so they are unchanged. Rule: when adopting a new Claude model, drop
`temperature` (and re-check other params) unless docs confirm support.

## Scheduled-query Firestore composite indexes must be declared in firestore.indexes.json

The astrologer stopped sending letters: `scheduleLetters` (a 15-min cron) ran
`subscriptions.where(status==active).where(nextLetterAt<=now)`, which needs a composite index
`subscriptions(status ASC, nextLetterAt ASC)`. It was missing from `firestore.indexes.json`, so
every tick threw `9 FAILED_PRECONDITION: The query requires an index` — visible ONLY in function
logs, silent in the UI; no letters were ever enqueued. Fix: add the index, `firebase deploy
--only firestore:indexes`, wait for state READY (~2 min), then the next cron tick catches up
(advances `nextLetterAt` one cadence per missed window). Rule: any new two-field `where`/`orderBy`
query — especially in a scheduled/background function with no user-facing error — needs its
composite index added to firestore.indexes.json in the same change.

## Do not chain a commit after a check with `;`

`(cd functions && tsc --noEmit && npm test | grep ...) ; git commit` committed even though `tsc` failed,
because `;` ignores the failure and the subshell's `&&` chain only covers what is inside it. A test file with a
type error then sat in a commit and would have broken `npm run build` (tsc compiles `src/__tests__`).
Rule: join verification and commit with `&&`, and read the failing output before committing. Fix-up commits are
fine, but never leave a red typecheck in history that CI or the deploy build will hit.

## Google consoles in the MarkView browser: narrow window, hidden slide-over panels, legal acknowledgements

- GA4 Admin opens stream details and the API-secret panel as slide-overs that can sit off-screen in a narrow
  window. `browser_click` then falls back to "by script" clicks on the wrong element (it hit the sidebar
  "Create" menu instead of the panel's button). Find the right element with `browser_evaluate` (check
  `getBoundingClientRect`) and click it explicitly; close stray menus with Escape.
- Two Google accounts are signed in (`/u/0` = boris@mobilemindai.com, `/u/1` = t.boris@gmail.com). The
  Firebase project belongs to `/u/1`; "project does not exist or no permission" means wrong account index.
- "User Data Collection Acknowledgement" (needed for a Measurement Protocol secret) is a legal statement by
  the property owner: ask before clicking. Data-filter activation is irreversible: leave filters in Testing
  until the owner has verified them.
- Move a secret from a web page into Secret Manager through the clipboard (`pbpaste | firebase
  functions:secrets:set NAME --data-file -`), then `pbcopy < /dev/null`; never print the value.

## Public routes with a language in the URL: do not let the page fight the language switcher

A gate that re-applies "URL language" in an effect depending on the current i18n language undoes an explicit
switch (click EN on /ru/privacy -> the gate flips back to RU and the English page redirects to RU). Apply the
URL language on arrival only (effect keyed on the location, not on the language) and let the switcher change
the language first, then navigate.

## Dev tools with a floating range can break the Cloud Build install of the functions

Cloud Build runs `npm install` on `functions/package.json` alone (no lockfile in the upload). `"vitest": "^4.0.18"`
floated to 4.1.x, which crashes npm's resolver (`Cannot read properties of null (reading 'edgesOut')`), so every
function failed to update, in CI and in a manual deploy. Diagnose by copying `functions/package.json` to an empty
directory and running `npm install --package-lock-only`; bisect by dropping one dependency at a time. Keep dev
tools in `functions/package.json` pinned exactly (DEC-017) and re-run that clean-directory check after touching
its dependencies.

## A generated `.env` must never repeat a Secret Manager secret

`firebase-deploy.yml` wrote STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET into `functions/.env` while the functions bind
the same names with `secrets: [...]`. Cloud Run rejects the update with HTTP 400 "Secret environment variable
overlaps non secret environment variable". Secrets live only in Secret Manager; `.env.<project>` holds public
values (DEC-018). After touching secrets or env files, confirm with the next push-to-main deploy run, not only locally.

## Test the dedupe key with the call sites' real arguments

`trackOnce(key, name, params)` deduped on `name:key`. Two call sites passed the same profile id as key for different
`paywall_viewed` features, so the second one (premium_store) was silently dropped; the unit test used distinct keys and
passed. Found only by reading the live `dataLayer`. Make the identity include everything that distinguishes events
(here the parameters) and test with the exact collision, not only the happy path.

## Verify a new Cloud Run callable with a CORS preflight, not only with a deploy log

A function created by an aborted deploy (`adminStats`) had no `allUsers` invoker binding: every call, including the
browser's OPTIONS preflight, got a bodiless 403 from Cloud Run, which the app would show as a CORS/permission error. After
deploying a new callable run:
`curl -X OPTIONS <service-url> -H 'Origin: https://natalmystic.com' -H 'Access-Control-Request-Method: POST'` (expect 204)
and compare `gcloud run services get-iam-policy` with a sibling callable.

## Walk the live site and read the real events

Unit tests and the build were green while `paywall_viewed` was dropped. Reading `window.dataLayer` on the deployed site
after clicking through the funnel found it. For analytics work always check the real events, not only the code path.


## A paid action that needs sign-in must open the popup first

The browser lets a popup open only from the click itself. A gate that awaits anything before `signInWithPopup` gets blocked. Call `ensureSignedIn` first in the click handler, then claim, then continue the action. Check a gate by its result: nothing is charged and the user's input stays in place when the popup is closed.

## Radix `asChild` / Slot: never pass an explicit `undefined` prop to the child

`<PopoverAnchor asChild tabIndex={cond ? 0 : undefined}>` wiped the roving `tabindex` of every Radix tab: Radix items
spread their props AFTER their own `tabIndex`, so an explicit `undefined` overrides it (all tabs lost `tabindex`, arrow keys
stopped working). Build the props conditionally (`...(cond ? { tabIndex: 0 } : {})`) so a key is absent, not undefined.
A server-rendered test with a child that sets its own `tabIndex` and spreads props after it catches it.

## A `display: contents` wrapper silently drops layout

Wrapping elements in an always-present `<span class="contents">` (only the touch "?" button was meant to differ) loses the
margins a parent gives with `space-y-*` and breaks `w-full` children on touch. Decide with a media-query hook
(`useSyncExternalStore` on `(pointer: coarse)`) and render the wrapper only where it is needed: the desktop DOM then stays
exactly as it was. Measure the width of the page against an untouched copy to see what an addition costs.

## `:focus-visible` is not enough to decide "opened by keyboard"

It always matches text fields (a click into a field opened its help bubble and kept it open while typing) and it does not match
in embedded views without window focus (the MarkView browser: `document.hasFocus()` is false, the engine is WebKit). Track the
last input (key press vs pointer down, two passive capture listeners) and open on focus only after a key press.

## Count the tab stops of a screen, not only the elements

Making every plain-text term keyboard-focusable gave the Houses tab 245 tab stops. A registry that makes only the first
element of each help key per page a tab stop brought it to 46, one per distinct concept, and hover and tap still work on every
element. Measure with `querySelectorAll('[tabindex="0"]')` in the browser.

## The Functions emulator needs a matching firebase-tools; mock the callables when it does not

`firebase-tools` 13 cannot load functions built on `firebase-functions` 7 ("functions.config() has been removed"), and
firebase-tools 15 needs Java 21 for Firestore. For a UI check a 70-line Node server that speaks the callable protocol
(`POST /<project>/<region>/<name>` with `{data}`, answers `{result}`) and computes the chart with `functions/lib/astro/chart.js`
is enough, and no production data is touched. Vite dev mode forces the emulator ports (5001, 8080), so the mock listens on 5001.
Public Firebase web config for dev goes into the git-ignored `web/.env.development.local`.

## Fan-out work on shared JSON files: write fragments, merge with one idempotent script

Four parallel workers adding texts to `translation.json` would overwrite each other. Each wrote `{en, ru}` fragment files; one
locked, idempotent merge script rebuilt `help.*`, checked EN/RU key parity, refused duplicate keys with different values and
never overwrote existing UI strings. An independent proofreading pass afterwards found factual errors that tests cannot (a
help text contradicting what the code deletes, charges or sends), so review text against the code before it ships.

## Turning hard-coded prompts into editable templates: golden copy first, generate the templates

Before moving prompts into templates, snapshot every prompt the builders produce (each task, language and branch) with
fixed fixtures; the snapshot is the definition of "unchanged". Generate the default templates from the old builder source
with a script instead of retyping long RU/EN texts, replacing interpolations with `{{placeholders}}`. A replacement for a
bare data line (`question,` -> `"{{question}}",`) must match the whole line: as a substring it also hit "this specific
question," inside the prose. Conditional passages become separate fragments, and an empty optional block must disappear
with its line and the blank lines above it, or the default output gains stray blank lines.

## MarkView skips ids that other files already reference

Writing `resolved_by: DEC-006` into a question before DEC-006 exists makes MarkView create the next decision as DEC-010
(it treats referenced ids as taken). Create the decision or requirement first, then write the link into the other file.

## A secret bound in code must exist before the deploy; use a placeholder until the real key exists

Binding `OPENAI_API_KEY` / `GEMINI_API_KEY` in `secrets: [...]` fails the functions deploy if the secret is missing in
Secret Manager. Create it with the value `unset`, the label `firebase-managed=functions` and `secretAccessor` for the
compute service account (as the existing secrets have), and treat a key without the provider's format as "not
configured". A key in a local `functions/.env` with the same name as a bound secret breaks a manual deploy (overlap).

## Local UI check of callables: run the compiled handlers with an injected in-memory Firestore

For the admin AI tab the mock backend loaded the real `functions/lib/api/adminAi.js` and put fakes into `require.cache`
for `firebase-admin/firestore` and the model call (`services/ai/run.js`), so validation, settings and prompt building were
the production code, with no API call and no production data. The fake store needs `add()` too (the chart cache uses it).

## Never call `spendInTx` after `ensureWalletInTx` in the same Firestore transaction

`ensureWalletInTx` creates a missing wallet document with `tx.set(...)`. Calling `spendInTx` afterwards triggers another `tx.get(...)` and violates Firestore's "all reads before all writes" invariant on brand-new wallets. Read the wallet balance once up front and use `spendKnownBalanceInTx(tx, key, balance, cost, feature)` for the write phase.

## Guard signed-out panels against unauthenticated callable fetches

Components rendered on public/device-owned profile screens (`AstrologerPanel`, `LettersInbox`) should check `auth.currentUser` before calling auth-gated callables so signed-out visitors exploring offers never trigger 401 console noise.

## Matching an external astrology reference: pin its conventions with regenerated charts, not screenshots

Screenshots print truncated arcminutes and hide their settings (zone, node and Lilith type, orbs). Regenerate the same charts
with explicit settings and compare at the finest printed resolution (arcseconds), then adopt a convention only when the
alternatives miss by orders of magnitude. What it took here: mean node and mean Lilith (true/osculating miss by 1 to 25
degrees), the day or night Part of Fortune chosen by the Sun above or below the true horizon (always-day and Sun-in-house both
fail on some dataset), and the mean obliquity for cusps, ASC, MC and Vertex (the true obliquity misses by up to 28 arcseconds
and would print a different arcminute). Astro-Seek truncates degrees and minutes instead of rounding, prints one aspect type
per pair at a fixed 15 degree orb in angle order (a pair 1 degree from a 135 degree aspect appears as a trine at 13 degrees),
never aspects ASC with MC, and pairs Fortune with a Vertex at 0 Aries. Record such reference defects in the discrepancy log
instead of copying them. Compare category outputs (set of aspect pairs and types, applying or separating) in both directions
against the wide list.

## A criterion that says "every inventory element is drawn" forbids an inventory row that says "not drawn"

The wheel inventory first listed the house cusp labels as not drawn because they would crowd the angle labels. The criterion
and the owner's requirement said every picture element must be drawn, so the answer was a label layout (skip a cusp equal
to an angle, spread the rest), not a documented gap. Check each inventory row against the criterion before accepting it.

## Check the old formula of an existing view before reusing it

The old wheel mapped longitude with `180 - (lon - asc)`, which mirrors the zodiac against the reference pictures (they run
counter-clockwise from the left axis). A worker rebuilt it from the pictures and found the mirror. When a spec asks for
parity with a picture, compare the picture with the existing geometry numerically before building on it.

## A regression baseline of floating-point output written on macOS fails on the Linux CI runner

The legacy-fields baseline held longitudes written by the Swiss Ephemeris on macOS; CI on Linux returned the same numbers
differing in the twelfth decimal (about 1e-8 arcseconds), so `toEqual` failed on six tests that passed locally. Compare
computed floating-point values with a tolerance far below the quantity of interest (here 1e-7 degrees) and everything else
exactly, and run the suite on the CI platform before relying on a baseline.

## `firebase deploy` uploads the folder `functions/` only, so shared code must be inside it

A workspace package outside `functions/` (here `packages/chart-core`) is missing in Cloud Build: a dependency on it would be
fetched from the npm registry or fail, and an import with `../../` breaks the compiled `lib/`. Shared code is therefore vendored
at build time: `scripts/vendor-chart-core.mjs` copies the sources into the git-ignored `functions/src/vendor/chart-core/`
before `tsc`, tests and lint (npm `pre*` scripts of the functions workspace), and `functions/lib` carries the compiled copy.
Before relying on any new shared-code mechanism, prove it the way Cloud Build runs it: copy `functions/` without `node_modules`
to a clean directory, `npm install --omit=dev`, then load `lib/index.js` there. Running `vitest` or `tsc` in `functions/`
directly (not through npm scripts) skips the vendoring step.

## `tsc` compiles the test files too: a green `vitest` run is not a green build

An edit to a functions test (`l.id.endsWith(...)` on an optional field) passed under vitest and failed `npm run build:functions`
(TS18048), which is exactly what the CI build step runs. After touching any file in `functions/src`, run the build and the
`lint` script as well as the tests, and use `?.` with `=== true` for optional fields in assertions.

## Verify a download in the real browser by hooking the anchor click

The web workspace has no jsdom, so the download flow is unit-tested against stand-in services. For the real thing: in the page,
replace `HTMLAnchorElement.prototype.click` so a click on an `<a download>` reads its blob URL (`fetch(a.href)` to a data URL)
instead of saving, press the button with a real mouse click, then show the data URL in a full-screen `<img>` overlay and take a
screenshot (wait a moment: a 3200 px image is not painted yet when the screenshot is taken at once). `browser_evaluate` scripts
need an explicit `return` to give a value back.

## A report should show what the screen shows by default

The first PDF wheel drew all eleven aspect types and looked crowded while the profile wheel opens with the five majors. A
generated document that mirrors a view uses that view's default filter and takes the rest as an explicit argument.

## pdfkit: a text box that crosses the bottom margin starts a new page

`doc.text(str, x, y, { width })` page-breaks when the box ends inside the bottom margin, even for one short line. Enlarging the PDF
wheel pushed the site link under the margin and a stray page appeared. Draw such a line without a text box (`lineBreak: false`,
manual centring) and add the link with `doc.link(...)`. The old tests only counted link annotations, so they missed it: a layout
test must draw the real page (margins, fonts) and assert `bufferedPageRange().count === 1`, and be mutation-checked by shrinking
the reserve.

## A blob URL must outlive the click that starts the download

Revoking the object URL in `finally` right after `a.click()` can cancel the download in Safari and Firefox. Release it with a
timer (60 s) and revoke at once only when starting the download threw.

## Radix tabs ignore a programmatic `.click()`

In browser checks, change a tab with a real mouse click (`browser_click`), not `element.click()` from a script.



## A "compact" redesign must be measured, not assumed

The first Big Three strip showed the explanation at once and ended up taller than the card it replaced (about 400 px against 270 px).
When the request is "it takes too much space", measure the old and the new height in the browser (`getBoundingClientRect`) and keep
the default state clearly smaller; put the extra detail behind a toggle.

## Removing a UI element can orphan its help text

`helpContent.test.ts` fails when a help text has no place where it is shown. When a screen element goes away, delete its help key in
both languages in the same change.

## Browser checks with synthetic events: wait for React, and mind the viewport

Reading the layout right after `dispatchEvent` shows the old state, because React renders in the next task: wait a few tens of
milliseconds before measuring. A synthetic `PointerEvent` has no active pointer, so `setPointerCapture` throws; the handler wraps it.
The embedded browser window can be narrower than a Tailwind breakpoint (here `xl`, 1280 px): load the app in a same-origin
`<iframe>` of the needed width to see the docked layout instead of the drawer.

## A component that reads `window` must survive a server render

The tests render with `renderToStaticMarkup` in Node, where `window` does not exist: use `typeof window === "undefined"` for the
first value of state that starts from the window size, and keep storage access inside `try/catch`.

## Anything that opens on click must also close without hunting for the opener

A pinned state (tooltip, popover, selection) needs a way out that does not depend on finding the control that set it: a click
elsewhere and Escape, and the listeners exist only while it is pinned. Check this whenever a hover feature gets a "tap to keep"
mode for touch devices.

## A state that only an external event can change needs a fallback inside the system

"Cancelled" was recorded locally but the record stayed "active" until a payment-provider webhook arrived, and the job that does the
paid work (letters) looked at the status alone. When the webhook is missing the work never stops. Anything that costs money per run
must check the owner's own intent (the cancel date, the paid period) itself, and a stored date that only a webhook refreshes counts
as stale, not as truth. When a bug report says "still happening after I cancelled", look at the worker's own query first.

## Never format a date for the screen without the interface language

`toLocaleString()` and `toLocaleDateString()` with no argument follow the browser, not the page: a Russian page can show 11/21/2026.
Use `Intl.DateTimeFormat(i18n.resolvedLanguage, ...)` through a shared helper, spell the month as a word, and leave out a date that
is not ahead when the sentence is about the future.



## When a fix makes one screen right, check the other screens that read the same state

After the letters fix, the profiles panel used the cancel rule while the card and the account page still read the raw status, so
the same subscription was "not shown" in one place and "active" in two others. Fix the stored state, not each reader, and look
at every screen that shows it on the live site before saying it is done.

## In a Python heredoc write real newlines, not backslash-n, when appending to a file

`open(p,'w').write(s+"\\n")` inside a quoted heredoc appends a literal backslash and n. Append with a real newline at the end of a
triple-quoted string, and look at the last bytes of the file (`tail -c 40 file | od -c`) after any scripted append. This happened twice.

## When the owner asks for a feature and I only ask about it, build it

I read "maximize" as "fill the picture", did that, and put the full-screen option in the report as a question. It was the thing they
wanted, so they had to ask again, louder. When a request has a likely reading that is cheap to build, build both readings (here: the
bigger picture and the full-screen view) and say what was done, instead of finishing one and asking about the other.


## A picture made for sharing carries no personal data and has one fixed language

The downloaded chart images first printed the birth date, time, place and house system in the interface language. The owner wanted only a small caption (what the picture is, that it comes from NatalMystic) and the link, and never any Russian in a generated image. Rule: anything that leaves the site as a file to be passed around gets its text from a fixed-language translator (`i18n.getFixedT("en")`), not from `useTranslation()`, and receives no profile data at all, so it cannot print it. Test it by building with the interface in the other language and asserting no character of that script anywhere in the file, attributes included.

## A paid call must give up before its function does, and every refund belongs to one attempt

The first version of `readChartImage` had a 180 s function deadline and a 180 s provider timeout, so a slow model answer killed the
function before the catch block could refund the star; the refund, the failed status and the daily counter were three separate
writes. Rule for any paid action: the provider timeout is clearly shorter than `timeoutSeconds` (leave a minute), the claim that
spends the star records an attempt id, and the result or the refund is written in one transaction that first checks the record
still holds that attempt id. Test a stale takeover and a late attempt, and break each check once to see a test fail.

## A silent fallback can hide a dead endpoint for months: call the real address when touching such code

The profile form's map click fetched `https://photon.komoot.io/api/reverse`, which answers 404; the catch block named the place
"Selected Location", so nobody saw an error and live profiles carry that name. Rule: when code has a fallback for a failed external
call, check the real address once with curl before reusing or refactoring it, and test the URL it builds against the documented one.

## WebKit / Safari background views can hang `AudioContext.resume()` and `navigator.share({ files })` indefinitely

On the live browser walkthrough of `Play your natal chart` in MarkView's embedded WebKit tab, two Promises never settled:
1. `await audioCtx.resume()` hung forever while `document.visibilityState === "hidden"`, blocking `source.start()` and leaving playback stuck in `"idle"` (and on iOS Safari, awaiting before `source.start()` can also lose the user gesture). Fix: invoke `audioCtx.resume()` and `source.start()` synchronously in the gesture, race `resume()` against a short timeout while still catching rejections, and use a wall-clock + timer fallback when `AudioContext` stays suspended or the document is hidden.
2. `navigator.canShare({ files })` returned `true` in an unfocused WKWebView, then `navigator.share({ files })` hung forever leaving the button stuck disabled. Fix: gate `navigator.share` on `document.visibilityState === "visible" && document.hasFocus()` and fall back cleanly to a blob-URL download when unfocused.

## All `docs/` updates go to `main` without asking

Owner rule (Boris, 2026-12-07): uncommitted documentation under `docs/` (`docs/features/`, `docs/bugs/`, `docs/handoffs/`) should be committed and shipped to `main` (via branch + PR) without stopping to ask.

## HTML5 `<input type="number" min={1} step={10}>` silently rejects round numbers like `500`

HTML5 anchors `step` to `min`, so `min={1} step={10}` only validates `1, 11, 21, …, 491, 501` and blocks form submission with `stepMismatch` on the default value `500`. Use `step="any"` (or `step={1}`) whenever `min` is `1` and users enter arbitrary budgets or quantities, and verify form submission in a real browser click walkthrough.

## `requestAnimationFrame` stalls indefinitely in hidden/background WebKit tabs

In MarkView's background WebKit tabs (`document.visibilityState === "hidden"`), `requestAnimationFrame` never fires until the tab is foregrounded. Do not gate DOM-measurement state updates (`ChartTooltip` positioning, `NatalChart` reveal) on `requestAnimationFrame` — use a microtask (`Promise.resolve().then(...)` with cancellation) so they resolve immediately and still pass `react-hooks/set-state-in-effect`. For optional visual animations (`BirthSkyStage.animateTo`), check `document.visibilityState === "hidden"` alongside `prefers-reduced-motion` and jump directly to the final interactive state when hidden.

## AI settings are admin-only: never show the provider or model to users

The journal's note-sharing dialog said "Anthropic — Claude Haiku 5.5" because DEC-012 asked to identify the provider, and
the model came straight from the admin AI tab. In the live walkthrough the owner ruled that users never see AI settings
(provider, model, prompts, limits) — only the admin does (DEC-020). User-facing text says "an external AI service", and
callables return no provider or model id (keep them in Firestore for the admin's audit). When a spec asks to name a
provider or a model to users, ask the owner before exposing an admin setting, and test that responses do not leak it.

## A data view must say what it means: no glyph-only chips, no counters without a reading path

The journal's transit timeline was technically correct (every exact pass, every period, aligned to the day) and the
owner still called it impractical: glyph chips (☽□♄), twenty rows of bars a week and 365 counters a year, with nothing
saying what an item is, whether it matters or what to do with it. Rule: before building a view of computed data, write
the reader's path for one item - what is it (in words), is it easy or hard (colour), does it matter (importance tier,
default filters that hide the noisiest tier), what to pay attention to (an explanation one click away), how long it
lasts. Glyphs and counts may support words, never replace them; show the volume a real chart produces (a week has
~30 Moon items) in the design review, not only in tests.

## React Compiler skips a component with `try … finally`, so its lint rules stay silent there

- Pattern: the map view had a trip handler with `try … finally`. React Compiler skips such a component, so
  `react-hooks` compiler rules (set-state-in-effect, memo dependencies) never checked it. Deleting the handler
  surfaced two old errors in code nobody touched (2026-12-08, ticket search removal).
- Rule: when a change removes a `try … finally` (or other compiler bail-out) from a component, expect new lint
  errors in untouched code and fix them with the existing project pattern (an async `load()` started from the
  effect, as in `ProfileDetail`; hoisted locals for memo dependencies), not with disables.
