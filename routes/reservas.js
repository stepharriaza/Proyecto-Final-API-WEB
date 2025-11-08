const express = require('express');
const router = express.Router();
const db = require('../database/db');
const verificarToken = require('../middleware/authMiddleware');
const usuarioRouter = require('./usuario');
const nodemailer = require('nodemailer');


//realizar reserva
router.post('/', verificarToken, async (req, res) => {

    //datos del token
    const cui = req.usuario.cui;
    
    //obtenemos los datos de asientos y total
    const { asientos, total } = req.body;


    if (!asientos || asientos.length === 0) {
        return res.status(400).json({ message: 'No se ha seleccionado ningún asiento.' });
    }

    //para cuando algo falle no se realice la transacción
    const client = await db.getClient();

    try {
        
        await client.query('BEGIN');

        // crear la reserva
        const queryReserva = `insert into reserva (cui, fecha, total) VALUES ($1, CURRENT_TIMESTAMP, $2) returning id_reserva`;
        const resultReserva = await client.query(queryReserva, [cui, total]);
        const idReservaNueva = resultReserva.rows[0].id_reserva;

        //obtener cada asiento seleccionado
        for (const asiento of asientos) {
            
            //cambiar asiento a ocupado
            const updateAsientoQuery = `update asiento set estado = 'Ocupado' where id_asiento = $1 AND estado = 'Disponible'`;
            const updateResult = await client.query(updateAsientoQuery, [asiento.id_asiento]);

            //verificar actualización
            if (updateResult.rowCount === 0) {
                // revertir transacción por asiento ocupado
                await client.query('ROLLBACK');
                return res.status(409).json({
                    message: `Error: El asiento ${asiento.id_asiento} se encuentra ocupado`
                });
            }

            //obtener el detalle de la reserva
            const queryDetalle = `insert into detalle_reserva (id_reserva, id_asiento, precio, maleta) values($1, $2, $3, $4)`;
            await client.query(queryDetalle, [idReservaNueva, asiento.id_asiento, asiento.precio, asiento.maleta]);
        }

        //realizar el commit si todo esta bien
        await client.query('COMMIT');

        //obtener la info del usuario
        const qUsuario = `SELECT nombre, correo FROM usuario WHERE cui = $1`;
        const resUsuario = await client.query(qUsuario, [cui]);
        const { nombre, correo } = resUsuario.rows[0];

        //envio del correo
        await enviarCorreoReserva(correo, nombre);

        //confirmación de reserva
        res.status(201).json({
            message: '¡Reserva realizada con éxito!',
            id_reserva: idReservaNueva
        });

    } catch (error) {
        //si no salió hacer un rollback
        await client.query('ROLLBACK');
        console.error('Error al confirmar reserva en API:', error);
        res.status(500).json({ message: 'Error interno del servidor al procesar la reserva.' });
    
    } finally {
        client.release();
    }
});

//obtener todas las reservas
router.get('/', async (req, res) => {
  try {
    const query = `
      SELECT 
        a.id_asiento AS "seatNumber",
        u.nombre AS "reservedBy",
        u.correo AS "user",
        u.cui AS "idNumber",
        dr.maleta AS "hasLuggage",
        r.fecha AS "reservationDate"
        FROM detalle_reserva dr
        JOIN reserva r ON dr.id_reserva = r.id_reserva
        JOIN usuario u ON r.cui = u.cui
        JOIN asiento a ON dr.id_asiento = a.id_asiento
        ORDER BY r.fecha DESC;
    `;
    const resultado = await db.query(query);
    res.status(200).json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener todas las reservas:', error);
    res.status(500).json({ message: 'Error interno al obtener reservas.' });
  }
});

//obtener reservas por usuario
router.get('/mis-reservas', verificarToken, async (req, res) => {
    
    //datos del token
    const cui = req.usuario.cui;

    try {
        const query = `
            SELECT r.id_reserva, rd.id_asiento, rd.precio, rd.maleta
            FROM detalle_reserva rd
            JOIN reserva r ON rd.id_reserva = r.id_reserva
            WHERE r.cui = $1
            ORDER BY rd.id_reserva;
        `;
        
        //obtener asientos
        const resultado = await db.query(query, [cui]);
        
        res.status(200).json(resultado.rows);

    } catch (error) {
        console.error('Error al cargar mis reservas:', error);
        res.status(500).json({ message: 'Error interno al obtener reservas.' });
    }
});

