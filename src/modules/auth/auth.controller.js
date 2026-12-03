const { login, refresh, logout } = require("./auth.service");
const {
    REFRESH_COOKIE_NAME,
    getRefreshCookieOptions
} = require("./auth.cookie");

const setRefreshCookie = (res, result) => {
    const {
        refreshToken,
        refreshTokenExpiresAt,
        ...data
    } = result;

    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
        ...getRefreshCookieOptions(),
        expires: refreshTokenExpiresAt
    });

    return data;
};

const loginController = async (req, res, next) => {
    try {
        const result = await login(req.body);

        if (!result) {
            return res.status(401).json({
                message: "Invalid tenant slug, email, or password"
            });
        }

        const data = setRefreshCookie(res, result);

        return res.status(200).json({
            message: "Login successful",
            data
        });
    } catch (error) {
        next(error);
    }
};

const refreshController = async (req, res, next) => {
    try {
        const result = await refresh({
            refreshToken: req.cookies[REFRESH_COOKIE_NAME]
        });

        if (!result) {
            res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
            return res.status(401).json({
                message: "Invalid or expired refresh token"
            });
        }

        const data = setRefreshCookie(res, result);

        return res.status(200).json({
            message: "Token refreshed",
            data
        });
    } catch (error) {
        next(error);
    }
};

const logoutController = async (req, res, next) => {
    try {
        await logout({
            refreshToken: req.cookies[REFRESH_COOKIE_NAME]
        });

        res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
        return res.status(200).json({
            message: "Logout successful"
        });
    } catch (error) {
        next(error);
    }
};

module.exports = { loginController, refreshController, logoutController };
