const {createTenant}=require("./tenant.service");

const createTenantController=async(req,res,next)=>
{
    try{
        const tenant=await createTenant({
            name:req.body.name,
            slug:req.body.slug,
            owner: req.body.owner
        });
        res.status(201).json({
            message:"Tenant created successfully",
            data:tenant
        })
    } catch (error) {
        next(error);
    }
};

module.exports={createTenantController};