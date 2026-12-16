# Forecast mode — test build v2 (frame refresh / original wind style)

This is the full original Atmosphere Monitoring 3D widget (Experience Builder 1.14.0) with an isolated Forecast workspace. Replace the widget directory in the existing Experience Builder client extension workspace, preserving your deployed config/access rules if different from this archive. No backend change, dependency install, or new port is needed. Rebuild/reload the widget using your normal Experience Builder workflow.

## Changes

- `src/runtime/forecast/`: standalone API/cache, georeferenced raster renderer, wind animation, palette, localizations and controls.
- `widget.tsx`: separate mode state and workspace; existing configuration `apiBaseUrl` reused.
- `components/MapSection.tsx`: clock button between the gas/methane selector group and the plus/overlay button; a single entry button in non-fullscreen layout.
- `components/WindAnimation.tsx`: optional suspension only while Forecast is open (legacy wind animation and playback stop; state remains intact).
- Original configs, settings, satellite raster code, old charts, GIS access rules, CSS and other original files are unchanged.

## Forecast behavior

- The existing API `https://api-airmonitoring.sgm.uzspace.uz/api/forecast` and `/{run_id}/{field}` are used. The configured base URL is authoritative; no fallback host/8122.
- Initial hour is the closest available hour to the current time. Time is shown in Tashkent UTC+5. Calendar dates and slider range derive from `times_utc`, not hard-coded dates.
- SO2, NO2, NO, CO, O3, HCHO, PM2.5, PM10. No NH3, CH4 or AERAI. Fixed visual scales in ug/m3; the upper tick means values at/above this cap, actual values are not clamped in the cursor.
- WRF weather raster selector (temperature, cloud cover, precipitation, humidity, pressure, wind speed), separate 10 m wind animation and optional pressure-level winds. Pressure levels are not 100 m wind. Cloud cover zero is transparent, precipitation zero is transparent. Weather raster replaces the selected pollutant raster; wind remains a separate overlay. Temperature is also shown in the cursor after loading.
- A separate MapView/SceneView is created only on entering Forecast, with a single MediaLayer updated locally. Geographic bounds from the manifest, nearest-cell Web Mercator row mapping for 2D, original geographic grid for 3D. Fit uses the valid SILAM footprint when available; weather fit uses the full WRF grid. NoData stays transparent. Administrative borders use the existing authenticated boundary loader.
- The historical UI remains mounted and hidden; its view/state is not repurposed or assigned forecast values. The forecast workspace is destroyed on exit. Existing historical 3D/basemap resources may remain resident while Forecast is open, so actual GPU memory and redraw speed must be checked in Experience Builder. No chart, legacy report, EMIT or historical ImageServer selectors in Forecast.
- Requests are made for whole weekly fields, decoded as little-endian Float32 using normal browser HTTP gzip decoding. In-flight deduplication, bounded shared 48 MiB LRU cache and background prefetch in batches of two. The workspace holds references to fields used in that session. After loading a field, moving the slider and identifying cells makes zero forecast HTTP requests. Wind uses the active original portal particle renderer algorithm (`globe/wind.ts`), adapted in `forecast/ForecastWind.ts` to local WRF arrays. The stationary camera projection is cached and the hourly U/V field is resampled without restarting particles or accessing historical wind services.
- Forecast is experimental, currently enabled only for users without a region lock to avoid introducing an access-control bypass. Regional clipping and server-side authorization for region-limited forecast access are not implemented by this frontend.

## Acceptance checklist in actual Experience Builder

1. Open historical portal, verify existing gas, date, graph, EMIT, wind, and report; click clock Forecast button.
2. In DevTools Network confirm catalog and selected weekly field return 200, correct CORS, and decoded body length 1,258,712 bytes for current test grid. Check both 2D and 3D, slider 0–168, valid range, cursor values, and NoData transparency. Drag slider; no extra forecast requests should occur after selected fields are loaded.
3. Toggle wind, choose 10 m/pressure level, choose weather layer; check that all use same timestamp and no old wind/temperature/chemical endpoints are used by Forecast.
4. Switch back by clicking active clock or pressing Escape. Historical settings and controls remain; no forecast view/timers remain.
5. If API returns 503, verify the existing domain from the actual browser network. Earlier Windows-server checks found intermittent/infrastructure-specific HTTPS access despite direct IP HTTP 200. No alternate host is hardcoded.

Local checks: TypeScript syntax transpilation of changed TS/TSX, strict compile of pure data/palette/locale modules, actual prepared data test for 52 hourly fields (8 gases, 6 weather rasters, surface U/V and 36 pressure wind fields), 169 time slots, float32 size, valid-cell samples, alpha transparency and cached request deduplication. The original archive does not contain the Experience Builder SDK/build environment; a complete Experience Builder build, visual validation and GPU benchmarks must be done in your environment.

## v2 update

Only `forecast/ForecastMap.tsx` and the new `forecast/ForecastWind.ts` change runtime behavior versus v1. The MediaLayer now replaces its ImageElement with a fresh canvas for each selected frame via the source elements collection; assigning `image` on the existing element in v1 could leave a stale GPU texture. Changes are coalesced via requestAnimationFrame. The map and MediaLayer stay alive. All eight pollutants have 169 distinct RGBA frame hashes on the supplied prepared test data; WRF 10 m and 850 hPa velocity sampling verified over all 169 hours each. This checks the data and frame preparation, not actual ArcGIS texture upload or frame rate. Full Experience Builder runtime validation is still required. Inspect `.af-map` data-forecast-hour and data-forecast-field in DevTools if the map freezes.
