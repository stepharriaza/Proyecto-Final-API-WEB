const express = require('express');
const router = express.Router();

const db = require('../database/db');

//obtener asientos
router.get('/', async (req, res) => {
    try {
        //seleccionar la tabla de asientos
        const resultado = await db.query('SELECT * FROM asiento ORDER BY id_asiento');

        //enviar asientos
        res.status(200).json(resultado.rows);

    } catch (error) {
        console.error('Error al obtener asientos:', error);
        res.status(500).json({ message: 'Error interno del servidor.' });
    }
});

module.exports = router;