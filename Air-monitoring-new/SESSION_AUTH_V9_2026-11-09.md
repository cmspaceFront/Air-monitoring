# V9 — Session token for secured ImageServer

**Target:** Experience Builder 1.14 widget `atmosphere-monitoring-widget-org`.

Changes compared to the previously fixed V9:
- New `src/runtime/utils/imageServerSessionAuth.ts` reads the current EXB user token through existing `readExbSessionToken()` (main session via `SessionManager.getInstance().getMainSession().token`; existing EXB auth-store fallbacks remain).
- All direct REST `fetch()` calls in gas, temperature, wind, animation and map helper modules use `fetchImageServer()`. This adds `token` to HTTPS requests **only** under `https://sgm.uzspace.uz/image/rest/services/<service>/ImageServer...`.
- Doesn't add token to arbitrary URLs, Portal REST, overlay proxies or document-download API. Supports GET and POST (without modifying request bodies, cancellation, or timeout settings).
- No hard-coded or logged token; reads the active session token for every request (handles session refresh without stale token cache).
- In `arcgisQuery.ts`, ArcGIS `498`/`499` no longer trigger pointless retries with the same credentials; all other prior reliability fixes remain unchanged.

Important: The ArcGIS session token must actually be valid for this ImageServer. If `499` remains, check whether `SessionManager.getMainSession()?.token` is present (only check boolean, never print token), correct Portal federation / server audience and whether ArcGIS SDK requests also fail. `498` means token invalid/expired. Neither a ZIP nor local code can fix server-side federation or account permissions.

Installation: replace the contents of the existing `client/your-extensions/widgets/atmosphere-monitoring-widget-org` folder (not `-org1`), run the standard Experience Builder client dev build, hard refresh the draft. The folder name must match `manifest.json.name`. Verify in Network > query > Payload: `token` should be present; do not share its value/screenshots with credentials exposed.
