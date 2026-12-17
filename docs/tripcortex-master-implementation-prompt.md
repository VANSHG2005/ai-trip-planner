# TripCortex Master Implementation Prompt

Copy everything inside the prompt block into your coding agent while the TripCortex repository is open.

```text
You are working in the TripCortex repository. Implement the product improvements below in the existing application. Work phase by phase, inspect the current code before editing, and preserve working features and backward compatibility.

## Product goal

Make TripCortex dependable for real trip planning: users should be able to understand which information is verified versus estimated, organize the full journey and bookings, collaborate safely, keep budgets accurate, and access essential trip details while traveling.

This is an implementation task, not a proposal-only task. Make the changes in the repository, update documentation, and verify the finished work. Do not claim integrations, data freshness, availability, notifications, or accuracy that the app does not actually provide.

## Working rules

1. Start by reading `AGENTS.md` and other repository instructions, `README.md`, `docs/planner-migration.md`, Firestore/Storage rules, the existing planner schema and migration code, and the relevant UI components. Check the git working tree and preserve unrelated user changes.
2. Map the existing data model and all affected screens before changing it. Keep existing trips readable. Add explicit, backward-compatible migrations or adapters where needed; do not silently discard user data.
3. Prefer the existing React, Firebase, Vite, API, and shared schema patterns. Avoid adding paid services, new infrastructure, or dependencies unless a phase truly requires them. Document any required Firebase console setup and deployment steps.
4. Implement accessible, mobile-friendly UI consistent with the current TripCortex design. Include loading, empty, permission-denied, offline, stale-data, and error states.
5. Treat travel details, documents, email addresses, and precise locations as private user data. Enforce access in server/API and Firebase rules; hiding a button is not authorization. Prefer stable Firebase UIDs and explicit roles over email-only authorization for new sharing behavior.
6. Do not expose API keys or credentials in browser code. Validate and bound user input on the server as well as the client. Handle service failures without inventing fallback facts.
7. Do not add live bookings, payment processing, flight-price tracking, flight-status alerts, email inbox access, or scraped travel content in this project. Keep these as future integrations requiring reliable providers and separate product decisions. Manual booking records and outbound provider links are in scope.
8. Finish each phase with its acceptance criteria, update relevant docs, and report files changed, checks run, any Firebase/deployment action needed, and any remaining limitation. Continue through all phases unless a real blocker prevents safe progress; if blocked, complete independent work and explain the blocker precisely.

## Phase 0 — Repository audit and implementation plan

Inspect the existing application and identify the source of truth for trips, planner schema/versioning, itinerary edits, budgets, expenses, notes, sharing, profiles, maps, and deploy configuration. Identify all screens/components and Firestore rules affected by the phases below.

Before editing, produce a short checklist in your working notes that maps each requested outcome to the current implementation and likely files. Keep changes focused; do not rewrite the app architecture.

Acceptance criteria:
- Existing planner and persistence contracts are understood.
- Risks to existing trips and current Firebase deployments are identified.
- Each later phase has a clear implementation path and no unrelated broad refactor is planned.

## Phase 1 — Trustworthy travel information and map correctness

Make the provenance and limits of travel information clear wherever it appears.

- Distinguish `AI-suggested`, `estimated`, `provider-sourced`, and `user-confirmed` information in the data model or a compatible metadata structure.
- Show an understandable source and last-updated time when known. If no trustworthy source or timestamp exists, say so instead of fabricating one.
- Mark generated hotel prices, opening hours, admission costs, travel times, and availability as estimates unless verified by a provider. Do not format AI-generated values to look like live inventory.
- Make hotel and place cards accurately describe what they are. Use clear outbound links to map/provider search where appropriate and indicate that booking or availability is not confirmed.
- Fix map behavior so missing coordinates do not silently place a traveler in India or another unrelated fallback location. Show a clear unavailable state or request a valid destination location. Keep known-city coordinate fallbacks only if they are correct, explicitly maintained, and cannot override valid trip coordinates.
- Explain weather forecast coverage and dates; do not present a short-range forecast as a reliable forecast for a future trip outside the provider's forecast window. Show unavailable or climatological context only if sourced and clearly labeled.
- Add useful UI distinctions without overwhelming the itinerary.

Acceptance criteria:
- A user can tell whether displayed values are estimates, provider data, or confirmed by them.
- Stale, unavailable, and future-date weather states are honest and clear.
- An unknown destination never produces a convincing map centered on the wrong country.
- No fabricated source, freshness timestamp, hotel availability, or booking status is displayed.

## Phase 2 — Launch trust, legal links, privacy controls, and truthful marketing

- Replace the footer's inert Privacy Policy, Terms of Service, and Cookie Policy labels with working pages or links. Provide accurate product-specific drafts and clearly identify any business/legal details the owner must fill in; do not invent a company identity or claim legal review.
- Ensure the sign-in consent link resolves to the Terms page.
- Audit profile preferences for public profiles, trip sharing, email notifications, and reminders. Implement their behavior and server-side enforcement if supported; otherwise remove/rename the toggle so the interface does not promise a control that does nothing.
- Add a practical account-data export and account deletion flow, or clearly document any remaining manual deletion requirement. Deletion must handle owned trips, associated trip subcollections/documents, uploaded files added in later phases, and invitations without deleting other users' data.
- Review the landing page for unsupported destination-coverage, speed, quality, testimonial, or user-count claims. Keep only claims substantiated by the app. Do not create synthetic testimonials or imply real user endorsement without evidence.
- Provide a support/contact route that works.

Acceptance criteria:
- All legal/privacy links work on desktop and mobile.
- Every privacy or notification setting has a real, documented effect or is no longer presented as an active control.
- A user can understand how to export and delete their data.
- Public marketing statements match the shipped product and have no invented social proof.

## Phase 3 — Full-trip transport planning

Add manually managed transport legs to a trip so users can plan to/from the destination and between destinations.

Each leg should support, where relevant: mode (flight, train, bus, ferry, car/rental, transfer, other), origin, destination, local departure/arrival date and time, time zone, provider/operator, estimated or confirmed cost and currency, booking reference, notes, and an optional external booking/manage link. Allow add, edit, reorder, and delete. Make overnight arrivals and time-zone changes unambiguous.

- Validate dates, times, costs, URLs, and lengths on both client and server/API paths that accept these records.
- Keep transport separate from AI-generated activities and preserve it when an itinerary day is regenerated.
- Add a useful empty state and show how transport costs relate to the trip's total budget.
- Support old trip records with no transport legs.

Acceptance criteria:
- A traveler can record the journey from home to destination, local transfers, and the return journey.
- Times are displayed in the relevant location's time zone, with enough context to avoid ambiguity.
- Editing/regenerating activities does not delete transport records.
- Manual records are never presented as live search results or purchased tickets.

## Phase 4 — Bookings and trip documents

Add a trip-level `Bookings & documents` area for manually entered reservations and attachments.

- Support booking categories such as flights, stays, activities, transport, and other; provider, confirmation reference, date/time, address, amount/currency, notes, and optional manage-booking URL.
- Allow users to upload and remove relevant files such as PDFs and images using the existing Firebase stack where practical. Show filename, type, upload state, and who can access it.
- Enforce allowed file types and size limits in the UI and Storage rules. Store files behind trip-level authorization for owners and explicitly authorized collaborators. Avoid public URLs or unrestricted access.
- Do not encourage users to upload passports or highly sensitive identity documents in this phase. Explain that sensitive travel documents should not be stored unless the app later provides appropriate protection and retention controls.
- Add export/calendar support for reservation events if feasible using a standard `.ics` file. Preserve local time zones.
- Make failed uploads retryable and avoid orphaned files after deletion.
- Add necessary Firebase Storage setup/deployment documentation; never assume console rules are automatically deployed.

Acceptance criteria:
- Users can create, update, and delete manual booking records and attachments.
- Only authorized trip members can read them; access survives refresh and works across devices.
- Storage rules enforce the same permissions as the UI.
- Calendar export contains correct dates, time zones, and descriptive titles.
- Email inbox import remains out of scope.

## Phase 5 — Planned versus actual budget

Connect the existing estimate, transport legs, booking records, and expenses into a useful trip budget.

- Show estimated/planned, confirmed booking, and actual expense totals separately.
- Provide category totals for accommodation, transport, food, activities, and other; per-person and group totals; remaining budget; and contingency/reserve where the user has configured a cap.
- Include/exclude categories transparently, especially international transport where the current estimator excludes it.
- Normalize amounts safely for arithmetic while preserving the original amount and currency. Show the conversion rate/source and timestamp when converted; never overwrite the original amount when the display currency changes.
- Handle missing rates, zero/invalid values, refunds, rounding, and splits without silently producing misleading totals.
- Keep existing expense records readable and migrate only when necessary.

Acceptance criteria:
- The traveler can compare estimated, booked, and spent amounts without double counting.
- Totals clearly state currency, included categories, and exclusions.
- Adding bookings or expenses updates the correct totals, and changing display currency does not alter stored amounts.

## Phase 6 — Reliable collaboration and synced checklists

- Move trip packing/checklist state from browser-only storage to trip-scoped persistence so it syncs across devices and collaborators. Preserve the current checklist for existing users where possible and provide a safe migration path from local storage.
- Review current collaboration model. Add explicit owner/editor/viewer roles and invitation/revocation flows if compatible with the existing sharing contract. Use stable user identity where possible, avoid exposing all trip details through an expense-only invitation, and do not let a collaborator grant themselves broader access.
- Use Firestore listeners or an equivalent live update mechanism for shared trip data where it improves collaboration. Use transactions, granular documents/fields, or revision checks so whole-record stale writes do not silently overwrite another user's changes.
- Surface who changed a shared item and when where it helps resolve conflicts.
- Keep old email-based invitations working during a safe migration, or document a deliberate migration rather than breaking current editors.
- Ensure trip deletion and invitation revocation also clean up or invalidate associated collaborative data.

Acceptance criteria:
- Checklist changes persist across sign-in sessions/devices and are visible to authorized trip members.
- Owners can grant and revoke the intended roles.
- Unauthorized users cannot read or mutate trip content by guessing document IDs or calling Firestore/API endpoints directly.
- Concurrent changes do not silently replace unrelated edits.

## Phase 7 — Offline and mobile trip access

Provide dependable access to essential trip details on a phone and during poor connectivity.

- Make trip summary, transport schedule, bookings, addresses, and checklist usable at narrow mobile widths.
- Add a Progressive Web App manifest and offline caching for the app shell and trips the signed-in user has explicitly opened/downloaded, if compatible with current hosting.
- Clearly indicate offline mode, cached data age, and whether edits are queued. Define and implement a conservative sync/conflict strategy; if offline writes cannot be made reliable, make offline mode read-only rather than implying unsaved edits will sync.
- Do not cache private trip content in a way accessible to a different signed-in user on a shared device. Clear private caches on sign-out/account switch and honor trip deletion/revocation as far as practical.
- Do not cache third-party map tiles or imply turn-by-turn offline navigation unless the map provider's license and implementation explicitly permit it. Provide an offline textual itinerary if offline maps are unsupported.

Acceptance criteria:
- A user can open previously saved essential trip details without a connection after explicitly saving/downloading them.
- Offline status and unsynced edits are unmistakable.
- Account switching does not reveal another user's cached trip data.
- Online behavior remains correct when offline support is unavailable.

## Phase 8 — Reminders and notifications (only what can be implemented reliably)

- Add user-controlled reminders for itinerary items, reservation times, and departures using local time zones and explicit opt-in.
- First implement in-app reminders or browser notifications only where the browser supports them and the user grants permission. Explain permission requests in context and provide settings to disable reminders.
- If reliable background delivery requires backend scheduling or a provider not present in the repository, implement the safe in-app portion and document the exact infrastructure required instead of pretending notifications are sent.
- Do not add flight-status, gate-change, fare-drop, weather-risk, or disruption alerts without a trusted provider and a clear freshness/coverage contract.

Acceptance criteria:
- Reminders are opt-in, have correct local time handling, can be edited/deleted/disabled, and do not fire twice after sync.
- Unsupported browsers or unavailable delivery show a clear fallback.
- No profile notification toggle implies delivery that has not been implemented.

## Phase 9 — Final product hardening and handoff

- Review authorization and data validation for all affected Firestore collections, Storage objects, and API actions. Test owner, editor, viewer, signed-out, revoked-user, and guessed-ID cases.
- Review keyboard access, labels, focus management, color contrast, responsive behavior, and reduced-motion behavior for changed screens.
- Ensure all new loading, empty, stale, unauthorized, offline, and failure paths are usable.
- Add/update focused regression coverage for changed schemas, access boundaries, currency calculations, time-zone handling, persistence, and offline behavior.
- Run the repository's applicable lint, type, unit, browser, and production-build checks that are available. Fix regressions introduced by this work and report pre-existing failures separately.
- Update README and planner migration/deployment docs, including required Firestore and Storage rules, environment settings, rollout order, backfill steps, and rollback considerations.
- Review generated trip copy and landing-page claims one final time for unsupported accuracy guarantees.

Acceptance criteria:
- Relevant existing and new checks pass, or any failure is clearly explained with evidence.
- Security rules and deployment docs match the shipped data model.
- Existing trips continue to load and can use the new features without losing data.
- The final handoff states what is production-ready, what requires Firebase console/deployment action, and what remains out of scope.

## Execution order and reporting

Execute phases in order because later features depend on accurate data metadata, access control, and schema compatibility. You may combine small code changes across phases when they share the same files, but keep the phase boundaries clear in your progress report and commits.

At the start, report the repository findings and implementation sequence. After each phase, briefly report what changed and whether its acceptance criteria are met, then continue. At completion, provide:

- Summary of implemented capabilities by phase.
- Important files and data-model/rules changes.
- Checks run and their results.
- Firebase deployment or backfill actions the project owner must perform.
- Known limitations and deferred integrations.

Begin with Phase 0 now. Do not stop after producing a plan.
```
