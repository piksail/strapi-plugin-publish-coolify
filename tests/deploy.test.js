const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

function loadTypeScript(relativePath, requireModule = require) {
  const filename = path.join(__dirname, "..", relativePath);
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "require", "module", compiled)(
    module.exports,
    requireModule,
    module,
  );
  return module.exports;
}

const serviceModule = loadTypeScript(
  "server/src/services/service.ts",
  (name) =>
    name === "node:timers/promises"
      ? { setTimeout: async () => {} }
      : require(name),
);
const createService = serviceModule.default;
const createController = loadTypeScript(
  "server/src/controllers/controller.ts",
  (name) => name === "../services/service" ? serviceModule : require(name),
).default;
const { getDeployErrorDetails } = loadTypeScript(
  "admin/src/utils/getDeployErrorDetails.ts",
);

function createStrapi(config, onLog = () => {}) {
  const errors = [];
  const warnings = [];
  const info = [];
  const events = [];
  const history = {
    async create({ data }) {
      const event = { id: events.length + 1, createdAt: new Date().toISOString(), ...data };
      events.push(event);
      return event;
    },
    async update({ where, data }) {
      return Object.assign(events.find(({ id }) => id === where.id), data, {
        updatedAt: new Date().toISOString(),
      });
    },
    async findMany({ limit }) {
      return events.slice().reverse().slice(0, limit);
    },
  };
  const strapi = {
    config: { get: () => config },
    db: { query: (uid) => {
      assert.equal(uid, "plugin::publish-coolify.publish-event");
      return history;
    } },
    log: {
      error: (message) => {
        errors.push(message);
        onLog(message);
      },
      warn: (message) => {
        warnings.push(message);
        onLog(message);
      },
      info: (message) => {
        info.push(message);
        onLog(message);
      },
    },
    plugin: () => ({ service: () => service }),
  };
  const service = createService({ strapi });
  return { strapi, service, errors, warnings, info, history };
}

const adminState = { user: { id: 12, firstname: "Test", lastname: "Editor" } };

const config = {
  coolifyApiUrl: "https://coolify.example/api/v1",
  coolifyAppUuid: "app-uuid",
  coolifyToken: "test-token",
};

const restartConfig = {
  coolifyApiUrl: `${config.coolifyApiUrl}/`,
  coolifyToken: config.coolifyToken,
  publishMode: "restart-service-application",
  coolifyServiceUuid: "stack-uuid",
  coolifyServiceAppUuid: "astro-uuid",
};

test("restart mode queues only the configured Compose application, without deployment tracking", async (t) => {
  const fetch = t.mock.method(global, "fetch", async () =>
    Response.json({ message: "Service application restart request queued." }),
  );
  const { strapi, info } = createStrapi(restartConfig);
  const controller = createController({ strapi });
  const settings = {};
  controller.publishMode(settings);
  assert.deepEqual(settings.body, { mode: "restart-service-application" });

  const ctx = { state: adminState };
  await controller.deploy(ctx);
  assert.equal(ctx.status, 200);
  const { timestamp, ...receipt } = ctx.body;
  assert.ok(Number.isFinite(Date.parse(timestamp)));
  assert.deepEqual(receipt, {
    success: true,
    message: "Restart queued successfully",
  });
  const history = { query: {} };
  await controller.listDeployments(history);
  assert.equal(history.status, 409);

  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(
    url,
    "https://coolify.example/api/v1/services/stack-uuid/applications/astro-uuid/restart",
  );
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, "Bearer test-token");
  assert.deepEqual(info, [
    "Coolify service stack-uuid, application astro-uuid: restart queued",
  ]);
});

