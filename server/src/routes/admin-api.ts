export default [
  {
    method: "GET",
    path: "/publish-mode",
    handler: "controller.publishMode",
    config: {
      policies: [],
    },
  },
  {
    method: "POST",
    path: "/deploy",
    handler: "controller.deploy",
    config: {
      policies: [],
    },
  },
  {
    method: "GET",
    path: "/publish-events",
    handler: "controller.listPublishEvents",
    config: {
      policies: ["admin::isAuthenticatedAdmin"],
    },
  },
  {
    method: "GET",
    path: "/deployments",
    handler: "controller.listDeployments",
    config: {
      policies: [],
    },
  },
];
