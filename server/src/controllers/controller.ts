import type { Core } from "@strapi/strapi";

const publishEventUid = "plugin::publish-coolify.publish-event";

type AdminActor = {
  id: number;
  firstname?: string | null;
  lastname?: string | null;
  username?: string | null;
};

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
      const service = strapi.plugin("publish-coolify").service("service");
      if (service.getPublishMode() !== "restart-service-application") {
        ctx.body = await service.triggerDeploy();
        ctx.status = 200;
        return;
      }

      const user: AdminActor | undefined = ctx.state?.user;
      if (typeof user?.id !== "number") {
        return ctx.unauthorized();
      }

      const actor =
        [user.firstname, user.lastname].filter(Boolean).join(" ").trim() ||
        user.username?.trim() ||
        `#${user.id}`;
      const history = strapi.db.query(publishEventUid);
      let id: number;
      try {
        ({ id } = await history.create({ data: { actor, outcome: "requested" } }));
      } catch (error) {
        strapi.log.error(`Could not create publish event: ${String(error)}`);
        throw new Error("Could not save publish request; no restart was sent");
      }
      const recordOutcome = async (outcome: "queued" | "failed") => {
        try {
          await history.update({ where: { id }, data: { outcome } });
          return true;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          strapi.log.error(`Could not record ${outcome} for publish event ${id}: ${message}`);
          return false;
        }
      };

      const result = await service.triggerDeploy().catch(async (error: unknown) => {
        await recordOutcome("failed");
        throw error;
      });
      const historyRecorded = await recordOutcome("queued");
      ctx.body = historyRecorded ? result : { ...result, historyRecorded };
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

  async listPublishEvents(ctx) {
    try {
      const service = strapi.plugin("publish-coolify").service("service");
      if (service.getPublishMode() !== "restart-service-application") {
        return ctx.notFound();
      }

      const events = await strapi.db.query(publishEventUid).findMany({
        select: ["id", "actor", "outcome", "createdAt"],
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        limit: 50,
      });
      ctx.body = {
        events: events.map(({ id, actor, outcome, createdAt }) => ({
          id, actor, outcome, createdAt,
        })),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      strapi.log.error(`Could not load publish history: ${message}`);
      ctx.internalServerError("Could not load publish history");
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
