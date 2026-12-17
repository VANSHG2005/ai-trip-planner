# Planning migration audit

## Before implementation

TripCortex is a Vite/React 19 JavaScript SPA deployed through a catch-all Vercel rewrite. React Router serves creation, trip details, the trip library and profile. Tailwind, Framer Motion and Lucide supply the interface. No API routes, server runtime, test scripts or type-check command existed. ESLint and Vite build were the only checks.

The four-step wizard in src/create-trip/index.jsx collected a Geoapify feature, 1–10 days, a spending tier and a party-size label. It signed users in through Firebase Google Auth, substituted those fields in AI_PROMPT (src/constants/options.jsx), called generateAiResponse (src/lib/gemini.js), stripped JSON fences and wrote an AITrips document from the browser. The prompt requested hotel names, ratings, prices, coordinates and 4–5 activities per day without looking up any of them. The retry wrapper lacked a request deadline. TripAIChat.jsx separately instantiated Gemini and replayed browser-only history. It could answer questions but could not update the plan.

src/components/view-trip/[tripId]/index.jsx read the document once. Hotels, PlacesToVisit, TripMapView, TripTimeline, exportTrip and other consumers expect trip.tripData.tripData. MyTrips and Profile query by userEmail. The map uses Leaflet and OSM tiles. WeatherWidget uses Open-Meteo independently of trip dates. CurrencyContext and CurrencyConverter use open.er-api.com. GlobalApi uses Unsplash and bundled image fallbacks. BudgetEstimator applies per-person daily USD presets independently of generation. Expenses, budgets, notes, profiles and ratings use separate Firestore collections. Packing and timeline progress use local storage.

Browser-exposed provider keys, unrestricted reads of signed-in users' trips, permissive writes to related records, interpolated HTML in exports/map popups and unvalidated AI JSON were material weaknesses. No route checking, grounded place catalogue, persistent chat edits, numeric spending cap, structured execution logs or server quotas existed. Expense editor invitations are reachable. The older GroupTrip and JoinTrip components have no mounted route.

## Migration design

Keep routes, Firebase Auth, Firestore, Gemini, provider integrations and historical document shape. Introduce an authenticated Node endpoint usable in Vite and Vercel, one bounded native Gemini tool loop and request-scoped research. Treat provider text as data. Build schedules, costs, dates and validation in application code. Persist only validated changes with optimistic concurrency. Keep unknown facts explicit and scope edits to requested days. Preserve existing documents without a bulk rewrite and retain the editable budget worksheet separately from the planner's estimate.

Rollout changes include server-only provider configuration, owner-only AI writes, explicit editor access to shared trips, provider-dependent generation errors and the need to deploy Firestore rules alongside the API. Static-only hosting needs an API runtime. Legacy plans have no verified source IDs or route metadata and must identify those facts as unknown when editing.

## Implemented architecture

The React wizard sends preferences and a Firebase ID token to the same-origin API. The handler verifies the caller, enforces limits and streams progress events. The orchestrator reads the saved Firestore revision. TripPlannerAgent researches the destination, calls Gemini with native function declarations, and dispatches validated tool requests. Application code computes the schedule and costs, checks feasibility and saves the validated result.

Natural-language input produces a partial specification for review. Missing fields and ambiguous destinations stop generation. The agent selects researched place IDs and proposed visit lengths. The backend orders stops by proximity, looks up route legs, inserts travel time and checks supported opening-hour windows. Days start at 09:00 and end by 20:00, with up to five stops and up to 90 minutes between stops. Unknown hours and unavailable forecasts produce explicit warnings.

Each request allows eight planning rounds and forty registry calls, including initial research. Two corrections are available after an invalid proposal. Successful searches and routes are cached within a request. Numeric spending caps are checked before new itinerary generation. Costs use the existing daily group allowance model. Non-USD budgets require an exchange rate.

Owner chat classifies each request and restricts changes to relevant sections and days. Questions use read-only tools. The day editor enforces its selected day independently of the model. The model sees day labels and can retrieve individual days. The backend retains the complete trip for validation.

## Tool inventory

| Purpose | Implementation |
|---|---|
| Destinations | Geoapify search and autocomplete, getDestinationInformation |
| Places | searchAttractions, searchRestaurants, searchHotels, getPlaceDetails, getPlaceCoordinates |
| Travel | calculateDistance, optimizeDailyRoute, getRoute, calculateTravelTime |
| Budget | calculateTripBudget, estimateAccommodationCost, estimateFoodCost, estimateTransportationCost, checkBudgetConstraints |
| Itineraries | getDay and proposeChanges use createDailyItinerary, conflict detection, duplicate checks and the output schema. The same validated operation handles day regeneration and selective edits. |
| Supporting data | getWeatherForecast, getCurrencyExchangeRate |
| Persistence | tripStore.read and tripStore.save use bounded IDs, caller credentials and conditional writes. The orchestrator owns the save operation. |

