const notfound=(req,res,next)=>
{
    res.status(404).json({message:"Route not found",
        success:false,
        path:req.originalUrl
    });
};

module.exports=notfound;