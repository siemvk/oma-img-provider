# OMA Image Provider

Home Assistant add-on repository for a small Bun service that caches a single Unsplash image and exposes it over HTTP.

## What it does

The add-on refreshes the image once on startup and then again every day at the configured UTC time. It serves:

- `GET /image-url` for the raw image URL
- `GET /image` for the cached metadata JSON
- `GET /` for a simple HTML preview
- `GET /health` for a basic health check

## Home Assistant setup

1. Copy the repository URL into Home Assistant via Settings, Add-ons, Add-on Store, then the repository menu.
2. Install the add-on from the local repository entry.
3. Set `access_key` to your Unsplash API access key.
4. Optionally set `unsplash_query`, `unsplash_collection`, or the daily refresh time.
5. Start the add-on and call `http://homeassistant.local:3000/image-url` from your HA automation or dashboard.

## Repository layout

- `repository.yaml` identifies this as a Home Assistant add-on repository.
- `image_provider/` contains the add-on itself.

## Notes

- The add-on keeps the latest image URL on disk so it survives restarts.
- If the Unsplash request fails at startup, the server still comes up and will keep serving the last cached image if one exists.