
const { mongoose } = require("./database");

const registerGracefulShutdown = (server, timeoutMs = 10000) => {
    let shuttingDown = false;

    const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;

        console.log(`Received ${signal}; shutting down`);

        // Force shutdown if graceful shutdown exceeds deadline
        const timeout = setTimeout(() => {
            console.error(`Shutdown timed out after ${timeoutMs}ms`);

            // Force close remaining HTTP connections
            server.closeAllConnections?.();

            process.exit(1);
        }, timeoutMs);

        // Stop accepting new requests and wait for existing ones
        server.close(async (serverError) => {
            let exitCode = 0;

            if (serverError) {
                console.error("HTTP server shutdown failed:", serverError);
                exitCode = 1;
            }

            try {
                await mongoose.disconnect();
                console.log("MongoDB disconnected");
            } catch (error) {
                console.error("MongoDB shutdown failed:", error);
                exitCode = 1;
            }

            clearTimeout(timeout);

            console.log("Graceful shutdown completed");

            process.exitCode = exitCode;
        });
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
};

module.exports = registerGracefulShutdown;
