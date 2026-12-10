const getCurrentUserController = (req, res) => {
    return res.status(200).json({
        data: {
            id: req.user._id.toString(),
            name: req.user.name,
            email: req.user.email
        }
    });
};

module.exports = { getCurrentUserController };