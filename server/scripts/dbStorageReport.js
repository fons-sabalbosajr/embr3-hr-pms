/**
 * WHERE DID THE DATABASE STORAGE GO
 * =================================
 *   node scripts/dbStorageReport.js
 *
 * Read-only. Atlas's free tier caps a CLUSTER at 512 MB and, once over it,
 * refuses every write ("you are over your space quota") — sign-in included,
 * because it records the user as online. This prints what is using the space
 * so the decision to prune or upgrade is made on numbers:
 *
 *   1. every database on the cluster the credentials can see (other apps may
 *      share the cluster and the quota);
 *   2. this database's collections, largest first (data + indexes);
 *   3. for the log-style collections, how many records are older than
 *      30 / 90 / 180 days — the candidates for pruning.
 *
 * Deletes nothing.
 */
import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/db.js";

const MB = (n) => `${(Number(n || 0) / 1024 / 1024).toFixed(1).padStart(8)} MB`;

// Collections that only ever grow and hold history rather than records HR
// works from. Everything else is left out of the age breakdown on purpose.
const LOG_COLLECTIONS = [
  "auditlogs",
  "bugreports",
  "dtrgenerationlogs",
  "uploadlogs",
  "notifications",
  "demoimportlogs",
  "backupjobs",
  "messages",
];

const main = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set (run from server/, where .env lives)");
  await connectDB(); // same connection path (and DNS workaround) as the app
  const db = mongoose.connection.db;
  const admin = db.admin();

  console.log(`\nDatabase in use: ${db.databaseName}\n`);

  // 1. Databases on the cluster (needs listDatabases; skipped if not allowed).
  try {
    const { databases, totalSize } = await admin.listDatabases();
    console.log("Databases on this cluster (size on disk):");
    for (const d of databases.sort((a, b) => b.sizeOnDisk - a.sizeOnDisk)) {
      console.log(`  ${MB(d.sizeOnDisk)}  ${d.name}${d.name === db.databaseName ? "   ← this app" : ""}`);
    }
    console.log(`  ${MB(totalSize)}  TOTAL\n`);
  } catch (e) {
    console.log(`(Cannot list other databases: ${e.message})\n`);
  }

  // 2. This database, per collection.
  const stats = await db.stats();
  console.log(
    `This database: data ${MB(stats.dataSize).trim()}, indexes ${MB(stats.indexSize).trim()}, ` +
      `storage ${MB(stats.storageSize).trim()}, ${stats.collections} collections\n`
  );

  const rows = [];
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    try {
      const [s] = await db
        .collection(name)
        .aggregate([{ $collStats: { storageStats: {} } }])
        .toArray();
      const st = s?.storageStats || {};
      rows.push({ name, count: st.count ?? 0, data: st.size ?? 0, index: st.totalIndexSize ?? 0 });
    } catch {
      rows.push({ name, count: await db.collection(name).estimatedDocumentCount(), data: 0, index: 0 });
    }
  }
  rows.sort((a, b) => b.data + b.index - (a.data + a.index));
  console.log("Collections, largest first:        data      indexes     documents");
  for (const r of rows) {
    console.log(`  ${r.name.padEnd(28)} ${MB(r.data)} ${MB(r.index)} ${String(r.count).padStart(12)}`);
  }

  // 3. Age of the log-style collections.
  const now = Date.now();
  const cutoff = (days) => new Date(now - days * 86400000);
  console.log("\nLog collections — records older than:     30d        90d       180d   oldest");
  for (const name of LOG_COLLECTIONS) {
    if (!rows.some((r) => r.name === name)) continue;
    const c = db.collection(name);
    const [d30, d90, d180, oldest] = await Promise.all([
      c.countDocuments({ createdAt: { $lt: cutoff(30) } }),
      c.countDocuments({ createdAt: { $lt: cutoff(90) } }),
      c.countDocuments({ createdAt: { $lt: cutoff(180) } }),
      c.find({ createdAt: { $exists: true } }).sort({ createdAt: 1 }).limit(1).project({ createdAt: 1 }).next(),
    ]);
    const first = oldest?.createdAt ? new Date(oldest.createdAt).toISOString().slice(0, 10) : "-";
    console.log(
      `  ${name.padEnd(28)} ${String(d30).padStart(10)} ${String(d90).padStart(10)} ${String(d180).padStart(10)}   ${first}`
    );
  }
  console.log("\nNothing was changed.\n");
};

main()
  .catch((e) => {
    console.error("Report failed:", e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
