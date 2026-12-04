export default {
  default: {
    webhookUrl: process.env.SSG_WEBHOOK_URL || "",
    coolifyToken: process.env.COOLIFY_TOKEN || "",
    coolifyApiUrl: process.env.COOLIFY_API_URL || "",
    coolifyAppUuid: process.env.COOLIFY_APP_UUID || "",
    publishMode: process.env.COOLIFY_PUBLISH_MODE ?? "deploy",
    coolifyServiceUuid: process.env.COOLIFY_SERVICE_UUID || "",
    coolifyServiceAppUuid: process.env.COOLIFY_SERVICE_APP_UUID || "",
    publishMarkerUrl: process.env.PUBLISH_MARKER_URL || "",
  },
  validator() {},
};
