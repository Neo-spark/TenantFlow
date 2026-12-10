

const { validateEnv } = require("./config/env");

const app = require("./app");
const { connectDB } = require("./config/database");



const startServer = async () => {
    try {
        
        const env = validateEnv(); // Get validated environment variables
        await connectDB();

        app.listen(env.PORT, () => {
            console.log(`Server running on port ${env.PORT}`);
        });

    } catch (error) {
        console.error("Server startup failed:", error.message);
        process.exit(1);
    }
}; 

startServer();
