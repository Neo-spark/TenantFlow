
const registerGracefulShutdown = require("./config/shutdown");
const { validateEnv } = require("./config/env");
const app = require("./app");
const { connectDB } = require("./config/database");

const startServer = async () => {
    try {
        const env = validateEnv();
        await connectDB();

        const server = app.listen(env.PORT, () => {
            console.log(`Server running on port ${env.PORT}`);
        });
        registerGracefulShutdown(server, env.SHUTDOWN_TIMEOUT_MS);
    } catch (error) {
        console.error("Server startup failed:", error.message);
        process.exit(1);
    }
};

startServer();