//modificar las reservas
router.put('/', verificarToken, async (req, res) => {
    
    //obtener datos
    const cui = req.usuario.cui; 
    
    const { id_asiento_antiguo, id_asiento_nuevo } = req.body;

    if (!id_asiento_antiguo || !id_asiento_nuevo) {
        return res.status(400).json({ message: 'Faltan datos (asiento antiguo o nuevo).' });
    }

    const client = await db.getClient();
    try {
        //inicio
        await client.query('BEGIN');

        //validar si el asiento le pertenece al usuario ¿
        const qPropiedad = `
            SELECT rd.id_reserva, rd.precio AS precio_antiguo,
                   a.categoria AS categoria_antigua
            FROM detalle_reserva rd
            JOIN reserva r ON rd.id_reserva = r.id_reserva
            JOIN asiento a ON rd.id_asiento = a.id_asiento
            WHERE r.cui = $1 AND rd.id_asiento = $2;
        `;
        const resPropiedad = await client.query(qPropiedad, [cui, id_asiento_antiguo]);

        if (resPropiedad.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ message: 'No se encontró el asiento que desea modificar.' });
        }

        const { id_reserva, precio_antiguo, categoria_antigua } = resPropiedad.rows[0];

        //validar que el asiento escogido no esté ocupado
        const qNuevoAsiento = `SELECT estado, categoria, precio FROM asiento WHERE id_asiento = $1;`;
        const resNuevoAsiento = await client.query(qNuevoAsiento, [id_asiento_nuevo]);

        if (resNuevoAsiento.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ message: 'Asiento inválido.' });
        }

        const { estado, categoria, precio } = resNuevoAsiento.rows[0];

        if (estado !== 'Disponible') {
            await client.query('ROLLBACK');
            return res.status(409).json({ message: 'El nuevo asiento seleccionado ya está ocupado.' });
        }
        
        //mismo tipo de asiento
        if (categoria !== categoria_antigua) {
            await client.query('ROLLBACK');
            return res.status(400).json({ message: 'Solo se puede modificar por un asiento de la misma clase.' });
        }

        //calcular nuevo precio más un 10%
        const precioNuevoNum = parseFloat(precio);
        const cargoModificacion = precioNuevoNum * 0.10;
        const precioFinalNuevoAsiento = precioNuevoNum + cargoModificacion;
        
        //diferencia del total
        const diferenciaDePrecio = precioFinalNuevoAsiento - parseFloat(precio_antiguo);
        
        //colocar asiento antiguo como disponible
        await client.query(`UPDATE asiento SET estado = 'Disponible' WHERE id_asiento = $1;`, [id_asiento_antiguo]);

        //ocupar asiento
        await client.query(`UPDATE asiento SET estado = 'Ocupado' WHERE id_asiento = $1;`, [id_asiento_nuevo]);

        await client.query(
            `UPDATE detalle_reserva 
             SET id_asiento = $1, precio = $2 
             WHERE id_reserva = $3 AND id_asiento = $4;`, 
             [id_asiento_nuevo, precioFinalNuevoAsiento.toFixed(2), id_reserva, id_asiento_antiguo]
        );

        //actualizar total de reserva
        await client.query(`UPDATE reserva SET total = total + $1 WHERE id_reserva = $2;`, [diferenciaDePrecio.toFixed(2), id_reserva]);

        //commit si todo bien
        await client.query('COMMIT');

        const qUsuario = `SELECT nombre, correo FROM usuario WHERE cui = $1`;
        const resUsuario = await client.query(qUsuario, [cui]);
        const { nombre, correo } = resUsuario.rows[0];

        // Enviar correo
        await enviarCorreoModificacion(correo, nombre, id_asiento_antiguo, id_asiento_nuevo, precioFinalNuevoAsiento);


        res.status(200).json({ message: '¡Reserva modificada con éxito!' });

    } catch (error) {
        //si falla rollback
        await client.query('ROLLBACK');
        console.error('Error al modificar reserva:', error);
        res.status(500).json({ message: 'Error interno del servidor.' });
    } finally {
        client.release();
    }
});

