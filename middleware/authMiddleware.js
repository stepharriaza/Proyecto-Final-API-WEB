const jwt = require('jsonwebtoken');

//middleware que verifica el token
function verificarToken(req, res, next) {
    //obtener token
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    //denegar acceso en caso de no tener token
    if (token == null) {
        return res.status(401).json({ message: 'No autorizado: Se requiere token' });
    }

    //verificar token
    jwt.verify(token, 'proyectoReservaAsientos', (err, usuario) => {
        if (err) {
            //token inválido o expirado
            return res.status(403).json({ message: 'Token inválido.' });
        }
        req.usuario = usuario;
        //pasa a la ruta
        next();
    });
}

module.exports = verificarToken;