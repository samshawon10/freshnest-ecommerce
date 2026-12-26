import { expect, it } from "vitest";
import { approvedSeedUri } from "../src/seed-target";
const host = "cluster0.example.mongodb.net";
const atlas = "mongodb+srv://" + host + "/freshnest_dev";
const local = "mongodb://127.0.0.1:27017/freshnest_dev?replicaSet=rs0";
const check = (uri: string, mode = "development", approved = host) =>
  !!approvedSeedUri({
    NODE_ENV: mode,
    MONGODB_URI: uri,
    SEED_ATLAS_HOST: approved,
  });
it("allows only approved development destinations", () => {
  expect(check(local)).toBe(true);
  expect(check(atlas + "?retryWrites=true&w=majority&appName=FreshNest")).toBe(
    true,
  );
  expect(check(atlas, "production")).toBe(false);
  expect(check(local, "production")).toBe(false);
  expect(check(atlas, "development", "")).toBe(false);
  expect(check(atlas, "development", "other.example.mongodb.net")).toBe(false);
});
it("rejects unsafe overrides, missing names and lookalike targets", () => {
  for (const uri of [
    atlas + "/other",
    atlas.replace("freshnest_dev", ""),
    atlas.replace("freshnest_dev", "production"),
    local.replace("freshnest_dev", "freshnest_prod"),
    local.replace("127.0.0.1", "localhost.example.com"),
    atlas + "?tls=false",
    atlas + "?tlsInsecure=true",
    atlas + "?dbName=production",
    atlas.replace(host, host + ".example.net"),
    "bad uri",
  ]) {
    expect(check(uri)).toBe(false);
  }
});