//eliminar un asiento
router.delete('/', verificarToken, async (req, res) => {
    
    //cui del token
    const cui = req.usuario.cui;
    // El asiento a cancelar viene del body de la petición
    const { id_asiento } = req.body;

    if (!id_asiento) {
        return res.status(400).json({ message: 'No se especificó el asiento a cancelar.' });
    }

    const client = await db.getClient();
    
    try {
        //inicio
        await client.query('BEGIN');

        //obtere los datos de detalle_reserva para verificar
        const qValidar = `
            select rd.id_reserva, rd.precio
            from detalle_reserva rd
            join reserva r ON rd.id_reserva = r.id_reserva
            where r.cui = $1 AND rd.id_asiento = $2;
        `;
        const resValidar = await client.query(qValidar, [cui, id_asiento]);

        //verificar existencia de datos
        if (resValidar.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ message: 'Cancelación fallida: El asiento no le pertenece o no existe.' });
        }
        
        const { id_reserva, precio } = resValidar.rows[0];

        //elmilinar el asiento de la reserva
        await client.query(
            `DELETE FROM detalle_reserva WHERE id_reserva = $1 AND id_asiento = $2;`,
            [id_reserva, id_asiento]
        );

        //pasar de ocupado a disponible
        await client.query(
            `UPDATE asiento SET estado = 'Disponible' WHERE id_asiento = $1;`,
            [id_asiento]
        );

        //restar el asiento que se elimino
        await client.query(
            `update reserva set total = total - $1 where id_reserva = $2;`,
            [parseFloat(precio), id_reserva]
        );
        
        //ya que todo bien, realizar commit
        await client.query('COMMIT');
        
        //obtener la info del usuario
        const qUsuario = `SELECT nombre, correo FROM usuario WHERE cui = $1`;
        const resUsuario = await client.query(qUsuario, [cui]);
        const { nombre, correo } = resUsuario.rows[0];

        //envio del correo
        await enviarCorreoCancelacion(correo, nombre, id_asiento, precio);

        //mostrar el estado y confirmar la cancelación
        res.status(200).json({ message: 'Asiento cancelado con éxito.' });

    } catch (error) {
        //si falla rollback
        await client.query('ROLLBACK');
        console.error('Error al cancelar reserva:', error);
        res.status(500).json({ message: 'Error interno del servidor.' });
    } finally {
        client.release();
    }
});

//correro para confirmar modificación
async function enviarCorreoModificacion(correo, nombre, asientoAntiguo, asientoNuevo, nuevoPrecio) {
  console.log(`Enviando correo de modificación a ${correo}`);

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: 'stephanie.lizette.arriaza@gmail.com',
      pass: 'hojb kqkw rkly vptj'
    }
  });

  const mailOptions = {
    from: 'stephanie.lizette.arriaza@gmail.com',
    to: correo,
    subject: 'Modificación de reserva',
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6;">
        <h2>Hola ${nombre},</h2>
        <p>Tu reserva ha sido modificada exitosamente.</p>
        <p><strong>Asiento anterior:</strong> ${asientoAntiguo}</p>
        <p><strong>Nuevo asiento:</strong> ${asientoNuevo}</p>
        <p><strong>Nuevo precio:</strong> Q${nuevoPrecio.toFixed(2)}</p>
        <br>
        <p>Gracias por confiar en FlyWithSteph. ¡Buen viaje!</p>
        <p><img src="logocorreo.png" alt=""></p>
      </div>
    `
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Correo de modificación enviado a:', correo);
  } catch (error) {
    console.error('Error al enviar correo de modificación:', error);
  }
}

//correo para confirmar cancelación
async function enviarCorreoCancelacion(correo, nombre, id_asiento, precio) {
  console.log(`Enviando correo de cancelación a ${correo}`);

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: 'stephanie.lizette.arriaza@gmail.com',
      pass: 'hojb kqkw rkly vptj'
    }
  });

  const mailOptions = {
    from: 'stephanie.lizette.arriaza@gmail.com',
    to: correo,
    subject: 'Cancelación de asiento - FlyWithSteph',
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6;">
        <h2>Hola ${nombre},</h2>
        <p>Tu asiento <strong>${id_asiento}</strong> ha sido cancelado exitosamente.</p>
        <p>Se ha descontado Q${parseFloat(precio).toFixed(2)} de tu reserva.</p>
        <br>
        <p>Gracias por usar FlyWithSteph. ¡Esperamos verte pronto en otro vuelo!</p>
      </div>
    `
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Correo de cancelación enviado a:', correo);
  } catch (error) {
    console.error('Error al enviar correo de cancelación:', error);
  }
}

async function enviarCorreoReserva(correo, nombre) {
  console.log(`Enviando correo de cancelación a ${correo}`);

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: 'stephanie.lizette.arriaza@gmail.com',
      pass: 'hojb kqkw rkly vptj'
    }
  });

  const mailOptions = {
    from: 'stephanie.lizette.arriaza@gmail.com',
    to: correo,
    subject: 'Reserva - FlyWithSteph',
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6;">
        <h2>Hola ${nombre},</h2>
        <p>Tu reserva ha sido realizada con éxito.</p>

        <p>
          Gracias por preferinos, sigue reservando con Fly With Steph.
          <br>
          ¡Buen viaje, esperamos verte pronto en otro vuelo!
        </p>
      </div>
    `
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Correo de reserva enviado a:', correo);
  } catch (error) {
    console.error('Error al enviar correo de reserva:', error);
  }
}

module.exports = { 
    router: router,
    enviarCorreoModificacion,
    enviarCorreoCancelacion 
};