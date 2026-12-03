const REFRESH_COOKIE_NAME = "refreshToken";

const getRefreshCookieOptions = () => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/v1/auth"
});

module.exports = { REFRESH_COOKIE_NAME, getRefreshCookieOptions };
