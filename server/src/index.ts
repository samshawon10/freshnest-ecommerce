import { config } from "./security.js";
import { createApp } from "./app.js";
import { connect } from "./db.js";
import mongoose from "mongoose";
const parsed = config.safeParse(process.env);
if (!parsed.success) throw Error("Invalid environment. Check .env.example");
const c = parsed.data;
try {
  await connect(c.MONGODB_URI);
  const { server, io } = createApp(c);
  server.listen(c.PORT, () =>
    console.log("FreshNest API listening on " + c.PORT),
  );
  const shutdown = () =>
    io.close(() => {
      void mongoose.disconnect();
    });
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch {
  console.error("Database startup failed. Check URI and indexes.");
  await mongoose.disconnect();
  process.exitCode = 1;
}
