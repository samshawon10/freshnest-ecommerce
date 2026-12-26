import { connect } from "./db.js";
import mongoose from "mongoose";
import { seedDevelopment } from "./fixtures.js";
import { approvedSeedUri } from "./seed-target.js";

const uri = approvedSeedUri(process.env);
if (!uri)
  throw Error(
    "Seed refused. Check development mode, freshnest_dev and the approved local or Atlas host.",
  );
const password = process.env.SEED_PASSWORD ?? "";
if (password.length < 12 || Buffer.byteLength(password) > 72)
  throw Error("Set a valid development SEED_PASSWORD.");
try {
  await connect(uri);
  if (mongoose.connection.name !== "freshnest_dev") throw Error();
  await seedDevelopment(password);
  console.log("Development seed complete");
} catch {
  console.error(
    "Seed failed. Check network, database permissions and unique fixture keys.",
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
