# TripCortex

TripCortex plans and saves trips with React, Gemini, Geoapify and Firebase. Choose a destination in the four-step wizard or describe a trip and review the extracted preferences. Saved trips include daily activities, directions, a group budget estimate and planning warnings. The owner can change one day from the itinerary or ask for a change in chat.

## Run locally

Use Node 22.12 or later, npm, a Firebase project with Google sign-in enabled and a Firestore database. Add localhost to Firebase Authentication's authorized domains.

```powershell
npm ci
Copy-Item .env.example .env   # For a new checkout with no .env
npm run dev
```

Fill in the environment variables before starting. Open the URL printed by Vite. The development and preview servers both serve the API. For an API-only process use `npm run api` (default port 3001). `GET /api/planner` returns process health. A health check does not contact external dependencies.

| Environment variable | Used for |
|---|---|
| `GEMINI_API_KEY` | Required server credential for planning and chat |
| `GEOAPIFY_API_KEY` | Required server credential for autocomplete, places and routing |
| `GEMINI_MODEL` | Optional Gemini model with native function calling and structured JSON. Defaults to gemini-2.5-flash |
| `UNSPLASH_ACCESS_KEY` | Optional server credential for photos. The existing image fallbacks work without it |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID` | Firebase public app configuration, also used by the API to verify callers and address Firestore |
| `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_MEASUREMENT_ID` | Copy the applicable public values from the Firebase web app configuration |
| `PORT` | Optional standalone API port |
| `TRIPCORTEX_BROWSER` | Optional executable path for the browser test |

Existing installations should rename the former `VITE_GOOGLE_GEMINI_API_KEY`, `VITE_GEOAPIFY_API_KEY` and `VITE_UNSPLASH_API_KEY` to the server variables above. Rotate keys previously included in deployed browser bundles. Firebase public app configuration stays in the frontend.

## Deploy

Deploy the repository as a Vite application on Vercel with Node functions enabled, build command `npm run build` and output directory `dist`. Configure the environment for each deployment, authorize the deployed domain in Firebase Authentication, and deploy the matching security rules to the same Firebase project:

```powershell
firebase deploy --only firestore:rules --project YOUR_PROJECT_ID
```

Roll out the API, frontend and rules together. Older clients wrote unversioned plans directly and cannot create new trips under the new rules. Check existing expense editor lists before relying on them for sharing. Invited editors can open shared trips and edit shared worksheets. The owner manages invitations in Expenses and can send the itinerary URL. Owner chat and itinerary changes are saved. Editors can ask read-only questions.

## Checks

```powershell
npm test
npm run test:browser
npm run lint
npm run typecheck
npm run build
```

The Node tests exercise the SDK, tools, validation, authorization, persistence protocol and streamed frontend response handling with fixtures. The browser test runs the React wizard, day editor and chat in headless Chromium with isolated Firebase and travel services. It locates standard Chrome/Chromium installations or uses `TRIPCORTEX_BROWSER`. Type checking covers the planner backend, shared calculations and streaming response reader. The production build covers the full React app.

The audit, final architecture, tool inventory, compatibility details and verification boundaries are in [the migration report](docs/planner-migration.md).
