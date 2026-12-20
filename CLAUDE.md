# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

The website of Void Manager: a marketing page and the web app. It is a static site (Vite), deployed to the Azure Static Web App `void-manager-web` on push to `main` (see README.md).

The web app has two pages. **Viewer** shows the voids of the user's projects in a list and in 3D, next to IFC or Forma models, with status changes and comments. **Organization** shows the members, invitations, requests to join and projects of the user's organization. All data comes from the Void Manager API (ASP.NET Core, repository `digitaldave-dw/VoidManagerWeb`) at `VITE_API_URL`. The viewer no longer opens a local `.db` file. IFC files the user picks are read in the browser.

**The way in:** signed out → sign in with Microsoft → no projects and no organization → Welcome: accept an invitation, ask to join the organization of the same company, or create one. No email is sent: an invitation appears when the person signs in with the invited address.

**Projects** come from the Revit add-in (added by someone with an administrative role in them there) or are created on the Organization page by the owner or an admin. A created project has no voids, only models; adding the Revit project of the same name later merges the two.

The documents in `docs/` are from the first, local version of the viewer and describe its `.db` design.

Full implementation plan: `C:\Users\taco\.claude\plans\Void manager website plan.md`

## Stack

| Concern | Library |
|---|---|
| Build | Vite + React + TypeScript |
| Routing | React Router (`HashRouter` for GH Pages) |
| 3D / IFC | `@thatopen/components` + `@thatopen/fragments` + `web-ifc` |
| Datagrid | AG Grid Community |
| Server-state | TanStack Query |
| Client state | Zustand |
| Data | Void Manager API over `fetch`, with the sign-in cookie (`credentials: 'include'`) |

## Commands

```bash
npm run dev          # dev server
npm run build        # production build → dist/
npm run preview      # serve dist/ locally
npm run test         # Vitest unit tests
npm run test:e2e     # Playwright E2E tests (starts the dev server itself)
npx tsc --noEmit     # type-check without emitting
```

## Testing strategy

**Vitest** — unit tests for pure logic (no browser needed):
- `revitGuid.ts` conversion (test against known UniqueId→IfcGuid pairs)
- `schema.ts` / status enum validation
- the API clients (`ApiRepository`, `OrganizationApi`, `SessionApi`, …) with a fake `fetch`
- `ifcIndex` lookup logic with mock data

**Playwright** — E2E for all UI behavior:
- Route navigation (`/`, `/#/viewer`)
- Signing in and onboarding (`onboarding.spec.ts`): the API's answers are faked with `page.route`, so no API is needed
- Specs that need real answers run on the API in Sample mode and skip themselves without `E2E_API=1`; `e2e/sampleApi.ts` says how to start it. That API keeps changes in memory: restart it for a clean run
- IFC files: `setInputFiles` on the hidden file input, with the gitignored `fixtures/`
- AG Grid row selection, status dropdown editing, cell value assertions

**What cannot be automated:**
- 3D canvas visual correctness (WebGL) — assert canvas exists + nonzero dimensions + zero console errors as a proxy
- The real Microsoft and Autodesk sign-in

## Self-verification cycle

Before asking the user to review any milestone, run all of the following and fix failures:

1. `npx tsc --noEmit` — zero type errors
2. `npm run build` — clean production build
3. `npm run test` — all Vitest unit tests pass
4. API in Sample mode + `E2E_API=1 npm run test:e2e` — all Playwright tests pass
5. Check browser console during key E2E flows — zero unhandled errors
6. Report to user with Playwright HTML report (`playwright-report/index.html`) as evidence

## Architecture

```
src/
  components/     # TopBar, SessionControl (sign in/out), PageShell
  pages/          # Home, Viewer, Organization, Invitation
  features/
    start/        # before the viewer: SignInScreen, connection error, Onboarding (Welcome)
    viewer/       # That Open world, IFC/fragments loading, void boxes, picking
    voids/        # void list, filters, void panel
    comments/     # comments on a void
    browser/      # model browser and element properties
    forma/        # pick models from Autodesk Forma
    models/       # the project's shared models
    status/       # labels and colours of the approval statuses
  data/
    VoidRepository.ts      # interface: the viewer reads voids through this only
    ApiRepository.ts       # its implementation on the Void Manager API; ApiError, errorText
    OrganizationApi.ts     # /api/me, organizations, invitations, requests to join
    SessionApi.ts          # Microsoft sign-in
    FormaApi.ts, ModelApi.ts  # models from Autodesk Forma, and the project's shared models
    schema.ts              # the approval statuses
  store/          # Zustand: the selection shared by list and 3D
```

## Domain model (VoidManagerCore)

Hierarchy: `Project → Building → Story → (VoidCircle[], VoidRectangle[])`.

Void fields relevant to the grid: `ID`, `ExternalId`, `StatusOfApproval`, `AssignedTo`, `Location` (Point3D X/Y/Z mm), `Direction` (Vector3D), `Thickness`, `Width`/`Height`/`Diameter`, `HostID`, `SequenceName`, plus `SuperSubHostIntersections` → `HostElementSuper`/`HostElementSub` (each has `ExternalId`, `Name`, `Category`, `Model`).

**Approval status exact strings** (must match precisely — VmoViewer/Revit add-in won't recognize edits otherwise):
`concept`, `open for review`, `approved`, `rejected`, `released for execution`, `executed`

## Critical pitfalls

- **Identifier semantics are tricky.** Void `ExternalId` may be a Revit ElementId int *or* a GUID depending on code path. Host `ExternalId` is the Revit UniqueId. IFC `GlobalId` is a derived 22-char IfcGuid (not the raw UniqueId). Resolve against real voids + the matching IFC before assuming any match strategy.
- **`SharedArrayBuffer` / cross-origin isolation.** GitHub Pages can't set COOP/COEP headers. Use single-threaded `web-ifc` or `coi-serviceworker`. Pin `web-ifc` WASM version so worker and WASM match.
- **Sign-in cookie.** The API sets it, so the website and the API must share an address or domain: browsers block third-party cookies. On Azure the API therefore shows the website on its own address (`WebApp:Origin` in the API), and `VITE_APP_URL` sends visitors of the static web app there. `SignInScreen` explains this to a user who comes back still signed out.
- **SPA routing.** Use `HashRouter` or add a `404.html` copy of `index.html` so `/viewer` doesn't 404 on hard refresh.
- **Coordinate space.** DB `Location` is Revit internal coords in mm; IFC uses its own units + placement. Fallback void meshes need unit scale + offset transform.
- **Status casing.** Status strings are lowercase with spaces — store and compare exactly as listed above.
