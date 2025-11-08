const express = require('express');
//importar cors
const cors = require('cors');

const app = express();

//utilizar cors
app.use(cors());

app.use(express.json());

const port = 3000;

//rutas
app.use('/api/usuario', require('./routes/usuario').router); 
app.use('/api/asiento', require('./routes/asiento'));
app.use('/api/reservas', require('./routes/reservas').router);


app.get('/status', (req,res)=>{
    const status = {"status":"running"};
    res.status(200).json(status);
});

app.listen(port,()=>{
    console.log('server listening on port' + port);
});