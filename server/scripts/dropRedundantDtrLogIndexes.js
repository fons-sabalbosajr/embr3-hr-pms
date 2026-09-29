/**
 * DROP REDUNDANT dtrlogs INDEXES
 * ==============================
 *   node scripts/dropRedundantDtrLogIndexes.js           # show what would go
 *   node scripts/dropRedundantDtrLogIndexes.js --apply   # drop them
 *
 * Each index below is the leading key of a compound index that stays, so every
 * equality query it served is still served by the compound one:
 *
 *   DTR_ID_1           ← DTR_ID_1_Name_1_Time_1
 *   AC-No_1            ← AC-No_1_Time_1
 *   normalizedAcNo_1   ← normalizedAcNo_1_Time_-1
 *   normalizedName_1   ← normalizedName_1_Time_-1
 *
 * Together they were ~7 MB of a free-tier Atlas cluster capped at 512 MB. The
 * first, third and fourth were also removed from models/DTRLog.js, so deploy
 * that first — otherwise Mongoose rebuilds them on the next start.
 *
 * A compound index is only dropped when its covering index exists. Dropping an
 * index is allowed even while Atlas blocks writes for being over quota.
 */
import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/db.js";

const REDUNDANT = {
  DTR_ID_1: "DTR_ID_1_Name_1_Time_1",
  "AC-No_1": "AC-No_1_Time_1",
  normalizedAcNo_1: "normalizedAcNo_1_Time_-1",
  normalizedName_1: "normalizedName_1_Time_-1",
};

const MB = (n) => `${(Number(n || 0) / 1024 / 1024).toFixed(1)} MB`;

const main = async () => {
  const apply = process.argv.includes("--apply");
  await connectDB();
  const coll = mongoose.connection.db.collection("dtrlogs");

  const existing = new Set((await coll.indexes()).map((i) => i.name));
  const [stats] = await coll.aggregate([{ $collStats: { storageStats: {} } }]).toArray();
  const sizes = stats?.storageStats?.indexSizes || {};

  let total = 0;
  for (const [name, coveredBy] of Object.entries(REDUNDANT)) {
    if (!existing.has(name)) {
      console.log(`  ${name.padEnd(20)} already gone`);
      continue;
    }
    if (!existing.has(coveredBy)) {
      console.log(`  ${name.padEnd(20)} KEPT — covering index ${coveredBy} is missing`);
      continue;
    }
    total += sizes[name] || 0;
    if (apply) {
      await coll.dropIndex(name);
      console.log(`  ${name.padEnd(20)} dropped (${MB(sizes[name])}, covered by ${coveredBy})`);
    } else {
      console.log(`  ${name.padEnd(20)} would drop (${MB(sizes[name])}, covered by ${coveredBy})`);
    }
  }
  console.log(apply ? `\nFreed about ${MB(total)}.` : `\nWould free about ${MB(total)}. Re-run with --apply.`);
};

main()
  .catch((e) => {
    console.error("Failed:", e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
