const {Pool}=require('pg');

const pool = new Pool({
    user: 'postgres',
    password: 'UMES2025',
    host: 'localhost',
    port: '5432',
    database: 'flywithsteph'
});

module.exports={
    query:(text,params)=>pool.query(text,params),
    pool: pool,
    getClient: () => pool.connect(),
}