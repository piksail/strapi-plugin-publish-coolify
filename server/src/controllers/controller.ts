import type { Core } from "@strapi/strapi";

const controller = ({ strapi }: { strapi: Core.Strapi }) => ({
  index(ctx) {
    ctx.body = strapi
      .plugin("publish-coolify")
      // the name of the service file & the method.
      .service("service")
      .getWelcomeMessage();
  },

  publishMode(ctx) {
    try {
      ctx.body = {
        mode: strapi.plugin("publish-coolify").service("service").getPublishMode(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      strapi.log.error(`Publish mode configuration error: ${message}`);
      ctx.internalServerError(message);
    }
  },

  async deploy(ctx) {
    try {
      const result = await strapi
        .plugin("publish-coolify")
        .service("service")
        .triggerDeploy();

      ctx.body = result;
      ctx.status = 200;
    } catch (err) {
      strapi.log.error(
        `Deploy controller error: ${err instanceof Error ? err.stack || err.message : String(err)}`,
      );
      const status =
        err instanceof Error &&
        "status" in err &&
        typeof err.status === "number"
          ? err.status
          : 500;
      const message = err instanceof Error ? err.message : "Unknown error";
      ctx.body = {
        success: false,
        error: {
          status,
          name: "DeploymentError",
          message,
        },
      };
      ctx.status = status;
    }
  },

  async listDeployments(ctx) {
    try {
      const skip = parseInt(ctx.query.skip as string) || 0;
      const take = parseInt(ctx.query.take as string) || 10;

      const deployments = await strapi
        .plugin("publish-coolify")
        .service("service")
        .listDeployments(skip, take);

      ctx.body = deployments;
      ctx.status = 200;
    } catch (err: any) {
      strapi.log.error("List deployments controller error:", err);
      ctx.body = {
        success: false,
        error: "Failed to fetch deployments",
        details: err instanceof Error ? err.message : "Unknown error",
      };
      // Preserve the original HTTP status if available, otherwise default to 500
      ctx.status = err.status || 500;
    }
  },
});

export default controller;
