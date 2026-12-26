import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import { connect } from "../src/db.js";

export async function isolatedDatabase(suite: "auth" | "test" | "browser") {
  if (
    mongoose.connection.readyState !== 0 ||
    process.env.NODE_ENV === "production" ||
    !(
      process.env.VITEST === "true" ||
      process.env.TEST_WORKER_INDEX !== undefined
    )
  )
    throw Error("Test runner required");
  const db = await MongoMemoryReplSet.create({
    binary: { version: "8.2.11" },
    replSet: { count: 1 },
  });
  try {
    const name = "freshnest_test_" + suite;
    const uri = db.getUri(name);
    const url = new URL(uri);
    if (
      url.hostname !== "127.0.0.1" ||
      !url.port ||
      url.pathname !== "/" + name ||
      !/^freshnest_test_(auth|test|browser)$/.test(name)
    )
      throw Error("Unsafe test target");
    await connect(uri);
    if (
      mongoose.connection.name !== name ||
      mongoose.connection.host !== "127.0.0.1" ||
      mongoose.connection.port !== Number(url.port)
    )
      throw Error("Unexpected test connection");
    return db;
  } catch (e) {
    await mongoose.disconnect();
    await db.stop();
    throw e;
  }
}
