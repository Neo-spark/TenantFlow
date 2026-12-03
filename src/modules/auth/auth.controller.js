const { login } = require("./auth.service");

const loginController = async (req, res, next) => {
    try {
        const result = await login(req.body);

        if (!result) {
            return res.status(401).json({
                message: "Invalid tenant slug, email, or password"
            });
        }

        return res.status(200).json({
            message: "Login successful",
            data: result
        });
    } catch (error) {
        next(error);
    }
};

module.exports = { loginController };