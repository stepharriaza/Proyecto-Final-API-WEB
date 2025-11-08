const {Router,request,respons}=require('express');
const db = require('../database/db');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const router = Router();

router.get('/',async(req,res)=>{
    const result = await db.query('select * from usuario');
    res.status(200).json(result.rows);
});

//correo de confirmación de usuario
async function enviarCorreoConfirmacion(correo, nombre) {
    
    console.log(`Función enviarCorreoConfirmacion llamada. Destinatario: ${correo}`);

    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: 'stephanie.lizette.arriaza@gmail.com',
            //contraseña que esta en lo del mi correo
            pass: 'hojb kqkw rkly vptj'
        }
    });

    //contenido del correo
    const mailOptions = {
        //correo de quien manda
        from: 'stephanie.lizette.arriaza@gmail.com', 
        //correo de quien recibe
        to: correo, 
        //asunto
        subject: '¡Bienvenid@ a la familia de FlyWithSteph!',
        //cuerpo
        html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.6;">
                <h2>¡Hola ${nombre}, te damos la bienvenida a la familia FlyWithSteph!</h2>
                <p>Tu cuenta ha sido creada de forma exitosa</p>
                <p>Ya puedes iniciar sesión y realizar tu primera reservar a ese destino al que tanto deseas llegar.</p>
                <br>
                <p>¡Vuela seguro vuela con FlyWithSteph!</p>
                <p><img src="logocorreo.png" alt=""></p>
            </div>
        `
    };

    //verificar envío de correo
    try {
        await transporter.sendMail(mailOptions);
        console.log('Correo de confirmación enviado exitosamente a:', correo);
    } catch (error) {
        console.error('Error al enviar el correo.');
        console.error(error);
    }
}

//enviar correo que confirma modificación
async function enviarCorreoModificacion(correo, nombre, asientoAntiguo, asientoNuevo, nuevoPrecioConCargo) {
    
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
        subject: '¡Modificación de tu reserva en FlyWithSteph!',
        html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.6;">
                <h2>¡Hola ${nombre}, tu reserva ha sido modificada!</h2>
                <p>Se aplicaron los siguientes cambios:</p>
                <ul>
                    <li>Asiento anterior: <strong>${asientoAntiguo}</strong></li>
                    <li>Nuevo asiento: <strong>${asientoNuevo}</strong></li>
                    <li>Nuevo precio del asiento: <strong>Q${nuevoPrecioConCargo.toFixed(2)}</strong> (incluye cargo del 10% por modificación)</li>
                </ul>
                <p>Gracias por volar con FlyWithSteph.</p>
            </div>
        `
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log('Correo de modificación enviado exitosamente a:', correo);
    } catch (error) {
        console.error('Error al enviar el correo de modificación:', error);
    }
}

//obtener usuarios
router.get('/', async (req, res) => {
  try {
    const query = `
      SELECT nombre, apellido, correo
      FROM usuario
      ORDER BY nombre ASC;
    `;
    const resultado = await db.query(query);
    res.status(200).json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener usuarios:', error);
    res.status(500).json({ message: 'Error interno al obtener usuarios.' });
  }
});

//obtener cantidad de usuarios
router.get('/cantidad', async (req, res) => {
  try {
    const resultado = await db.query(`SELECT COUNT(*) AS "totalUsuarios" FROM usuario`);
    res.status(200).json(resultado.rows[0]);
  } catch (error) {
    console.error('Error al contar usuarios:', error);
    res.status(500).json({ message: 'Error interno al obtener cantidad de usuarios.' });
  }
});

//obtener reservas por usuario
router.get('/reservas', async (req, res) => {
  try {
    const query = `
      SELECT 
        u.nombre,
        u.apellido,
        u.correo,
        COUNT(r.id_reserva) AS cantidad_reservas
      FROM usuario u
      LEFT JOIN reserva r ON u.cui = r.cui
      GROUP BY u.nombre, u.apellido, u.correo
      ORDER BY cantidad_reservas DESC;
    `;
    const resultado = await db.query(query);
    res.status(200).json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener reservas por usuario:', error);
    res.status(500).json({ message: 'Error interno al obtener reservas por usuario.' });
  }
});

//creación de usuario
router.post('/', async(req,res)=>{
    //obtener info para el nuevo usuario
    const cui = req.body.cui;
    const correo = req.body.correo;
    const nombre = req.body.nombre;
    const apellido = req.body.apellido;
    const password = req.body.password;

    //verificar si existe
    const verificacion = await db.query('select * from usuario where cui = $1',[cui]);
    const verificacionCorrero = await db.query('select * from usuario where correo = $1',[correo]);


    if (verificacion.rowCount > 0) {
        return res.status(400).json({ message: 'El número de CUI ya se encuentra registrado' });
    }
    if (verificacion.rowCount > 0) {
        return res.status(400).json({ message: 'El correo ya se encuentra registrado' });
    }

    //encriptar contraseña
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    try {
        //guardar la contraseña encriptada
        await db.query('insert into usuario (cui, correo, nombre, apellido, password) values ($1, $2, $3, $4, $5)', [cui, correo, nombre, apellido, passwordHash]);

        //enviar correo
        await enviarCorreoConfirmacion(correo, nombre);
        res.status(201).json({message:'Usuario creado'});

    } catch (error) {
        console.error("Usuario no creado", error);
        res.status(500).json({ message: 'Error interno al registrar' });
    }
});


//login
router.post('/login', async (req, res) => {
    
    try {
        //obtener la información del usuario para ingresar a la página
        const correo = req.body.correo;
        const password = req.body.password;

        if (!correo || !password) {
            return res.status(400).json({ message: 'Correo y contraseña son campos obligatorios' });
        }

        //verificar que si tenga un correo existente
        const verificacion = await db.query('select * from usuario WHERE correo = $1', [correo]);

        if (verificacion.rowCount === 0) {
            return res.status(401).json({ message: 'Correo inválido.' });
        }

        const usuario = verificacion.rows[0];

        //desencriptar la contraseña
        const esPasswordCorrecta = await bcrypt.compare(password, usuario.password);

        //varificar que la contraseña sea la correcta
        if (!esPasswordCorrecta) {
            return res.status(401).json({ message: 'Contraseña incorrecta' });
        }

        //enviar token
        const payload = {
            cui: usuario.cui,
            nombre: usuario.nombre
        };

        const token = jwt.sign(payload, 'proyectoReservaAsientos', {expiresIn: '24h'});

        res.status(200).json({ 
            message: 'Se ha iniciado la sesión',
            token: token 
        });

    } catch (error) {
        console.error('Error en el endpoint de login:', error);
        res.status(500).json({ message: 'Error interno del servidor.' });
    }
});



module.exports = {
    router: router,
    enviarCorreoModificacion: enviarCorreoModificacion
};