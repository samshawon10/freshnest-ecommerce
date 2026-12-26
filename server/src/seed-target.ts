import mongoose from "mongoose";

const approvedDatabase = "freshnest_dev";

export function approvedSeedUri(env: NodeJS.ProcessEnv) {
  const uri = env.MONGODB_URI ?? "";
  try {
    const url = new URL(uri);
    const host = url.hostname.toLowerCase();
    const local =
      url.protocol === "mongodb:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(host);
    const atlas =
      url.protocol === "mongodb+srv:" &&
      /^[a-z0-9-]+\.[a-z0-9-]+\.mongodb\.net$/.test(host) &&
      host === env.SEED_ATLAS_HOST?.toLowerCase();
    const allowed = atlas
      ? [
          "appName",
          "retryWrites",
          "w",
          "authSource",
          "tls",
          "readPreference",
          "maxPoolSize",
        ]
      : ["replicaSet", "authSource", "directConnection"];
    if (
      env.NODE_ENV !== "development" ||
      (!local && !atlas) ||
      url.pathname !== "/" + approvedDatabase ||
      url.hash ||
      [...url.searchParams.keys()].some((k) => !allowed.includes(k))
    )
      return;
    // Check the actual driver's interpretation before Mongoose can create indexes.
    const opts = new mongoose.mongo.MongoClient(uri).options;
    if (opts.dbName !== approvedDatabase) return;
    if (atlas && (opts.srvHost !== host || !opts.tls)) return;
    if (
      local &&
      (opts.hosts.length !== 1 ||
        opts.hosts[0].host !== host.replace(/[\[\]]/g, ""))
    )
      return;
    return uri;
  } catch {
    // Connection string parse errors may include credentials.
    return;
  }
}
