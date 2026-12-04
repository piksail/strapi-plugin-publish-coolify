# Strapi Plugin Publish Coolify

A Strapi plugin that integrates with [Coolify](https://coolify.io/) to deploy or restart your static site frontend directly from the Strapi admin panel.

## Installation

The plugin requires Node.js 22 or newer.

```bash
pnpm add @piksail/strapi-plugin-publish-coolify
```

## Configuration

### Environment Variables

Both modes use these environment variables:

```bash
COOLIFY_TOKEN=your_coolify_api_token
COOLIFY_API_URL=https://your-coolify-instance.com/api/v1
```

### Deploy mode (default)

Leave `COOLIFY_PUBLISH_MODE` unset or set it to `deploy` and configure the standalone application UUID:

```bash
COOLIFY_APP_UUID=your_application_uuid
```

The plugin queues deployments with [`POST /api/v1/deploy`](https://coolify.io/docs/api/endpoints/deployments/deploy-by-tag-or-uuid)
and reports request errors in Strapi's admin panel and server logs. Once queued,
Strapi polls [`GET /api/v1/deployments/{uuid}`](https://coolify.io/docs/api/endpoints/deployments/get-deployment-by-uuid)
in the background and forwards new, non-hidden build output to its server logs.
This runs until a terminal deployment status, Strapi shutdown, or one hour.
The Coolify token needs `deploy` and `read`, plus `read:sensitive` access to
the application on Coolify versions that restrict access to deployment
logs. Restrict access to Strapi logs: visible build output may still contain
sensitive information printed by the build itself.

### Restart one Compose frontend container

Use this mode when the frontend (for example, Astro) regenerates static pages
from Strapi on startup. It does not pull a new image or redeploy the stack.

```bash
COOLIFY_PUBLISH_MODE=restart-service-application
COOLIFY_SERVICE_UUID=your_compose_stack_uuid
COOLIFY_SERVICE_APP_UUID=your_frontend_service_application_uuid
```

Use the UUID of the Compose stack and the UUID of the **frontend entry inside
that stack**.
To find the frontend UUID, list `GET /api/v1/services/{uuid}/applications`
with a token that has `read` access, then find the entry by its Compose service
name (for example, `astro`).

The button calls only
[`POST /api/v1/services/{uuid}/applications/{app_uuid}/restart`](https://coolify.io/docs/api/endpoints/service-applications/post-restart-service-application-by-service-and-app-uuid).

In restart mode, **Publish History** shows the last 50 requests recorded in the
Strapi database, including who requested the restart, when, and its outcome.
**Restart queued** means Coolify accepted the request, not that the frontend
rebuilt successfully. If the result could not be recorded, the event remains
**Requested (outcome not recorded)**. Earlier requests are not backfilled.

For optional build verification in restart mode, set `PUBLISH_MARKER_URL` on
Strapi to a regular HTTPS URL returning `{"buildId":"unique-build-id"}`. Use a
new ID only after a successful build, and ensure the endpoint is reachable
without an interactive login. Strapi never follows redirects and makes no
marker requests when the setting is blank.

Strapi reads the baseline before requesting the restart, then checks in the
background for up to five minutes. **New build serving** means the marker
changed; it does not identify which action caused the build. If the baseline
was unavailable or the marker did not change, the row shows **New build not
confirmed**, not a failed restart.

## Development

Local development and the release workflow use the Node.js 24 version pinned
in [`.nvmrc`](.nvmrc). Run `nvm use` before building locally if you use nvm.

```bash
# Change version in package.json to "dev" or any other tag you want to use for local development
# context is current plugin directory
pnpx nodemon --watch dist --exec "pnpm run build && npx yalc push"

# In another terminal, in a Strapi project directory
npx yalc add --link @piksail/strapi-plugin-publish-coolify@dev && pnpm install
```
