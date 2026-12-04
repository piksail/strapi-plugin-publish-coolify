export default {
  "publish-event": {
    schema: {
      kind: "collectionType",
      collectionName: "publish_coolify_events",
      info: {
        singularName: "publish-event",
        pluralName: "publish-events",
        displayName: "Coolify Publish Event",
      },
      options: { draftAndPublish: false },
      pluginOptions: {
        "content-manager": { visible: false },
        "content-type-builder": { visible: false },
      },
      attributes: {
        actor: { type: "text", required: true },
        outcome: {
          type: "enumeration",
          enum: ["requested", "queued", "failed", "verifying", "fresh-build", "unconfirmed"],
          required: true,
        },
      },
    },
  },
};