test("invalid restart targets or modes fail closed even with a deploy UUID set", async (t) => {
  const fetch = t.mock.method(global, "fetch", async () => {
    assert.fail("Invalid configuration should not make a Coolify request");
  });
  for (const [overrides, message] of [
    [{ coolifyServiceAppUuid: "" }, /COOLIFY_SERVICE_APP_UUID/],
    [{ coolifyServiceAppUuid: ".." }, /COOLIFY_SERVICE_APP_UUID/],
    [{ publishMode: "restart" }, /COOLIFY_PUBLISH_MODE/],
  ]) {
    const { strapi, errors } = createStrapi({
      ...restartConfig,
      coolifyAppUuid: config.coolifyAppUuid,
      ...overrides,
    });
    const ctx = { state: adminState };
    await createController({ strapi }).deploy(ctx);
    assert.equal(ctx.status, 500);
    assert.equal(ctx.body.success, false);
    assert.match(ctx.body.error.message, message);
    assert.ok(errors[0].includes(ctx.body.error.message));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("publish history returns both restart outcomes with the authenticated actor and request time", async (t) => {
  const replies = [
    Response.json({ message: "Restart queued" }),
    Response.json({ message: "Not found" }, { status: 404 }),
  ];
  t.mock.method(global, "fetch", async () => replies.shift());
  const { strapi } = createStrapi(restartConfig);
  const controller = createController({ strapi });

  await controller.deploy({ state: adminState, request: { body: { actor: "Forged" } } });
  await controller.deploy({ state: { user: { id: 8, username: "editor" } } });
  const history = {};
  await controller.listPublishEvents(history);

  assert.deepEqual(history.body.events.map(({ actor, outcome }) => ({ actor, outcome })), [
    { actor: "editor", outcome: "failed" },
    { actor: "Test Editor", outcome: "queued" },
  ]);
  assert.ok(history.body.events.every(({ createdAt }) => Number.isFinite(Date.parse(createdAt))));
});

test("history write failures never turn a queued restart into a failed publish or allow an unrecorded request", async (t) => {
  const fetch = t.mock.method(global, "fetch", async () => Response.json({ message: "Restart queued" }));
  const { strapi, history, errors } = createStrapi(restartConfig);
  const controller = createController({ strapi });
  t.mock.method(history, "update", async () => { throw new Error("Cannot update history"); });
  const queued = { state: adminState };
  await controller.deploy(queued);
  assert.equal(queued.status, 200);
  assert.equal(queued.body.historyRecorded, false);
  assert.match(errors[0], /Could not record queued/);
  const list = {};
  await controller.listPublishEvents(list);
  assert.equal(list.body.events[0].outcome, "requested");

  t.mock.method(history, "create", async () => { throw new Error("Cannot create history"); });
  const unavailable = { state: adminState };
  await controller.deploy(unavailable);
  assert.equal(unavailable.status, 500);
  assert.equal(fetch.mock.callCount(), 1);
});

const markerUrl = "https://frontend.example/build.json";

test("restart verification reads a baseline before publishing and observes a fresh marker in the background", async (t) => {
  const { strapi, history } = createStrapi({ ...restartConfig, publishMarkerUrl: markerUrl });
  const originalUpdate = history.update;
  const finished = Promise.withResolvers();
  t.mock.method(history, "update", async (params) => {
    const result = await originalUpdate(params);
    if (result.outcome === "fresh-build") finished.resolve();
    return result;
  });
  const unblockFreshMarker = Promise.withResolvers();
  const checks = [];
  const fetch = t.mock.method(global, "fetch", async (url, options) => {
    if (options.method === "POST") {
      assert.equal(checks.length, 1);
      return Response.json({ message: "Restart queued" });
    }
    assert.equal(options.redirect, "manual");
    assert.equal(options.cache, "no-store");
    assert.equal(url.origin + url.pathname, markerUrl);
    checks.push(url.searchParams.get("_publish_check"));
    if (checks.length === 2) return new Response(null, { status: 503 });
    if (checks.length === 4) await unblockFreshMarker.promise;
    return Response.json({ buildId: checks.length === 4 ? "new" : "old" });
  });
  const controller = createController({ strapi });
  const ctx = { state: adminState };
  await controller.deploy(ctx);
  assert.equal(ctx.status, 200);
  const list = {};
  await controller.listPublishEvents(list);
  assert.equal(list.body.events[0].outcome, "verifying");

  unblockFreshMarker.resolve();
  await finished.promise;
  await controller.listPublishEvents(list);
  assert.equal(list.body.events[0].outcome, "fresh-build");
  assert.equal(fetch.mock.callCount(), 5);
  assert.equal(new Set(checks).size, 4);
});

test("a Keycloak redirect prevents verification but does not stop the restart", async (t) => {
  const fetch = t.mock.method(global, "fetch", async (_url, options) => {
    if (options.method === "POST") return Response.json({ message: "Restart queued" });
    assert.equal(options.redirect, "manual");
    return Response.redirect("https://login.example/");
  });
  const { strapi } = createStrapi({ ...restartConfig, publishMarkerUrl: markerUrl });
  const controller = createController({ strapi });
  const ctx = { state: adminState };
  await controller.deploy(ctx);
  assert.equal(ctx.status, 200);
  const list = {};
  await controller.listPublishEvents(list);
  assert.equal(list.body.events[0].outcome, "unconfirmed");
  assert.equal(fetch.mock.callCount(), 2);
});

test("a verification that outlives its deadline is displayed as unconfirmed", async (t) => {
  const { strapi, history } = createStrapi(restartConfig);
  t.mock.method(history, "findMany", async () => [{
    id: 1, actor: "Editor", outcome: "verifying", createdAt: new Date(0).toISOString(),
    updatedAt: new Date(Date.now() - serviceModule.MARKER_WAIT_MS - 1).toISOString(),
  }]);
  const list = {};
  await createController({ strapi }).listPublishEvents(list);
  assert.equal(list.body.events[0].outcome, "unconfirmed");
});

test("restart errors reach Strapi without falling back to deployment or leaking the token", async (t) => {
  const replies = [
    Response.json({ message: "Not found: test-token" }, { status: 404 }),
    Response.json({ deployments: [] }),
  ];
  const fetch = t.mock.method(global, "fetch", async () => replies.shift());
  const { strapi, errors, info } = createStrapi(restartConfig);
  const controller = createController({ strapi });
  const notFound = { state: adminState };
  await controller.deploy(notFound);
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body.success, false);
  assert.match(notFound.body.error.message, /Not found: \[redacted\]/);
  assert.doesNotMatch(errors[0], /test-token/);

  const malformed = { state: adminState };
  await controller.deploy(malformed);
  assert.equal(malformed.status, 502);
  assert.equal(malformed.body.success, false);
  assert.match(malformed.body.error.message, /invalid restart response/);
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(info, []);
});

test(
  "deploy queues with POST and forwards only new visible logs to Strapi",
  { timeout: 1000 },
  async (t) => {
    const receipt = {
      deployments: [{ resource_uuid: "app-uuid", deployment_uuid: "dep-1" }],
    };
    const firstLogs = [{ output: "Building", hidden: false, type: "stdout" }];
    const finalLogs = [
      ...firstLogs,
      { output: "do not log", hidden: true, type: "stderr" },
      { output: "Build error: test-token", hidden: false, type: "stderr" },
    ];
    const replies = [
      receipt,
      { status: "in_progress", logs: JSON.stringify(firstLogs) },
      { status: "failed", logs: JSON.stringify(firstLogs) },
      { status: "failed", logs: JSON.stringify(finalLogs) },
    ];
    const fetch = t.mock.method(global, "fetch", async () =>
      Response.json(replies.shift()),
    );
    let resolve;
    const finished = new Promise((done) => {
      resolve = done;
    });
    const { strapi, info, errors, warnings } = createStrapi(
      config,
      (message) => {
        if (message === "Coolify deployment dep-1: failed") resolve();
      },
    );
    const ctx = {};
    await createController({ strapi }).deploy(ctx);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(
      url,
      "https://coolify.example/api/v1/deploy?uuid=app-uuid&force=false",
    );
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    assert.equal(ctx.status, 200);
    assert.equal(ctx.body.success, true);
    assert.equal(ctx.body.deploymentUuid, "dep-1");
    await finished;
    for (const call of fetch.mock.calls.slice(1)) {
      assert.equal(
        call.arguments[0],
        "https://coolify.example/api/v1/deployments/dep-1",
      );
      assert.equal(
        call.arguments[1].headers.Authorization,
        "Bearer test-token",
      );
    }
    assert.equal(fetch.mock.callCount(), 4);
    assert.deepEqual(info, [
      "Coolify deployment dep-1: queued",
      "Coolify deployment dep-1: Building",
    ]);
    assert.deepEqual(warnings, [
      "Coolify deployment dep-1: Build error: [redacted]",
    ]);
    assert.deepEqual(errors, ["Coolify deployment dep-1: failed"]);
  },
);

test("a 200 without a deployment UUID is reported as a queueing failure", async (t) => {
  const fetch = t.mock.method(global, "fetch", async () =>
    Response.json({
      deployments: [
        {
          resource_uuid: "app-uuid",
          message: "Unauthorized to deploy this application.",
        },
      ],
    }),
  );
  const { strapi, errors } = createStrapi(config);
  const ctx = {};
  await createController({ strapi }).deploy(ctx);
  assert.equal(ctx.status, 502);
  assert.equal(ctx.body.success, false);
  assert.match(ctx.body.error.message, /Unauthorized to deploy/);
  assert.ok(errors[0].includes(ctx.body.error.message));
  assert.equal(fetch.mock.callCount(), 1);
});

test(
  "Strapi can respond before logs arrive and abort the poll on shutdown",
  { timeout: 1000 },
  async (t) => {
    let pollSignal;
    const fetch = t.mock.method(global, "fetch", async (_, options) => {
      if (options.method === "POST") {
        return Response.json({
          deployments: [
            { resource_uuid: "app-uuid", deployment_uuid: "dep-1" },
          ],
        });
      }
      pollSignal = options.signal;
      return new Promise((_, reject) => {
        pollSignal.addEventListener("abort", () => reject(pollSignal.reason), {
          once: true,
        });
      });
    });
    const { strapi, service, errors } = createStrapi(config);
    try {
      const ctx = {};
      await createController({ strapi }).deploy(ctx);
      assert.equal(ctx.status, 200);
      assert.equal(pollSignal.aborted, false);
    } finally {
      service.stopTrackingDeployments();
    }
    await new Promise(setImmediate);
    assert.equal(pollSignal.aborted, true);
    assert.equal(fetch.mock.callCount(), 2);
    assert.deepEqual(errors, []);
  },
);

test("the deployment history does not expose log or configuration contents", async (t) => {
  t.mock.method(global, "fetch", async () =>
    Response.json({
      count: 1,
      deployments: [
        {
          id: 1,
          finished_at: "2026-11-25 18:00:00",
          logs: "internal output",
          configuration_snapshot: { internal: "config" },
          configuration_diff: { internal: "change" },
        },
      ],
    }),
  );
  const { service } = createStrapi(config);
  assert.deepEqual(await service.listDeployments(), {
    count: 1,
    deployments: [{ id: 1, finished_at: "2026-11-25T18:00:00.000000Z" }],
  });
});

test("deploy logs and returns the Coolify error, including its status", async () => {
  const originalFetch = global.fetch;
  const details = '{"message":"This endpoint has changed to a POST request."}';
  global.fetch = async () => new Response(details, { status: 405 });
  try {
    const { strapi, errors } = createStrapi(config);
    const ctx = {};
    await createController({ strapi }).deploy(ctx);
    assert.equal(ctx.status, 405);
    assert.equal(
      ctx.body.error.message,
      `Coolify deploy request failed: ${details}`,
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Deploy controller error:/);
    assert.ok(errors[0].includes(details));
    assert.equal(
      getDeployErrorDetails({ response: { data: ctx.body } }),
      ctx.body.error.message,
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("deploy logs configuration errors and the UI falls back for missing details", async () => {
  const { strapi, errors } = createStrapi({ ...config, coolifyToken: "" });
  const ctx = {};
  await createController({ strapi }).deploy(ctx);
  assert.equal(ctx.status, 500);
  assert.match(ctx.body.error.message, /COOLIFY_TOKEN/);
  assert.ok(errors[0].includes(ctx.body.error.message));
  assert.equal(getDeployErrorDetails(new Error("network error")), undefined);
  assert.equal(
    getDeployErrorDetails({ response: { data: { error: {} } } }),
    undefined,
  );
});
