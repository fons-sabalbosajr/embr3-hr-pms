// config/db.js
import mongoose from "mongoose";
import dns from "dns";

// On some Windows setups Node's bundled c-ares can't read the system DNS
// configuration and falls back to 127.0.0.1, where nothing is listening. That
// breaks "mongodb+srv://" — which needs SRV/TXT lookups, and those go through
// c-ares rather than the OS resolver — with "querySrv ECONNREFUSED", even
// though every other lookup on the machine works. Point c-ares at real
// resolvers when we spot that dead fallback. Override with DNS_SERVERS.
const ensureResolvableSrv = () => {
  try {
    const servers = dns.getServers();
    const unusable =
      servers.length === 0 ||
      servers.every((s) => s === "127.0.0.1" || s === "::1");
    if (!unusable) return;

    const fallback = (process.env.DNS_SERVERS || "8.8.8.8,1.1.1.1")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    dns.setServers(fallback);
    console.warn(`[db] System DNS unusable for SRV lookups, using ${fallback.join(", ")}`);
  } catch (error) {
    console.warn("[db] Could not adjust DNS servers:", error.message);
  }
};

const connectDB = async () => {
  try {
    if (process.env.MONGO_URI?.startsWith("mongodb+srv://")) {
      ensureResolvableSrv();
    }
    await mongoose.connect(process.env.MONGO_URI);
    console.log("MongoDB Connected");
  } catch (error) {
    console.error("❌ MongoDB connection error:", error.message);
    process.exit(1);
  }
};

export default connectDB;
