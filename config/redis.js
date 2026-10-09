import { createClient } from "redis";

const redisUrl = process.env.REDIS_URL?.trim();
if (!redisUrl) {
  throw new Error("REDIS_URL is required to start the backend.");
}

const redisClient = createClient({
  url: redisUrl,
  socket: {
    connectTimeout: 5000,
    reconnectStrategy(retries) {
      if (retries > 5) {
        return new Error("Redis reconnect limit reached.");
      }
      return Math.min(250 * 2 ** retries, 5000);
    },
  },
});

redisClient.on("error", (err) => {
  console.error("❌ Redis error:", err.message);
});

redisClient.on("connect", () => {
  console.log("✅ Redis connected");
});

await redisClient.connect();

export default redisClient;