## API and data changes

| Endpoint | Contract |
|---|---|
| GET /api/planner | Process health |
| POST /api/lookup | Bounded photo or destination query, returning a list |
| POST /api/planner | Firebase bearer token required. Actions are parse, create and message. Create accepts a stable trip ID. Messages have their own request ID and an optional day number. |
| Streaming | Request application/x-ndjson for stage frames and a terminal result or error. Other clients receive JSON. Errors after streaming begins appear in the terminal frame. |

AITrips records retain id, userSelection, userEmail, createdAt and tripData.tripData. They gain ownerUid and a planner map containing schemaVersion, revision, spec and up to sixteen recent message entries. Version 2 identifies fully validated new plans. An owner interaction with an older trip records version 1 and preserves untouched historical recommendations. New plans include researched places, coordinates, scheduled durations, transportation, available route geometry, weather, costs, warnings and sources.

Existing IDs continue to work. New plans use UUIDs. Repeating a confirmed create returns its existing ID. Recent duplicate message IDs replay their saved result. Concurrent updates use Firestore update-time preconditions. A conflict requires reloading before retry. No bulk rewrite or service-account credential is required.

## File inventory

All paths are repository relative.

| Change | Files |
|---|---|
| New API and backend | api/planner.js, api/lookup.js, server/http.js, server/start.js, server/orchestrator.js, server/agent.js, server/instructions.js, server/tools.js, server/providers.js, server/schedule.js, server/schema.js, server/store.js |
| New shared and client modules | shared/budget.js, shared/exchange.js, src/lib/planner.js, src/lib/plannerStream.js, src/components/view-trip/components/PlannerDetails.jsx |
| New verification and configuration | tests/planner.test.js, tests/browser.smoke.mjs, tests/fixtures/firebase.js, tsconfig.planner.json, .env.example |
| New report | docs/planner-migration.md |
| Updated creation and retrieval | src/create-trip/index.jsx, src/constants/options.jsx, src/components/custom/AddressAutocomplete.jsx, src/components/view-trip/[tripId]/index.jsx, src/my-trips/index.jsx |
| Updated trip components | BudgetEstimator.jsx, CurrencyConverter.jsx, TripAIChat.jsx, TripExpenses.jsx, TripMapView.jsx, TripTimeline.jsx and JoinTrip.jsx under src/components/view-trip/components |
| Updated integrations and UI helpers | src/service/GlobalApi.jsx, src/context/CurrencyContext.jsx, src/lib/exportTrip.js, src/components/ui/button.jsx, src/profile/index.jsx |
| Updated project configuration | package.json, package-lock.json, vite.config.js, vercel.json, eslint.config.js, firestore.rules, README.md |
| Removed | src/lib/gemini.js. Both browser callers now use the authenticated API. The unused AI_PROMPT export was also removed from src/constants/options.jsx. |

## Limits and next improvements

Research covers a single destination within 20 km. Walking, cycling and driving use provider estimates. Multi-city travel, flights, live inventory, admission quotes and live traffic need additional providers. Common opening-hour intervals and weekday ranges are checked. Complex calendars and holidays require confirmation. Legacy stops without provider IDs can be replaced with fresh research.

The rate limiter is per process. For a multi-instance rollout, add shared quotas. Run Firebase Emulator Suite rules tests for an owner, an invited editor and an unrelated account, followed by an authenticated trip on staging. The setup guide includes environment variables, local commands and deployment instructions. [README](../README.md)

## Verification

| Check | Result |
|---|---|
| Original test suite | The repository had no test script before migration. |
| Planner suite | 20 Node tests passed. Coverage includes missing and ambiguous inputs, budget caps, routing, unavailable providers, opening hours, malformed proposals, native Gemini tool serialization, bounded revision, read-only access, conditional writes and scoped chat edits. |
| Browser integration | One headless Chrome test passed through the four-step wizard, saved a trip, edited Day 2, checked Day 1, reloaded and displayed the persisted conversation. Firebase and provider responses were isolated fixtures. |
| ESLint | Passed across the project. |
| TypeScript | Passed for the planner backend, shared modules and client streaming reader. The pre-existing React application remains JavaScript. |
| Production build | Passed. Vite reports a main JavaScript chunk above 500 kB. |
| Fresh dependency install | Windows npm ci succeeded using cached packages and the final lockfile. The isolated install also passed all 20 planner tests and built the frontend. |
| Credentials | The configured Gemini, Geoapify and Unsplash credential values were absent from the emitted browser assets. The ignored local environment file uses the new server variable names. |
| Startup | The Vite API integration and standalone Node API each reported listening locally. The runner denied a separate HTTP loopback probe. The HTTP handler and stream parser were exercised in-process. |

The browser workflow used the actual React screens and orchestration with isolated service boundaries. Live Gemini and travel services, a deployed Firebase ruleset and an authenticated production Firestore write remain unverified. No production data or deployments were changed.
