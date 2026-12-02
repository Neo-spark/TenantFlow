const mongoose=require('mongoose');

const tenantSchema=new mongoose.Schema(
    {
        name:
        {
            type:String,
            required:true,
            trim:true
        },
        slug:
        {
            type:String,
            required:true,
            unique:true,
            trim:true,
            lowercase:true
        },
        databaseName:
        {
            type:String,
            required:true,
            unique:true,
            trim:true
        },
        status:
        {
            type:String,
            enum:['active','provisioning','failed'],
            default:'provisioning',
            required:true
        }
    },
    {
        timestamps:true,
        collection:'tenants'
    }
);

module.exports=mongoose.model('Tenant',tenantSchema);