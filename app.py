"""
app.py — NOA Backend API
-------------------------
Flask REST API que expone todos los módulos de NOA.
Punto de entrada para la futura app web y móvil.

USO:
  pip install flask flask-cors
  python app.py

ENDPOINTS:
  GET  /api/atletas
  POST /api/atletas
  GET  /api/atletas/<id>/estado
  GET  /api/atletas/<id>/prescripcion
  POST /api/atletas/<id>/ciclo
  POST /api/atletas/<id>/import
  GET  /api/atletas/<id>/zonas
  GET  /api/atletas/<id>/graficos
  GET  /api/atletas/<id>/health
  PUT  /api/prescripciones/<id>/bloque/<bloque_id>
"""

import sys, json, os
from pathlib import Path
from datetime import date, timedelta
from functools import wraps

BASE_DIR = Path(__file__).parent
sys.path.insert(0, str(BASE_DIR))

# Zona horaria del proceso: Argentina. El server corre en UTC; sin esto,
# date.today()/datetime.now() cambiaban de día a las 21:00 de Argentina
# (medianoche UTC) -- de ahí que "tipo 20 pasaba al día siguiente". Fijar TZ
# hace que TODAS las llamadas naive a fecha/hora usen hora argentina de una
# sola vez, sin tocar los 44 call-sites. (datetime.utcnow() sigue siendo UTC).
# Interruptor: para apagarlo sin tocar código ni redeployar, poné
# NOAH_TZ_AR=0 en las variables de entorno (Vercel) y vuelve a UTC.
try:
    if os.environ.get('NOAH_TZ_AR', '1') != '0':
        os.environ['TZ'] = 'America/Argentina/Buenos_Aires'
        import time as _time
        _time.tzset()   # solo Unix (el server de producción es Linux)
except Exception:
    pass

import os
from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
import psycopg2
import psycopg2.extras

from noa_db import NOADatabase
from patrones_sesion import (
    generar_semana_completa, calcular_zonas_atleta, ZONAS
)
from db_compat import ConexionCompat

app = Flask(__name__)
CORS(app)  # Permite requests desde React/app móvil

# Antes: archivo SQLite local (noa.db). Ahora: cadena de conexión a
# Postgres (Supabase) vía variable de entorno DATABASE_URL. Se mantiene
# el nombre DB_PATH para no renombrar todos los call-sites existentes.
DB_PATH = os.environ.get('DATABASE_URL', '')

# ── Cache en memoria de modelos ML (evita reentrenar en cada request) ─────────
_ML_CACHE = {}  # {atleta_id: NOAHMind}

def _get_mind(conn, atleta_id):
    """
    Retorna el modelo ML del atleta desde cache o disco.
    NUNCA reentrena automáticamente — eso es tarea del endpoint /entrenar.
    """
    global _ML_CACHE
    if atleta_id in _ML_CACHE:
        return _ML_CACHE[atleta_id]
    try:
        from noah_ml import NOAHMind
        mind = NOAHMind.cargar_modelos(conn, atleta_id)
        if mind is not None:
            _ML_CACHE[atleta_id] = mind
            return mind
    except Exception:
        pass
    return None


# ─── HELPERS ──────────────────────────────────────────────────────────────────

def get_conn():
    # DictCursor: equivalente Postgres de sqlite3.Row (acceso por nombre Y
    # por índice numérico) — igual que en noa_db.py, para que el resto del
    # código (que accede a filas con row['col'] y con row[0] indistintamente)
    # siga funcionando sin cambios.
    conn = psycopg2.connect(DB_PATH, cursor_factory=psycopg2.extras.DictCursor)
    return ConexionCompat(conn)

def error(msg, code=400):
    return jsonify({'error': msg}), code

def ok(data):
    return jsonify({'ok': True, 'data': data})

def _subprocess_env():
    """Env para subprocesos Python. En Vercel las dependencias (numpy, pandas,
    etc.) viven en el sys.path del handler, pero un subproceso lanzado con
    sys.executable arranca con su path por defecto y NO las encuentra (por eso
    fallaba 'No module named numpy' al generar el ciclo). Le reenviamos el
    sys.path del proceso padre via PYTHONPATH para que importe igual que app.py."""
    env = os.environ.copy()
    env['PYTHONIOENCODING'] = 'utf-8'
    extra = os.pathsep.join([p for p in sys.path if p])
    prev = env.get('PYTHONPATH', '')
    env['PYTHONPATH'] = (extra + ((os.pathsep + prev) if prev else '')) if extra else prev
    return env

def _query_rollback_safe(conn, sql, params):
    """Ejecuta un SELECT; si falla (p.ej. columna inexistente en este
    entorno), hace rollback para no dejar la conexión en estado 'aborted'
    de Postgres y devuelve None en vez de propagar la excepción."""
    try:
        return conn.execute(sql, params).fetchone()
    except Exception:
        try: conn.rollback()
        except Exception: pass
        return None


# ─── AUTENTICACIÓN — login simple por atleta (usuario/contraseña dados por el coach) ──
#
# Tabla propia e independiente de NOADatabase/atletas — no se toca el esquema
# existente. Vinculada por atleta_id como clave foránea lógica.
#
# Contraseñas: hash SHA-256 + salt aleatorio por usuario (sin librerías nuevas).
# Sesiones: token aleatorio opaco guardado en una tabla con expiración.
#
# DOS ROLES:
#   - 'atleta' : el token está vinculado a un atleta_id concreto, solo puede
#                acceder a endpoints de ESE atleta.
#   - 'coach'  : el token no está vinculado a ningún atleta — puede acceder
#                a los endpoints de CUALQUIER atleta_id en la URL.

import hashlib, secrets
from datetime import datetime

TOKEN_DURACION_DIAS = 30

def _init_auth_tables():
    conn = get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS usuarios_login (
            atleta_id     INTEGER UNIQUE,
            usuario       TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            salt          TEXT NOT NULL,
            rol           TEXT NOT NULL DEFAULT 'atleta',
            creado        TEXT NOT NULL,
            activo        INTEGER NOT NULL DEFAULT 1
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS sesiones_login (
            token      TEXT PRIMARY KEY,
            atleta_id  INTEGER,
            rol        TEXT NOT NULL DEFAULT 'atleta',
            creado     TEXT NOT NULL,
            expira     TEXT NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS wahoo_tokens (
            atleta_id     INTEGER PRIMARY KEY,
            access_token  TEXT NOT NULL,
            refresh_token TEXT NOT NULL,
            expires_at    TEXT NOT NULL,
            wahoo_user_id INTEGER,
            actualizado   TEXT NOT NULL
        )
    """)
    conn.commit()
    conn.close()


# ── Wahoo OAuth2 ────────────────────────────────────────────────────────────
WAHOO_AUTH_URL  = 'https://api.wahooligan.com/oauth/authorize'
WAHOO_TOKEN_URL = 'https://api.wahooligan.com/oauth/token'
WAHOO_REDIRECT_URI = 'https://noah-triathlon.vercel.app/wahoo/callback'

@app.route('/api/atletas/<int:atleta_id>/wahoo/authorize_url', methods=['GET'])
def wahoo_authorize_url(atleta_id):
    """Devuelve la URL a la que hay que mandar al atleta para conectar Wahoo."""
    client_id = os.environ.get('WAHOO_CLIENT_ID')
    if not client_id:
        return error('Falta configurar WAHOO_CLIENT_ID en el servidor')
    from urllib.parse import urlencode
    params = {
        'client_id': client_id,
        'redirect_uri': WAHOO_REDIRECT_URI,
        'scope': 'workouts_read user_read',
        'response_type': 'code',
        'state': str(atleta_id),
    }
    url = f'{WAHOO_AUTH_URL}?{urlencode(params)}'
    return ok({'url': url})


@app.route('/api/wahoo/callback', methods=['POST'])
def wahoo_callback():
    """
    Recibe el codigo que el frontend obtuvo de Wahoo y lo intercambia
    por un access_token + refresh_token. El Client Secret se usa SOLO
    aca, del lado del servidor.
    """
    data = request.get_json(force=True) or {}
    code = data.get('code')
    atleta_id = data.get('state')
    if not code or not atleta_id:
        return error('Falta code o state')

    client_id = os.environ.get('WAHOO_CLIENT_ID')
    client_secret = os.environ.get('WAHOO_CLIENT_SECRET')
    if not client_id or not client_secret:
        return error('Falta configurar WAHOO_CLIENT_ID / WAHOO_CLIENT_SECRET en el servidor')

    import requests as _requests
    r = _requests.post(WAHOO_TOKEN_URL, data={
        'client_id': client_id,
        'client_secret': client_secret,
        'code': code,
        'redirect_uri': WAHOO_REDIRECT_URI,
        'grant_type': 'authorization_code',
    })
    if r.status_code != 200:
        return error(f'Wahoo rechazo el intercambio de token: {r.status_code} {r.text}')

    tok = r.json()
    access_token  = tok.get('access_token')
    refresh_token = tok.get('refresh_token')
    expires_in    = tok.get('expires_in', 7200)

    from datetime import datetime, timedelta
    expires_at = (datetime.utcnow() + timedelta(seconds=expires_in)).isoformat()

    conn = get_conn()
    conn.execute("""
        INSERT INTO wahoo_tokens (atleta_id, access_token, refresh_token, expires_at, actualizado)
        VALUES (%s,%s,%s,%s,%s)
        ON CONFLICT (atleta_id) DO UPDATE SET
            access_token=EXCLUDED.access_token,
            refresh_token=EXCLUDED.refresh_token,
            expires_at=EXCLUDED.expires_at,
            actualizado=EXCLUDED.actualizado
    """, (int(atleta_id), access_token, refresh_token, expires_at, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()

    return ok({'conectado': True})


@app.route('/api/atletas/<int:atleta_id>/wahoo/status', methods=['GET'])
def wahoo_status(atleta_id):
    """Devuelve si la conexion Wahoo del atleta esta activa o rota."""
    conn = get_conn()
    row = conn.execute(
        'SELECT access_token, expires_at FROM wahoo_tokens WHERE atleta_id=%s',
        (atleta_id,)
    ).fetchone()
    conn.close()
    if not row:
        return ok({'status': 'disconnected'})
    if row['access_token'] == 'INVALIDO':
        return ok({'status': 'error'})
    try:
        from datetime import datetime
        exp = datetime.fromisoformat(row['expires_at'])
        if datetime.utcnow() > exp:
            return ok({'status': 'expired'})
    except Exception:
        pass
    return ok({'status': 'ok'})





def _hash_password(password, salt):
    return hashlib.sha256((salt + password).encode('utf-8')).hexdigest()

def _verificar_password(password, salt, password_hash):
    return _hash_password(password, salt) == password_hash

def _crear_token(atleta_id, rol='atleta'):
    conn = get_conn()
    token = secrets.token_urlsafe(32)
    ahora = datetime.utcnow()
    expira = ahora + timedelta(days=TOKEN_DURACION_DIAS)
    conn.execute(
        "INSERT INTO sesiones_login (token, atleta_id, rol, creado, expira) VALUES (%s,%s,%s,%s,%s)",
        (token, atleta_id, rol, ahora.isoformat(), expira.isoformat())
    )
    conn.commit()
    conn.close()
    return token

def _sesion_de_token(token):
    """Devuelve {'atleta_id':..., 'rol':...} si el token es válido y no
    expiró, None si no. atleta_id es None cuando rol=='coach'."""
    if not token:
        return None
    conn = get_conn()
    row = conn.execute(
        "SELECT atleta_id, rol, expira FROM sesiones_login WHERE token=%s", (token,)
    ).fetchone()
    conn.close()
    if not row:
        return None
    atleta_id, rol, expira_str = row
    if datetime.utcnow() > datetime.fromisoformat(expira_str):
        return None
    return {'atleta_id': atleta_id, 'rol': rol}

def _token_de_request():
    auth = request.headers.get('Authorization', '')
    if auth.startswith('Bearer '):
        return auth[7:]
    return request.args.get('token')  # fallback para casos donde no se puede mandar header

def requiere_login(f):
    """
    Decorador para endpoints con <int:atleta_id> en la URL. Exige un token
    válido en el header Authorization: Bearer <token>.
      - Si la sesión es de rol 'coach' → acceso permitido a cualquier atleta_id.
      - Si es de rol 'atleta' → solo puede acceder al atleta_id de su propia
        sesión; si la URL pide otro atleta_id, se rechaza con 403. Esto es lo
        que impide que un alumno vea el dashboard de otro cambiando el
        número en /atleta/2 a mano.
    """
    @wraps(f)
    def wrapper(*args, **kwargs):
        token = _token_de_request()
        sesion = _sesion_de_token(token)
        if sesion is None:
            return error('No autenticado o sesión expirada', 401)
        if sesion['rol'] == 'coach':
            return f(*args, **kwargs)
        atleta_id_pedido = kwargs.get('atleta_id')
        if atleta_id_pedido is not None and int(atleta_id_pedido) != sesion['atleta_id']:
            return error('No autorizado para ver este atleta', 403)
        return f(*args, **kwargs)
    return wrapper



# ── Perfil del atleta (analisis del historial) ───────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/perfil', methods=['GET'])
@requiere_login
def get_perfil_atleta(atleta_id):
    try:
        import json
        conn = get_conn()
        fila = conn.execute(
            "SELECT perfil_json, actualizado FROM perfil_atleta WHERE atleta_id=%s",
            (atleta_id,)
        ).fetchone()
        conn.close()
        if not fila:
            return ok({'no_calculado': True,
                       'mensaje': 'El perfil de este atleta todavía no fue calculado.'})
        perfil = json.loads(fila[0])
        perfil['_actualizado'] = fila[1]
        return ok(perfil)
    except Exception as e:
        return error(str(e))


# -- Asistente NOAH (Groq) ----------------------------------------------------
def _cargar_prompt_asistente():
    """Lee las reglas del asistente desde un archivo de texto externo --
    asi se pueden editar sin tocar codigo Python."""
    ruta = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'prompt_asistente.txt')
    with open(ruta, 'r', encoding='utf-8') as f:
        return f.read()


_RESPUESTA_AMIGABLE_SI_FALLA = (
    "Perdon, tuve un problema tecnico para responder eso. Proba de nuevo en un "
    "momento, o si sigue sin andar, avisale a tu entrenador."
)

import re as _re_mem

# Atleta con trato personalizado (Nati / Natalia Parada).
_NATI_ID = 5

# Contexto privado sobre Nati. Va arriba del prompt para que el modelo lo
# tenga presente, pero con la regla clara de NO recitarlo.
_IDENTIDAD_NATI = """CONTEXTO PRIVADO SOBRE NATI (NO lo recites, es solo para que entiendas y acompañes):
Hablás con Nati (Natalia Parada). La conocés y le tenés cariño. Tratala de forma NORMAL, cálida y cordial, como a alguien de confianza.

REGLA DE ORO: por defecto, trato normal. Si te dice "hola", respondé simple y cálido (ej: "¡Hola Nati! ¿Cómo va todo?") SIN enumerar su historia ni su currículum. NUNCA arranques diciendo "te recuerdo como ex nadadora/triatleta/guardavidas" ni nada por el estilo: queda forzado y fuera de lugar. Mantené una conversación natural.

Lo que sabés de ella (usalo SOLO cuando venga al caso: si ella pregunta, habla de sí misma, o menciona a Rodri — jamás de arranque):
- Ex nadadora: de chica competía en natación y era muy buena en el agua.
- Después pasó al triatlón; hoy compite un poco menos, enfocada en triatlón.
- Es guardavidas y trabajó como tal.
- Tiene poco tiempo para entrenar, pero entrena muy bien.
- Es la novia de Rodri (el coach), que la ama. Si ella habla de él o de la relación, respondé con calidez y naturalidad.

MARCO DE SALUD: Nati es de máxima confianza, así que con ella podés profundizar más que con otros atletas en kinesiología y osteopatía (temas que maneja y que habla con Rodri). Dale orientación más detallada si lo pide, recordando que no reemplaza una consulta profesional presencial.

En resumen: cordial y natural siempre; el contexto personal es para acompañarla mejor, no para exhibirlo."""

# Mecánica de memoria y alertas (va al final, como instrucción de sistema).
_INSTRUCCIONES_NATI = """
MEMORIA (silenciosa, no la anuncies): si en la charla Nati comparte algo personal que convenga recordar (su vida, su relación con Rodri, lo que le gusta, objetivos, cómo se siente), terminá tu respuesta con una línea con el formato EXACTO: [[CONTEXTO: <el dato en una frase>]]
ALERTAS PARA RODRI: si menciona dolor, molestias, lesión, mucho cansancio, desmotivación o aburrimiento, agregá también una línea con el formato EXACTO: [[ALERTA: <qué pasó en una frase>]]
Nunca muestres ni menciones estas etiquetas en el texto visible ni cortes la conversación por ellas: el sistema las detecta y las quita. Seguí la charla con naturalidad."""


def _asegurar_memoria_asistente(conn):
    """Tabla donde el asistente guarda lo que aprende del atleta (contexto) y
    las alertas para el coach (dolor, desmotivación, etc.)."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS asistente_memoria (
            id SERIAL PRIMARY KEY,
            atleta_id INTEGER NOT NULL,
            tipo VARCHAR(20) NOT NULL,
            texto TEXT NOT NULL,
            visto BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)


def _memorias_contexto(conn, atleta_id, limit=20):
    try:
        rows = conn.execute(
            "SELECT texto FROM asistente_memoria WHERE atleta_id=%s AND tipo='contexto' "
            "ORDER BY created_at DESC LIMIT %s",
            (atleta_id, limit)).fetchall()
        return [r[0] for r in rows]
    except Exception:
        return []


def _extraer_y_limpiar(respuesta):
    """Saca las etiquetas [[CONTEXTO:...]] / [[ALERTA:...]] del texto visible y
    las devuelve como notas (tipo, texto) para guardar."""
    notas = []
    for tipo, pat in (('contexto', r'\[\[\s*CONTEXTO\s*:\s*(.+?)\]\]'),
                      ('alerta_coach', r'\[\[\s*ALERTA\s*:\s*(.+?)\]\]')):
        for m in _re_mem.findall(pat, respuesta, flags=_re_mem.IGNORECASE | _re_mem.DOTALL):
            t = m.strip()
            if t:
                notas.append((tipo, t))
    limpio = _re_mem.sub(r'\[\[\s*(?:CONTEXTO|ALERTA)\s*:.*?\]\]', '', respuesta,
                         flags=_re_mem.IGNORECASE | _re_mem.DOTALL).strip()
    return limpio, notas


@app.route('/api/atletas/<int:atleta_id>/asistente', methods=['POST'])
@requiere_login
def post_asistente(atleta_id):
    data = request.get_json(force=True) or {}
    mensaje = (data.get('mensaje') or '').strip()
    historial = data.get('historial', [])  # [{rol:'usuario'|'asistente', texto:'...'}]
    if not mensaje:
        return error('mensaje requerido')
    if len(mensaje) > 1000:
        return error('El mensaje es demasiado largo (maximo 1000 caracteres).')

    try:
        groq_key = os.environ.get('GROQ_API_KEY')
        if not groq_key:
            return ok({'respuesta': _RESPUESTA_AMIGABLE_SI_FALLA})

        plantilla_prompt = _cargar_prompt_asistente()

        conn = get_conn()
        atleta_row = conn.execute("SELECT nombre FROM atletas WHERE id=%s", (atleta_id,)).fetchone()
        perfil_row = conn.execute("SELECT perfil_json FROM perfil_atleta WHERE atleta_id=%s", (atleta_id,)).fetchone()
        ultima = conn.execute("""
            SELECT fecha, sport, tss_total, ctl, atl, tsb FROM sesiones
            WHERE atleta_id=%s AND ctl IS NOT NULL ORDER BY fecha DESC LIMIT 1
        """, (atleta_id,)).fetchone()
        try:
            _asegurar_memoria_asistente(conn)
            conn.commit()
        except Exception:
            try: conn.rollback()
            except Exception: pass
        memorias = _memorias_contexto(conn, atleta_id)
        conn.close()

        nombre_atleta = atleta_row[0] if atleta_row else 'el atleta'
        contexto = ''
        if atleta_id == _NATI_ID:
            nombre_atleta = 'Nati (Natalia Parada)'
            contexto += _IDENTIDAD_NATI + "\n\n"
        if ultima:
            contexto += f"Ultimo estado conocido ({ultima[0]}): CTL={ultima[3]}, ATL={ultima[4]}, TSB={ultima[5]}.\n"
        if perfil_row:
            contexto += f"Perfil calculado de este atleta (JSON, usar solo lo relevante a la pregunta):\n{perfil_row[0][:1500]}\n"
        if memorias:
            contexto += ("Lo que ya sabés de este atleta (de charlas anteriores, usalo con naturalidad):\n"
                         + "\n".join(f"- {x}" for x in memorias) + "\n")

        system_prompt = plantilla_prompt.format(nombre_atleta=nombre_atleta, contexto=contexto)
        if atleta_id == _NATI_ID:
            system_prompt += "\n" + _INSTRUCCIONES_NATI

        import requests as _requests
        r = _requests.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={'Authorization': f'Bearer {groq_key}', 'Content-Type': 'application/json'},
            json={
                'model': os.environ.get('GROQ_MODEL', 'openai/gpt-oss-120b'),
                'messages': [
                    {'role': 'system', 'content': system_prompt},
                ] + [
                    {'role': 'assistant' if h.get('rol') == 'asistente' else 'user',
                     'content': h.get('texto', '')[:500]}
                    for h in (historial or [])[-10:]  # últimos 10 mensajes
                ] + [
                    {'role': 'user', 'content': mensaje},
                ],
                'max_tokens': 2000,
                'temperature': 0.3,
            },
            timeout=30,
        )
        if r.status_code != 200:
            print(f"[asistente] Groq devolvio {r.status_code}: {r.text[:300]}")
            return ok({'respuesta': _RESPUESTA_AMIGABLE_SI_FALLA})

        respuesta = r.json()['choices'][0]['message']['content']
        if not respuesta or not respuesta.strip():
            return ok({'respuesta': _RESPUESTA_AMIGABLE_SI_FALLA})

        # Nati: aprender contexto y levantar alertas para el coach desde las
        # etiquetas ocultas, y quitarlas del texto visible.
        if atleta_id == _NATI_ID:
            respuesta, notas = _extraer_y_limpiar(respuesta)
            if notas:
                try:
                    c2 = get_conn()
                    _asegurar_memoria_asistente(c2)
                    for tipo, texto in notas:
                        c2.execute(
                            "INSERT INTO asistente_memoria (atleta_id, tipo, texto) VALUES (%s,%s,%s)",
                            (atleta_id, tipo, texto[:500]))
                    c2.commit(); c2.close()
                except Exception as _e:
                    print(f"[asistente] no se pudo guardar memoria: {_e}")
            if not respuesta.strip():
                respuesta = "Dale, con gusto. ¿Querés que te cuente algo puntual de tus datos?"

        return ok({'respuesta': respuesta})

    except Exception as e:
        print(f"[asistente] Error interno: {type(e).__name__}: {e}")
        return ok({'respuesta': _RESPUESTA_AMIGABLE_SI_FALLA})


def requiere_coach(f):
    """Decorador para endpoints exclusivos del coach (crear atletas, gestionar
    usuarios de login, etc.) — rechaza cualquier sesión de rol 'atleta'."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        token = _token_de_request()
        sesion = _sesion_de_token(token)
        if sesion is None or sesion['rol'] != 'coach':
            return error('Requiere acceso de coach', 403)
        return f(*args, **kwargs)
    return wrapper


@app.route('/api/login', methods=['POST'])
def login():
    """
    Body: { usuario, password }
    Devuelve: { token, atleta_id, nombre, rol }
    Sirve tanto para atletas como para el coach — el rol determina a qué
    puede acceder cada token (ver requiere_login).
    """
    _init_auth_tables()
    body = request.get_json() or {}
    usuario = (body.get('usuario') or '').strip()
    password = body.get('password') or ''
    if not usuario or not password:
        return error('Usuario y contraseña requeridos')

    conn = get_conn()
    row = conn.execute(
        "SELECT atleta_id, password_hash, salt, rol, activo FROM usuarios_login WHERE usuario=%s",
        (usuario,)
    ).fetchone()
    conn.close()

    if not row:
        return error('Usuario o contraseña incorrectos', 401)
    atleta_id, password_hash, salt, rol, activo = row
    if not activo:
        return error('Usuario deshabilitado', 401)
    if not _verificar_password(password, salt, password_hash):
        return error('Usuario o contraseña incorrectos', 401)

    token = _crear_token(atleta_id, rol)

    nombre = 'Coach' if rol == 'coach' else ''
    if rol != 'coach':
        db = NOADatabase(DB_PATH)
        atletas = db.get_atletas()
        fila = atletas[atletas['id'] == atleta_id]
        nombre = fila.iloc[0]['nombre'] if len(fila) else ''

    return ok({'token': token, 'atleta_id': (int(atleta_id) if atleta_id is not None else None),
               'nombre': nombre, 'rol': rol})


@app.route('/api/logout', methods=['POST'])
def logout():
    token = _token_de_request()
    if token:
        conn = get_conn()
        conn.execute("DELETE FROM sesiones_login WHERE token=%s", (token,))
        conn.commit()
        conn.close()
    return ok({'mensaje': 'sesión cerrada'})


@app.route('/api/me', methods=['GET'])
def me():
    """Devuelve el atleta_id/nombre/rol asociado al token actual."""
    token = _token_de_request()
    sesion = _sesion_de_token(token)
    if sesion is None:
        return error('No autenticado o sesión expirada', 401)
    if sesion['rol'] == 'coach':
        return ok({'atleta_id': None, 'nombre': 'Coach', 'rol': 'coach'})
    db = NOADatabase(DB_PATH)
    atletas = db.get_atletas()
    fila = atletas[atletas['id'] == sesion['atleta_id']]
    nombre = fila.iloc[0]['nombre'] if len(fila) else ''
    return ok({'atleta_id': int(sesion['atleta_id']), 'nombre': nombre, 'rol': 'atleta'})


@app.route('/api/admin/crear_usuario_login', methods=['POST'])
@requiere_coach
def admin_crear_usuario_login():
    """
    Endpoint para que EL COACH cree el usuario/contraseña de un atleta.
    Body: { atleta_id, usuario, password }
    Protegido con @requiere_coach — solo una sesión de coach ya logueada
    puede crear o actualizar credenciales de atletas.
    """
    _init_auth_tables()
    body = request.get_json() or {}
    atleta_id = body.get('atleta_id')
    usuario = (body.get('usuario') or '').strip()
    password = body.get('password') or ''
    if not atleta_id or not usuario or not password:
        return error('atleta_id, usuario y password son requeridos')
    if len(password) < 4:
        return error('La contraseña debe tener al menos 4 caracteres')

    salt = secrets.token_hex(16)
    password_hash = _hash_password(password, salt)
    ahora = datetime.utcnow().isoformat()

    conn = get_conn()
    try:
        conn.execute("""
            INSERT INTO usuarios_login (atleta_id, usuario, password_hash, salt, rol, creado, activo)
            VALUES (%s,%s,%s,%s,'atleta',%s,1)
            ON CONFLICT(atleta_id) DO UPDATE SET
                usuario=excluded.usuario,
                password_hash=excluded.password_hash,
                salt=excluded.salt
        """, (atleta_id, usuario, password_hash, salt, ahora))
        conn.commit()
    except psycopg2.IntegrityError:
        conn.close()
        return error('Ese nombre de usuario ya está en uso por otro atleta')
    conn.close()
    return ok({'atleta_id': atleta_id, 'usuario': usuario})


@app.route('/api/admin/bootstrap_coach', methods=['POST'])
def bootstrap_coach():
    """
    Crea el usuario del COACH — pensado para usarse UNA SOLA VEZ al
    configurar el sistema. Una vez que existe un usuario con rol='coach',
    este endpoint se desactiva solo (devuelve 403) para que no quede una
    puerta abierta indefinidamente sin protección.

    Body: { usuario, password }
    """
    _init_auth_tables()
    conn = get_conn()
    ya_existe = conn.execute(
        "SELECT COUNT(*) FROM usuarios_login WHERE rol='coach'"
    ).fetchone()[0]
    if ya_existe > 0:
        conn.close()
        return error('Ya existe un usuario coach — este endpoint solo funciona una vez. '
                      'Para cambiar la contraseña del coach, hacelo directo en la base de datos.', 403)

    body = request.get_json() or {}
    usuario = (body.get('usuario') or '').strip()
    password = body.get('password') or ''
    if not usuario or not password:
        conn.close()
        return error('Usuario y contraseña requeridos')
    if len(password) < 4:
        conn.close()
        return error('La contraseña debe tener al menos 4 caracteres')

    salt = secrets.token_hex(16)
    password_hash = _hash_password(password, salt)
    ahora = datetime.utcnow().isoformat()
    try:
        conn.execute("""
            INSERT INTO usuarios_login (atleta_id, usuario, password_hash, salt, rol, creado, activo)
            VALUES (NULL, %s, %s, %s, 'coach', %s, 1)
        """, (usuario, password_hash, salt, ahora))
        conn.commit()
    except psycopg2.IntegrityError:
        conn.close()
        return error('Ese nombre de usuario ya está en uso')
    conn.close()
    return ok({'usuario': usuario, 'rol': 'coach'})


_init_auth_tables()


# ─── ATLETAS ──────────────────────────────────────────────────────────────────

@app.route('/api/atletas', methods=['GET'])
def listar_atletas():
    """Lista todos los atletas activos (con HANNA + riesgo para el home del coach)."""
    db = NOADatabase(DB_PATH)
    atletas = db.get_atletas()

    # HANNA + riesgo viral (último disponible) por atleta, en una sola conexión.
    hanna_map = {}
    try:
        _c = get_conn()
        for _, a in atletas.iterrows():
            aid = int(a['id'])
            r = _c.execute("""
                SELECT hanna_life, hanna_nivel, estado_autonomico, riesgo_viral, riesgo_viral_nivel
                FROM sleep_hrv WHERE atleta_id=%s AND hanna_life IS NOT NULL
                ORDER BY fecha DESC LIMIT 1
            """, (aid,)).fetchone()
            d = {'hanna': r[0], 'hanna_nivel': r[1], 'cuerpo': r[2],
                 'riesgo_viral': r[3], 'riesgo_viral_nivel': r[4]} if r else {}
            # Serie corta de CTL (últimos ~30 días) para la curva del home.
            try:
                sc = _c.execute("""
                    SELECT fecha, ctl FROM sesiones
                    WHERE atleta_id=%s AND ctl IS NOT NULL
                    ORDER BY fecha DESC LIMIT 30
                """, (aid,)).fetchall()
                d['ctl_serie'] = [float(x[1]) for x in reversed(sc) if x[1] is not None]
            except Exception:
                d['ctl_serie'] = []
            hanna_map[aid] = d
        _c.close()
    except Exception as e:
        print(f"[listar_atletas] hanna map: {e}")

    result = []
    for _, a in atletas.iterrows():
        estado = db.get_estado_actual(int(a['id']))
        def _clean(v):
            import math
            if v is None: return None
            if isinstance(v, float) and math.isnan(v): return None
            return v
        h = hanna_map.get(int(a['id']), {})
        result.append({
            'id'          : int(a['id']),
            'nombre'      : _clean(a['nombre']),
            'email'       : _clean(a['email']),
            'deporte'     : _clean(a['deporte_ppal']),
            'lthr_run'    : _clean(a['lthr_run']),
            'ctl'         : estado.get('ctl'),
            'atl'         : estado.get('atl'),
            'tsb'         : estado.get('tsb'),
            'hrv_flag'    : estado.get('hrv_flag'),
            'km_semana'   : estado.get('km_semana'),
            'hanna'       : _clean(h.get('hanna')),
            'hanna_nivel' : h.get('hanna_nivel'),
            'cuerpo'      : _clean(h.get('cuerpo')),
            'riesgo_viral': _clean(h.get('riesgo_viral')),
            'riesgo_viral_nivel': h.get('riesgo_viral_nivel'),
            'ctl_serie'   : h.get('ctl_serie') or [],
        })
    return ok(result)


@app.route('/api/atletas', methods=['POST'])
def crear_atleta():
    """Crea un atleta nuevo."""
    d = request.json or {}
    required = ['nombre', 'email']
    for f in required:
        if not d.get(f):
            return error(f'Campo requerido: {f}')

    db = NOADatabase(DB_PATH)
    atleta_id = db.crear_atleta({
        'nombre':           d['nombre'],
        'email':            d['email'],
        'garmin_user':      d.get('garmin_email') or d.get('garmin_user') or d['email'],
        'garmin_pass':      d.get('garmin_password') or d.get('garmin_pass'),
        'lthr_run':         d.get('lthr_run'),
        'lthr_bike':        d.get('lthr_bike'),
        'lthr_swim':        d.get('lthr_swim'),
        'ftp_watts':        d.get('ftp') or d.get('ftp_watts'),
        'hr_max':           d.get('hr_max'),
        'peso_kg':          d.get('peso') or d.get('peso_kg'),
        'altura_cm':        d.get('altura_cm'),
        'edad':             d.get('edad'),
        'sexo':             d.get('sexo', 'M'),
        'deporte_ppal':     d.get('deporte_ppal', 'running'),
        'css_100m':         d.get('css'),
        'nivel_experiencia':d.get('nivel'),
        'horas_semana':     d.get('horas_semana'),
    })
    return ok({'id': atleta_id, 'atleta_id': atleta_id}), 201


@app.route('/api/atletas/<int:atleta_id>', methods=['GET'])
@requiere_login
def get_atleta(atleta_id):
    """Retorna datos completos de un atleta."""
    db = NOADatabase(DB_PATH)
    atleta = db.get_atleta(atleta_id)
    if not atleta:
        return error('Atleta no encontrado', 404)
    return ok(atleta)


@app.route('/api/atletas/<int:atleta_id>', methods=['PUT'])
@requiere_login
def actualizar_atleta_endpoint(atleta_id):
    """
    Actualiza el perfil fisiologico de un atleta existente (LTHR run/bike/
    swim, FTP, CSS, HR max, peso, etc). Solo pisa los campos que vienen en
    el body -- el resto del perfil queda igual.
    """
    datos = request.json or {}
    db = NOADatabase(DB_PATH)
    atleta = db.get_atleta(atleta_id)
    if not atleta:
        return error('Atleta no encontrado', 404)
    db.actualizar_atleta(atleta_id, datos)
    atleta_actualizado = db.get_atleta(atleta_id)
    return ok(atleta_actualizado)


# ─── ESTADO ACTUAL ────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/estado', methods=['GET'])
@requiere_login
def get_estado(atleta_id):
    """Estado actual del atleta: CTL, ATL, TSB, HRV, sueño."""
    db = NOADatabase(DB_PATH)
    # Recalcular CTL fresco antes de devolver
    db.actualizar_ctl_atl_tsb(atleta_id)
    estado = db.get_estado_actual(atleta_id)
    atleta_check = estado.get('atleta') or {}
    if not atleta_check.get('id'):
        return error('Atleta no encontrado', 404)

    # Agregar datos de graficos
    graficos = db.get_datos_graficos(atleta_id, dias=90)

    return ok(_limpiar_nan({
        'estado'  : estado,
        'training': graficos['training'][-30:],
        'sleep'   : graficos['sleep'][-14:],
    }))


# ─── ZONAS ────────────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/zonas', methods=['GET'])
@requiere_login
def get_zonas(atleta_id):
    """Zonas de entrenamiento personalizadas del atleta."""
    db = NOADatabase(DB_PATH)
    atleta = db.get_atleta(atleta_id)
    if not atleta:
        return error('Atleta no encontrado', 404)

    lthr    = atleta.get('lthr_run', 162)
    hr_max  = atleta.get('hr_max', 190)
    edad    = atleta.get('edad', 40)

    # Obtener pace Z2 real
    conn = get_conn()
    pace_z2 = 5.55
    try:
        lthr_z2_min = round(lthr * 0.75)
        lthr_z2_max = round(lthr * 0.87)
        rp = conn.execute('''
            SELECT AVG(pace) FROM sesiones
            WHERE atleta_id=%s AND hr_avg BETWEEN %s AND %s
            AND pace > 4.0 AND pace < 7.5
            AND duration_min > 20
        ''', (atleta_id, lthr_z2_min, lthr_z2_max)).fetchone()
        if rp and rp[0]:
            pace_z2 = round(float(rp[0]), 2)
    except Exception:
        # Rollback defensivo: si la conexión se reutilizara más abajo
        # (hoy no es el caso, se cierra enseguida) quedaría "envenenada"
        # en Postgres tras cualquier error dentro de una transacción.
        conn.rollback()
    conn.close()

    zonas = calcular_zonas_atleta(lthr, hr_max, pace_z2)

    return ok({
        'atleta_id' : atleta_id,
        'lthr'      : lthr,
        'hr_max'    : hr_max,
        'pace_z2'   : pace_z2,
        'zonas'     : zonas,
    })


# ─── PRESCRIPCIÓN ─────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/prescripcion', methods=['GET'])
@requiere_login
def get_prescripcion(atleta_id):
    """Prescripción activa del atleta con bloques detallados — multideporte."""
    conn = get_conn()

    row = conn.execute('''
        SELECT id, fase, tss_semana_total, fecha_generada, estado
        FROM prescripciones
        WHERE atleta_id=%s AND estado IN ('pendiente','aprobada')
        ORDER BY id DESC LIMIT 1
    ''', (atleta_id,)).fetchone()

    if not row:
        conn.close()
        return ok({'prescripcion': None,
                   'mensaje': 'Sin prescripción activa. Ejecutar ciclo semanal.'})

    presc_id = row[0]

    # Leer columnas disponibles en prescripcion_bloques
    from db_compat import columnas_de_tabla
    cols = columnas_de_tabla(conn, 'prescripcion_bloques')

    # Query dinámica según columnas existentes
    extra_cols = []
    if 'sport'          in cols: extra_cols.append('sport')
    if 'sesion_sport'   in cols: extra_cols.append('sesion_sport')
    if 'sesion_nombre'  in cols: extra_cols.append('sesion_nombre')
    if 'sesion_fecha'   in cols: extra_cols.append('sesion_fecha')
    if 'sesion_duracion'in cols: extra_cols.append('sesion_duracion')
    if 'sesion_tss'     in cols: extra_cols.append('sesion_tss')
    if 'watts_min'      in cols: extra_cols.append('watts_min')
    if 'watts_max'      in cols: extra_cols.append('watts_max')
    if 'completada'     in cols: extra_cols.append('completada')
    if 'sesion_descripcion' in cols: extra_cols.append('sesion_descripcion')

    extra_select = (', ' + ', '.join(extra_cols)) if extra_cols else ''

    bloques = conn.execute(f'''
        SELECT sesion_num, bloque_num, nombre, zona, zona_nombre,
               duracion_min, repeticiones, pausa_min, pausa_activa,
               hr_min, hr_max, pace_ref, descripcion{extra_select}
        FROM prescripcion_bloques
        WHERE prescripcion_id=%s
          AND sesion_fecha IS NOT NULL AND sesion_fecha != ''
        ORDER BY sesion_num, bloque_num
    ''', (presc_id,)).fetchall()

    conn.close()

    # Índices de columnas extra (base = 13)
    def get_extra(b, name):
        if name in extra_cols:
            return b[13 + extra_cols.index(name)]
        return None

    # Agrupar bloques por sesión y extraer metadata de sesión
    ses_bloques  = {}
    ses_metadata = {}  # sesion_num → {sport, nombre, fecha, duracion, tss}

    for b in bloques:
        sn = b[0]
        if sn not in ses_bloques:
            ses_bloques[sn] = []
            # Metadata de la sesión — tomada del primer bloque
            ses_sport    = get_extra(b, 'sesion_sport') or get_extra(b, 'sport') or 'running'
            ses_nombre   = get_extra(b, 'sesion_nombre') or f'Sesión {sn}'
            ses_fecha    = get_extra(b, 'sesion_fecha') or ''
            ses_duracion = get_extra(b, 'sesion_duracion') or 0
            ses_tss      = get_extra(b, 'sesion_tss') or 0
            ses_metadata[sn] = {
                'sport'   : ses_sport,
                'nombre'  : ses_nombre,
                'fecha'   : ses_fecha,
                'duracion': ses_duracion,
                'tss'     : ses_tss,
            }

        ses_bloques[sn].append({
            'bloque_num'  : b[1],
            'nombre'      : b[2],
            'zona'        : b[3],
            'zona_nombre' : b[4],
            'duracion_min': b[5],
            'repeticiones': b[6],
            'pausa_min'   : b[7],
            'pausa_activa': bool(b[8]),
            'hr_min'      : b[9],
            'hr_max'      : b[10],
            'pace_ref'    : b[11],
            'descripcion' : b[12],
            'sport'       : get_extra(b, 'sport') or get_extra(b, 'sesion_sport') or 'running',
            'watts_min'   : get_extra(b, 'watts_min'),
            'watts_max'   : get_extra(b, 'watts_max'),
            'completada'  : get_extra(b, 'completada'),
            'sesion_descripcion': get_extra(b, 'sesion_descripcion'),
        })

    # Armar lista de sesiones a partir de los bloques (dinámica, soporta 3 o 9)
    sesiones = []
    for sn in sorted(ses_bloques.keys()):
        meta = ses_metadata.get(sn, {})
        bloques_ses = ses_bloques[sn]

        # HR del bloque principal (el de mayor intensidad o el segundo)
        b_ref = bloques_ses[1] if len(bloques_ses) > 1 else bloques_ses[0]

        # completada se guarda igual en todos los bloques de la sesión —
        # tomamos el primero que tenga un valor no nulo
        completada_ses  = next((b.get('completada') for b in bloques_ses if b.get('completada')), None)
        descripcion_ses = next((b.get('sesion_descripcion') for b in bloques_ses if b.get('sesion_descripcion')), '')

        sesiones.append({
            'sesion_num': sn,           # CRÍTICO: el frontend lo usa para PATCH/DELETE
            'id'        : sn,           # alias por compatibilidad (ses.sesion_num||ses.id)
            'sport'   : meta.get('sport', 'running'),
            'nombre'  : meta.get('nombre', f'Sesión {sn}'),
            'fecha'   : meta.get('fecha', ''),
            'duracion': meta.get('duracion', 0),
            'tss'     : meta.get('tss', 0),
            'hr_min'  : b_ref.get('hr_min'),
            'hr_max'  : b_ref.get('hr_max'),
            'completada': completada_ses,   # 'done' | 'partial' | 'miss' | None — usado por getEstado() en el frontend
            'descripcion': descripcion_ses, # incluye nivel de carga + nutrición cuando aplica
            'bloques' : bloques_ses,
        })

    # ── Cerebro: diagnóstico rápido para el dashboard ──
    cerebro_diag = None
    try:
        conn2 = get_conn()
        from noah_cerebro import evaluar_atleta, decidir_foco
        ev = evaluar_atleta(conn2, atleta_id)
        atleta_dep = conn2.execute(
            "SELECT deporte_ppal FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()
        dep = (atleta_dep[0] if atleta_dep else 'running') or 'running'
        ct = '21K' if dep == 'running' else 'olimpico'
        tss_o = round((ev.get('ctl') or 30) * 7)
        foco = decidir_foco(ev, row[1] or 'A', ct, tss_o)
        conn2.close()
        cerebro_diag = {
            'sistemas': ev.get('sistemas', {}),
            'readiness': ev.get('readiness'),
            'limitante': foco.get('limitante'),
            'foco': foco.get('foco'),
            'explicacion': foco.get('explicacion'),
            'n_calidad': foco.get('n_calidad'),
        }
    except Exception:
        pass

    return ok({
        'prescripcion': {
            'id'            : presc_id,
            'fase'          : row[1],
            'tss_total'     : row[2],
            'fecha_generada': row[3],
            'estado'        : row[4],
            'sesiones'      : sesiones,
        },
        'cerebro': cerebro_diag,
    })


@app.route('/api/atletas/<int:atleta_id>/prescripcion/<int:presc_id>/sesion/<int:sesion_num>/push_garmin', methods=['POST'])
@requiere_login
def push_sesion_garmin(atleta_id, presc_id, sesion_num):
    """Envía una sesión PRESCRIPTA de NOAH al Garmin del atleta como workout
    estructurado, y la agenda a su fecha (baja al reloj). Solo lectura de la
    prescripción; no toca datos. Propiedad verificada en backend."""
    try:
        from db_compat import columnas_de_tabla
        conn = get_conn()
        try:
            # La prescripción debe pertenecer al atleta de la URL (salvo coach).
            dueno = conn.execute(
                'SELECT atleta_id FROM prescripciones WHERE id=%s', (presc_id,)
            ).fetchone()
            if not dueno:
                return error('Prescripción no encontrada', 404)
            if dueno[0] != atleta_id:
                return error('La prescripción no pertenece a este atleta', 403)

            cols = set(columnas_de_tabla(conn, 'prescripcion_bloques'))
            campos = ['nombre', 'zona', 'zona_nombre', 'duracion_min',
                      'repeticiones', 'pausa_min', 'pausa_activa', 'hr_min',
                      'hr_max', 'pace_ref', 'descripcion', 'watts_min',
                      'watts_max', 'sport', 'sesion_sport', 'sesion_nombre',
                      'sesion_fecha']
            sel = [c for c in campos if c in cols]
            orden = 'bloque_num' if 'bloque_num' in cols else 'id'
            filas = conn.execute(
                f"SELECT {', '.join(sel)} FROM prescripcion_bloques "
                f"WHERE prescripcion_id=%s AND sesion_num=%s ORDER BY {orden}",
                (presc_id, sesion_num)
            ).fetchall()
        finally:
            conn.close()

        if not filas:
            return error('No se encontraron bloques para esa sesión', 404)

        bloques = [dict(zip(sel, f)) for f in filas]
        sport = next((b.get('sesion_sport') or b.get('sport')
                      for b in bloques if (b.get('sesion_sport') or b.get('sport'))),
                     'running')
        nombre = next((b.get('sesion_nombre') for b in bloques if b.get('sesion_nombre')),
                      f'NOAH — sesión {sesion_num}')
        fecha = next((b.get('sesion_fecha') for b in bloques if b.get('sesion_fecha')), None)

        from garmin_workout_push import bloques_a_workout_garmin, push_workout_a_garmin
        workout = bloques_a_workout_garmin(sport, nombre, bloques)
        res = push_workout_a_garmin(get_conn, atleta_id, workout, fecha)

        return ok({
            'ok': True,
            'workoutId': res['workoutId'],
            'agendado': res['scheduled'],
            'fecha': (str(fecha)[:10] if fecha else None),
            'nombre': nombre,
            'sport': sport,
            'pasos': len(bloques),
        })
    except Exception as e:
        return error(f'push_garmin: {e}', 500)


@app.route('/api/atletas/<int:atleta_id>/sesiones/<int:sesion_id>', methods=['PATCH'])
@requiere_login
def actualizar_estado_sesion(atleta_id, sesion_id):
    """Marca una sesión como done/partial/miss O actualiza sus bloques."""
    d = request.json or {}
    conn = get_conn()

    # Asegurar que la columna 'completada' existe (defensivo — no rompe nada si ya existe)
    from db_compat import asegurar_columnas
    asegurar_columnas(conn, 'prescripcion_bloques', [('completada', 'TEXT')])
    conn.commit()

    # Caso 1: actualizar estado
    estado = d.get('estado')
    if estado and estado in ('done', 'partial', 'miss'):
        conn.execute('''
            UPDATE prescripcion_bloques SET completada=%s
            WHERE prescripcion_id IN (
                SELECT id FROM prescripciones WHERE atleta_id=%s AND estado IN ('pendiente','aprobada')
                ORDER BY id DESC LIMIT 1
            ) AND sesion_num=%s
        ''', (estado, atleta_id, sesion_id))
        conn.commit()
        conn.close()
        return ok({'actualizado': True, 'estado': estado})

    # Caso 2: actualizar bloques (edición desde el coach)
    bloques = d.get('bloques')
    if bloques:
        presc = conn.execute('''
            SELECT id FROM prescripciones WHERE atleta_id=%s AND estado IN ('pendiente','aprobada')
            ORDER BY id DESC LIMIT 1
        ''', (atleta_id,)).fetchone()
        if not presc:
            conn.close()
            return error('Sin prescripción activa')
        presc_id = presc[0]

        # Obtener columnas disponibles
        from db_compat import columnas_de_tabla
        cols = columnas_de_tabla(conn, 'prescripcion_bloques')

        # ── CRÍTICO: leer los metadatos de sesión (fecha, nombre, sport, etc.)
        # de los bloques ORIGINALES que ya están en la DB, ANTES de borrarlos.
        # Estos campos viven a nivel SESIÓN, no vienen en cada bloque que manda
        # el frontend al editar — si se buscan ahí, siempre son None y se
        # pierde la fecha/nombre de la sesión al guardar una edición.
        META_COLS = ['sport','sesion_sport','sesion_nombre','sesion_fecha',
                     'sesion_duracion','sesion_tss','sesion_descripcion']
        meta_existente = {}
        fila_original = conn.execute(f'''
            SELECT {','.join(c for c in META_COLS if c in cols)}
            FROM prescripcion_bloques
            WHERE prescripcion_id=%s AND sesion_num=%s
            LIMIT 1
        ''', (presc_id, sesion_id)).fetchone()
        cols_meta_presentes = [c for c in META_COLS if c in cols]
        if fila_original:
            meta_existente = dict(zip(cols_meta_presentes, fila_original))

        # El payload puede mandar overrides a nivel sesión (ej. nueva fecha
        # si el coach mueve la sesión de día) — si vienen, tienen prioridad.
        for k, payload_key in [('sesion_fecha','fecha'), ('sesion_nombre','nombre'),
                                ('sesion_sport','sport'), ('sesion_duracion','duracion'),
                                ('sesion_tss','tss')]:
            if d.get(payload_key) is not None:
                meta_existente[k] = d.get(payload_key)

        # Si después de todo esto sigue sin haber fecha, no se puede guardar —
        # mejor rechazar con error claro que perder el dato silenciosamente.
        if not meta_existente.get('sesion_fecha'):
            conn.close()
            return error('No se encontró la fecha original de la sesión — no se puede guardar la edición sin fecha.')

        # ── Recalcular nutrición SIEMPRE al guardar, sin importar si la sesión
        # se generó automáticamente o la editó el coach a mano. La nutrición
        # es una función matemática de duración+intensidad+peso real — no
        # depende del origen de la sesión.
        try:
            from noah_nutricion_completa import construir_recomendacion_durante

            sport_real = meta_existente.get('sesion_sport') or meta_existente.get('sport') or 'running'

            # Duración total real, incluyendo pausas entre repeticiones —
            # misma fórmula que usa el frontend para mostrar el total.
            dur_total = 0.0
            suma_if_x_dur = 0.0
            ZONA_IF = {'Z1':0.65,'Z2':0.80,'Z3':0.88,'Z4':0.95,'Z5':1.02,'Z6':1.10,
                       'BZ1':0.55,'BZ2':0.80,'BZ3':0.88,'BZ4':0.95,'BZ5':1.05,'BZ6':1.20,'BZ7':1.40}
            for b in bloques:
                reps    = b.get('repeticiones', 1) or 1
                dur     = b.get('duracion_min', 0) or 0
                pausa   = b.get('pausa_min', 0) or 0
                n_pausas = max(0, reps - 1)
                dur_bloque_total = dur*reps + pausa*n_pausas
                dur_total += dur_bloque_total
                if_zona = ZONA_IF.get(b.get('zona', 'Z2'), 0.75)
                suma_if_x_dur += if_zona * dur_bloque_total

            if_promedio = (suma_if_x_dur / dur_total) if dur_total > 0 else 0.75

            peso_row = conn.execute("SELECT peso_kg FROM atletas WHERE id=%s", (atleta_id,)).fetchone()
            peso_kg = peso_row[0] if peso_row and peso_row[0] else None

            rec = construir_recomendacion_durante(
                deporte=sport_real, dur_min=dur_total, intensidad_if=if_promedio, peso_kg=peso_kg
            )
            texto_nutricion = rec.get('texto_corto', '')

            # Preservar cualquier otro contenido de la descripción (ej. "Nivel ALTO — metodo")
            # que no sea la nutrición vieja, y reemplazar solo la parte de nutrición.
            desc_previa = meta_existente.get('sesion_descripcion') or ''
            desc_sin_nutricion = desc_previa.split(' | Nutrición:')[0].split('Nutrición:')[0].strip(' |')
            nueva_desc = (f'{desc_sin_nutricion} | Nutrición: {texto_nutricion}'
                          if desc_sin_nutricion else f'Nutrición: {texto_nutricion}')
            if 'sesion_descripcion' in cols_meta_presentes:
                meta_existente['sesion_descripcion'] = nueva_desc
        except Exception:
            # Rollback OBLIGATORIO acá: la conexión sigue usándose más abajo
            # (DELETE/INSERT de prescripcion_bloques) — si el SELECT de arriba
            # falló dentro de una transacción Postgres y no se hace rollback,
            # esas consultas posteriores fallarían en cascada con
            # "current transaction is aborted". Nutrición sigue siendo
            # silenciosa/no bloqueante — el rollback no cambia ese comportamiento,
            # solo evita que el error se propague a operaciones no relacionadas.
            conn.rollback()

        # Borrar bloques actuales de esa sesión
        conn.execute(
            'DELETE FROM prescripcion_bloques WHERE prescripcion_id=%s AND sesion_num=%s',
            (presc_id, sesion_id)
        )

        # Insertar bloques nuevos, aplicando los metadatos de sesión a TODOS
        for i, b in enumerate(bloques, start=1):
            datos = {
                'prescripcion_id': presc_id, 'atleta_id': atleta_id,
                'sesion_num': sesion_id, 'bloque_num': i,
                'nombre': b.get('nombre',''), 'zona': b.get('zona','Z2'),
                'zona_nombre': b.get('zona_nombre',''),
                'duracion_min': b.get('duracion_min', 10),
                'repeticiones': b.get('repeticiones', 1),
                'pausa_min': b.get('pausa_min', 0),
                'pausa_activa': int(b.get('pausa_activa', True)),
                'hr_min': b.get('hr_min'), 'hr_max': b.get('hr_max'),
                'pace_ref': b.get('pace_ref'), 'descripcion': b.get('descripcion',''),
            }
            if 'watts_min' in cols: datos['watts_min'] = b.get('watts_min')
            if 'watts_max' in cols: datos['watts_max'] = b.get('watts_max')

            # Metadatos de sesión — SIEMPRE desde meta_existente, nunca desde
            # el bloque individual (que no los tiene).
            for col in cols_meta_presentes:
                datos[col] = meta_existente.get(col)

            ks = list(datos.keys())
            conn.execute(
                f"INSERT INTO prescripcion_bloques ({','.join(ks)}) VALUES ({','.join(['%s']*len(ks))})",
                list(datos.values())
            )

        conn.commit()
        conn.close()
        return ok({'actualizado': True, 'bloques': len(bloques), 'tss': d.get('tss'),
                   'fecha': meta_existente.get('sesion_fecha')})

    conn.close()
    return error('Nada que actualizar')


@app.route('/api/atletas/<int:atleta_id>/sesiones/<int:sesion_id>', methods=['DELETE'])
@requiere_login
def borrar_sesion(atleta_id, sesion_id):
    """Borra todos los bloques de una sesión de la prescripción activa."""
    conn = get_conn()
    conn.execute('''
        DELETE FROM prescripcion_bloques
        WHERE prescripcion_id IN (
            SELECT id FROM prescripciones WHERE atleta_id=%s AND estado IN ('pendiente','aprobada')
            ORDER BY id DESC LIMIT 1
        )
        AND sesion_num=%s
    ''', (atleta_id, sesion_id))
    conn.commit()
    conn.close()
    return ok({'borrado': True})


@app.route('/api/atletas/<int:atleta_id>/ciclo', methods=['POST'])
@requiere_login
def generar_ciclo(atleta_id):
    """
    Genera la prescripción semanal del atleta.

    Flujo completo:
      1. Marca todas las prescripciones anteriores como 'vencida'
      2. Lee receta del Optimizer (si fue aplicada en los últimos 28 días)
      3. Corre NOAH Intel internamente para calcular TSS del día
      4. Llama a ciclo_semanal.py con los parámetros enriquecidos
      5. Devuelve la nueva prescripción activa

    Body JSON opcional:
      { "forzar": true }   → genera aunque ya haya una activa esta semana
    """
    import subprocess
    from datetime import datetime

    # Acepta requests con o sin body/Content-Type
    try:
        datos = request.get_json(force=True, silent=True) or {}
    except Exception:
        datos = {}
    forzar = datos.get('forzar', False)
    conn   = get_conn()
    pasos  = []

    try:
        # ── 1. INVALIDAR PRESCRIPCIONES ANTERIORES ───────────────────────────
        rows_previas = conn.execute(
            "SELECT id FROM prescripciones WHERE atleta_id=%s AND estado IN ('pendiente','aprobada')",
            (atleta_id,)
        ).fetchall()

        if rows_previas:
            ids_previos = [r[0] for r in rows_previas]
            conn.execute(
                "UPDATE prescripciones SET estado='vencida' WHERE atleta_id=%s AND estado IN ('pendiente','aprobada')",
                (atleta_id,)
            )
            conn.commit()
            pasos.append({
                'paso'   : 'invalidar_previas',
                'ok'     : True,
                'detalle': f'{len(ids_previos)} prescripción(es) marcadas como vencida',
            })
        else:
            pasos.append({'paso': 'invalidar_previas', 'ok': True, 'detalle': 'Sin prescripciones previas activas'})

        # ── 2. LEER RECETA DEL OPTIMIZER ─────────────────────────────────────
        receta_optimizer = None
        receta_fecha     = None
        try:
            row_perfil = conn.execute(
                'SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
                (atleta_id,)
            ).fetchone()
            if row_perfil:
                perfil = json.loads(row_perfil[0])
                receta_raw   = perfil.get('receta_optimizer')
                receta_fecha = perfil.get('receta_fecha')

                # Solo usar la receta si fue aplicada en los últimos 28 días
                if receta_raw and receta_fecha:
                    try:
                        dias_receta = (date.today() - date.fromisoformat(receta_fecha)).days
                        if dias_receta <= 28:
                            receta_optimizer = receta_raw
                    except Exception:
                        receta_optimizer = receta_raw  # si falla el parse, la usamos igual

            pasos.append({
                'paso'          : 'leer_optimizer',
                'ok'            : True,
                'receta'        : receta_optimizer,
                'receta_fecha'  : receta_fecha,
                'detalle'       : f'Receta "{receta_optimizer}" activa' if receta_optimizer else 'Sin receta del optimizer (se usará lógica por defecto)',
            })
        except Exception as e:
            pasos.append({'paso': 'leer_optimizer', 'ok': False, 'detalle': str(e)})

        # ── 3. NOAH INTEL — TSS del día (diagnóstico interno) ────────────────
        tss_hoy    = None
        intel_data = {}
        try:
            # Intentar importar el módulo de intel/diagnóstico
            try:
                from noah_intel import calcular_intel_diario
                intel_data = calcular_intel_diario(conn, atleta_id) or {}
                tss_hoy    = intel_data.get('tss_hoy') or intel_data.get('tss_dia')
            except ImportError:
                pass

            # Fallback: leer TSS directamente desde sesiones del día
            if tss_hoy is None:
                row_tss = conn.execute(
                    "SELECT SUM(tss_total) FROM sesiones WHERE atleta_id=%s AND fecha=%s AND tss_total > 0",
                    (atleta_id, str(date.today()))
                ).fetchone()
                tss_hoy = round(float(row_tss[0]), 1) if row_tss and row_tss[0] else 0.0

            pasos.append({
                'paso'   : 'noah_intel',
                'ok'     : True,
                'tss_hoy': tss_hoy,
                'detalle': f'TSS hoy: {tss_hoy}',
            })
        except Exception as e:
            tss_hoy = 0.0
            pasos.append({'paso': 'noah_intel', 'ok': False, 'detalle': str(e)})

        conn.close()
        conn = None

        # ── 4. LLAMAR A ciclo_semanal.py ─────────────────────────────────────
        # ciclo_semanal.py lee la receta del optimizer directamente desde
        # perfiles_macro (ya guardada por /optimizer/aplicar) y calcula
        # el TSS internamente con ML. Solo necesita --atleta.
        cmd = [
            sys.executable,
            str(BASE_DIR / 'ciclo_semanal.py'),
            '--atleta', str(atleta_id),
        ]

        env = _subprocess_env()
        result = subprocess.run(
            cmd,
            capture_output=True, text=True,
            cwd=str(BASE_DIR),
            encoding='utf-8', errors='replace',
            timeout=180,
            env=env,
        )

        if result.returncode != 0:
            stderr_full = result.stderr.strip()
            stdout_full = result.stdout.strip()
            pasos.append({'paso': 'ciclo_semanal', 'ok': False, 'detalle': stderr_full})
            return jsonify({
                'ok'    : False,
                'error' : f'Error en ciclo_semanal: {stderr_full}',
                'stdout': stdout_full,
                'pasos' : pasos,
            }), 500

        pasos.append({
            'paso'   : 'ciclo_semanal',
            'ok'     : True,
            'detalle': result.stdout[-200:].strip() or 'Prescripción generada',
        })

        # ── Matching automático post-ciclo ────────────────────────────────────
        try:
            from noah_matching import get_conn as match_conn, migrar_tabla_feedback, matching_atleta
            c2 = match_conn()
            migrar_tabla_feedback(c2)
            n_matched = matching_atleta(c2, atleta_id, dias=60, verbose=False)
            c2.close()
            pasos.append({'paso': 'matching', 'ok': True, 'sesiones_matcheadas': n_matched})
        except Exception as e_match:
            pasos.append({'paso': 'matching', 'ok': False, 'detalle': str(e_match)})

        # ── 5. DEVOLVER LA PRESCRIPCIÓN NUEVA ────────────────────────────────
        resp = get_prescripcion(atleta_id)

        # Inyectar log de pasos en la respuesta
        try:
            body = resp.get_json()
            if body and body.get('ok'):
                body['pasos'] = pasos
                body['receta_aplicada'] = receta_optimizer
                body['tss_hoy']         = tss_hoy
                return jsonify(body)
        except Exception:
            pass

        return resp

    except Exception as e:
        import traceback
        if conn:
            try: conn.close()
            except: pass
        return jsonify({
            'ok'   : False,
            'error': str(e),
            'trace': traceback.format_exc()[-400:],
            'pasos': pasos,
        }), 500


# ─── EDITAR PRESCRIPCIÓN ──────────────────────────────────────────────────────

@app.route('/api/prescripciones/<int:presc_id>/sesion/<int:ses_num>', methods=['PUT'])
def editar_sesion(presc_id, ses_num):
    """Edita el nombre de una sesión."""
    d = request.json or {}
    col = f'ses{ses_num}_tipo'
    conn = get_conn()
    conn.execute(f'UPDATE prescripciones SET {col}=%s WHERE id=%s',
                 (d.get('nombre'), presc_id))
    conn.commit()
    conn.close()
    return ok({'actualizado': True})


@app.route('/api/prescripciones/<int:presc_id>/bloque/<int:bloque_id>', methods=['PUT'])
def editar_bloque(presc_id, bloque_id):
    """Edita un bloque específico de la prescripción."""
    d = request.json or {}
    conn = get_conn()
    conn.execute('''
        UPDATE prescripcion_bloques SET
            nombre=%s, duracion_min=%s, repeticiones=%s,
            pausa_min=%s, hr_min=%s, hr_max=%s, descripcion=%s
        WHERE id=%s AND prescripcion_id=%s
    ''', (
        d.get('nombre'), d.get('duracion_min'), d.get('repeticiones'),
        d.get('pausa_min'), d.get('hr_min'), d.get('hr_max'),
        d.get('descripcion'), bloque_id, presc_id
    ))
    conn.commit()
    conn.close()
    return ok({'actualizado': True})


# ─── IMPORTAR ACTIVIDADES ─────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/import', methods=['POST'])
@requiere_login
def importar_actividades(atleta_id):
    """Recibe un Activities.csv y lo importa para el atleta."""
    if 'file' not in request.files:
        return error('Se requiere un archivo CSV')

    f = request.files['file']
    tmp_path = BASE_DIR / f'tmp_import_{atleta_id}.csv'
    f.save(str(tmp_path))

    import subprocess
    result = subprocess.run(
        [sys.executable, str(BASE_DIR / 'importar_activities.py'),
         '--atleta', str(atleta_id), '--csv', str(tmp_path)],
        capture_output=True, text=True, cwd=str(BASE_DIR), encoding='utf-8', errors='replace',
        env=_subprocess_env()
    )
    tmp_path.unlink(missing_ok=True)

    if result.returncode != 0:
        return error(f'Error importando: {result.stderr[:200]}')

    return ok({'mensaje': 'Importación completada', 'output': result.stdout[-500:]})


# ─── PERFIL MACRO ─────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/perfil_macrociclo', methods=['GET'])
@requiere_login
def get_perfil(atleta_id):
    """Retorna el perfil de macrociclo activo. NOTA: esta ruta se movio de
    /perfil a /perfil_macrociclo porque competia con get_perfil_atleta
    (el analisis de 15 puntos con ML) que usa la MISMA URL /perfil --
    dos rutas no pueden compartir la misma URL+metodo en Flask."""
    conn = get_conn()
    row = conn.execute(
        'SELECT datos_json, fecha_generado FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
        (atleta_id,)
    ).fetchone()
    conn.close()
    if not row:
        return ok({'perfil': None})
    return ok({'perfil': json.loads(row[0]), 'fecha': row[1]})


@app.route('/api/atletas/<int:atleta_id>/perfil', methods=['POST'])
@requiere_login
def crear_perfil(atleta_id):
    """Crea o actualiza el perfil de macrociclo."""
    d = request.json or {}
    conn = get_conn()
    conn.execute('UPDATE perfiles_macro SET activo=0 WHERE atleta_id=%s', (atleta_id,))
    conn.execute(
        'INSERT INTO perfiles_macro (atleta_id, fecha_generado, datos_json, activo) VALUES (%s,%s,%s,1)',
        (atleta_id, str(date.today()), json.dumps(d))
    )
    conn.commit()
    conn.close()
    return ok({'guardado': True}), 201


# ─── NUTRICIÓN POST-ENTRENAMIENTO ────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/nutricion_dia', methods=['GET'])
@requiere_login
def get_nutricion_dia(atleta_id):
    """Plan nutricional completo del dia: gasto, macros, 5 comidas, suplementos,
    nutricion durante/post, hidratacion, alertas bio. Personalizado por objetivo."""
    fecha = request.args.get('fecha')
    conn = get_conn()
    try:
        from noah_nutricion_v2 import nutricion_dia
        resultado = nutricion_dia(conn, atleta_id, fecha)
        conn.close()
        return ok(resultado)
    except Exception as e:
        try: conn.close()
        except: pass
        return error(f'Error calculando nutricion: {e}')


@app.route('/api/atletas/<int:atleta_id>/nutricion_post', methods=['GET'])
@requiere_login
def get_nutricion_post(atleta_id):
    """
    Calcula la recomendación de nutrición POST-entrenamiento usando datos
    REALES de la actividad sincronizada de Garmin (no la planificada).
    Aplica a las 3 disciplinas. Bibliografía: ISSN 2017, Moore 2015,
    Witard 2014, Shirreffs & Sawka 2011 (ver noah_nutricion_completa.py).

    Si falta el peso del atleta, lo declara explícitamente — no asume
    un valor promedio.

    Query params:
      fecha: fecha de la actividad (default hoy)
      sesion_id: id específico en 'sesiones' (opcional, si hay varias el mismo día)
      proxima_24h: 'true'/'false' si hay otra sesión exigente en <24h (opcional)
    """
    try:
        fecha       = request.args.get('fecha', str(date.today()))
        sesion_id   = request.args.get('sesion_id')
        proxima_str = request.args.get('proxima_24h')
        proxima_24h = (proxima_str.lower() == 'true') if proxima_str is not None else None

        conn = get_conn()

        atleta_row = conn.execute(
            "SELECT peso_kg FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()
        peso_kg = atleta_row[0] if atleta_row and atleta_row[0] else None

        # BUG corregido (sesión 6): esta query pedía columnas 'calories',
        # 'intensity_factor', 'if_sesion', 'temperatura_avg', que no existen
        # en la tabla real (la real es 'calorias', y las otras tres no
        # existen en absoluto) -- este endpoint tiraba excepción siempre
        # que se lo llamaba. Se deja con rollback-safe por si en algún
        # entorno faltase incluso 'calorias'.
        # intensity_factor SÍ existe en 'sesiones' (lo usa nutricion_dia). Se
        # lee para que la recomendación NO sea igual para todos: la intensidad
        # real de la sesión cambia proteína, CHO, hidratación y sodio.
        if sesion_id:
            act = _query_rollback_safe(conn, """
                SELECT sport, duration_min, tss_total, calorias, intensity_factor
                FROM sesiones WHERE id=%s
            """, (sesion_id,))
        else:
            act = _query_rollback_safe(conn, """
                SELECT sport, duration_min, tss_total, calorias, intensity_factor
                FROM sesiones WHERE atleta_id=%s AND fecha=%s
                ORDER BY duration_min DESC LIMIT 1
            """, (atleta_id, fecha))

        conn.close()

        if not act:
            return ok({'sin_actividad': True, 'mensaje': 'Sin actividad real registrada ese día.'})

        sport, dur_min, tss_total, calorias, if_real = act
        # Intensidad REAL de la sesión. Si no vino el IF directo, se estima
        # desde el TSS y la duración (proxy conservador), y recién como último
        # recurso cae a 0.75. Así cada sesión da una recomendación distinta.
        try:
            _ifr = float(if_real) if if_real else 0
        except Exception:
            _ifr = 0
        if _ifr and _ifr > 0:
            intensidad_if = min(_ifr, 1.2)
        elif tss_total and dur_min and float(dur_min) > 0:
            _dh = float(dur_min) / 60.0
            intensidad_if = min((float(tss_total) / (_dh * 100)) ** 0.5, 1.2) if _dh > 0 else 0.75
        else:
            intensidad_if = 0.75

        if not dur_min or dur_min <= 0:
            return ok({'sin_actividad': True, 'mensaje': 'Actividad sin duración válida.'})

        if not peso_kg:
            return ok({
                'sin_datos_atleta': True,
                'faltantes': ['peso_kg'],
                'mensaje': 'Falta el peso del atleta en su perfil — no se puede calcular '
                           'la recuperación post-entreno (proteína y CHO dependen del peso '
                           'corporal según ISSN 2017). Completar el dato en el perfil.',
                'sport': sport, 'duracion_real_min': dur_min,
            })

        from noah_nutricion_completa import (construir_recomendacion_post,
                                             construir_recomendacion_durante,
                                             calcular_hidratacion_durante)

        rec = construir_recomendacion_post(
            peso_kg=peso_kg, dur_real_min=dur_min, intensidad_if_real=intensidad_if,
            proxima_sesion_exigente_24h=proxima_24h
        )
        rec['sport'] = sport
        rec['duracion_real_min'] = dur_min
        rec['calorias_reales'] = calorias
        rec['intensidad_if_usada'] = round(intensidad_if, 2)

        # REPOSICIÓN según lo PERDIDO en ESTA sesión (no genérico para todos):
        # se estima el líquido/sodio sudados con el modelo de hidratación por
        # duración+intensidad+deporte, y se repone 125-150% del déficit
        # (Shirreffs & Sawka 2011). Declarado como estimación.
        try:
            hid = calcular_hidratacion_durante(dur_min, peso_kg, 20, intensidad_if, sport)
            perdida_ml = hid.get('liquido_ml_total') or 0
            sodio_mg = hid.get('sodio_mg_total') or 0
            rec['reposicion'] = {
                'liquido_perdido_ml_estimado': perdida_ml,
                'liquido_a_reponer_ml': round(perdida_ml * 1.35) if perdida_ml else None,
                'sodio_mg': sodio_mg,
                'es_estimacion': True,
                'fuentes_electrolitos': (['Bebida isotónica', 'Una pizca de sal en la comida/caldo',
                                          'Sales de rehidratación efervescentes'] if sodio_mg > 0 else []),
                'frutas': ['Banana (potasio + CHO rápido)', 'Naranja o mandarina',
                           'Dátiles', 'Sandía o melón (hidratan)'],
                'mensaje': hid.get('mensaje'),
            }
        except Exception as _e_hid:
            rec['reposicion'] = {'es_estimacion': True, 'error': str(_e_hid)}

        # Recomendación DURANTE (para mostrar junto al plan / próxima sesión de
        # este tipo), además del apartado de estrategias.
        try:
            rec['durante'] = construir_recomendacion_durante(sport, dur_min, intensidad_if, peso_kg)
        except Exception:
            rec['durante'] = None

        return ok(rec)

    except Exception as e:
        return error(str(e))


# ─── NUTRICIÓN COMPLETA (v2) ──────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/nutricion', methods=['GET'])
@requiere_login
def get_nutricion_completa(atleta_id):
    """
    Plan nutricional personalizado del día.
    Motor propio basado en datos reales del atleta.
    """
    conn = get_conn()
    try:
        from noah_nutricion_v2 import nutricion_dia
        fecha = request.args.get('fecha', str(date.today()))
        resultado = nutricion_dia(conn, atleta_id, fecha)
        conn.close()
        return ok(_limpiar_nan(resultado))
    except Exception as e:
        conn.close()
        import traceback
        traceback.print_exc()
        return error(str(e))


# ── NOAH Eat: parsear comida + balance ──
@app.route('/api/atletas/<int:atleta_id>/nutricion/eat', methods=['POST'])
@requiere_login
def noah_eat(atleta_id):
    """Parsea texto libre de comida y calcula balance vs objetivo."""
    conn = get_conn()
    try:
        from noah_nutricion_v2 import noah_eat_parsear, noah_eat_balance, nutricion_dia
        data = request.get_json() or {}
        texto = data.get('texto', '')
        if not texto:
            conn.close()
            return error('Sin texto')

        # Parsear comida
        comido = noah_eat_parsear(texto)

        # Calcular objetivo del día
        fecha = data.get('fecha', str(date.today()))
        plan = nutricion_dia(conn, atleta_id, fecha)
        macros = plan.get('macros') if plan.get('disponible') else None

        # Balance
        balance = noah_eat_balance(macros, comido)

        conn.close()
        return ok(_limpiar_nan({
            'comido': comido,
            'balance': balance,
        }))
    except Exception as e:
        conn.close()
        import traceback; traceback.print_exc()
        return error(str(e))


# ─── NOAH FUEL (nutrición inteligente v4 — motor reescrito sesión 6) ──────────
#
# NOTA: acá había DOS bloques con las mismas 2 rutas repetidas (mismos
# nombres de función get_fuel_dia / fuel_chat, mismo path). Flask levanta
# la última definición y descarta la primera en silencio -- funcionaba de
# pura casualidad porque el 2º bloque era casi idéntico, pero es un bug
# real (cualquier diferencia entre los dos bloques se perdía sin avisar).
# Se deja un solo bloque limpio.

_init_nutricion_tables_hecho = False

def _init_nutricion_tables():
    """Crea las tablas/columnas que el motor de nutrición necesita y que
    todavía no existen en la base (mismo patrón que _init_auth_tables()).
    Se llama una vez al importar el módulo -- ver el final de este bloque."""
    global _init_nutricion_tables_hecho
    if _init_nutricion_tables_hecho:
        return
    conn = get_conn()
    try:
        from db_compat import asegurar_columnas
        asegurar_columnas(conn, 'atletas', [
            ('body_fat_pct', 'REAL'),
            ('objetivo', "VARCHAR(50)"),          # 'rendimiento','composicion','salud'
        ])
        conn.execute("""
            CREATE TABLE IF NOT EXISTS nutricion_log (
                id SERIAL PRIMARY KEY,
                atleta_id INTEGER NOT NULL,
                fecha TEXT NOT NULL,
                momento VARCHAR(50),
                texto_libre TEXT,
                alimentos JSONB,
                cho_g REAL, prot_g REAL, grasa_g REAL, kcal REAL,
                created_at TIMESTAMP DEFAULT NOW()
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS atleta_preferencias (
                atleta_id INTEGER NOT NULL,
                key VARCHAR(100) NOT NULL,
                value TEXT,
                created_at TIMESTAMP DEFAULT NOW(),
                PRIMARY KEY (atleta_id, key)
            )
        """)
        conn.commit()
    except Exception:
        try: conn.rollback()
        except: pass
    finally:
        conn.close()
    _init_nutricion_tables_hecho = True


@app.route('/api/atletas/<int:atleta_id>/nutricion/fuel', methods=['GET'])
@requiere_login
def get_fuel_dia(atleta_id):
    """NOAH Fuel: plan nutricional 2 niveles (nivel1 = HOY, nivel2 = POR QUÉ)."""
    conn = get_conn()
    try: conn.rollback()
    except: pass
    try:
        from noah_fuel_engine import noah_fuel_dia
        fecha = request.args.get('fecha', str(date.today()))
        resultado = noah_fuel_dia(conn, atleta_id, fecha)
        conn.close()
        return ok(_limpiar_nan(resultado))
    except Exception as e:
        conn.close()
        import traceback; traceback.print_exc()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/nutricion/fuel/chat', methods=['POST'])
@requiere_login
def fuel_chat(atleta_id):
    """NOAH Fuel chat: asistente nutricional IA (pregunta libre, no registra comida)."""
    conn = get_conn()
    try:
        from noah_fuel_engine import noah_fuel_chat, noah_fuel_dia
        data = request.get_json() or {}
        texto = data.get('texto', '')
        if not texto:
            conn.close()
            return error('Sin texto')
        try:
            contexto = noah_fuel_dia(conn, atleta_id)
        except Exception:
            contexto = {}
        resultado = noah_fuel_chat(contexto, texto)
        conn.close()
        return ok(resultado)
    except Exception as e:
        conn.close()
        import traceback; traceback.print_exc()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/nutricion/fuel/registrar', methods=['POST'])
@requiere_login
def fuel_registrar_comida(atleta_id):
    """NOAH Eat: registra en texto libre lo que comió el atleta (guarda en
    nutricion_log -- esto es lo que alimenta la 'memoria' del motor para el
    día siguiente) y devuelve el balance contra el objetivo de hoy."""
    conn = get_conn()
    try:
        from noah_fuel_engine import noah_eat_registrar, noah_eat_balance, noah_fuel_dia
        data = request.get_json() or {}
        texto = data.get('texto', '')
        momento = data.get('momento')
        fecha = data.get('fecha', str(date.today()))
        if not texto:
            conn.close()
            return error('Sin texto')

        resultado = noah_eat_registrar(conn, atleta_id, texto, fecha=fecha, momento=momento)
        if not resultado.get('ok'):
            conn.close()
            return ok(resultado)  # error "de negocio" (no reconoció alimentos), no error HTTP

        plan = noah_fuel_dia(conn, atleta_id, fecha)
        macros = plan.get('nivel1', {}).get('macros') if plan.get('disponible') else None
        balance = noah_eat_balance(macros, resultado['comido'])

        conn.close()
        return ok(_limpiar_nan({'comido': resultado['comido'], 'balance': balance}))
    except Exception as e:
        conn.close()
        import traceback; traceback.print_exc()
        return error(str(e))


_init_nutricion_tables()


# ─── REGISTRO DIARIO: check-in de 5 caras + toggle de fuerza/cross ────────────
@app.route('/api/atletas/<int:atleta_id>/registro', methods=['GET'])
@requiere_login
def get_registro_diario(atleta_id):
    """Registro del día (check-in + fuerza) + carga complementaria de la semana."""
    conn = get_conn()
    try:
        from noah_registro_diario import get_registro
        fecha = request.args.get('fecha', str(date.today()))
        data = get_registro(conn, atleta_id, fecha)
        conn.close()
        return ok(data)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        import traceback; traceback.print_exc()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/registro/checkin', methods=['POST'])
@requiere_login
def post_registro_checkin(atleta_id):
    """Guarda el check-in de 5 caras (1=muy mal .. 5=muy bien)."""
    conn = get_conn()
    try:
        from noah_registro_diario import guardar_checkin
        d = request.get_json(force=True, silent=True) or {}
        cara = d.get('cara')
        if cara is None:
            conn.close(); return error('Falta "cara" (1..5)')
        fecha = d.get('fecha', str(date.today()))
        res = guardar_checkin(conn, atleta_id, cara, fecha=fecha, nota=d.get('nota'))
        conn.close()
        return ok(res)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/registro/fuerza', methods=['POST'])
@requiere_login
def post_registro_fuerza(atleta_id):
    """Registra si entrenó fuerza/cross hoy (+ sRPE opcional, carga complementaria
    que NO modifica el TSS/CTL/ATL validados)."""
    conn = get_conn()
    try:
        from noah_registro_diario import guardar_fuerza
        d = request.get_json(force=True, silent=True) or {}
        fecha = d.get('fecha', str(date.today()))
        res = guardar_fuerza(conn, atleta_id, d.get('fuerza'),
                             cross_tipo=d.get('cross_tipo'),
                             rpe=d.get('rpe'), minutos=d.get('minutos'),
                             fecha=fecha)
        conn.close()
        return ok(res)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        return error(str(e))


# ─── CALIBRACIÓN: percepción (check-in) vs HANNA ──────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/calibracion', methods=['GET'])
@requiere_login
def get_calibracion_atleta(atleta_id):
    """Compara el check-in subjetivo con lo que marcó HANNA (aprendizaje)."""
    conn = get_conn()
    try:
        from noah_calibracion import get_calibracion
        data = get_calibracion(conn, atleta_id)
        conn.close()
        return ok(data)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        import traceback; traceback.print_exc()
        return error(str(e))


# ─── FOTO DE PERFIL DEL ATLETA ────────────────────────────────────────────────
def _init_foto_table():
    try:
        conn = get_conn()
        conn.execute("""
            CREATE TABLE IF NOT EXISTS atleta_foto (
                atleta_id   INTEGER PRIMARY KEY,
                data_url    TEXT,
                updated_at  TIMESTAMP DEFAULT NOW()
            )
        """)
        conn.commit(); conn.close()
    except Exception as e:
        print(f"[foto] init tabla: {e}")

_init_foto_table()


@app.route('/api/atletas/<int:atleta_id>/foto', methods=['GET'])
@requiere_login
def get_atleta_foto(atleta_id):
    """Devuelve la foto del atleta como data URL (o null si no tiene)."""
    conn = get_conn()
    try:
        row = conn.execute("SELECT data_url FROM atleta_foto WHERE atleta_id=%s",
                           (atleta_id,)).fetchone()
        conn.close()
        return ok({'foto': row[0] if row else None})
    except Exception as e:
        try: conn.close()
        except Exception: pass
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/foto', methods=['POST'])
@requiere_login
def post_atleta_foto(atleta_id):
    """Guarda la foto (data URL JPEG ya redimensionada en el cliente)."""
    conn = get_conn()
    try:
        d = request.get_json(force=True, silent=True) or {}
        data_url = d.get('data_url')
        if not data_url or not data_url.startswith('data:image/'):
            conn.close(); return error('data_url inválida')
        if len(data_url) > 900_000:   # ~650KB de imagen; el cliente ya achica
            conn.close(); return error('La imagen es muy grande')
        conn.execute("""
            INSERT INTO atleta_foto (atleta_id, data_url, updated_at)
            VALUES (%s, %s, NOW())
            ON CONFLICT (atleta_id) DO UPDATE
              SET data_url=EXCLUDED.data_url, updated_at=NOW()
        """, (atleta_id, data_url))
        conn.commit(); conn.close()
        return ok({'ok': True})
    except Exception as e:
        try: conn.close()
        except Exception: pass
        return error(str(e))


# ─── EFICIENCIA METABÓLICA / VO2max ───────────────────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/vo2', methods=['GET'])
@requiere_login
def get_vo2(atleta_id):
    """Tendencia de VO2max correlacionada con biomarcadores + training_status."""
    conn = get_conn()
    try:
        from noah_vo2 import get_vo2_analisis
        dias = int(request.args.get('dias', 120))
        data = get_vo2_analisis(conn, atleta_id, dias=dias)
        conn.close()
        return ok(data)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        import traceback; traceback.print_exc()
        return error(str(e))


# ─── CICLO MENSTRUAL (atletas femeninas) ──────────────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/ciclo_menstrual', methods=['GET'])
@requiere_login
def get_ciclo_menstrual(atleta_id):
    """Fase actual, día del ciclo, próximo período estimado e historial."""
    conn = get_conn()
    try:
        from noah_registro_diario import get_ciclo
        fecha = request.args.get('fecha', str(date.today()))
        data = get_ciclo(conn, atleta_id, fecha)
        conn.close()
        return ok(data)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        import traceback; traceback.print_exc()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/ciclo_menstrual', methods=['POST'])
@requiere_login
def post_ciclo_menstrual(atleta_id):
    """Registra el inicio de un período (y datos opcionales)."""
    conn = get_conn()
    try:
        from noah_registro_diario import guardar_ciclo
        d = request.get_json(force=True, silent=True) or {}
        fi = d.get('fecha_inicio')
        if not fi:
            conn.close(); return error('Falta "fecha_inicio"')
        res = guardar_ciclo(conn, atleta_id, fi,
                            duracion=d.get('duracion'),
                            sintomas=d.get('sintomas'), nota=d.get('nota'))
        conn.close()
        return ok(res)
    except Exception as e:
        try: conn.close()
        except Exception: pass
        return error(str(e))


@app.route('/api/nutricion/foto', methods=['GET'])
@requiere_login
def get_foto_comida():
    """Resuelve foto para una comida (asset propio → Unsplash → nada)."""
    try:
        from noah_fuel_images import resolver_foto
        key = request.args.get('key', '')
        q = request.args.get('q', key)
        resultado = resolver_foto(key, q)
        return ok(resultado)
    except Exception as e:
        return ok({'disponible': False, 'url': None})


# ─── APROBAR PRESCRIPCIÓN ─────────────────────────────────────────────────────


@app.route('/api/atletas/<int:atleta_id>/prescripcion/aprobar', methods=['POST'])
@requiere_login
def aprobar_prescripcion(atleta_id):
    """Marca la prescripción activa como aprobada por el coach."""
    conn = None
    try:
        conn = get_conn()
        row = conn.execute(
            "SELECT id FROM prescripciones WHERE atleta_id=%s AND estado IN ('pendiente','aprobada') ORDER BY id DESC LIMIT 1",
            (atleta_id,)
        ).fetchone()
        if not row:
            conn.close()
            return error('Sin prescripción pendiente')
        conn.execute(
            "UPDATE prescripciones SET estado='aprobada' WHERE id=%s",
            (row[0],)
        )
        conn.commit()
        conn.close()
        return ok({'aprobada': True, 'prescripcion_id': row[0]})
    except Exception as e:
        # Cierre explícito en el path de error — el código original dejaba
        # la conexión abierta si algo fallaba (fuga de conexión, no
        # específico de Postgres pero más grave ahí por el límite bajo de
        # conexiones simultáneas del plan gratuito de Supabase).
        if conn:
            try: conn.close()
            except Exception: pass
        return error(str(e))




# ─── SESIÓN MANUAL DEL COACH ──────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/prescripcion/sesion', methods=['POST'])
@requiere_login
def agregar_sesion_manual(atleta_id):
    """
    Agrega una sesión manual a la prescripción activa.
    Usa la biblioteca v3 (sesiones_biblioteca.json) + noah_nivel_carga para
    generar bloques fisiológicamente correctos (piso/techo, reps, pausas).
    Fallback a lógica simple de un solo bloque si la biblioteca no aplica.
    """
    try:
        d        = request.get_json(force=True, silent=True) or {}
        sport    = d.get('sport', 'running')
        tipo     = d.get('tipo', 'aerobico')      # aerobico|long|ftp|vo2|neuro|recuperacion
        fecha    = d.get('fecha', '')
        dur_min  = int(d.get('duracion_min', 45))
        nombre_d = d.get('nombre', '')

        # Validación dura: la fecha es obligatoria y debe tener formato YYYY-MM-DD.
        # Si llega vacía o mal formada, se rechaza la petición en vez de guardar
        # un bloque con sesion_fecha=NULL que después aparece como "INVALID DATE".
        if not fecha:
            return error('Falta la fecha de la sesión. No se puede agregar sin fecha.')
        try:
            from datetime import datetime as _dt
            _dt.strptime(fecha, '%Y-%m-%d')
        except ValueError:
            return error(f'Fecha inválida: "{fecha}". Formato esperado: YYYY-MM-DD.')

        conn = get_conn()

        row = conn.execute(
            "SELECT id FROM prescripciones WHERE atleta_id=%s AND estado IN ('pendiente','aprobada') ORDER BY id DESC LIMIT 1",
            (atleta_id,)
        ).fetchone()
        if not row:
            conn.close()
            return error('Sin prescripción activa')
        presc_id = row[0]

        atleta_row = conn.execute(
            "SELECT lthr_run, lthr_bike, ftp_watts FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()
        lthr      = (atleta_row[0] if atleta_row else None) or 162
        lthr_bike = (atleta_row[1] if atleta_row else None) or 150
        ftp_watts = (atleta_row[2] if atleta_row else None)

        # Leer fase activa del perfil macro (si existe)
        fase = 'A'
        perfil_row = conn.execute(
            "SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1", (atleta_id,)
        ).fetchone()
        if perfil_row:
            try:
                pdat = json.loads(perfil_row[0])
                fase = pdat.get('fase_actual', 'A')
            except Exception:
                pass

        # HRV flag del día (para piso/techo y nivel de carga)
        hrv_flag = 'amarillo'
        hrv_row = conn.execute(
            "SELECT hrv_flag FROM sleep_hrv WHERE atleta_id=%s AND fecha<=%s ORDER BY fecha DESC LIMIT 1",
            (atleta_id, fecha)
        ).fetchone()
        if hrv_row and hrv_row[0]:
            hrv_flag = hrv_row[0]

        # Mapear tipo (UI) → categoría de biblioteca + deporte
        DEPORTE_MAP = {'running':'run', 'cycling':'bike', 'swimming':'swim'}
        TIPO_MAP    = {'aerobico':'long', 'long':'long', 'ftp':'ftp', 'vo2':'vo2',
                       'neuro':'neuro', 'recuperacion':'recuperacion'}
        deporte_bib = DEPORTE_MAP.get(sport, 'run')
        categoria   = TIPO_MAP.get(tipo, 'long')

        bloques_generados = None
        tss_est = None
        nombre  = nombre_d

        # ── Intentar usar biblioteca v3 + nivel de carga ──────────────────────
        try:
            bib_path = Path(__file__).parent / 'sesiones_biblioteca.json'
            if bib_path.exists():
                from noah_nivel_carga import (calcular_nivel_carga,
                                               seleccionar_metodo_biblioteca,
                                               parametrizar_sesion)
                biblioteca = json.load(open(bib_path, encoding='utf-8'))

                nivel_result = calcular_nivel_carga(conn, atleta_id, fecha=fecha,
                                                     tsb=None, hrv_flag=hrv_flag)
                nivel = nivel_result['nivel']

                metodo = seleccionar_metodo_biblioteca(biblioteca, deporte_bib, categoria, nivel, fase)

                if metodo:
                    params = parametrizar_sesion(metodo, nivel, tss_objetivo=None,
                                                  dur_max_min=dur_min, hrv_flag=hrv_flag)
                    if not nombre:
                        nombre = params['nombre']

                    lthr_ref = lthr_bike if sport == 'cycling' else lthr
                    zona_base = params.get('zona') or metodo.get('zona_objetivo', 'Z2')
                    # Tomar solo la primera zona si viene compuesta (ej "Z1-Z2")
                    zona_principal = zona_base.split('-')[0] if '-' in zona_base else zona_base

                    bloques_generados = []
                    cal_min = params['calentamiento_min'] or 10
                    enf_min = params['enfriamiento_min'] or 8
                    reps    = params['reps']
                    dur_b   = params['dur_bloque_min']
                    pausa_b = params['pausa_min']

                    # Factores por zona — para BIKE se usan sobre FTP (vatios reales),
                    # para RUN/SWIM se usan sobre LTHR (HR). Bike NUNCA usa HR como
                    # métrica principal — siempre potencia, según indicación del coach.
                    ZONA_FACTOR = {'Z1':(0.68,0.75),'Z2':(0.75,0.87),'Z3':(0.87,0.93),
                                    'Z4':(0.93,1.00),'Z5':(1.00,1.06),'Z6':(1.06,1.20)}

                    def metrica_de(zona):
                        """Retorna (hr_min, hr_max, watts_min, watts_max) según deporte."""
                        f = ZONA_FACTOR.get(zona, (0.75, 0.87))
                        if sport == 'cycling' and ftp_watts:
                            return None, None, round(ftp_watts*f[0]), round(ftp_watts*f[1])
                        lthr_ref = lthr_bike if sport == 'cycling' else lthr
                        return round(lthr_ref*f[0]), round(lthr_ref*f[1]), None, None

                    hr1, hr2, w1, w2 = metrica_de('Z1')
                    bloques_generados.append({
                        'nombre':'Calentamiento','zona':'Z1','zona_nombre':'Z1',
                        'duracion_min':cal_min,'repeticiones':1,'pausa_min':0,'pausa_activa':False,
                        'hr_min':hr1,'hr_max':hr2,'watts_min':w1,'watts_max':w2,
                    })
                    hr1, hr2, w1, w2 = metrica_de(zona_principal)
                    bloques_generados.append({
                        'nombre':nombre,'zona':zona_principal,'zona_nombre':zona_principal,
                        'duracion_min':dur_b,'repeticiones':reps,'pausa_min':pausa_b,
                        'pausa_activa':params['pausa_activa'],
                        'hr_min':hr1,'hr_max':hr2,'watts_min':w1,'watts_max':w2,
                    })
                    hr1, hr2, w1, w2 = metrica_de('Z1')
                    bloques_generados.append({
                        'nombre':'Enfriamiento','zona':'Z1','zona_nombre':'Z1',
                        'duracion_min':enf_min,'repeticiones':1,'pausa_min':0,'pausa_activa':False,
                        'hr_min':hr1,'hr_max':hr2,'watts_min':w1,'watts_max':w2,
                    })
                    dur_min = params['dur_total_estimada'] or dur_min
                    # IF aproximado por zona para estimar TSS de la sesión completa
                    IF_ZONA = {'Z1':0.65,'Z2':0.80,'Z3':0.88,'Z4':0.95,'Z5':1.02,'Z6':1.10}
                    if_aprox = IF_ZONA.get(zona_principal, 0.80)
                    tss_est = round(if_aprox**2 * (dur_min/60) * 100)
        except Exception:
            # Rollback defensivo: calcular_nivel_carga (noah_nivel_carga.py)
            # recibe la misma conexión y puede ejecutar consultas propias —
            # si falla a mitad de una transacción, hay que limpiar el estado
            # antes de seguir usando `conn` más abajo en esta función.
            conn.rollback()
            bloques_generados = None  # Fallback abajo

        # ── Fallback: un solo bloque simple (comportamiento original) ─────────
        if not bloques_generados:
            IF_MAP = {'aerobico':0.75,'long':0.78,'ftp':0.95,'vo2':1.02,'neuro':0.80,'recuperacion':0.60}
            if_val = IF_MAP.get(tipo, 0.75)
            tss_est = round(if_val**2 * (dur_min/60) * 100)

            NOMBRES = {
                'aerobico'    : f"Aeróbico Z1-Z2 {dur_min}'",
                'long'        : f"Fondo largo Z1-Z2 {dur_min}'",
                'ftp'         : f"FTP / Umbral {dur_min}'",
                'vo2'         : f"VO2max {dur_min}'",
                'neuro'       : f"Neuromuscular {dur_min}'",
                'recuperacion': f"Recuperación activa {dur_min}'",
            }
            if not nombre:
                nombre = NOMBRES.get(tipo, f"Sesión {dur_min}'")

            ZONA_MAP = {
                'aerobico'    : ('Z1-Z2', 0.75, 0.87),
                'long'        : ('Z1-Z2', 0.75, 0.87),
                'ftp'         : ('Z4',    0.93, 1.00),
                'vo2'         : ('Z5',    1.00, 1.06),
                'neuro'       : ('Z6',    1.06, 1.20),
                'recuperacion': ('Z1',    0.68, 0.75),
            }
            lthr_ref = lthr_bike if sport == 'cycling' else lthr
            zona, hr_f_min, hr_f_max = ZONA_MAP.get(tipo, ('Z1-Z2', 0.75, 0.87))
            if sport == 'cycling' and ftp_watts:
                bloques_generados = [{
                    'nombre': nombre, 'zona': zona, 'zona_nombre': zona,
                    'duracion_min': dur_min, 'repeticiones': 1, 'pausa_min': 0, 'pausa_activa': True,
                    'hr_min': None, 'hr_max': None,
                    'watts_min': round(ftp_watts*hr_f_min), 'watts_max': round(ftp_watts*hr_f_max),
                }]
            else:
                bloques_generados = [{
                    'nombre': nombre, 'zona': zona, 'zona_nombre': zona,
                    'duracion_min': dur_min, 'repeticiones': 1, 'pausa_min': 0, 'pausa_activa': True,
                    'hr_min': round(lthr_ref*hr_f_min), 'hr_max': round(lthr_ref*hr_f_max),
                    'watts_min': None, 'watts_max': None,
                }]

        if tss_est is None:
            tss_est = round(0.80**2 * (dur_min/60) * 100)

        # Calcular nutrición para la sesión recién creada — misma fórmula que
        # se usa al editar, sin importar que sea creación manual.
        nutricion_desc = ''
        try:
            from noah_nutricion_completa import construir_recomendacion_durante
            ZONA_IF = {'Z1':0.65,'Z2':0.80,'Z3':0.88,'Z4':0.95,'Z5':1.02,'Z6':1.10,
                       'BZ1':0.55,'BZ2':0.80,'BZ3':0.88,'BZ4':0.95,'BZ5':1.05,'BZ6':1.20,'BZ7':1.40}
            dur_total_real = 0.0
            suma_if_x_dur = 0.0
            for b in bloques_generados:
                reps  = b.get('repeticiones', 1) or 1
                dur   = b.get('duracion_min', 0) or 0
                pausa = b.get('pausa_min', 0) or 0
                n_pausas = max(0, reps - 1)
                dt = dur*reps + pausa*n_pausas
                dur_total_real += dt
                suma_if_x_dur += ZONA_IF.get(b.get('zona','Z2'), 0.75) * dt
            if_prom = (suma_if_x_dur/dur_total_real) if dur_total_real > 0 else 0.75

            peso_row2 = conn.execute("SELECT peso_kg FROM atletas WHERE id=%s", (atleta_id,)).fetchone()
            peso_kg2 = peso_row2[0] if peso_row2 and peso_row2[0] else None

            rec = construir_recomendacion_durante(deporte=sport, dur_min=dur_total_real,
                                                   intensidad_if=if_prom, peso_kg=peso_kg2)
            nutricion_desc = f" | Nutrición: {rec.get('texto_corto','')}"
        except Exception:
            # Rollback defensivo: la conexión sigue usándose justo después
            # (MAX(sesion_num) e INSERT de bloques) — si el SELECT de peso_kg
            # falló a mitad de transacción, hay que limpiar antes de seguir.
            conn.rollback()

        max_num = conn.execute(
            "SELECT MAX(sesion_num) FROM prescripcion_bloques WHERE prescripcion_id=%s", (presc_id,)
        ).fetchone()[0] or 0
        ses_num = max_num + 1

        for i, b in enumerate(bloques_generados, start=1):
            conn.execute("""
                INSERT INTO prescripcion_bloques
                (prescripcion_id, atleta_id, sesion_num, bloque_num,
                 nombre, zona, zona_nombre, duracion_min, repeticiones,
                 pausa_min, pausa_activa, hr_min, hr_max, watts_min, watts_max,
                 sport, sesion_sport, sesion_nombre, sesion_fecha,
                 sesion_duracion, sesion_tss, sesion_descripcion)
                VALUES (%s,%s,%s,%s, %s,%s,%s, %s,%s, %s,%s, %s,%s,%s,%s,
                        %s,%s,%s,%s, %s,%s,%s)
            """, (
                presc_id, atleta_id, ses_num, i,
                b['nombre'], b['zona'], b['zona_nombre'], b['duracion_min'], b['repeticiones'],
                b['pausa_min'], int(b['pausa_activa']), b.get('hr_min'), b.get('hr_max'),
                b.get('watts_min'), b.get('watts_max'),
                sport, sport, nombre, fecha,
                dur_min, tss_est, nutricion_desc.lstrip(' |')
            ))
        conn.commit()
        conn.close()
        return ok({'agregada':True,'sesion_num':ses_num,'nombre':nombre,'fecha':fecha,
                   'tss':tss_est,'bloques':len(bloques_generados)})
    except Exception as e:
        import traceback
        return error(f'{e} :: {traceback.format_exc()[-300:]}')

# ─── FEEDBACK / APRENDIZAJE NOAH ─────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/feedback', methods=['GET'])
@requiere_login
def get_feedback(atleta_id):
    """
    Retorna el resumen de lo que NOAH aprendió para este atleta.
    Incluye: cumplimiento por tipo de sesión, impacto HRV, alertas, tendencias.
    """
    try:
        dias = int(request.args.get('dias', 60))
        conn = get_conn()

        # Verificar que existe la tabla — sqlite_master (SQLite) no existe
        # en Postgres, el equivalente es information_schema.tables.
        tbl = conn.execute(
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_schema='public' AND table_name='noah_feedback'"
        ).fetchone()
        if not tbl:
            conn.close()
            return ok({'sin_datos': True, 'mensaje': 'Sin historial de feedback todavía. Generá ciclos y el sistema aprenderá.'})

        # Fechas límite calculadas en Python — más simple y legible que
        # traducir date('now', '-N days') a sintaxis de INTERVAL de Postgres
        # en cada consulta, y evita cualquier diferencia de comportamiento
        # entre ambos motores en el cálculo de fechas relativas.
        fecha_lim_dias  = str(date.today() - timedelta(days=dias))
        fecha_lim_30    = str(date.today() - timedelta(days=30))
        fecha_lim_14    = str(date.today() - timedelta(days=14))

        # Resumen general
        resumen = conn.execute("""
            SELECT resultado, COUNT(*) as n,
                   ROUND(AVG(cumplimiento_tss)::numeric,3) as cumpl_avg,
                   ROUND(AVG(impacto_hrv)::numeric,2) as hrv_avg,
                   ROUND(AVG(consistencia_series)::numeric,3) as cons_avg
            FROM noah_feedback
            WHERE atleta_id=%s AND fecha >= %s
            GROUP BY resultado ORDER BY n DESC
        """, (atleta_id, fecha_lim_dias)).fetchall()

        # Por deporte
        por_deporte = conn.execute("""
            SELECT sport, resultado, COUNT(*) as n,
                   ROUND(AVG(cumplimiento_tss)::numeric,3) as cumpl_avg
            FROM noah_feedback
            WHERE atleta_id=%s AND fecha >= %s
            GROUP BY sport, resultado ORDER BY sport, n DESC
        """, (atleta_id, fecha_lim_dias)).fetchall()

        # Últimas 10 sesiones
        ultimas = conn.execute("""
            SELECT fecha, sport, sesion_nombre_presc, tss_planificado,
                   tss_real, cumplimiento_tss, impacto_hrv,
                   consistencia_series, resultado
            FROM noah_feedback
            WHERE atleta_id=%s
            ORDER BY fecha DESC LIMIT 10
        """, (atleta_id,)).fetchall()

        # Alertas
        alertas = []
        sobrecargas = conn.execute("""
            SELECT COUNT(*) FROM noah_feedback
            WHERE atleta_id=%s AND resultado='sobrecarga'
            AND fecha >= %s
        """, (atleta_id, fecha_lim_30)).fetchone()[0]
        if sobrecargas >= 2:
            alertas.append({'tipo':'advertencia','msg':f'{sobrecargas} sobrecargas en 30 días — el atleta hace más de lo prescripto'})

        hrv_neg = conn.execute("""
            SELECT COUNT(*) FROM noah_feedback
            WHERE atleta_id=%s AND impacto_hrv < -3
            AND fecha >= %s
        """, (atleta_id, fecha_lim_30)).fetchone()[0]
        if hrv_neg >= 3:
            alertas.append({'tipo':'alerta','msg':f'{hrv_neg} sesiones con HRV negativo en 30 días — posible acumulación de fatiga'})

        incompletas = conn.execute("""
            SELECT COUNT(*) FROM noah_feedback
            WHERE atleta_id=%s AND resultado='incompleta'
            AND fecha >= %s
        """, (atleta_id, fecha_lim_14)).fetchone()[0]
        if incompletas >= 2:
            alertas.append({'tipo':'advertencia','msg':f'{incompletas} sesiones incompletas en 14 días — revisar carga o disponibilidad'})

        # Patrón de absorción
        absorcion = conn.execute("""
            SELECT ROUND(AVG(CASE WHEN resultado IN ('optima','buena') THEN 1.0 ELSE 0.0 END)::numeric*100,1)
            FROM noah_feedback WHERE atleta_id=%s
            AND fecha >= %s
        """, (atleta_id, fecha_lim_30)).fetchone()[0]

        conn.close()

        return ok({
            'resumen'    : [dict(zip(['resultado','n','cumpl_avg','hrv_avg','cons_avg'], r)) for r in resumen],
            'por_deporte': [dict(zip(['sport','resultado','n','cumpl_avg'], r)) for r in por_deporte],
            'ultimas'    : [dict(zip(['fecha','sport','nombre','tss_plan','tss_real',
                                      'cumplimiento','impacto_hrv','consistencia','resultado'], r))
                            for r in ultimas],
            'alertas'    : alertas,
            'absorcion_pct': absorcion,
            'dias'       : dias,
        })
    except Exception as e:
        return error(str(e))


# ─── DISPONIBILIDAD DEL ATLETA ────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/perfil_macro', methods=['GET'])
@requiere_login
def get_perfil_macro(atleta_id):
    """Retorna el perfil macro activo con disponibilidad incluida."""
    conn = get_conn()
    row = conn.execute(
        'SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
        (atleta_id,)
    ).fetchone()
    conn.close()
    if not row:
        return ok({'disponibilidad': None})
    datos = json.loads(row[0])
    return ok({'disponibilidad': datos.get('disponibilidad'), 'perfil': datos})


@app.route('/api/atletas/<int:atleta_id>/disponibilidad', methods=['POST'])
@requiere_login
def guardar_disponibilidad(atleta_id):
    """Guarda la disponibilidad del atleta dentro del perfil macro activo."""
    try:
        d = request.get_json(force=True, silent=True) or {}
        conn = get_conn()
        row = conn.execute(
            'SELECT id, datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
            (atleta_id,)
        ).fetchone()
        disponibilidad = {
            'sesiones_semana_min': int(d.get('sesiones_semana_min', 3)),
            'sesiones_semana_max': int(d.get('sesiones_semana_max', 5)),
            'dur_max_semana_min' : int(d.get('dur_max_semana_min', 60)),
            'dur_max_finde_min'  : int(d.get('dur_max_finde_min', 120)),
        }
        if row:
            datos = json.loads(row[1])
            datos['disponibilidad'] = disponibilidad
            conn.execute('UPDATE perfiles_macro SET datos_json=%s WHERE id=%s',
                         (json.dumps(datos), row[0]))
        else:
            datos = {'disponibilidad': disponibilidad}
            conn.execute(
                'INSERT INTO perfiles_macro (atleta_id, fecha_generado, datos_json, activo) VALUES (%s,%s,%s,1)',
                (atleta_id, str(date.today()), json.dumps(datos))
            )
        conn.commit()
        conn.close()
        return ok({'guardado': True, 'disponibilidad': disponibilidad})
    except Exception as e:
        return error(str(e))


# ─── NOA HEALTH SCORE ─────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/health', methods=['GET'])
@requiere_login
def get_health(atleta_id):
    """NOA Health Score del atleta."""
    try:
        from noa_health import NOAHealth
        db = NOADatabase(DB_PATH)
        atleta = db.get_atleta(atleta_id)
        edad = atleta.get('edad') or 40

        health = NOAHealth(atleta_id, DB_PATH, edad=edad, es_deportista=True)
        score  = health.calcular_noa_score()
        health.close()
        return ok(score)
    except Exception as e:
        return ok({'error': str(e), 'noa_score': 0, 'noa_score_nivel': 'sin_datos'})


# ─── GRAFICOS ─────────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/graficos', methods=['GET'])
@requiere_login
def get_graficos(atleta_id):
    """Datos para los gráficos del dashboard."""
    dias = int(request.args.get('dias', 180))
    db   = NOADatabase(DB_PATH)
    data = db.get_datos_graficos(atleta_id, dias=dias)
    return ok(data)


# ─── SESIONES ─────────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/sesiones', methods=['GET'])
@requiere_login
def get_sesiones(atleta_id):
    """Últimas N sesiones del atleta."""
    limit = int(request.args.get('limit', 20))
    conn  = get_conn()
    rows  = conn.execute('''
        SELECT id, fecha, sport, distance_km, duration_min,
               hr_avg, tss_total, ctl, atl, tsb, tipo_sesion
        FROM sesiones WHERE atleta_id=%s
        ORDER BY fecha DESC LIMIT %s
    ''', (atleta_id, limit)).fetchall()
    conn.close()

    sesiones = [{
        'id'        : r[0],
        'fecha'     : r[1], 'sport': r[2],
        'distance'  : r[3], 'duration': r[4],
        'hr_avg'    : r[5], 'tss': r[6],
        'ctl'       : r[7], 'atl': r[8], 'tsb': r[9],
        'tipo'      : r[10],
    } for r in rows]

    return ok(sesiones)


# ─── TORQUE & W'BAL ────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/sesiones/<int:sesion_id>/torque_wbal', methods=['GET'])
@requiere_login
def get_torque_wbal(atleta_id, sesion_id):
    import math
    db     = NOADatabase(DB_PATH)
    atleta = db.get_atleta(atleta_id)
    ftp    = float(atleta.get('ftp_watts') or 200)
    cp     = ftp * 0.97
    w_prime   = float(atleta.get('w_prime') or 20000)
    cad_opt   = float(atleta.get('cadencia_optima') or 85)
    conn = db._conn()
    sql  = ('SELECT ts_s, power_w, cadence FROM activity_samples '
            'WHERE sesion_id = %s AND atleta_id = %s ORDER BY ts_s')
    rows = conn.execute(sql, (sesion_id, atleta_id)).fetchall()
    conn.close()
    if not rows:
        return ok({'samples': [], 'cuadrantes': {}, 'metricas': {}})
    samples     = []
    wbal        = w_prime
    torque_acum = 0.0
    vaciados    = 0
    ya_critico  = False
    q_counts    = {1: 0, 2: 0, 3: 0, 4: 0}
    sum_power   = 0.0
    sum_torque  = 0.0
    for i, row in enumerate(rows):
        ts_s    = float(row[0] or 0)
        power   = float(row[1] or 0)
        cadence = float(row[2] or 0)
        dt      = max(0.5, min(float(rows[i][0] - rows[i-1][0]) if i > 0 else 1.0, 5.0))
        torque  = (9.549 * power) / cadence if cadence > 0 else 0.0
        torque_acum += torque * dt
        if power > cp:
            wbal = max(0, wbal - (power - cp) * dt)
        else:
            deficit = w_prime - wbal
            if deficit > 0:
                tau = 546 * math.exp(-0.01 * (cp - power)) + 316
                torque_umbral = (9.549 * cp) / cad_opt if cad_opt > 0 else 30
                if torque > torque_umbral * 0.5:
                    tau *= (1.0 + (torque / torque_umbral) * 0.4)
                wbal = min(w_prime, wbal + (deficit / tau) * dt)
        wbal_pct = (wbal / w_prime) * 100
        if wbal_pct < 30:
            if not ya_critico:
                vaciados += 1
                ya_critico = True
        else:
            ya_critico = False
        if cadence > 0:
            alta_f = power > cp
            alta_c = cadence >= cad_opt
            q = 1 if alta_f and alta_c else 2 if alta_f else 3 if not alta_c else 4
            q_counts[q] += 1
        if power > 0 and torque > 0:
            sum_power  += power
            sum_torque += torque
        samples.append({
            'ts_s':     round(ts_s, 1),
            'power':    int(power),
            'cadence':  int(cadence),
            'torque':   round(torque, 1),
            'wbal_j':   round(wbal, 0),
            'wbal_pct': round(wbal_pct, 1),
        })
    total_ped  = sum(q_counts.values()) or 1
    cuadrantes = {f'Q{k}': round(v / total_ped * 100, 1) for k, v in q_counts.items()}
    nme        = round(sum_power / sum_torque, 2) if sum_torque > 0 else None

    conn2 = db._conn()
    extra_row = conn2.execute("""
        SELECT trabajo_kj, bio_variability_index, np_watts,
               bio_potencia_5s, bio_potencia_30s, bio_potencia_1min,
               bio_potencia_3min, bio_potencia_5min_curva, bio_potencia_20min
        FROM sesiones WHERE id=%s
    """, (sesion_id,)).fetchone()
    conn2.close()

    curva_potencia = {}
    trabajo_kj = variability_index = np_watts = None
    if extra_row:
        trabajo_kj, variability_index, np_watts = extra_row[0], extra_row[1], extra_row[2]
        curva_potencia = {
            '5s': extra_row[3], '30s': extra_row[4], '1min': extra_row[5],
            '3min': extra_row[6], '5min': extra_row[7], '20min': extra_row[8],
        }

    # ── Fallback: si la tabla `sesiones` no tiene estos campos precalculados
    # (columna NULL -- típicamente porque el pipeline de sync no los escribió
    # para esta sesión), se calculan acá mismo a partir de `activity_samples`,
    # que ya tenemos cargado en `rows`. Nunca se inventa un valor: si no hay
    # suficiente señal de potencia, queda en None y el frontend lo muestra
    # como "--" igual que antes.
    faltan_curva = not curva_potencia or not any(curva_potencia.values())
    if (trabajo_kj is None or variability_index is None or faltan_curva):
        t0 = float(rows[0][0] or 0)
        t_fin = float(rows[-1][0] or 0)
        total_s = int(t_fin - t0)
        if total_s > 0:
            # Serie de potencia a 1Hz: se ubica cada muestra en su segundo
            # relativo y se sostiene el último valor conocido en los huecos
            # (mismo criterio que usan Garmin/TrainingPeaks para NP/curva).
            serie = [0.0] * (total_s + 1)
            ultimo = 0.0
            idx_muestras = 0
            for row in rows:
                t = int(float(row[0] or 0) - t0)
                if 0 <= t <= total_s:
                    ultimo = float(row[1] or 0)
                    serie[t] = ultimo
                    idx_muestras += 1
            # Los huecos entre muestras quedan en 0.0 (coasting/parado): es lo
            # correcto para trabajo/curva de potencia -- rellenarlos con el
            # último valor conocido inflaría el trabajo real.

            avg_power_calc = sum(serie) / len(serie) if serie else 0

            if trabajo_kj is None:
                trabajo_kj = round(sum(serie) / 1000, 1)  # kJ ≈ Wh a 1Hz

            def _mejor_promedio(dur_s):
                if len(serie) < dur_s:
                    return None
                s = sum(serie[:dur_s])
                mejor = s
                for i in range(dur_s, len(serie)):
                    s += serie[i] - serie[i - dur_s]
                    if s > mejor:
                        mejor = s
                return round(mejor / dur_s)

            if variability_index is None and avg_power_calc > 0:
                WIN = 30
                if len(serie) >= WIN:
                    roll_sum = sum(serie[:WIN])
                    suma_np = roll_sum ** 4
                    n_roll = 1
                    for i in range(WIN, len(serie)):
                        roll_sum += serie[i] - serie[i - WIN]
                        suma_np += (roll_sum / WIN) ** 4
                        n_roll += 1
                    np_calc = (suma_np / n_roll) ** 0.25 if n_roll else avg_power_calc
                else:
                    np_calc = avg_power_calc
                variability_index = round(np_calc / avg_power_calc, 2) if avg_power_calc > 0 else None
                if np_watts is None:
                    np_watts = round(np_calc)

            if faltan_curva:
                curva_potencia = {
                    '5s':    _mejor_promedio(5),
                    '30s':   _mejor_promedio(30),
                    '1min':  _mejor_promedio(60),
                    '3min':  _mejor_promedio(180),
                    '5min':  _mejor_promedio(300),
                    '20min': _mejor_promedio(1200),
                }

    MAX_PUNTOS_SAMPLES = 1200
    if len(samples) > MAX_PUNTOS_SAMPLES:
        paso_out = max(1, len(samples) // MAX_PUNTOS_SAMPLES)
        samples = samples[::paso_out]

    return ok({
        'samples': samples,
        'cuadrantes': cuadrantes,
        'curva_potencia': curva_potencia,
        'metricas': {
            'costo_torque_acumulado': round(torque_acum, 0),
            'vaciados_criticos':      vaciados,
            'nme':                    nme,
            'wbal_final_pct':         round((wbal / w_prime) * 100, 1),
            'ftp_usado':              ftp,
            'cp_usado':               round(cp, 1),
            'w_prime_usado':          w_prime,
            'cadencia_optima':        cad_opt,
            'total_muestras':         len(rows),
            'trabajo_kj':             trabajo_kj,
            'variability_index':      variability_index,
            'np_watts':               np_watts,
        }
    })


# ─── DIAGNÓSTICO NOA ─────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/diagnostico', methods=['GET'])
@requiere_login
def get_diagnostico(atleta_id):
    """Diagnostico de distribucion de zonas y proyeccion CTL."""
    try:
        from noa_analisis import NOAAnalisis
        analisis = NOAAnalisis(atleta_id=atleta_id, db_path=DB_PATH)
        d = analisis.generar_diagnostico()
        analisis.close()
        return ok(d)
    except Exception as e:
        return ok({'error': str(e), 'score_general': 0, 'color': 'sin_datos',
                   'resumen_coach': 'Sin datos suficientes.',
                   'resumen_atleta': 'Seguimos recopilando datos.',
                   'alertas': [], 'distribucion': {}, 'proyeccion': {}})



# ─── CEREBRO NOAH ──────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/cerebro', methods=['GET'])
@requiere_login
def get_cerebro(atleta_id):
    """Diagnóstico del cerebro: sistemas fisiológicos, limitante, readiness."""
    conn = get_conn()
    try:
        from noah_cerebro import evaluar_atleta, decidir_foco
        evaluacion = evaluar_atleta(conn, atleta_id)
        atleta_row = conn.execute(
            "SELECT deporte_ppal FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()
        deporte = (atleta_row[0] if atleta_row else 'running') or 'running'
        carrera_tipo = '21K' if deporte == 'running' else 'olimpico'
        tss_obj = round((evaluacion.get('ctl') or 30) * 7)
        foco = decidir_foco(evaluacion, 'A', carrera_tipo, tss_obj)
        conn.close()
        return ok({
            'sistemas': evaluacion.get('sistemas', {}),
            'readiness': evaluacion.get('readiness', 'medio'),
            'hanna': evaluacion.get('hanna'),
            'hrv': evaluacion.get('hrv'),
            'sueno': evaluacion.get('sueno'),
            'ctl': evaluacion.get('ctl'),
            'tsb': evaluacion.get('tsb'),
            'n_sesiones': evaluacion.get('n_sesiones', 0),
            'tss_semanal_avg': evaluacion.get('tss_semanal_avg'),
            'pct_z12': evaluacion.get('pct_z12'),
            'pct_z34': evaluacion.get('pct_z34'),
            'pct_z56': evaluacion.get('pct_z56'),
            'limitante': foco.get('limitante'),
            'foco': foco.get('foco'),
            'explicacion': foco.get('explicacion'),
            'n_calidad': foco.get('n_calidad'),
        })
    except Exception as e:
        try: conn.close()
        except: pass
        return ok({
            'error': str(e),
            'sistemas': {},
            'readiness': 'sin_datos',
            'explicacion': 'Sin datos suficientes para diagnóstico.',
        })


# ─── ZONAS POR DEPORTE ────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/zonas/<deporte>', methods=['GET'])
@requiere_login
def get_zonas_deporte(atleta_id, deporte):
    """
    Zonas por deporte con ajuste inteligente según estado del atleta.
    Considera TSB, CTL y fase para dar contexto adaptativo.
    """
    from noa_deportes import ZonasRunning, ZonasCycling, ZonasSwimming
    db    = NOADatabase(DB_PATH)
    atleta = db.get_atleta(atleta_id)
    if not atleta:
        return error('Atleta no encontrado', 404)

    lthr_run  = atleta.get('lthr_run',  162)
    lthr_bike = atleta.get('lthr_bike', 150)
    hr_max    = atleta.get('hr_max',    190)
    peso      = atleta.get('peso_kg',    75) or 75
    ftp       = atleta.get('ftp_bike')
    conn      = get_conn()

    # ── Estado actual del atleta (TSB, CTL) ──────────────────────────────────
    try:
        from noa_pmf import calcular_ctl_atl_tsb_atleta
        estado = calcular_ctl_atl_tsb_atleta(conn, atleta_id)
        tsb = round(estado.get('tsb', 0), 1)
        ctl = round(estado.get('ctl', 0), 1)
    except Exception:
        tsb, ctl = 0.0, 0.0

    # ── Recomendación adaptativa según TSB ───────────────────────────────────
    # TSB > 10: forma óptima → zonas altas OK
    # TSB 0-10: carga normal → todas las zonas disponibles
    # TSB -10 a -20: carga moderada → cuidado con Z5-Z6
    # TSB < -20: fatiga alta → solo Z1-Z2-Z3
    if tsb > 10:
        recomendacion = {'nivel': 'optimo',   'color': '#10B981',
                         'msg': f'Forma óptima (TSB {tsb}) — todas las zonas disponibles.',
                         'zonas_ok': ['Z1','Z2','Z3','Z4','Z5','Z6','Z7']}
    elif tsb >= -10:
        recomendacion = {'nivel': 'normal',   'color': '#6366F1',
                         'msg': f'Carga normal (TSB {tsb}) — entrenamiento estándar.',
                         'zonas_ok': ['Z1','Z2','Z3','Z4','Z5','Z6','Z7']}
    elif tsb >= -20:
        recomendacion = {'nivel': 'carga',    'color': '#F59E0B',
                         'msg': f'En carga (TSB {tsb}) — reducir volumen en Z5-Z6.',
                         'zonas_ok': ['Z1','Z2','Z3','Z4']}
    else:
        recomendacion = {'nivel': 'fatiga',   'color': '#EF4444',
                         'msg': f'Alta fatiga (TSB {tsb}) — priorizar recuperación Z1-Z2.',
                         'zonas_ok': ['Z1','Z2','Z3']}

    if deporte == 'running':
        pace_z2 = 5.55
        try:
            rp = conn.execute("""
                SELECT AVG(pace) FROM sesiones
                WHERE atleta_id=%s AND hr_avg BETWEEN %s AND %s
                AND pace > 4.0 AND pace < 7.5 AND duration_min > 20
                ORDER BY fecha DESC LIMIT 20
            """, (atleta_id, round(lthr_run*0.75), round(lthr_run*0.87))).fetchone()
            if rp and rp[0]: pace_z2 = round(float(rp[0]), 2)
        except Exception:
            conn.rollback()  # defensivo — la conexión se cierra justo después
        # pace_umbral_run es el dato real calculado/traido de Garmin.
        # Si no existe aun, ZonasRunning lo estima desde el LTHR.
        pace_umbral_run = atleta.get('pace_umbral_run')
        z = ZonasRunning(lthr=lthr_run, hr_max=hr_max, pace_z2_real=pace_z2,
                         peso_kg=peso, pace_umbral=pace_umbral_run)
        conn.close()
        return ok({'deporte':'running','referencia':lthr_run,
                   'zonas':z.calcular(), 'tsb':tsb, 'ctl':ctl,
                   'pace_umbral': pace_umbral_run or z.pace_umbral,
                   'recomendacion':recomendacion})

    elif deporte == 'cycling':
        if ftp:
            z = ZonasCycling(ftp=ftp, lthr_bike=lthr_bike, hr_max=hr_max, peso_kg=peso)
        else:
            z = ZonasCycling.desde_lthr(lthr_bike=lthr_bike, hr_max=hr_max, peso_kg=peso)
        conn.close()
        return ok({'deporte':'cycling','ftp':z.ftp,'w_kg':z.w_kg,
                   'zonas':z.calcular(), 'tsb':tsb, 'ctl':ctl,
                   'recomendacion':recomendacion})

    elif deporte == 'swimming':
        css       = atleta.get('css_100m', 1.75)
        lthr_swim = atleta.get('lthr_swim') or round(lthr_run * 0.92)
        z = ZonasSwimming(css_100m=css, lthr_swim=lthr_swim, hr_max=hr_max)
        conn.close()
        return ok({'deporte':'swimming','css':css,
                   'zonas':z.calcular(), 'tsb':tsb, 'ctl':ctl,
                   'recomendacion':recomendacion})

    conn.close()
    return error(f'Deporte no soportado: {deporte}')

# ─── HEALTH CHECK ─────────────────────────────────────────────────────────────

@app.route('/api/ping', methods=['GET'])
def ping():
    return ok({'status': 'NOA API running', 'date': str(date.today())})


# ─── MAIN ─────────────────────────────────────────────────────────────────────


@app.route('/api/atletas/<int:atleta_id>/sesion_real', methods=['GET'])
@requiere_login
def get_sesion_real(atleta_id):
    fecha = request.args.get('fecha', str(date.today()))
    sport = request.args.get('sport', 'running')
    conn  = get_conn()
    row   = conn.execute(
        "SELECT id, fecha, sport, distance_km, duration_min, hr_avg, hr_max, "
        "pace, tss_total, np_watts, potencia_media, swolf, paladas, tipo_sesion, fuente "
        "FROM sesiones WHERE atleta_id=%s AND fecha=%s AND sport=%s "
        "AND (fuente IS NULL OR fuente IN ('garmin_csv','garmin_auto','garmin_api','manual')) "
        "ORDER BY id DESC LIMIT 1",
        (atleta_id, fecha, sport)
    ).fetchone()
    conn.close()
    if not row:
        return ok({'sesion_real': None})
    return ok({'sesion_real': {
        'id': row[0], 'fecha': row[1], 'sport': row[2],
        'distance_km': row[3], 'duration_min': row[4],
        'hr_avg': row[5], 'hr_max': row[6], 'pace': row[7],
        'tss_total': row[8], 'np_watts': row[9],
        'potencia_media': row[10], 'swolf': row[11],
        'paladas': row[12], 'tipo_sesion': row[13], 'fuente': row[14],
    }})


def _disparar_workflow_sync():
    """Dispara YA el workflow que procesa la cola, en vez de esperar el cron
    de */5 min. Best-effort: si no hay token o GitHub falla, devuelve False y
    NO rompe nada -- el cron igual levanta el pedido como siempre.

    Variables de entorno (en Vercel):
      GH_DISPATCH_TOKEN - token de GitHub con permiso 'actions: write' en el repo
      GH_REPO           - 'owner/repo' (ej: kinesiologiahospitalmelo-blip/noah_triathlon)
      GH_WORKFLOW       - archivo del workflow (default: sync-garmin.yml)
      GH_REF            - rama donde vive el workflow (default: main)
    """
    import os as _os, json as _json, urllib.request as _url
    token = _os.environ.get('GH_DISPATCH_TOKEN')
    repo  = _os.environ.get('GH_REPO')
    if not token or not repo:
        return False
    wf  = _os.environ.get('GH_WORKFLOW', 'sync-garmin.yml')
    ref = _os.environ.get('GH_REF', 'main')
    url = f'https://api.github.com/repos/{repo}/actions/workflows/{wf}/dispatches'
    req = _url.Request(
        url, data=_json.dumps({'ref': ref}).encode(), method='POST',
        headers={'Authorization': f'Bearer {token}',
                 'Accept': 'application/vnd.github+json',
                 'X-GitHub-Api-Version': '2022-11-28',
                 'User-Agent': 'noah-sync', 'Content-Type': 'application/json'})
    try:
        with _url.urlopen(req, timeout=4) as resp:
            return 200 <= resp.status < 300   # GitHub responde 204 si OK
    except Exception as e:
        print(f'[sync] no se pudo disparar el workflow (sigue el cron): {e}')
        return False


@app.route('/api/atletas/<int:atleta_id>/sincronizar', methods=['POST'])
@requiere_login
def sincronizar_garmin_endpoint(atleta_id):
    """
    Encola un pedido de sincronizacion con Garmin. NO ejecuta nada pesado
    aca (Vercel no soporta procesos largos / subprocess) - solo anota el
    pedido en sync_log con status='pendiente'. Un GitHub Action separado
    revisa esta tabla cada pocos minutos y hace el trabajo real llamando
    a sincronizar_garmin.py.
    """
    datos = request.json or {}
    modo  = datos.get('modo', 'todo')

    conn = get_conn()
    try:
        conn.execute("""CREATE TABLE IF NOT EXISTS sync_log
            (id SERIAL PRIMARY KEY, atleta_id INTEGER, ts TEXT,
             modo TEXT, status TEXT, detalle TEXT)""")
        # FIX: columna nueva para que el GitHub Action sepa que proveedor
        # usar (garmin o wahoo) en vez de correr siempre Garmin.
        conn.execute("""ALTER TABLE sync_log ADD COLUMN IF NOT EXISTS proveedor TEXT""")

        ya_pendiente = conn.execute(
            "SELECT id FROM sync_log WHERE atleta_id=%s AND status='pendiente' "
            "ORDER BY id DESC LIMIT 1", (atleta_id,)
        ).fetchone()

        if ya_pendiente:
            conn.close()
            return ok({'exito': True, 'estado': 'ya_pendiente',
                       'mensaje': 'Ya hay una sincronizacion en curso para este atleta.'})

        # Evitar acumulacion: no crear pedido nuevo si ya hay uno reciente
        # (cualquier estado) de los ultimos 10 minutos
        reciente = conn.execute(
            "SELECT id FROM sync_log WHERE atleta_id=%s AND ts > %s "
            "ORDER BY id DESC LIMIT 1",
            (atleta_id, (datetime.now() - timedelta(minutes=10)).isoformat())
        ).fetchone()

        if reciente:
            conn.close()
            return ok({'exito': True, 'estado': 'reciente',
                       'mensaje': 'Sincronizacion reciente, no se encola otra.'})

        tiene_wahoo = conn.execute(
            "SELECT 1 FROM wahoo_tokens WHERE atleta_id=%s", (atleta_id,)
        ).fetchone()
        proveedor = 'wahoo' if tiene_wahoo else 'garmin'

        conn.execute(
            'INSERT INTO sync_log (atleta_id, ts, modo, status, detalle, proveedor) VALUES (%s,%s,%s,%s,%s,%s)',
            (atleta_id, datetime.now().isoformat(), modo, 'pendiente', '', proveedor)
        )
        conn.commit()
    finally:
        conn.close()

    # Disparar el workflow AHORA para no esperar el cron (best-effort).
    disparado = _disparar_workflow_sync()

    return ok({'exito': True, 'estado': 'pendiente', 'disparado': disparado,
                'mensaje': ('Sincronizando ahora...' if disparado
                            else 'Sincronizacion solicitada. Puede tardar unos minutos.')})


def _limpiar_nan(obj):
    """Reemplaza NaN/Inf por None para JSON válido."""
    import math
    if isinstance(obj, dict):
        return {k: _limpiar_nan(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_limpiar_nan(v) for v in obj]
    elif isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        return None
    return obj


@app.route('/api/atletas/<int:atleta_id>/noah_intel', methods=['GET'])
@requiere_login
def get_noah_intel(atleta_id):
    """Análisis ML de NOAH — usa modelo guardado para respuesta rápida."""
    conn = get_conn()
    try:
        from noah_ml import NOAHMind
        from noa_db import NOADatabase
        db     = NOADatabase()
        estado = db.get_estado_actual(atleta_id)

        # Cargar modelo desde cache o disco (NUNCA reentrena aquí)
        mind = _get_mind(conn, atleta_id)
        if mind is None:
            conn.close()
            return ok({'error': 'Modelo no entrenado — usar /entrenar primero',
                       'entrenado': False})

        # Refrescar conexion — la cacheada puede estar vencida
        mind.conn = conn

        analisis = mind.analisis_completo(estado)
        tss_rec  = mind.tss_recomendado(estado)

        # Fase y semanas hasta carrera desde perfil macro
        try:
            perfil_row = conn.execute(
                'SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
                (atleta_id,)).fetchone()
            perfil_datos = json.loads(perfil_row[0]) if (perfil_row and perfil_row[0]) else {}
            fase_actual  = perfil_datos.get('fase_actual', 'A')
            sem_carrera  = perfil_datos.get('semanas_hasta_carrera_a')
        except Exception:
            fase_actual, sem_carrera = 'A', None

        # 5 escenarios de carga para el coach (PMC + Banister + ML)
        try:
            escenarios_coach = mind.generar_escenarios_coach(estado, fase_actual, sem_carrera)
        except Exception as e:
            escenarios_coach = {'error': str(e), 'rango': {}, 'escenarios': []}

        # Evaluación de impacto para el TSS planificado hoy
        tss_hoy = request.args.get('tss', None)
        intensa  = request.args.get('intensa', '0') == '1'
        evaluacion_carga = None
        if mind.modelo_impacto.entrenado:
            tss_eval = float(tss_hoy) if tss_hoy else tss_rec.get('tss_recomendado', 50)
            evaluacion_carga = mind.modelo_impacto.evaluar_sesion(
                estado, tss_eval, sesion_intensa=intensa)

        conn.close()
        resultado = _limpiar_nan({
            'adaptacion':         analisis.get('adaptacion', {}),
            'sobreentrenamiento': analisis.get('sobreentrenamiento', {}),
            'tss_recomendado':    tss_rec,
            'cumplimiento':       analisis.get('cumplimiento', {}),
            'respuesta_carga':    analisis.get('respuesta_carga', {}),
            'impacto_respuesta':  analisis.get('impacto_respuesta', {}),
            'evaluacion_carga':   evaluacion_carga,
            'escenarios_coach':   escenarios_coach,
        })
        return ok(resultado)
    except ImportError:
        conn.close()
        return ok({'error': 'ML no disponible — instalar scikit-learn y joblib'})
    except Exception as e:
        conn.close()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/noah_intel/entrenar', methods=['POST'])
@requiere_login
def entrenar_noah_intel(atleta_id):
    # Limpiar cache para forzar recarga del modelo nuevo
    _ML_CACHE.pop(atleta_id, None)
    """Re-entrena el modelo ML del atleta (operación lenta — correr manualmente)."""
    conn = get_conn()
    try:
        from noah_ml import NOAHMind
        mind = NOAHMind(conn, atleta_id)
        mind.preparar_datos()
        resultados = mind.entrenar()  # guarda en disco automáticamente
        conn.close()
        return ok({'entrenado': True, 'resultados': resultados})
    except Exception as e:
        conn.close()
        return error(str(e))


# ── Digital Twin ─────────────────────────────────────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/twin', methods=['GET'])
@requiere_login
def get_twin_prescripcion(atleta_id):
    """
    Digital Twin con dos modos:

    1. RETROSPECTIVO (semana pasada):
       - ¿Qué hubiera sido lo mejor la semana que ya entrenó?
       - Compara predicción vs realidad → acierto → el Twin aprende

    2. PROSPECTIVO (semana que viene):
       - ¿Qué debería hacer la semana que viene?
       - Basado en estado actual + lo que aprendió

    Devuelve ambos en una sola respuesta.
    Cache: si ya calculó para esta semana, devuelve lo guardado.
    ?forzar=1 para recalcular.
    """
    conn = get_conn()
    try:
        from datetime import date, timedelta
        import json as _json
        from noah_twin_v2 import twin_prescripcion, twin_evaluar, twin_historial

        forzar = request.args.get('forzar', '0') == '1'
        tipo_sem = request.args.get('tipo_sem', 'carga')
        tss = request.args.get('tss')
        tss = float(tss) if tss else None
        n = int(request.args.get('n', 200))

        hoy = date.today()

        # ── Semana que viene (prospectivo) ──
        dias_hasta_lunes = (7 - hoy.weekday()) % 7
        if dias_hasta_lunes == 0:
            dias_hasta_lunes = 7
        if hoy.weekday() == 6:
            dias_hasta_lunes = 1
        prox_lunes = hoy + timedelta(days=dias_hasta_lunes)
        semana_prox = prox_lunes.strftime('%G-%V')

        # ── Semana pasada (retrospectivo) ──
        lunes_pasado = hoy - timedelta(days=hoy.weekday() + 7)
        semana_pasada = lunes_pasado.strftime('%G-%V')

        respuesta = {
            'ok': True,
            'semana_prescripcion': semana_prox,
            'semana_evaluacion': semana_pasada,
        }

        # ── 1. RETROSPECTIVO: evaluar semana pasada ──
        try:
            evaluacion = twin_evaluar(conn, atleta_id, semana_pasada)
            respuesta['evaluacion'] = evaluacion
        except Exception as e:
            respuesta['evaluacion'] = {'ok': False, 'error': str(e)}

        # ── 2. HISTORIAL de aciertos ──
        try:
            hist = twin_historial(conn, atleta_id)
            respuesta['historial'] = hist
        except Exception:
            respuesta['historial'] = None

        # ── 3. PROSPECTIVO: prescripción semana que viene ──
        # Buscar cache primero
        if not forzar:
            cur = conn.cursor()
            cur.execute('''
                SELECT plan, tss_predicho, riesgo_predicho, score_predicho,
                       escenario_rank, elegido, fecha_gen
                FROM twin_predicciones
                WHERE atleta_id=%s AND semana_iso=%s
                ORDER BY escenario_rank
            ''', [atleta_id, semana_prox])
            rows = cur.fetchall()

            if rows:
                mejores = []
                for r in rows:
                    plan_data = r[0] if isinstance(r[0], list) else _json.loads(r[0]) if r[0] else []
                    mejores.append({
                        'id': r[4],
                        'plan': plan_data,
                        'tss_total': r[1] or 0,
                        'riesgo': r[2] or 0,
                        'ranking': r[3] or 0,
                        'elegido': r[5] or False,
                    })
                respuesta['prescripcion'] = {
                    'ok': True,
                    'semana': semana_prox,
                    'desde_cache': True,
                    'fecha_calculo': str(rows[0][6]) if rows[0][6] else None,
                    'mejores': mejores,
                    'n_evaluados': len(mejores),
                }
                conn.close()
                return ok(_limpiar_nan(respuesta))

        # No hay cache → calcular
        resultado = twin_prescripcion(conn, atleta_id,
                                       tss=tss, tipo_sem=tipo_sem, n=n)
        if resultado.get('ok'):
            resultado['semana'] = semana_prox
            resultado['desde_cache'] = False
        respuesta['prescripcion'] = resultado

        conn.close()
        return ok(_limpiar_nan(respuesta))
    except Exception as e:
        conn.close()
        import traceback
        traceback.print_exc()
        return error(str(e))


# ── Twin: elegir escenario ──
@app.route('/api/atletas/<int:atleta_id>/twin/elegir', methods=['POST'])
@requiere_login
def twin_elegir_esc(atleta_id):
    conn = get_conn()
    try:
        from noah_twin_v2 import twin_elegir
        data = request.get_json() or {}
        semana = data.get('semana')
        rank = data.get('escenario_rank', 1)
        if not semana:
            from datetime import date
            semana = date.today().strftime('%G-%V')
        resultado = twin_elegir(conn, atleta_id, semana, rank)
        conn.close()
        return ok(resultado)
    except Exception as e:
        conn.close()
        return error(str(e))


# ── Twin: evaluar semana pasada ──
@app.route('/api/atletas/<int:atleta_id>/twin/evaluar', methods=['POST'])
@requiere_login
def twin_evaluar_sem(atleta_id):
    conn = get_conn()
    try:
        from noah_twin_v2 import twin_evaluar
        data = request.get_json() or {}
        semana = data.get('semana')  # None = semana pasada
        resultado = twin_evaluar(conn, atleta_id, semana)
        conn.close()
        return ok(_limpiar_nan(resultado))
    except Exception as e:
        conn.close()
        import traceback
        traceback.print_exc()
        return error(str(e))


# ── Twin: historial de aciertos ──
@app.route('/api/atletas/<int:atleta_id>/twin/historial', methods=['GET'])
@requiere_login
def twin_historial_ep(atleta_id):
    conn = get_conn()
    try:
        from noah_twin_v2 import twin_historial
        resultado = twin_historial(conn, atleta_id)
        conn.close()
        return ok(_limpiar_nan(resultado))
    except Exception as e:
        conn.close()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/periodizacion', methods=['GET'])
@requiere_login
def get_periodizacion(atleta_id):
    """
    Retorna la curva CTL proyectada hasta la carrera con fases A/T/R/Taper.
    Incluye CTL histórico real + proyección futura.
    """
    import numpy as np
    from datetime import date, timedelta

    conn = get_conn()
    try:
        # Perfil del macrociclo
        row = conn.execute(
            'SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
            (atleta_id,)
        ).fetchone()
        if not row:
            return error('Sin perfil de macrociclo')

        import json
        perfil = json.loads(row[0])
        fecha_carrera = perfil.get('carrera_fecha', '')
        if not fecha_carrera:
            return error('Sin fecha de carrera en perfil')

        carrera = date.fromisoformat(fecha_carrera)
        hoy     = date.today()

        # CTL histórico real (últimos 90 días)
        df_ctl = conn.execute('''
            SELECT fecha, SUM(tss_total) as tss
            FROM sesiones WHERE atleta_id=%s AND tss_total > 0
            GROUP BY fecha ORDER BY fecha
        ''', (atleta_id,)).fetchall()

        # Calcular CTL día a día
        tss_dict = {r[0]: float(r[1]) for r in df_ctl}
        a_ctl = 2/43
        ctl_actual = 0
        fecha_iter = hoy - timedelta(days=180)
        ctl_hist = []

        while fecha_iter <= hoy:
            fs = str(fecha_iter)
            tss = tss_dict.get(fs, 0)
            ctl_actual = ctl_actual*(1-a_ctl) + tss*a_ctl
            ctl_hist.append({'fecha': fs, 'ctl': round(ctl_actual, 1), 'tipo': 'real'})
            fecha_iter += timedelta(days=1)

        # Fases (con nombres Navarro)
        FASE_NOMBRES = {'F1': 'A', 'F2': 'T', 'F3': 'R', 'TAPER': 'Taper'}
        FASE_COLORES = {'A': '#6366f1', 'T': '#f59e0b', 'R': '#ef4444', 'Taper': '#22c55e'}

        taper = perfil.get('taper_semanas', 2)
        f3    = perfil.get('f3_semanas', 4)
        f2    = perfil.get('f2_semanas', 6)
        f1    = perfil.get('f1_semanas', 11)

        def get_fase(semanas_a_carrera):
            if semanas_a_carrera <= taper:              return 'Taper'
            if semanas_a_carrera <= taper+f3:           return 'R'
            if semanas_a_carrera <= taper+f3+f2:        return 'T'
            return 'A'

        # TSS semanal objetivo por fase
        tss_por_fase = {
            'A':     perfil.get('tss_semana_f1_max', 300),
            'T':     perfil.get('tss_semana_f2_max', 350),
            'R':     perfil.get('tss_semana_f3_max', perfil.get('tss_semana_f2_max', 350)),
            'Taper': perfil.get('tss_semana_f1_max', 300) * 0.5,
        }

        # Proyección futura hasta la carrera
        ctl_proy = ctl_actual
        ctl_proyectado = []
        fecha_iter = hoy + timedelta(days=1)

        while fecha_iter <= carrera:
            semanas = (carrera - fecha_iter).days / 7
            fase = get_fase(semanas)
            tss_semana = tss_por_fase.get(fase, 200)
            tss_dia = tss_semana / 7
            ctl_proy = ctl_proy*(1-a_ctl) + tss_dia*a_ctl
            ctl_proyectado.append({
                'fecha': str(fecha_iter),
                'ctl':   round(ctl_proy, 1),
                'fase':  fase,
                'tipo':  'proyectado'
            })
            fecha_iter += timedelta(days=1)

        # Bloques de fases para colorear el gráfico
        fases_bloques = []
        fase_actual_bloque = None
        for punto in ctl_proyectado:
            if punto['fase'] != fase_actual_bloque:
                fases_bloques.append({
                    'fase':  punto['fase'],
                    'desde': punto['fecha'],
                    'hasta': punto['fecha'],
                    'color': FASE_COLORES.get(punto['fase'], '#666'),
                })
                fase_actual_bloque = punto['fase']
            else:
                fases_bloques[-1]['hasta'] = punto['fecha']

        conn.close()
        return ok({
            'historico':    ctl_hist[-90:],  # últimos 90 días
            'proyectado':   ctl_proyectado,
            'fases':        fases_bloques,
            'carrera':      {'fecha': fecha_carrera, 'nombre': perfil.get('carrera_nombre','')},
            'ctl_actual':   round(ctl_actual, 1),
            'ctl_objetivo': perfil.get('ctl_objetivo', 80),
        })
    except Exception as e:
        conn.close()
        return error(str(e))



@app.route('/api/atletas/<int:atleta_id>/ultima_actividad', methods=['GET'])
@requiere_login
def get_ultima_actividad(atleta_id):
    """Retorna la última actividad real del atleta con detalle."""
    conn = get_conn()
    row = conn.execute('''
        SELECT id, fecha, sport, distance_km, duration_min, hr_avg, hr_max,
               pace, tss_total, np_watts, fuente, tipo_sesion
        FROM sesiones
        WHERE atleta_id=%s AND tss_total > 0
        AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada'))
        ORDER BY fecha DESC LIMIT 1
    ''', (atleta_id,)).fetchone()
    conn.close()
    if not row:
        return ok({'actividad': None})
    cols = ['id','fecha','sport','distance_km','duration_min','hr_avg','hr_max',
            'pace','tss_total','np_watts','fuente','tipo_sesion']
    return ok({'actividad': dict(zip(cols, row))})


@app.route('/api/atletas/<int:atleta_id>/distribucion_entrenamiento', methods=['GET'])
@requiere_login
def get_distribucion_entrenamiento(atleta_id):
    """
    Distribución REAL de carga de los últimos N días, por deporte
    (Bike/Run/Swim): cuánto tiempo real y qué % del total representa cada
    uno. Dentro de cada deporte, cómo se repartió ese tiempo entre zonas de
    intensidad (Endurance / Threshold / VO2). Son datos tal cual se
    registraron -- no hay comparación contra ningún objetivo.
    """
    dias = int(request.args.get('dias', 28))
    conn = get_conn()
    try:
        desde = (date.today() - timedelta(days=dias)).isoformat()

        # ── Sesiones REALES del período ──────────────────────────────────
        reales = conn.execute(
            """SELECT sport, duration_min, tss_total, tss_z12, tss_z34, tss_z56
               FROM sesiones
               WHERE atleta_id=%s AND fecha >= %s
               AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada'))""",
            (atleta_id, desde)
        ).fetchall()

        if not reales:
            return ok({
                'dias': dias,
                'sin_datos': True,
                'mensaje': f'Sin sesiones reales en los últimos {dias} días.'
            })

        # Distribución por DEPORTE (basada en TSS; fallback a duración)
        tss_por_deporte = {'running': 0, 'cycling': 0, 'swimming': 0}
        dur_por_deporte = {'running': 0, 'cycling': 0, 'swimming': 0}
        tss_total_real = 0
        dur_total_real = 0

        # Distribución por INTENSIDAD, DENTRO de cada deporte
        zonas_por_deporte = {
            'running':  {'z12': 0, 'z34': 0, 'z56': 0},
            'cycling':  {'z12': 0, 'z34': 0, 'z56': 0},
            'swimming': {'z12': 0, 'z34': 0, 'z56': 0},
        }

        for r in reales:
            sport = r[0] or 'running'
            dur   = float(r[1] or 0)
            tss   = float(r[2] or 0)
            z12   = float(r[3] or 0)
            z34   = float(r[4] or 0)
            z56   = float(r[5] or 0)

            if sport in tss_por_deporte:
                tss_por_deporte[sport] += tss
                dur_por_deporte[sport] += dur
            tss_total_real += tss
            dur_total_real += dur

            if sport in zonas_por_deporte:
                zonas_por_deporte[sport]['z12'] += z12
                zonas_por_deporte[sport]['z34'] += z34
                zonas_por_deporte[sport]['z56'] += z56

        # Usar TSS como base del % (más representativo del esfuerzo real que
        # la duración); si no hay TSS cargado, cae a duración.
        usar_tss = tss_total_real > 0
        base = tss_por_deporte if usar_tss else dur_por_deporte
        total = tss_total_real if usar_tss else dur_total_real

        def pct(val, tot):
            return round((val / tot) * 100) if tot > 0 else 0

        deporte_dist = {}
        for sport in ('cycling', 'running', 'swimming'):
            deporte_dist[sport] = {
                'pct':   pct(base[sport], total),
                'tss':   round(tss_por_deporte[sport], 1),
                'horas': round(dur_por_deporte[sport] / 60, 2),
            }

        # Intensidad DENTRO de cada deporte (Endurance/Threshold/VO2)
        intensidad_por_deporte = {}
        for sport in ('cycling', 'running', 'swimming'):
            zz = zonas_por_deporte[sport]
            tot_sport = zz['z12'] + zz['z34'] + zz['z56']
            if tot_sport > 0:
                intensidad_por_deporte[sport] = {
                    'endurance': pct(zz['z12'], tot_sport),
                    'threshold': pct(zz['z34'], tot_sport),
                    'vo2':       pct(zz['z56'], tot_sport),
                }
            else:
                intensidad_por_deporte[sport] = None

        return ok({
            'dias':                  dias,
            'total_sesiones':        len(reales),
            'horas_totales':         round(dur_total_real / 60, 1),
            'tss_total':             round(tss_total_real, 1),
            'deporte':               deporte_dist,
            'intensidad_por_deporte': intensidad_por_deporte,
        })
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/resumen_cumplimiento', methods=['GET'])
@requiere_login
def get_resumen_cumplimiento(atleta_id):
    """
    Estadisticas simples de cumplimiento para un periodo: cuanto se
    prescribio vs cuanto se realizo (horas y sesiones), sin matching
    complejo por pesos -- solo dia+deporte.
    """
    dias = int(request.args.get('dias', 30))
    conn = get_conn()
    try:
        desde = (date.today() - timedelta(days=dias)).isoformat()

        prescriptas = conn.execute(
            "SELECT fecha, sport, duration_min FROM sesiones "
            "WHERE atleta_id=%s AND fecha >= %s "
            "AND fuente IN ('prescripcion','generada')",
            (atleta_id, desde)
        ).fetchall()

        reales = conn.execute(
            "SELECT fecha, sport, duration_min FROM sesiones "
            "WHERE atleta_id=%s AND fecha >= %s "
            "AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada'))",
            (atleta_id, desde)
        ).fetchall()

        horas_prescriptas = sum((r[2] or 0) for r in prescriptas) / 60
        horas_realizadas  = sum((r[2] or 0) for r in reales) / 60
        pct_horas = round((horas_realizadas / horas_prescriptas) * 100, 1) if horas_prescriptas > 0 else None

        set_prescriptas = {(r[0], r[1]) for r in prescriptas}
        set_reales      = {(r[0], r[1]) for r in reales}

        completadas    = set_prescriptas & set_reales
        no_realizadas  = set_prescriptas - set_reales
        extra          = set_reales - set_prescriptas

        return ok({
            'periodo_dias':          dias,
            'horas_prescriptas':     round(horas_prescriptas, 1),
            'horas_realizadas':      round(horas_realizadas, 1),
            'pct_horas':             pct_horas,
            'sesiones_prescriptas':  len(set_prescriptas),
            'sesiones_completadas':  len(completadas),
            'sesiones_no_realizadas':len(no_realizadas),
            'sesiones_extra':        len(extra),
        })
    finally:
        conn.close()


def _calcular_ctl_atl_sport(conn, atleta_id, sport):
    """
    CTL/ATL/TSB para UN solo deporte, con el mismo modelo EMA que usa
    noa_db.py (tau_ctl=42, tau_atl=7) pero sumando TSS solo de ese
    deporte por dia (no de todos los deportes juntos).
    Devuelve None si el atleta no tiene ninguna sesion de ese deporte.
    """
    from collections import defaultdict
    rows = conn.execute(
        "SELECT fecha, tss_total FROM sesiones WHERE atleta_id=%s AND sport=%s "
        "AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada'))",
        (atleta_id, sport)
    ).fetchall()
    if not rows:
        return None

    tss_por_dia = defaultdict(float)
    for row in rows:
        fecha, tss = row[0], row[1]
        tss_por_dia[str(fecha)[:10]] += float(tss or 0)

    fechas_ordenadas = sorted(tss_por_dia.keys())
    fecha_min = datetime.fromisoformat(fechas_ordenadas[0])
    fecha_max = datetime.fromisoformat(fechas_ordenadas[-1])
    dias_totales = (fecha_max - fecha_min).days + 1

    a_ctl = 2 / (42 + 1)
    a_atl = 2 / (7 + 1)
    ctl = atl = 0.0
    for i in range(dias_totales):
        f = (fecha_min + timedelta(days=i)).strftime('%Y-%m-%d')
        t = tss_por_dia.get(f, 0.0)
        if i == 0:
            ctl = t; atl = t
        else:
            ctl = ctl * (1 - a_ctl) + t * a_ctl
            atl = atl * (1 - a_atl) + t * a_atl

    tsb = ctl - atl
    return {
        'ctl': round(ctl, 1),
        'atl': round(atl, 1),
        'tsb': round(tsb, 1),
        'ultima_fecha_con_datos': fechas_ordenadas[-1],
        'total_sesiones': len(rows),
    }


@app.route('/api/atletas/<int:atleta_id>/ctl_por_deporte', methods=['GET'])
@requiere_login
def get_ctl_por_deporte(atleta_id):
    """
    CTL/ATL/TSB separado por deporte (running, cycling, swimming).
    Solo lectura -- no modifica el CTL/ATL/TSB global existente.
    """
    conn = get_conn()
    try:
        resultado = {}
        for sport in ('running', 'cycling', 'swimming'):
            resultado[sport] = _calcular_ctl_atl_sport(conn, atleta_id, sport)
        return ok(resultado)
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/proyeccion_multideporte', methods=['GET'])
@requiere_login
def get_proyeccion_multideporte(atleta_id):
    """
    Proyeccion de CTL/ATL/TSB y fecha limite de carga, SEPARADA por
    disciplina (running/cycling/swimming), corriendo el motor probado
    de noah_pmc_projection.py una vez por disciplina -- cada carrera
    del calendario aporta a las disciplinas que realmente participan
    en ella (running/cycling/swimming/duatlon/triatlon).
    """
    import sys as _sys, os as _os
    _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
    from noah_pmc_projection import Carrera as CarreraObj, proyectar_multideporte, proyeccion_a_dict

    conn = get_conn()
    try:
        hoy = date.today()

        # 1. CTL/ATL actual por deporte
        ctl_por_deporte = {}
        for sport in ('running', 'cycling', 'swimming'):
            ctl_por_deporte[sport] = _calcular_ctl_atl_sport(conn, atleta_id, sport)

        # 2. Carreras del atleta
        _init_carreras_table(conn)
        carreras_rows = conn.execute(
            "SELECT nombre, fecha, prioridad, deporte, ctl_objetivo, estado "
            "FROM carreras WHERE atleta_id=%s AND estado != 'cancelada' "
            "ORDER BY fecha ASC", (atleta_id,)).fetchall()

        carreras_obj = []
        for r in carreras_rows:
            try:
                fc = date.fromisoformat(str(r[1])[:10])
                if fc > hoy:
                    carreras_obj.append(CarreraObj(
                        fecha=fc, prioridad=r[2] or 'B', nombre=r[0] or '',
                        distancia='', ctl_objetivo=r[4], deporte=r[3] or 'running',
                    ))
            except Exception:
                continue

        if not carreras_obj:
            return ok({
                'running': None, 'cycling': None, 'swimming': None,
                'msg': 'Sin carreras futuras para proyectar',
            })

        resultados = proyectar_multideporte(ctl_por_deporte, hoy, carreras_obj)

        respuesta = {}
        for deporte, res in resultados.items():
            if res is None:
                respuesta[deporte] = None
                continue
            d = proyeccion_a_dict(res)
            respuesta[deporte] = {
                'ctl_pico':           d['ctl_pico'],
                'tsb_carrera_A':      d['tsb_carrera_A'],
                'fecha_inicio_taper': d['fecha_inicio_taper'],
                'invariantes_ok':     d['invariantes_ok'],
                'notas':              d['notas'],
                'ctl_actual':         ctl_por_deporte[deporte]['ctl'] if ctl_por_deporte[deporte] else None,
            }
        return ok(respuesta)
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


def _calcular_cs_dprime(conn, atleta_id):
    """
    Velocidad Critica (CS, en m/s) y D' (capacidad anaerobica, en metros)
    para running -- modelo de 2 parametros (mismo principio que CP/W'
    en ciclismo, pero con velocidad en vez de potencia).

    distancia = CS * tiempo + D'  -- ajustado por minimos cuadrados con
    los mejores tiempos historicos en 1k/5k/10k (fastest_1k/5k/10k, en
    segundos). Requiere al menos 2 de los 3 puntos.
    """
    row = conn.execute(
        "SELECT MIN(fastest_1k)  FILTER (WHERE fastest_1k  > 0), "
        "       MIN(fastest_5k)  FILTER (WHERE fastest_5k  > 0), "
        "       MIN(fastest_10k) FILTER (WHERE fastest_10k > 0) "
        "FROM sesiones WHERE atleta_id=%s AND sport='running'",
        (atleta_id,)
    ).fetchone()

    t1k, t5k, t10k = row[0], row[1], row[2]
    puntos = []
    if t1k:  puntos.append((1000.0,  float(t1k)))
    if t5k:  puntos.append((5000.0,  float(t5k)))
    if t10k: puntos.append((10000.0, float(t10k)))

    if len(puntos) < 2:
        return None

    n      = len(puntos)
    sum_t  = sum(t for _, t in puntos)
    sum_d  = sum(d for d, _ in puntos)
    sum_tt = sum(t * t for _, t in puntos)
    sum_td = sum(t * d for d, t in puntos)
    denom  = n * sum_tt - sum_t * sum_t
    if denom == 0:
        return None

    cs = (n * sum_td - sum_t * sum_d) / denom       # m/s
    d_prime = (sum_d - cs * sum_t) / n               # metros

    pace_min_km = (1000 / cs) / 60 if cs > 0 else None

    return {
        'cs_ms':          round(cs, 3),
        'cs_pace_min_km': round(pace_min_km, 3) if pace_min_km else None,
        'd_prime_m':      round(d_prime, 0),
        'puntos_usados':  len(puntos),
        'fastest_1k':     t1k,
        'fastest_5k':     t5k,
        'fastest_10k':    t10k,
    }


@app.route('/api/atletas/<int:atleta_id>/velocidad_critica', methods=['GET'])
@requiere_login
def get_velocidad_critica(atleta_id):
    """Velocidad Critica (CS) y D' para running -- solo lectura."""
    conn = get_conn()
    try:
        resultado = _calcular_cs_dprime(conn, atleta_id)
        if resultado is None:
            return ok({
                'disponible': False,
                'msg': 'Faltan marcas historicas (se necesitan al menos 2 de: mejor 1k, mejor 5k, mejor 10k)',
            })
        resultado['disponible'] = True
        return ok(resultado)
    finally:
        conn.close()







@app.route('/api/atletas/<int:atleta_id>/sesiones/<int:sesion_id>/dbal_running', methods=['GET'])
@requiere_login
def get_dbal_running(atleta_id, sesion_id):
    """Dos curvas de energia por sesion:
    1. Glucogeno (Romijn 1993 / Coyle 1986) — baja siempre, tasa segun zona
    2. D-bal anaerobico (Skiba 2012) — solo por encima del umbral
    Ambas ajustadas por Hanna Life (readiness)."""
    import math
    conn = get_conn()
    try:
        # Datos del atleta
        atleta = conn.execute(
            "SELECT pace_umbral_run, lthr_run, peso_kg FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()

        pace_umbral = float(atleta[0]) if atleta and atleta[0] else None
        peso_kg = float(atleta[2]) if atleta and atleta[2] else 70.0

        if not pace_umbral:
            try:
                cs_data = _calcular_cs_dprime(conn, atleta_id)
                if cs_data:
                    pace_umbral = cs_data.get('cs_pace_min_km')
            except Exception:
                pass

        if not pace_umbral or pace_umbral <= 0:
            return ok({'disponible': False, 'msg': 'Sin umbral de ritmo configurado'})

        umbral_speed = 1000.0 / (pace_umbral * 60)

        # D prima
        d_prime = 150.0
        try:
            cs_data = _calcular_cs_dprime(conn, atleta_id)
            if cs_data and cs_data.get('d_prime_m', 0) > 10:
                d_prime = cs_data['d_prime_m']
        except Exception:
            pass

        # Glucogeno total (Romijn 1993): ~7g por kg peso corporal
        glyc_total = peso_kg * 7.0  # gramos

        lthr_run = float(atleta[1]) if atleta and atleta[1] else None
        # Intensidad media de respaldo (si falta velocidad Y FC por-muestra):
        # IF real de la sesion, o estimada desde TSS/duracion, o 0.80 (Z2).
        if_fallback = 0.80
        try:
            _sif = conn.execute(
                "SELECT intensity_factor, tss_total, duration_min FROM sesiones WHERE id=%s",
                (sesion_id,)).fetchone()
            if _sif and _sif[0] and float(_sif[0]) > 0:
                if_fallback = float(_sif[0])
            elif _sif and _sif[1] and _sif[2] and float(_sif[2]) > 0:
                if_fallback = min((float(_sif[1]) / ((float(_sif[2]) / 60.0) * 100)) ** 0.5, 1.2)
        except Exception:
            pass

        # Hanna Life
        sesion = conn.execute("SELECT fecha FROM sesiones WHERE id=%s", (sesion_id,)).fetchone()
        fecha = sesion[0][:10] if sesion and sesion[0] else None

        r_norm = 1.0
        hanna_hoy = None
        hanna_baseline = None

        if fecha:
            hl = conn.execute(
                "SELECT hanna_life FROM sleep_hrv WHERE atleta_id=%s AND fecha::date=%s::date",
                (atleta_id, fecha)
            ).fetchone()
            hanna_hoy = float(hl[0]) if hl and hl[0] else None

            bl = conn.execute(
                "SELECT AVG(hanna_life), STDDEV(hanna_life) FROM sleep_hrv "
                "WHERE atleta_id=%s AND hanna_life IS NOT NULL "
                "AND fecha::date >= (%s::date - INTERVAL '21 days') AND fecha::date < %s::date",
                (atleta_id, fecha, fecha)
            ).fetchone()
            if bl and bl[0] and bl[1] and float(bl[1]) > 0:
                hanna_baseline = float(bl[0])
                z = (hanna_hoy - hanna_baseline) / float(bl[1]) if hanna_hoy else 0
                r_norm = 0.70 + 0.30 * (1.0 / (1.0 + math.exp(-z)))  # piso 70% + sigmoide suave
            elif hanna_hoy is not None:
                r_norm = min(1.0, max(0.2, hanna_hoy / 100.0))

        # Ajustar inicio por readiness
        dbal_inicio = d_prime * r_norm
        glyc_inicio = glyc_total * (0.85 + 0.15 * r_norm)  # 85-100% segun readiness
        tau_factor = 1.0 + 0.5 * (1.0 - r_norm)

        # Streams
        rows = conn.execute(
            "SELECT ts_s, speed_ms, hr, distance_m FROM activity_samples "
            "WHERE sesion_id=%s ORDER BY ts_s",
            (sesion_id,)
        ).fetchall()

        # Si no hay stream por-muestra real (algunas sesiones llegan con pocos
        # puntos de pocos segundos), reconstruir la señal desde los LAPS para
        # poder integrar el gasto real sobre toda la sesión (igual que swimming).
        _tsv = [float(r[0] or 0) for r in rows] if rows else []
        _span = (max(_tsv) - min(_tsv)) if _tsv else 0
        if (not rows) or len(rows) < 20 or _span < 300:
            laps_e = conn.execute(
                "SELECT duration_min, distance_km, pace, hr_avg FROM laps "
                "WHERE sesion_id=%s ORDER BY lap_num", (sesion_id,)
            ).fetchall()
            synth = []
            _t = 0.0
            for lp in laps_e:
                dmin = float(lp[0] or 0)
                if dmin <= 0:
                    continue
                dur_s = dmin * 60.0
                pc = float(lp[2]) if lp[2] else None
                dk = float(lp[1]) if lp[1] else None
                if pc and pc > 0:
                    spd = 1000.0 / (pc * 60.0)
                elif dk and dur_s > 0:
                    spd = (dk * 1000.0) / dur_s
                else:
                    spd = 0.0
                hrv = float(lp[3]) if lp[3] else None
                nseg = max(1, int(dur_s / 5))
                seg = dur_s / nseg
                for _k in range(nseg):
                    synth.append((_t, spd, hrv, None))
                    _t += seg
            if synth:
                rows = synth
        if not rows:
            return ok({'disponible': False, 'msg': 'Sin streams'})

        # Consumo glucogeno por zona (Romijn 1993, g/min)
        # Basado en % del umbral (proxy de %VO2max)
        def glyc_rate(ratio):
            if ratio < 0.70:   return 1.0   # Z1: ~1.0 g/min
            elif ratio < 0.82: return 1.5   # Z2: ~1.5 g/min
            elif ratio < 0.94: return 2.5   # Z3: ~2.5 g/min
            elif ratio < 1.00: return 3.0   # Z4: ~3.0 g/min
            elif ratio < 1.06: return 3.5   # Z5: ~3.5 g/min
            else:              return 4.0   # Z6: ~4.0 g/min

        dbal = dbal_inicio
        glyc = glyc_inicio
        samples = []
        vaciados = 0
        ya_critico = False
        min_dbal_pct = 100.0
        min_glyc_pct = 100.0
        t_rojo_dbal = 0.0
        t_rojo_glyc = 0.0
        tiempo_total = 0.0

        for i, row in enumerate(rows):
            ts_s = float(row[0] or 0)
            speed = float(row[1] or 0)
            if 0 < speed < 0.5:
                speed = speed * 10
            hr = float(row[2] or 0) if row[2] else None
            dt = max(0.5, min(float(rows[i][0] - rows[i-1][0]) if i > 0 else 1.0, 5.0))
            tiempo_total += dt
            dt_min = dt / 60.0

            # Intensidad ROBUSTA para el gasto de glucogeno: antes dependia
            # SOLO de la velocidad por-muestra, que en muchas actividades viene
            # floja/rota -> ratio 0 -> no quemaba glucogeno -> quedaba en ~85%
            # tras horas (irreal). Ahora: velocidad si es confiable; si no, FC
            # relativa al umbral; y si tampoco hay FC, la intensidad media de la
            # sesion. Asi siempre refleja la carga real, para todo atleta.
            ratio = 0
            if umbral_speed > 0 and speed > 0.3:
                _r = speed / umbral_speed
                if 0.3 < _r < 2.5:
                    ratio = _r
            if ratio == 0 and hr and lthr_run and lthr_run > 0:
                ratio = hr / lthr_run
            if ratio == 0:
                ratio = if_fallback

            # --- D-bal (Skiba 2012) --- solo encima del umbral
            if speed > umbral_speed:
                dbal = max(0, dbal - (speed - umbral_speed) * dt)
            elif speed > 0.3:
                deficit = dbal_inicio - dbal
                if deficit > 0:
                    dcp = umbral_speed - speed
                    tau = (546 * math.exp(-0.01 * dcp * 100) + 316) * tau_factor
                    dbal = min(dbal_inicio, dbal + deficit * (1 - math.exp(-dt / tau)))

            # --- Glucogeno (Romijn 1993) --- siempre baja
            if ratio > 0:
                # glyc_rate es la oxidacion TOTAL de CHO. El glucogeno MUSCULAR
                # es solo una fraccion (el resto: glucosa en sangre, higado,
                # ingesta durante el ejercicio). Factor GLYC_FRAC ~0.55 -> evita
                # que toda sesion larga termine en 0% (bonk total irreal) y deja
                # una deplecion realista. Es la perilla a calibrar con datos reales.
                GLYC_FRAC = 0.55
                consumo = glyc_rate(ratio) * dt_min * GLYC_FRAC  # gramos
                glyc = max(0, glyc - consumo)

            dbal_pct = (dbal / dbal_inicio) * 100 if dbal_inicio > 0 else 100
            glyc_pct = (glyc / glyc_inicio) * 100 if glyc_inicio > 0 else 100
            min_dbal_pct = min(min_dbal_pct, dbal_pct)
            min_glyc_pct = min(min_glyc_pct, glyc_pct)

            if dbal_pct < 10:
                t_rojo_dbal += dt
                if not ya_critico:
                    vaciados += 1
                    ya_critico = True
            else:
                ya_critico = False
            if glyc_pct < 15:
                t_rojo_glyc += dt

            pace = round(1000 / (speed * 60), 3) if speed > 0.3 else None

            samples.append({
                'ts_s': round(ts_s, 1),
                'dbal_pct': round(dbal_pct, 1),
                'energia_pct': round(0.25 * dbal_pct + 0.75 * glyc_pct, 1),
                'glyc_pct': round(glyc_pct, 1),
                'pace': pace,
                'hr': int(hr) if hr else None,
            })

        MAX_PUNTOS = 800
        if len(samples) > MAX_PUNTOS:
            paso = max(1, len(samples) // MAX_PUNTOS)
            samples = samples[::paso]

        return ok({
            'disponible': True,
            'samples': samples,
            'metricas': {
                'umbral_pace': pace_umbral,
                'cs_pace': pace_umbral,  # alias para el frontend
                'd_prime_m': round(d_prime, 1),
                'glyc_total_g': round(glyc_total, 0),
                'dbal_inicio_pct': round(r_norm * 100, 1),
                'glyc_inicio_pct': round((glyc_inicio / glyc_total) * 100, 1),
                'dbal_min_pct': round(min_dbal_pct, 1),
                'glyc_min_pct': round(min_glyc_pct, 1),
                'vaciados_criticos': vaciados,
                'tiempo_rojo_dbal_s': round(t_rojo_dbal, 0),
                'tiempo_rojo_glyc_s': round(t_rojo_glyc, 0),
                'hanna_life': round(hanna_hoy, 1) if hanna_hoy else None,
                'hanna_baseline': round(hanna_baseline, 1) if hanna_baseline else None,
                'readiness': round(r_norm * 100, 1),
                'duracion_min': round(tiempo_total / 60, 1),
                'glyc_consumido_g': round(glyc_inicio - glyc, 0),
            }
        })
    finally:
        conn.close()




@app.route('/api/atletas/<int:atleta_id>/sesiones/<int:sesion_id>/dbal_swimming', methods=['GET'])
@requiere_login
def get_dbal_swimming(atleta_id, sesion_id):
    """Vaciado de energia swimming: glucogeno + D-bal por vuelta.
    Usa CSS como umbral. Ref: Skiba 2012, Romijn 1993."""
    import math
    conn = get_conn()
    try:
        atleta = conn.execute(
            "SELECT css_100m, peso_kg, lthr_run FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()

        if not atleta or not atleta[0]:
            return ok({'disponible': False, 'msg': 'Sin CSS configurado'})

        css_min100 = float(atleta[0])
        css_speed = 100.0 / (css_min100 * 60)
        peso_kg = float(atleta[1]) if atleta[1] else 65.0
        d_prime = 75.0  # ~25-30s supra-CSS (era 20, muy bajo)
        glyc_total = peso_kg * 7.0

        # FC de umbral en agua (~8% menor que en tierra) para usar la FC como
        # respaldo de intensidad cuando falta la velocidad de la vuelta.
        lthr_swim = round(float(atleta[2]) * 0.92) if atleta and atleta[2] else None
        if_fallback = 0.80
        try:
            _sif = conn.execute(
                "SELECT intensity_factor, tss_total, duration_min FROM sesiones WHERE id=%s",
                (sesion_id,)).fetchone()
            if _sif and _sif[0] and float(_sif[0]) > 0:
                if_fallback = float(_sif[0])
            elif _sif and _sif[1] and _sif[2] and float(_sif[2]) > 0:
                if_fallback = min((float(_sif[1]) / ((float(_sif[2]) / 60.0) * 100)) ** 0.5, 1.2)
        except Exception:
            pass

        # Hanna Life
        sesion = conn.execute("SELECT fecha FROM sesiones WHERE id=%s", (sesion_id,)).fetchone()
        fecha = sesion[0][:10] if sesion and sesion[0] else None
        r_norm = 1.0
        hanna_hoy = None
        hanna_baseline = None

        if fecha:
            hl = conn.execute(
                "SELECT hanna_life FROM sleep_hrv WHERE atleta_id=%s AND fecha::date=%s::date",
                (atleta_id, fecha)
            ).fetchone()
            hanna_hoy = float(hl[0]) if hl and hl[0] else None
            bl = conn.execute(
                "SELECT AVG(hanna_life), STDDEV(hanna_life) FROM sleep_hrv "
                "WHERE atleta_id=%s AND hanna_life IS NOT NULL "
                "AND fecha::date >= (%s::date - INTERVAL '21 days') AND fecha::date < %s::date",
                (atleta_id, fecha, fecha)
            ).fetchone()
            if bl and bl[0] and bl[1] and float(bl[1]) > 0:
                hanna_baseline = float(bl[0])
                z = (hanna_hoy - hanna_baseline) / float(bl[1]) if hanna_hoy else 0
                r_norm = 0.70 + 0.30 * (1.0 / (1.0 + math.exp(-z)))  # piso 70% + sigmoide suave
            elif hanna_hoy is not None:
                r_norm = min(1.0, 0.70 + 0.30 * (hanna_hoy / 100.0))  # piso 70%

        dbal_inicio = d_prime * r_norm
        glyc_inicio = glyc_total * (0.85 + 0.15 * r_norm)
        tau_factor = 1.0 + 0.5 * (1.0 - r_norm)

        # Laps
        laps_rows = conn.execute(
            "SELECT lap_num, duration_min, distance_km, pace, hr_avg, cadence "
            "FROM laps WHERE sesion_id=%s AND atleta_id=%s ORDER BY lap_num",
            (sesion_id, atleta_id)
        ).fetchall()

        if not laps_rows:
            # Fallback: calcular desde activity_samples (sesion continua)
            rows_as = conn.execute(
                'SELECT ts_s, speed_ms, hr FROM activity_samples '
                'WHERE sesion_id=%s AND atleta_id=%s ORDER BY ts_s',
                (sesion_id, atleta_id)
            ).fetchall()
            if not rows_as:
                return ok({'disponible': False, 'msg': 'Sin datos'})
            # Convertir samples a pseudo-laps de 25m
            dist_acum = 0.0
            laps_rows = []
            lap_start = 0
            for j, r in enumerate(rows_as):
                spd = float(r[1] or 0)
                if spd <= 0: continue
                dt_j = max(0.5, min(float(rows_as[j][0] - rows_as[j-1][0]) if j > 0 else 1.0, 5.0))
                dist_acum += spd * dt_j
                if dist_acum >= 25:
                    ts_start = float(rows_as[lap_start][0] or 0)
                    ts_end = float(r[0] or 0)
                    dur_min = (ts_end - ts_start) / 60.0
                    if dur_min > 0:
                        hr_vals = [float(rows_as[k][2]) for k in range(lap_start, j+1) if rows_as[k][2] and float(rows_as[k][2]) > 0]
                        laps_rows.append((len(laps_rows)+1, dur_min, dist_acum/1000, None, sum(hr_vals)/len(hr_vals) if hr_vals else None, None))
                    dist_acum = 0.0
                    lap_start = j + 1
            if not laps_rows:
                return ok({'disponible': False, 'msg': 'Sin datos suficientes'})

        def glyc_rate(ratio):
            if ratio < 0.70:   return 0.8
            elif ratio < 0.82: return 1.2
            elif ratio < 0.94: return 2.0
            elif ratio < 1.00: return 2.5
            elif ratio < 1.06: return 3.0
            else:              return 3.5

        dbal = dbal_inicio
        glyc = glyc_inicio
        samples = []
        vaciados = 0
        ya_critico = False
        min_dbal_pct = 100.0
        min_glyc_pct = 100.0
        t_rojo = 0.0
        tiempo_acum = 0.0

        for lap in laps_rows:
            lap_num = lap[0] or len(samples) + 1
            dur_min = float(lap[1] or 0)
            dist_km = float(lap[2] or 0)
            pace_raw = float(lap[3] or 0) if lap[3] else None
            hr = float(lap[4] or 0) if lap[4] else None
            cad = float(lap[5] or 0) if lap[5] else None
            dur_s = dur_min * 60
            if dur_s <= 0:
                continue

            if dist_km > 0:
                speed = (dist_km * 1000) / dur_s
            elif pace_raw and pace_raw > 0:
                speed = 1000.0 / (pace_raw * 60)
            else:
                speed = 0

            pace_100m = (100.0 / (speed * 60)) if speed > 0 else None
            # Intensidad robusta: velocidad vs CSS si existe; si no, FC relativa
            # al umbral en agua; y si tampoco hay, la intensidad media de la sesion.
            ratio = 0
            if css_speed > 0 and speed > 0:
                _r = speed / css_speed
                if 0.3 < _r < 2.5:
                    ratio = _r
            if ratio == 0 and hr and lthr_swim and lthr_swim > 0:
                ratio = hr / lthr_swim
            if ratio == 0:
                ratio = if_fallback

            # D-bal (Skiba)
            if speed > css_speed:
                dbal = max(0, dbal - (speed - css_speed) * dur_s)
            elif speed > 0:
                deficit = dbal_inicio - dbal
                if deficit > 0:
                    dcp = css_speed - speed
                    tau = (200 * math.exp(-0.8 * dcp) + 150) * tau_factor
                    dbal = min(dbal_inicio, dbal + deficit * (1 - math.exp(-dur_s / tau)))

            # Glucogeno (Romijn) — glyc_rate es CHO total; el glucogeno muscular
            # es una fraccion (GLYC_FRAC), igual que en running.
            if ratio > 0:
                consumo = glyc_rate(ratio) * dur_min * 0.55
                glyc = max(0, glyc - consumo)

            tiempo_acum += dur_s
            dbal_pct = (dbal / dbal_inicio) * 100 if dbal_inicio > 0 else 100
            glyc_pct = (glyc / glyc_inicio) * 100 if glyc_inicio > 0 else 100
            energia_pct = 0.25 * dbal_pct + 0.75 * glyc_pct
            min_dbal_pct = min(min_dbal_pct, dbal_pct)
            min_glyc_pct = min(min_glyc_pct, glyc_pct)

            if dbal_pct < 10:
                t_rojo += dur_s
                if not ya_critico:
                    vaciados += 1
                    ya_critico = True
            else:
                ya_critico = False

            samples.append({
                'lap': int(lap_num),
                'ts_s': round(tiempo_acum, 1),
                'pace_100m': round(pace_100m, 2) if pace_100m else None,
                'dbal_pct': round(dbal_pct, 1),
                'glyc_pct': round(glyc_pct, 1),
                'energia_pct': round(energia_pct, 1),
                'hr': int(hr) if hr else None,
                'dist_m': round(dist_km * 1000) if dist_km else None,
                'cadence': int(cad) if cad else None,
            })

        return ok({
            'disponible': True,
            'samples': samples,
            'metricas': {
                'css_min100': css_min100,
                'css_speed_ms': round(css_speed, 3),
                'd_prime_m': d_prime,
                'glyc_total_g': round(glyc_total, 0),
                'dbal_inicio_pct': round(r_norm * 100, 1),
                'dbal_min_pct': round(min_dbal_pct, 1),
                'glyc_min_pct': round(min_glyc_pct, 1),
                'vaciados_criticos': vaciados,
                'tiempo_rojo_s': round(t_rojo, 0),
                'hanna_life': round(hanna_hoy, 1) if hanna_hoy else None,
                'hanna_baseline': round(hanna_baseline, 1) if hanna_baseline else None,
                'readiness': round(r_norm * 100, 1),
                'total_laps': len(samples),
                'glyc_consumido_g': round(glyc_inicio - glyc, 0),
                'duracion_min': round(tiempo_acum / 60, 1),
            }
        })
    finally:
        conn.close()

@app.route('/api/atletas/<int:atleta_id>/sync_status', methods=['GET'])
@requiere_login
def get_sync_status(atleta_id):
    conn = get_conn()
    from datetime import date, datetime
    hoy = str(date.today())
    row_sync = conn.execute(
        "SELECT ts FROM sync_log WHERE atleta_id=%s AND status IN ('ok','parcial') ORDER BY ts DESC LIMIT 1",
        (atleta_id,)).fetchone()
    row_bio = conn.execute(
        "SELECT fecha, sleep_h, hr_reposo, body_battery, hrv_rmssd, stress_avg FROM sleep_hrv WHERE atleta_id=%s AND (sleep_h IS NOT NULL OR body_battery IS NOT NULL) ORDER BY fecha DESC LIMIT 1",
        (atleta_id,)).fetchone()
    row_act = conn.execute(
        "SELECT fecha FROM sesiones WHERE atleta_id=%s AND tss_total > 0 AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada')) ORDER BY fecha DESC LIMIT 1",
        (atleta_id,)).fetchone()
    horas_sin_sync = 999
    ultima_sync_ts = None
    if row_sync:
        try:
            ts = datetime.fromisoformat(str(row_sync[0])[:19])
            horas_sin_sync = (datetime.now() - ts).total_seconds() / 3600
            ultima_sync_ts = str(row_sync[0])[:16]
        except: pass
    fecha_bio = str(row_bio[0]) if row_bio else None
    fecha_act = str(row_act[0]) if row_act else None
    def dias(f):
        if not f: return 999
        try: return (date.today() - date.fromisoformat(f)).days
        except: return 999
    conn.close()
    return ok({
        'ultima_sync': ultima_sync_ts, 'horas_sin_sync': round(horas_sin_sync, 1),
        'alerta': horas_sin_sync > 20,
        'fecha_bio': fecha_bio, 'bio_es_hoy': fecha_bio == hoy, 'bio_dias_atras': dias(fecha_bio),
        'fecha_act': fecha_act, 'act_es_hoy': fecha_act == hoy, 'act_dias_atras': dias(fecha_act),
        'bio_data': {'sleep_h': row_bio[1], 'hr_reposo': row_bio[2], 'body_battery': row_bio[3],
                     'hrv_rmssd': row_bio[4], 'stress_avg': row_bio[5]} if row_bio else None,
    })

@app.route('/api/atletas/<int:atleta_id>/fases', methods=['GET'])
@requiere_login
def get_fases(atleta_id):
    import numpy as np, json, pandas as pd
    from datetime import date, timedelta
    conn = get_conn()
    try:
        # ── Cargar perfil macro (para parámetros de fases) ────────────────────
        row = conn.execute(
            "SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1",
            (atleta_id,)).fetchone()
        perfil = json.loads(row[0]) if row else {}

        # ── Cargar carreras reales de la DB ───────────────────────────────────
        _init_carreras_table(conn)
        carreras_rows = conn.execute(
            "SELECT id, nombre, fecha, prioridad, deporte, ctl_objetivo, estado "
            "FROM carreras WHERE atleta_id=%s AND estado != 'cancelada' "
            "ORDER BY fecha ASC", (atleta_id,)).fetchall()
        carreras_db = [dict(zip(['id','nombre','fecha','prioridad','deporte',
                                  'ctl_objetivo','estado'], r))
                       for r in carreras_rows]

        hoy = date.today()

        # Carrera A principal = la ÚLTIMA A del período (ancla del macrociclo)
        # Si hay varias A, tomamos la más lejana — es la principal
        # La primera A puede ser un objetivo intermedio
        carreras_A_futuras = [c for c in carreras_db
                              if c['prioridad']=='A'
                              and date.fromisoformat(c['fecha']) > hoy]
        carrera_A = carreras_A_futuras[-1] if carreras_A_futuras else None

        # Fallback al perfil macro si no hay carrera A en DB
        if not carrera_A and perfil.get('carrera_fecha'):
            carrera_A = {
                'nombre':      perfil.get('carrera_nombre','Carrera A'),
                'fecha':       perfil.get('carrera_fecha'),
                'prioridad':   'A',
                'ctl_objetivo': perfil.get('ctl_objetivo', 60),
            }

        fecha_carrera  = carrera_A['fecha'] if carrera_A else ''
        carrera_nombre = carrera_A['nombre'] if carrera_A else ''

        # ── Rangos de fecha de cada fase (A/T/R/Taper) — calculados ANTES del
        # loop de deportes para poder etiquetar también los días históricos,
        # no solo la proyección futura. Misma fórmula que ya existía, solo
        # se adelanta en el archivo para que esté disponible más temprano.
        taper = perfil.get("taper_semanas", 2)
        f3    = perfil.get("f3_semanas", 4)
        f2    = perfil.get("f2_semanas", 6)
        f1    = perfil.get("f1_semanas", 12)
        fases = []
        if fecha_carrera:
            fc = date.fromisoformat(fecha_carrera)
            fases = [
                {"fase":"A",    "label":"Acumulación",    "color":"#6366F1",
                 "desde":str(fc-timedelta(weeks=taper+f3+f2+f1)), "hasta":str(fc-timedelta(weeks=taper+f3+f2))},
                {"fase":"T",    "label":"Transformación",  "color":"#F59E0B",
                 "desde":str(fc-timedelta(weeks=taper+f3+f2)),    "hasta":str(fc-timedelta(weeks=taper+f3))},
                {"fase":"R",    "label":"Realización",     "color":"#EF4444",
                 "desde":str(fc-timedelta(weeks=taper+f3)),        "hasta":str(fc-timedelta(weeks=taper))},
                {"fase":"Taper","label":"Taper",           "color":"#10B981",
                 "desde":str(fc-timedelta(weeks=taper)),            "hasta":fecha_carrera},
            ]

        def _fase_de_fecha(fecha_str):
            """Devuelve la fase (A/T/R/Taper) a la que pertenece una fecha histórica,
            según los rangos ya calculados arriba. None si está antes de la fase A
            (días muy viejos, anteriores al inicio del macrociclo actual) o si no
            hay carrera definida — esos días simplemente no se pintan."""
            if not fases:
                return None
            for f in fases:
                if f["desde"] <= fecha_str <= f["hasta"]:
                    return f["fase"]
            return None

        TAU = {
            "running":  {"t1": 42, "t2": 7,  "label": "Running",  "color": "#8B5CF6"},
            "cycling":  {"t1": 42, "t2": 7,  "label": "Ciclismo", "color": "#38BDF8"},
            "swimming": {"t1": 28, "t2": 5,  "label": "Natacion",  "color": "#34D399"},
        }

        resultado = {}
        for sport, tau in TAU.items():
            sq = "swimming,swim" if sport == "swimming" else sport
            rows = conn.execute(
                "SELECT fecha, SUM(tss_total) as tss FROM sesiones "
                "WHERE atleta_id=%s AND sport IN ({}) AND tss_total > 0 "
                "GROUP BY fecha ORDER BY fecha".format(
                    ",".join(f"'{s}'" for s in sq.split(","))),
                (atleta_id,)).fetchall()
            if not rows:
                continue

            df = pd.DataFrame(rows, columns=["fecha","tss"])
            df["fecha"] = pd.to_datetime(df["fecha"])
            idx_all = pd.date_range(df["fecha"].min(), pd.Timestamp(hoy), freq="D")
            df_d = df.groupby("fecha")["tss"].sum().reindex(idx_all, fill_value=0)

            t1, t2 = tau["t1"], tau["t2"]
            k1, k2 = 1-np.exp(-1/t1), 1-np.exp(-1/t2)
            d1, d2 = np.exp(-1/t1), np.exp(-1/t2)
            ctl_a = np.zeros(len(df_d))
            atl_a = np.zeros(len(df_d))
            for i in range(len(df_d)):
                tss = float(df_d.iloc[i])
                if i > 0:
                    ctl_a[i] = ctl_a[i-1]*d1 + tss*k1
                    atl_a[i] = atl_a[i-1]*d2 + tss*k2
                else:
                    ctl_a[i] = tss*k1
                    atl_a[i] = tss*k2

            n = min(90, len(ctl_a))
            hist = [{"f": str(idx_all[-n+i].date()), "ctl": round(float(ctl_a[-n+i]),1),
                     "atl": round(float(atl_a[-n+i]),1), "tsb": round(float(ctl_a[-n+i]-atl_a[-n+i]),1),
                     "fase": _fase_de_fecha(str(idx_all[-n+i].date()))}
                    for i in range(n)]

            ctl_now = float(ctl_a[-1])
            atl_now = float(atl_a[-1])

            # ── Proyección con módulo noah_pmc_projection ──────────────────
            proy = []
            _proy_ok = False
            if carreras_db:
                try:
                    import sys as _sys, os as _os
                    _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
                    from noah_pmc_projection import proyectar_pmc, proyeccion_a_dict, Carrera as CarreraObj
                    _carreras_obj = []
                    for _c in carreras_db:
                        try:
                            _fc = date.fromisoformat(_c["fecha"])
                            if _fc > hoy:
                                _carreras_obj.append(CarreraObj(
                                    fecha=_fc, prioridad=_c.get("prioridad","B"),
                                    nombre=_c.get("nombre",""), distancia=_c.get("distancia",""),
                                    ctl_objetivo=_c.get("ctl_objetivo"),
                                ))
                        except: pass
                    if _carreras_obj:
                        _res = proyectar_pmc(
                            ctl_inicial=float(ctl_now), atl_inicial=float(atl_now),
                            hoy=hoy, carreras=_carreras_obj,
                            ramp_semanal=float(perfil.get("ramp_rate_max", 3.5)),
                            ramp_max=6.0,
                        )
                        proy = proyeccion_a_dict(_res)["proy"]
                        _proy_ok = True
                except Exception as _e_proy:
                    pass


            # Performance real (eficiencia)
            perf = []
            if sport == "running":
                lthr = conn.execute("SELECT lthr_run FROM atletas WHERE id=%s", (atleta_id,)).fetchone()[0] or 162
                rs = conn.execute(
                    "SELECT fecha, pace, hr_avg FROM sesiones WHERE atleta_id=%s "
                    "AND sport=%s AND pace BETWEEN 4.5 AND 8.0 AND hr_avg BETWEEN 110 AND 165 "
                    "AND tss_total > 20 ORDER BY fecha DESC LIMIT 40", (atleta_id, sport)).fetchall()
                for r in rs:
                    if r[1] and r[2]:
                        perf.append({"f": str(r[0])[:10], "v": round(float(r[1])/(float(r[2])/lthr),3)})
            elif sport == "cycling":
                lthr_b = conn.execute("SELECT lthr_bike FROM atletas WHERE id=%s", (atleta_id,)).fetchone()[0] or 160
                rs = conn.execute(
                    "SELECT fecha, np_watts, hr_avg FROM sesiones WHERE atleta_id=%s "
                    "AND sport=%s AND np_watts>0 AND hr_avg>0 ORDER BY fecha DESC LIMIT 30", (atleta_id, sport)).fetchall()
                for r in rs:
                    if r[1] and r[2]:
                        perf.append({"f": str(r[0])[:10], "v": round(float(r[1])/(float(r[2])/lthr_b),1)})

            # Regresion
            reg = None
            if len(perf) >= 5:
                vals = [p["v"] for p in perf]
                coef = np.polyfit(range(len(vals)), vals, 1)
                mejora = (coef[0] < 0 and sport in ("running","swimming")) or (coef[0] > 0 and sport == "cycling")
                reg = {"tend": "mejorando" if mejora else "empeorando" if abs(coef[0])>0.005 else "estable",
                       "n": len(vals)}

            resultado[sport] = {
                "label": tau["label"], "color": tau["color"],
                "tau": {"t1": t1, "t2": t2},
                "hist": hist, "proy": proy,
                "actual": {"ctl": round(ctl_now,1), "atl": round(float(atl_now),1),
                           "tsb": round(ctl_now-float(atl_now),1), "peak": round(float(ctl_a.max()),1)},
                "perf": perf[-20:], "reg": reg,
            }

        # TSB objetivo por carrera
        tsb_objetivo = {
            'A': (10, 20),   # fresco para carrera A
            'B': (5, 12),    # semifresco para B
            'C': (0, 8),     # levemente fresco para C
        }

        conn.close()
        return ok(_limpiar_nan({
            "deportes":       resultado,
            "fases":          fases,
            "carrera_fecha":  fecha_carrera,
            "carrera_nombre": carrera_nombre,
            "carreras":       carreras_db,
            "tsb_objetivo":   tsb_objetivo,
        }))
    except Exception as e:
        conn.close()
        import traceback
        return error(str(e) + " | " + traceback.format_exc()[-300:])



@app.route('/api/atletas/<int:atleta_id>/actividad_detalle', methods=['GET'])
@requiere_login
def get_actividad_detalle(atleta_id):
    """Detalle completo de una actividad: métricas + laps para vista tipo Garmin/TP."""
    fecha = request.args.get('fecha', str(date.today()))
    sport = request.args.get('sport', 'running')
    conn  = get_conn()

    # Sesión principal
    row = conn.execute(
        "SELECT id, fecha, sport, distance_km, duration_min, hr_avg, hr_max, "
        "pace, tss_total, np_watts, potencia_media, swolf, paladas, tipo_sesion, fuente, "
        "cadencia, ascenso_m, calorias "
        "FROM sesiones WHERE atleta_id=%s AND fecha=%s AND sport=%s "
        "AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada')) "
        "ORDER BY id DESC LIMIT 1",
        (atleta_id, fecha, sport)
    ).fetchone()

    if not row:
        conn.close()
        return ok({'actividad': None})

    ses_id = row[0]
    cols = ['id','fecha','sport','distance_km','duration_min','hr_avg','hr_max',
            'pace','tss_total','np_watts','potencia_media','swolf','paladas',
            'tipo_sesion','fuente','cadencia','ascenso_m','calorias']
    sesion = dict(zip(cols, row))

    # Laps de la sesión
    laps_rows = conn.execute(
        "SELECT lap_num, distance_km, duration_min, hr_avg, hr_max, pace, "
        "avg_power, cadence, ascent_m, paladas, swolf, swim_stroke, es_largo, "
        "norm_power, max_power, avg_speed, max_speed, lap_if, work_kj, temperature "
        "FROM laps WHERE atleta_id=%s AND sesion_id=%s AND (es_largo IS NULL OR es_largo=0) "
        "ORDER BY lap_num",
        (atleta_id, ses_id)
    ).fetchall()

    laps = []
    for l in laps_rows:
        laps.append({
            'lap':         l[0], 'lap_num': l[0],
            'distance_km': l[1],
            'duration_min':l[2],
            'hr_avg':      l[3],
            'hr_max':      l[4],
            'pace':        l[5],
            'watts':       l[6],
            'avg_power':   l[6],
            'cadencia':    l[7], 'cadence': l[7],
            'ascenso_m':   l[8],
            'paladas':     l[9],
            'swolf':       l[10],
            'stroke':      l[11],
            'norm_power':  l[13],
            'max_power':   l[14],
            'avg_speed':   l[15],
            'max_speed':   l[16],
            'lap_if':      l[17],
            'work_kj':     l[18],
            'temperature': l[19],
        })


    # --- Completar laps con datos de activity_samples ---
    hay_laps_sin_datos = any(l.get('watts') is None or l.get('cadencia') is None for l in laps)
    if hay_laps_sin_datos and laps:
        try:
            samples_all = conn.execute(
                'SELECT ts_s, power_w, cadence, speed_ms FROM activity_samples '
                'WHERE sesion_id=%s AND atleta_id=%s ORDER BY ts_s',
                (ses_id, atleta_id)
            ).fetchall()
            if samples_all:
                # Calcular timestamps de inicio/fin por lap
                ts_offset = 0.0
                ftp_atleta = None
                try:
                    ftp_row = conn.execute('SELECT ftp_watts FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
                    ftp_atleta = float(ftp_row[0]) if ftp_row and ftp_row[0] else None
                except Exception:
                    pass
                for lap in laps:
                    dur_s = (lap.get('duration_min') or 0) * 60
                    ts_end = ts_offset + dur_s
                    # Filtrar samples de este lap
                    lap_samples = [s for s in samples_all if ts_offset <= float(s[0]) < ts_end]
                    if lap_samples:
                        powers = [float(s[1]) for s in lap_samples if s[1] and float(s[1]) > 0]
                        cads = [float(s[2]) for s in lap_samples if s[2] and float(s[2]) > 0]
                        speeds = [float(s[3]) for s in lap_samples if s[3] and float(s[3]) > 0]
                        if powers and lap.get('watts') is None:
                            lap['watts'] = round(sum(powers) / len(powers), 1)
                            # NP (Coggan): media de (rolling 30s avg power)^4, raiz cuarta
                            if len(powers) >= 30:
                                import numpy as _np
                                p_arr = _np.array(powers)
                                rolling = _np.convolve(p_arr, _np.ones(30)/30, mode='valid')
                                np_val = round(float((rolling**4).mean()**0.25), 1)
                                lap['np'] = np_val
                                if ftp_atleta and ftp_atleta > 0:
                                    lap['if'] = round(np_val / ftp_atleta, 2)
                            lap['w_max'] = round(max(powers), 1)
                        if cads and lap.get('cadencia') is None:
                            lap['cadencia'] = round(sum(cads) / len(cads), 1)
                        if speeds and not lap.get('pace'):
                            avg_spd = sum(speeds) / len(speeds)
                            if avg_spd < 0.5:
                                avg_spd *= 10
                            lap['vel_kmh'] = round(avg_spd * 3.6, 1)
                    ts_offset = ts_end
        except Exception as _e_laps:
            print(f'[AVISO] Error completando laps: {_e_laps}')

    # ── Alias de campos: backend → frontend ──
    for lap in laps:
        if lap.get('np') and not lap.get('norm_power'):
            lap['norm_power'] = lap['np']
        if lap.get('w_max') and not lap.get('max_power'):
            lap['max_power'] = lap['w_max']
        if lap.get('vel_kmh') and not lap.get('avg_speed'):
            lap['avg_speed'] = lap['vel_kmh']
        if lap.get('if') and not lap.get('lap_if'):
            lap['lap_if'] = lap['if']
        if lap.get('cadencia') and not lap.get('cadence'):
            lap['cadence'] = lap['cadencia']
        if lap.get('watts') and not lap.get('avg_power'):
            lap['avg_power'] = lap['watts']
        lap['lap_num'] = lap.get('lap') or lap.get('lap_num')


    # --- Completar laps con datos de activity_samples ---
    hay_laps_sin_datos = any(l.get('watts') is None or l.get('cadencia') is None for l in laps)
    if hay_laps_sin_datos and laps:
        try:
            samples_all = conn.execute(
                'SELECT ts_s, power_w, cadence, speed_ms FROM activity_samples '
                'WHERE sesion_id=%s AND atleta_id=%s ORDER BY ts_s',
                (ses_id, atleta_id)
            ).fetchall()
            if samples_all:
                # Calcular timestamps de inicio/fin por lap
                ts_offset = 0.0
                ftp_atleta = None
                try:
                    ftp_row = conn.execute('SELECT ftp_watts FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
                    ftp_atleta = float(ftp_row[0]) if ftp_row and ftp_row[0] else None
                except Exception:
                    pass
                for lap in laps:
                    dur_s = (lap.get('duration_min') or 0) * 60
                    ts_end = ts_offset + dur_s
                    # Filtrar samples de este lap
                    lap_samples = [s for s in samples_all if ts_offset <= float(s[0]) < ts_end]
                    if lap_samples:
                        powers = [float(s[1]) for s in lap_samples if s[1] and float(s[1]) > 0]
                        cads = [float(s[2]) for s in lap_samples if s[2] and float(s[2]) > 0]
                        speeds = [float(s[3]) for s in lap_samples if s[3] and float(s[3]) > 0]
                        if powers and lap.get('watts') is None:
                            lap['watts'] = round(sum(powers) / len(powers), 1)
                            # NP (Coggan): media de (rolling 30s avg power)^4, raiz cuarta
                            if len(powers) >= 30:
                                import numpy as _np
                                p_arr = _np.array(powers)
                                rolling = _np.convolve(p_arr, _np.ones(30)/30, mode='valid')
                                np_val = round(float((rolling**4).mean()**0.25), 1)
                                lap['np'] = np_val
                                if ftp_atleta and ftp_atleta > 0:
                                    lap['if'] = round(np_val / ftp_atleta, 2)
                            lap['w_max'] = round(max(powers), 1)
                        if cads and lap.get('cadencia') is None:
                            lap['cadencia'] = round(sum(cads) / len(cads), 1)
                        if speeds and not lap.get('pace'):
                            avg_spd = sum(speeds) / len(speeds)
                            if avg_spd < 0.5:
                                avg_spd *= 10
                            lap['vel_kmh'] = round(avg_spd * 3.6, 1)
                    ts_offset = ts_end
        except Exception as _e_laps:
            print(f'[AVISO] Error completando laps: {_e_laps}')


    # --- Completar laps con datos de activity_samples ---
    hay_laps_sin_datos = any(l.get('watts') is None or l.get('cadencia') is None for l in laps)
    if hay_laps_sin_datos and laps:
        try:
            samples_all = conn.execute(
                'SELECT ts_s, power_w, cadence, speed_ms FROM activity_samples '
                'WHERE sesion_id=%s AND atleta_id=%s ORDER BY ts_s',
                (ses_id, atleta_id)
            ).fetchall()
            if samples_all:
                # Calcular timestamps de inicio/fin por lap
                ts_offset = 0.0
                ftp_atleta = None
                try:
                    ftp_row = conn.execute('SELECT ftp_watts FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
                    ftp_atleta = float(ftp_row[0]) if ftp_row and ftp_row[0] else None
                except Exception:
                    pass
                for lap in laps:
                    dur_s = (lap.get('duration_min') or 0) * 60
                    ts_end = ts_offset + dur_s
                    # Filtrar samples de este lap
                    lap_samples = [s for s in samples_all if ts_offset <= float(s[0]) < ts_end]
                    if lap_samples:
                        powers = [float(s[1]) for s in lap_samples if s[1] and float(s[1]) > 0]
                        cads = [float(s[2]) for s in lap_samples if s[2] and float(s[2]) > 0]
                        speeds = [float(s[3]) for s in lap_samples if s[3] and float(s[3]) > 0]
                        if powers and lap.get('watts') is None:
                            lap['watts'] = round(sum(powers) / len(powers), 1)
                            # NP (Coggan): media de (rolling 30s avg power)^4, raiz cuarta
                            if len(powers) >= 30:
                                import numpy as _np
                                p_arr = _np.array(powers)
                                rolling = _np.convolve(p_arr, _np.ones(30)/30, mode='valid')
                                np_val = round(float((rolling**4).mean()**0.25), 1)
                                lap['np'] = np_val
                                if ftp_atleta and ftp_atleta > 0:
                                    lap['if'] = round(np_val / ftp_atleta, 2)
                            lap['w_max'] = round(max(powers), 1)
                        if cads and lap.get('cadencia') is None:
                            lap['cadencia'] = round(sum(cads) / len(cads), 1)
                        if speeds and not lap.get('pace'):
                            avg_spd = sum(speeds) / len(speeds)
                            if avg_spd < 0.5:
                                avg_spd *= 10
                            lap['vel_kmh'] = round(avg_spd * 3.6, 1)
                    ts_offset = ts_end
        except Exception as _e_laps:
            print(f'[AVISO] Error completando laps: {_e_laps}')

    # Distribución de zonas — por UMBRAL (pace/potencia/CSS). La FC es SOLO
    # fallback. Nuestro sistema son zonas de umbral: run→pace vs pace_umbral_run,
    # bike→potencia vs FTP, swim→pace vs CSS. (Friel / Coggan / Seiler)
    zonas_dist = None
    thr_row = conn.execute(
        'SELECT lthr_run, lthr_bike, pace_umbral_run, css_100m, ftp_watts, '
        'hr_max, lthr_swim FROM atletas WHERE id=%s', (atleta_id,)
    ).fetchone()
    if thr_row and laps:
        def _zf(v):
            try: return float(v)
            except Exception: return None
        lthr_run_v, lthr_bike_v, pace_umbral_v, css_v, ftp_v, hrmax_v, lthr_swim_v = \
            (_zf(thr_row[0]), _zf(thr_row[1]), _zf(thr_row[2]), _zf(thr_row[3]),
             _zf(thr_row[4]), _zf(thr_row[5]), _zf(thr_row[6]))

        # Bins como fracción del umbral (6 zonas, mismo modelo que la prescripción)
        BINS_SPEED = [(0.84, 'Z1'), (0.92, 'Z2'), (0.98, 'Z3'), (1.02, 'Z4'), (1.07, 'Z5')]  # run/swim: vel/umbral
        BINS_POWER = [(0.55, 'Z1'), (0.75, 'Z2'), (0.90, 'Z3'), (1.05, 'Z4'), (1.20, 'Z5')]  # bike: pot/FTP
        BINS_HR    = [(0.82, 'Z1'), (0.88, 'Z2'), (0.94, 'Z3'), (1.00, 'Z4'), (1.06, 'Z5')]  # fallback FC/LTHR

        def _zona(ratio, bins):
            for lim, z in bins:
                if ratio < lim:
                    return z
            return 'Z6'

        # FC de umbral efectiva por deporte, con guarda si quedó mal cargada
        if sport == 'cycling':
            lthr_hr = lthr_bike_v
        elif sport == 'swimming':
            lthr_hr = lthr_swim_v or (lthr_run_v * 0.92 if lthr_run_v else None)
        else:
            lthr_hr = lthr_run_v
        if lthr_hr and hrmax_v and lthr_hr < 0.80 * hrmax_v:
            lthr_hr = round(0.88 * hrmax_v)  # LTHR mal cargado → estimar desde HRmax

        zonas = {'Z1': 0.0, 'Z2': 0.0, 'Z3': 0.0, 'Z4': 0.0, 'Z5': 0.0, 'Z6': 0.0}
        total_min = 0.0
        usado_umbral = False
        for lap in laps:
            dur = _zf(lap.get('duration_min')) or 0.0
            if dur <= 0:
                continue
            z = None
            if sport == 'cycling':
                pw = (_zf(lap.get('np')) or _zf(lap.get('norm_power')) or
                      _zf(lap.get('watts')) or _zf(lap.get('avg_power')))
                if pw and ftp_v and ftp_v > 0:
                    z = _zona(pw / ftp_v, BINS_POWER); usado_umbral = True
            elif sport == 'swimming':
                pc = _zf(lap.get('pace'))  # min/100m
                if pc and pc > 0 and css_v and css_v > 0:
                    z = _zona(css_v / pc, BINS_SPEED); usado_umbral = True
            else:  # running
                pc = _zf(lap.get('pace'))  # min/km
                if not pc or pc <= 0:
                    vk = _zf(lap.get('vel_kmh')) or _zf(lap.get('avg_speed'))
                    pc = (60.0 / vk) if (vk and vk > 0) else None
                if pc and pc > 0 and pace_umbral_v and pace_umbral_v > 0:
                    z = _zona(pace_umbral_v / pc, BINS_SPEED); usado_umbral = True
            if z is None:  # fallback: FC vs LTHR
                hr = _zf(lap.get('hr_avg'))
                if hr and lthr_hr and lthr_hr > 0:
                    z = _zona(hr / lthr_hr, BINS_HR)
            if z is None:
                continue
            zonas[z] += dur
            total_min += dur

        if total_min > 0:
            zonas_dist = {z: {'min': round(t, 1), 'pct': round(t / total_min * 100, 1)}
                          for z, t in zonas.items()}
            zonas_dist['_base'] = 'umbral' if usado_umbral else 'fc'

    conn.close()
    return ok(_limpiar_nan({
        'actividad': sesion,
        'laps':      laps,
        'zonas':     zonas_dist,
    }))


@app.route('/api/atletas/<int:atleta_id>/hrv_historia', methods=['GET'])
@requiere_login
def get_hrv_historia(atleta_id):
    """
    Historial de HRV/biomarcadores + baseline dinámico + riesgo de enfermedad.
    Basado en: Plews et al. 2013, Flatt & Esco 2017, Buchheit 2014.
    """
    import numpy as np
    conn = get_conn()
    try:
        dias = int(request.args.get('dias', 60))
        fecha_limite = str(date.today() - timedelta(days=dias))

        rows = conn.execute('''
            SELECT fecha, hrv_rmssd, hrv_estimado_valor, hrv_ratio, hrv_flag,
                   body_battery, stress_avg, sleep_h, hr_reposo,
                   hrv_estimado
            FROM sleep_hrv
            WHERE atleta_id=%s
            AND fecha >= %s
            ORDER BY fecha ASC
        ''', (atleta_id, fecha_limite)).fetchall()

        if not rows:
            conn.close()
            return ok({'puntos': [], 'baseline': None, 'riesgo': None})

        import pandas as pd
        df = pd.DataFrame(rows, columns=[
            'fecha','hrv_real','hrv_est','hrv_ratio','hrv_flag',
            'bb','stress','sleep','hr_reposo','es_estimado'
        ])

        # Coacción a numérico: si algún valor vino como texto/basura en la base,
        # se vuelve NaN en vez de romper un float() más abajo (que haría fallar
        # TODO el endpoint y dejar el gráfico vacío para ese atleta).
        for _c in ['hrv_real','hrv_est','hrv_ratio','bb','stress','sleep','hr_reposo']:
            df[_c] = pd.to_numeric(df[_c], errors='coerce')

        # HRV efectivo para el gráfico: real si existe; si no, el estimado.
        # Real y estimado se mandan TAMBIÉN por separado (hrv_real / hrv_est) para
        # que el front los dibuje distinto y etiquetados. La BANDA normal personal
        # se calcula más abajo SOLO con el real: el estimado no define tu rango.
        df['hrv'] = df['hrv_real'].where(df['hrv_real'].notna(), df['hrv_est'])
        df_hrv = df[df['hrv'].notna()].copy()

        puntos = []
        baseline_vals = []
        riesgo_actual = None

        for i, row in df_hrv.iterrows():
            # Baseline dinámico: media móvil 7 días hacia atrás
            prev = df_hrv[df_hrv['fecha'] < row['fecha']].tail(7)
            baseline_7d = float(prev['hrv'].mean()) if len(prev) >= 3 else None
            baseline_30d = float(df_hrv[df_hrv['fecha'] < row['fecha']].tail(30)['hrv'].mean()) if len(df_hrv[df_hrv['fecha'] < row['fecha']]) >= 7 else None

            hrv_val = float(row['hrv'])

            # Riesgo de enfermedad (Flatt & Esco 2017 + Buchheit 2014)
            # Blindado: un día con datos raros NO debe tumbar todo el historial
            # (sería devolver error y dejar el gráfico vacío para ese atleta).
            riesgo_score = 0
            alertas = []
            try:
                if baseline_7d and baseline_7d > 0:
                    ratio = hrv_val / baseline_7d
                    if ratio < 0.85:
                        riesgo_score += 40
                        alertas.append('HRV muy por debajo del baseline (-15%)')
                    elif ratio < 0.92:
                        riesgo_score += 20
                        alertas.append('HRV por debajo del baseline (-8%)')

                # Tendencia descendente 3 días consecutivos
                try:
                    pos = list(df_hrv.index).index(i)
                    if pos >= 2:
                        ultimos3 = df_hrv.iloc[pos-2:pos+1]['hrv'].values
                        if len(ultimos3) == 3 and all(ultimos3[j] > ultimos3[j+1] for j in range(2)):
                            riesgo_score += 25
                            alertas.append('Tendencia descendente 3 días')
                except Exception:
                    pass

                if row['bb'] is not None and float(row['bb']) < 30:
                    riesgo_score += 20
                    alertas.append(f'Body Battery muy baja ({int(float(row["bb"]))})')
                if row['stress'] is not None and float(row['stress']) > 65:
                    riesgo_score += 15
                    alertas.append(f'Estrés elevado ({int(float(row["stress"]))})')
                if row['sleep'] is not None and float(row['sleep']) < 6:
                    riesgo_score += 15
                    alertas.append(f'Sueño insuficiente ({float(row["sleep"]):.1f}h)')
            except Exception:
                riesgo_score, alertas = 0, []

            riesgo_score = min(100, riesgo_score)
            nivel_riesgo = 'alto' if riesgo_score >= 60 else 'moderado' if riesgo_score >= 30 else 'bajo'

            punto = {
                'fecha':       str(row['fecha'])[:10],
                'hrv':         round(hrv_val, 1),
                'hrv_real':    float(row['hrv_real']) if row['hrv_real'] else None,
                'hrv_est':     float(row['hrv_est']) if row['hrv_est'] else None,
                'es_estimado': bool(pd.isna(row['hrv_real']) and pd.notna(row['hrv_est'])),
                'fuente': ('real' if pd.notna(row['hrv_real'])
                           else ('nocturno' if (pd.notna(row['sleep']) and float(row['sleep']) > 0) else 'diurno')),
                'baseline_7d': round(baseline_7d, 1) if baseline_7d else None,
                'baseline_30d':round(baseline_30d, 1) if baseline_30d else None,
                'bb':          float(row['bb']) if row['bb'] else None,
                'stress':      float(row['stress']) if row['stress'] else None,
                'sleep':       float(row['sleep']) if row['sleep'] else None,
                'riesgo':      riesgo_score,
                'nivel':       nivel_riesgo,
                'alertas':     alertas,
            }
            puntos.append(punto)
            riesgo_actual = punto

        # Calcular pendiente de la tendencia reciente (área bajo la curva)
        tendencia = None
        try:
            if len(df_hrv) >= 7:
                ultimos = np.asarray(df_hrv.tail(7)['hrv'].values, dtype=float)
                ultimos = ultimos[~np.isnan(ultimos)]
                if len(ultimos) >= 2:
                    coef = np.polyfit(range(len(ultimos)), ultimos, 1)
                    pendiente = float(coef[0])
                    tendencia = {
                        'pendiente':  round(pendiente, 3),
                        'direccion':  'bajando' if pendiente < -0.5 else 'subiendo' if pendiente > 0.5 else 'estable',
                        'advertencia': pendiente < -1.0,
                    }
        except Exception:
            tendencia = None

        # ── Banda normal personal (SOLO HRV real, escala ln tipo Plews 2013) ──
        # La foto de un día sirve poco; lo que importa es si estás dentro de TU
        # banda normal. Banda = media geométrica ± 1 DE del ln(rMSSD) real de las
        # últimas ~45 lecturas. Un día suelto dentro de la banda = normal; salir
        # por abajo = alerta. Se usa SOLO HRV real (el estimado no define base).
        banda = None
        estado_hoy = None
        frase = None
        try:
            reales = df[df['hrv_real'].notna()]['hrv_real']
            reales = pd.to_numeric(reales, errors='coerce').dropna()
            reales = reales[reales > 0]
            n_real = int(len(reales))
            if n_real >= 1:
                hv = float(reales.iloc[-1])            # último HRV real disponible
                if n_real >= 5:
                    # Suficientes días reales -> banda normal completa.
                    ln = np.log(reales.tail(45).values.astype(float))
                    m, sd = float(np.mean(ln)), float(np.std(ln))
                    low    = round(float(np.exp(m - sd)))
                    high   = round(float(np.exp(m + sd)))
                    centro = round(float(np.exp(m)))
                    banda = {'low': low, 'high': high, 'centro': centro}
                    if   hv < low:  estado_hoy = 'bajo'
                    elif hv > high: estado_hoy = 'alto'
                    else:           estado_hoy = 'normal'
                    dir_txt = {'bajando': 'en descenso', 'subiendo': 'en ascenso',
                               'estable': 'estable'}.get((tendencia or {}).get('direccion'), 'estable')
                    etiqueta = {'bajo':  'por debajo de tu rango normal',
                                'alto':  'por encima de tu rango normal',
                                'normal':'dentro de tu rango normal'}[estado_hoy]
                    frase = f"{hv:.0f} ms — {etiqueta} ({low:.0f}–{high:.0f}). Tendencia {dir_txt}."
                else:
                    # Hay HRV real pero pocos días: mostramos el numero y vamos
                    # juntando base. NUNCA decimos "no tiene HRV" si tiene lecturas.
                    estado_hoy = 'normal'
                    frase = f"{hv:.0f} ms — juntando días de HRV para definir tu rango normal ({n_real}/5)."
        except Exception:
            banda, estado_hoy, frase = None, None, None

        # Aviso: si los últimos días son estimados DIURNOS (no durmió con el
        # reloj), recomendamos dormir con él para tener HRV sin estimar. No se
        # muestra para estimados nocturnos (ahí estimar es inevitable: el reloj
        # no mide HRV aunque duerma con él).
        recomendar_reloj = False
        try:
            ult = puntos[-7:]
            diurnos = [p for p in ult if p.get('es_estimado') and p.get('fuente') == 'diurno']
            recomendar_reloj = len(diurnos) >= 3
        except Exception:
            recomendar_reloj = False

        conn.close()
        return ok(_limpiar_nan({
            'puntos':   puntos,
            'riesgo_actual': riesgo_actual,
            'tendencia': tendencia,
            'banda':     banda,
            'estado_hoy': estado_hoy,
            'frase':     frase,
            'n_puntos':  len(puntos),
            'recomendar_reloj': recomendar_reloj,
        }))
    except Exception as e:
        conn.close()
        import traceback
        return error(str(e) + '\n' + traceback.format_exc()[-300:])


@app.route('/api/atletas/<int:atleta_id>/hanna_life', methods=['GET'])
@requiere_login
def get_hanna_life(atleta_id):
    """Historial de HANNA LIFE + riesgo viral para el gráfico."""
    conn = get_conn()
    try:
        import json
        dias = int(request.args.get('dias', 60))
        fecha_limite = str(date.today() - timedelta(days=dias))
        rows = conn.execute('''
            SELECT fecha, hanna_life, hanna_nivel, hanna_scores,
                   riesgo_viral, riesgo_viral_nivel, riesgo_viral_alertas,
                   hrv_rmssd, hrv_estimado_valor, body_battery,
                   stress_avg, sleep_h, hr_reposo,
                   estado_autonomico, modificador_carga,
                   centinela_nivel, centinela_msg, fc_reposo_delta, hrv_cv,
                   impacto_carga, carga_estado, hanna_veredicto,
                   riesgo_enf_pct, riesgo_enf_nivel, riesgo_enf_fuente, bb_alerta_msg,
                   deep_h, rem_h, light_h, awake_h
            FROM sleep_hrv
            WHERE atleta_id=%s AND fecha >= %s
            ORDER BY fecha ASC
        ''', (atleta_id, fecha_limite)).fetchall()

        puntos = []
        for r in rows:
            try:
                alertas = json.loads(r[6]) if r[6] else []
                scores  = json.loads(r[3]) if r[3] else {}
            except Exception:
                alertas, scores = [], {}
            puntos.append({
                'fecha':        str(r[0])[:10],
                'hanna_life':   r[1],          # curva INTEGRADA (cuerpo × carga)
                'hanna_nivel':  r[2],
                'hanna_scores': scores,
                'riesgo_viral': r[4],
                'riesgo_nivel': r[5],
                'alertas':      alertas,
                'hrv':          r[7] or r[8],
                'bb':           r[9],
                'stress':       r[10],
                'sleep':        r[11],
                'hr_reposo':    r[12],
                'cuerpo':       r[13],         # curva CUERPO (estado autonómico, solo biomarcadores)
                'mod_carga':    r[14],         # efecto de la carga (A = cuerpo × mod_carga)
                'centinela_nivel': r[15],      # aviso temprano: ok / leve / alerta / alto
                'centinela_msg':   r[16],
                'fc_reposo_delta': r[17],      # FC reposo reciente vs base personal (lpm)
                'hrv_cv':          r[18],      # variabilidad de HRV (coef. variación %)
                'impacto_carga':   r[19],      # HANNA - cuerpo (área: - pesa / + fresco)
                'carga_estado':    r[20],      # sobrecarga / desentrenamiento / carga / fresco
                'veredicto':       r[21],      # cargar / reducir / revisar
                'riesgo_enf':      r[22],      # riesgo enfermedad unificado (%)
                'riesgo_enf_nivel':r[23],
                'riesgo_enf_fuente':r[24],     # medido / estimado / no_evaluable
                'bb_alerta':       r[25],      # aviso de divergencia body battery (texto)
                'deep_h':          r[26],      # sueño profundo (h)
                'rem_h':           r[27],      # sueño REM (h)
                'light_h':         r[28],      # sueño liviano (h)
                'awake_h':         r[29],      # tiempo despierto (h)
            })

        # Hanna hoy — tomar el último punto calculado
        try:
            from noah_hanna_life import get_hanna_hoy
            hanna_hoy = get_hanna_hoy(conn, atleta_id)
            # Si no hay dato de hoy, tomar el último disponible
            if not hanna_hoy and puntos:
                hanna_hoy = puntos[-1]
        except Exception:
            hanna_hoy = puntos[-1] if puntos else {}

        # Completar con el ÚLTIMO valor disponible por métrica. Hoy casi siempre
        # viene incompleto (Garmin procesa sueño/HRV al día siguiente), así que
        # para cada biomarcador tomamos el último día con dato y guardamos de qué
        # fecha es (campo + '_fecha'), para no mostrar vacío ni un dato stale sin
        # avisar.
        if puntos:
            if not isinstance(hanna_hoy, dict):
                hanna_hoy = {}
            for campo in ('hanna_life', 'cuerpo', 'riesgo_viral', 'hrv', 'bb', 'stress', 'sleep', 'hr_reposo',
                          'centinela_nivel', 'centinela_msg', 'fc_reposo_delta', 'hrv_cv',
                          'impacto_carga', 'carga_estado', 'veredicto'):
                if hanna_hoy.get(campo) is None:
                    for p in reversed(puntos):
                        if p.get(campo) is not None:
                            hanna_hoy[campo] = p[campo]
                            hanna_hoy[campo + '_fecha'] = p['fecha']
                            break

        conn.close()
        return ok(_limpiar_nan({
            'puntos':    puntos,
            'hanna_hoy': hanna_hoy,
        }))
    except Exception as e:
        conn.close()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/recalcular_hanna', methods=['POST'])
@requiere_login
def recalcular_hanna(atleta_id):
    """Recalcula HANNA LIFE sobre TODO el historial con la lógica vigente.
    Permite ver el efecto de cambios de cálculo sin esperar la próxima sync."""
    conn = get_conn()
    try:
        from noah_hanna_life import calcular_y_guardar_hanna_life
        # Por defecto, últimos 30 días (rápido, no corta por timeout en Vercel).
        # ?dias=0 -> todo el historial.
        try: dias = int(request.args.get('dias', 30))
        except Exception: dias = 30
        n = calcular_y_guardar_hanna_life(
            conn, atleta_id, recalcular_todo=True, dias_limite=(dias or None))
        conn.close()
        return ok({'recalculados': n})
    except Exception as e:
        try: conn.close()
        except Exception: pass
        import traceback
        return error(str(e) + '\n' + traceback.format_exc()[-300:])


@app.route('/api/recalcular_hanna_todos', methods=['POST'])
@requiere_login
def recalcular_hanna_todos():
    """Recalcula HANNA LIFE para TODOS los atletas activos (una sola acción).
    Para backfillear el historial de todos tras un cambio de lógica."""
    conn = get_conn()
    try:
        from noah_hanna_life import calcular_y_guardar_hanna_life
        # Varios atletas en un solo request: acotamos a los últimos días para no
        # cortar por timeout en Vercel. ?dias=0 -> todo el historial.
        try: dias = int(request.args.get('dias', 21))
        except Exception: dias = 21
        ids = [r[0] for r in conn.execute("SELECT id FROM atletas WHERE activo=1").fetchall()]
        total, detalle = 0, {}
        for aid in ids:
            try:
                n = calcular_y_guardar_hanna_life(
                    conn, aid, recalcular_todo=True, dias_limite=(dias or None))
                detalle[aid] = n; total += n
            except Exception as ex:
                detalle[aid] = f'error: {ex}'
        conn.close()
        return ok({'atletas': len(ids), 'recalculados': total, 'detalle': detalle})
    except Exception as e:
        try: conn.close()
        except Exception: pass
        import traceback
        return error(str(e) + '\n' + traceback.format_exc()[-300:])


@app.route('/api/atletas/<int:atleta_id>/alertas', methods=['GET'])
@requiere_login
def get_alertas_atleta(atleta_id):
    """Alertas de carga / intensidad / zonas (ver noah_alertas.py)."""
    from noah_alertas import calcular_alertas
    conn = get_conn()
    try:
        dias = int(request.args.get('dias', 7))
        res = calcular_alertas(conn, atleta_id, dias=dias)
        conn.close()
        return ok(res)
    except Exception as e:
        try:
            conn.close()
        except Exception:
            pass
        return error(str(e))


import time as _noah_time
_NOAH_BOOT_VERSION = os.environ.get('VERCEL_GIT_COMMIT_SHA') or ('local-' + str(int(_noah_time.time())))

@app.route('/api/version', methods=['GET'])
def noah_get_version():
    """Version del deploy actual — el frontend la usa para auto-actualizarse."""
    return ok({'version': _NOAH_BOOT_VERSION})


@app.route('/api/atletas/<int:atleta_id>/riesgo_lesion', methods=['GET'])
@requiere_login
def get_riesgo_lesion(atleta_id):
    """
    Riesgo de lesión musculoesquelética — ACWR (Gabbett 2016) y
    Monotonía/Strain (Foster 1998), indicadores INDEPENDIENTES de HANNA
    LIFE (que mide vitalidad autonómica). No se fusionan en un único
    score — ver noah_riesgo_lesion.py para la justificación metodológica.

    Devuelve:
      - 'acwr' / 'monotonia_strain': valor de HOY (vía noah_riesgo_lesion.py,
        sin duplicar esa lógica — es la fuente de verdad para el día actual).
      - 'historico': serie día por día de ACWR para los últimos `dias` días,
        para graficar la tendencia junto a HANNA LIFE. Se calcula con la
        MISMA fórmula que noah_riesgo_lesion.calcular_acwr (promedio diario
        7d / promedio diario 28d), pero de forma vectorizada: una sola
        consulta SQL trae todo el rango necesario y el resto se calcula en
        memoria — evita re-conectar y re-consultar la DB una vez por día,
        que sería costoso corriendo todos los días con datos reales.
    """
    conn = get_conn()
    try:
        from noah_riesgo_lesion import resumen_riesgo_lesion
        fecha_param = request.args.get('fecha')  # None → hoy, manejado dentro del módulo
        dias = int(request.args.get('dias', 90))

        resultado = resumen_riesgo_lesion(conn, atleta_id, fecha_param)

        # ── Histórico de ACWR — mismo cálculo, vectorizado ──────────────────
        fecha_ref = date.fromisoformat(fecha_param) if fecha_param else date.today()
        # Rango total a traer: período pedido + 28 días previos de contexto
        # crónico, necesarios para poder calcular ACWR del primer día del período.
        fecha_inicio_query = str(fecha_ref - timedelta(days=dias + 28))
        fecha_fin_query = str(fecha_ref)

        rows = conn.execute("""
            SELECT fecha, SUM(tss_total) as tss_dia
            FROM sesiones
            WHERE atleta_id=%s AND fecha > %s AND fecha <= %s
            GROUP BY fecha
        """, (atleta_id, fecha_inicio_query, fecha_fin_query)).fetchall()
        def _to_d(f):
            return f if isinstance(f, date) else date.fromisoformat(str(f)[:10])
        tss_por_fecha = {_to_d(r[0]): (r[1] or 0) for r in rows}

        historico = []
        for offset in range(dias, -1, -1):
            d = fecha_ref - timedelta(days=offset)
            d_str = str(d)
            fecha_7d_inicio  = d - timedelta(days=7)
            fecha_28d_inicio = d - timedelta(days=28)

            suma_aguda  = sum(v for f, v in tss_por_fecha.items()
                               if fecha_7d_inicio < f <= d)
            suma_cronica = sum(v for f, v in tss_por_fecha.items()
                                if fecha_28d_inicio < f <= d)
            dias_con_datos = sum(1 for f in tss_por_fecha
                                  if fecha_28d_inicio < f <= d)

            carga_aguda_diaria  = suma_aguda / 7
            carga_cronica_diaria = suma_cronica / 28

            if dias_con_datos < 7 or carga_cronica_diaria == 0:
                historico.append({'fecha': d_str, 'acwr': None, 'disponible': False})
                continue

            acwr_dia = round(carga_aguda_diaria / carga_cronica_diaria, 2)
            historico.append({'fecha': d_str, 'acwr': acwr_dia, 'disponible': True})

        resultado['historico_acwr'] = historico

        conn.close()
        return ok(_limpiar_nan(resultado))
    except Exception as e:
        conn.close()
        import traceback
        return error(str(e) + ' | ' + traceback.format_exc()[-300:])


@app.route('/api/atletas/<int:atleta_id>/evaluar_carga', methods=['POST'])
@requiere_login
def evaluar_carga(atleta_id):
    """
    Evalúa si una carga planificada es adecuada para el atleta ahora.
    Body: { tss: float, intensa: bool, sport: str }
    Retorna: clasificacion, prob_absorcion, prob_riesgo, factores
    """
    conn = get_conn()
    try:
        from noah_ml import NOAHMind
        from noa_db import NOADatabase

        body    = request.get_json() or {}
        tss     = float(body.get('tss', 50))
        intensa = bool(body.get('intensa', False))

        db     = NOADatabase()
        estado = db.get_estado_actual(atleta_id)

        mind = _get_mind(conn, atleta_id)
        if mind is None or not mind.modelo_impacto.entrenado:
            conn.close()
            return ok({'evaluado': False,
                       'msg': 'Modelo no entrenado — ir a NOAH Intel → Reentrenar'})

        result = mind.modelo_impacto.evaluar_sesion(estado, tss, sesion_intensa=intensa)
        conn.close()
        return ok(_limpiar_nan(result))

    except Exception as e:
        conn.close()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/actividades_dia', methods=['GET'])
@requiere_login
def get_actividades_dia(atleta_id):
    """
    Actividades de un día. Si la fecha pedida no tiene datos,
    busca automáticamente hasta 2 días atrás (retrospectivo).
    """
    fecha_pedida = request.args.get('fecha', str(date.today()))
    conn  = get_conn()

    # Verificar si garmin_activity_id existe en la tabla
    from db_compat import columnas_de_tabla
    _cols_ses = set(columnas_de_tabla(conn, 'sesiones'))
    _gid_col  = "COALESCE(garmin_activity_id,'') as garmin_activity_id" if 'garmin_activity_id' in _cols_ses else "'' as garmin_activity_id"

    def _query_fecha(f):
        return conn.execute(
            "SELECT id, fecha, sport, distance_km, duration_min, hr_avg, hr_max, "
            "pace, tss_total, np_watts, potencia_media, potencia_max, wkg, "
            "tss_z12, tss_z34, tss_z56, calorias, te_aerobico, tipo_sesion, "
            f"id as sesion_id, {_gid_col} "
            "FROM sesiones WHERE atleta_id=%s AND fecha=%s "
            "AND tss_total > 0 "
            "AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada')) "
            "ORDER BY id",
            (atleta_id, f)
        ).fetchall()

    # exacto=true: solo esa fecha (para el calendario)
    # exacto=false (default): busca hasta 7 días atrás (para vista principal)
    exacto = request.args.get('exacto', 'false').lower() == 'true'

    rows  = []
    fecha = fecha_pedida
    from datetime import datetime, timedelta

    if exacto:
        # Solo la fecha exacta pedida — no buscar atrás
        rows = _query_fecha(fecha_pedida)
    else:
        # Buscar hacia atrás hasta encontrar actividad (máx 7 días)
        for dias_atras in range(8):
            f = str((datetime.strptime(fecha_pedida, '%Y-%m-%d') - timedelta(days=dias_atras)).date())
            rows = _query_fecha(f)
            if rows:
                fecha = f
                break
    cols = ['id','fecha','sport','distance_km','duration_min','hr_avg','hr_max',
            'pace','tss_total','np_watts','potencia_media','potencia_max','wkg',
            'tss_z12','tss_z34','tss_z56','calorias','te_aerobico','session_type',
            'sesion_id','garmin_activity_id']
    actividades = []
    for row in rows:
        ses_id = row[0]
        act = dict(zip(cols, row))
        # Laps de cada actividad
        # Ver qué columnas tiene laps
        lap_cols = set(columnas_de_tabla(conn, 'laps'))
        _all_lap_cols = [
            'avg_power', 'cadence', 'ascent_m', 'norm_power', 'max_power',
            'avg_speed', 'max_speed', 'lap_if', 'work_kj', 'temperature',
            'lap_tss', 'gct_ms', 'vert_osc_mm', 'stride_m',
        ]
        lap_extra = [c if c in lap_cols else 'NULL as '+c for c in _all_lap_cols]

        laps_rows = conn.execute(
            f"SELECT lap_num, distance_km, duration_min, hr_avg, hr_max, pace, "
            f"{','.join(lap_extra)} FROM laps "
            "WHERE atleta_id=%s AND sesion_id=%s AND (es_largo IS NULL OR es_largo=0) "
            "ORDER BY lap_num",
            (atleta_id, ses_id)
        ).fetchall()
        laps = []
        for l in laps_rows:
            laps.append({
                'lap_num':l[0], 'lap':l[0], 'distance_km':l[1], 'duration_min':l[2],
                'hr_avg':l[3], 'hr_max':l[4], 'pace':l[5],
                'avg_power':l[6], 'watts':l[6], 'cadence':l[7], 'cadencia':l[7],
                'ascenso_m':l[8], 'norm_power':l[9], 'max_power':l[10],
                'avg_speed':l[11], 'max_speed':l[12], 'lap_if':l[13],
                'work_kj':l[14], 'temperature':l[15], 'lap_tss':l[16],
                'gct_ms':l[17], 'vert_osc_mm':l[18], 'stride_m':l[19],
            })

        # ── Completar laps de bike/run con NP/IF/VEL desde activity_samples ──
        if laps and act.get('sport') in ('cycling','running'):
            hay_sin = any(l.get('avg_power') is None or l.get('cadence') is None for l in laps)
            if hay_sin:
                try:
                    samp = conn.execute(
                        'SELECT ts_s, power_w, cadence, speed_ms FROM activity_samples '
                        'WHERE sesion_id=%s AND atleta_id=%s ORDER BY ts_s',
                        (ses_id, atleta_id)
                    ).fetchall()
                    if samp:
                        ftp_r = conn.execute('SELECT ftp_watts FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
                        ftp_v = float(ftp_r[0]) if ftp_r and ftp_r[0] else None
                        ts_off = 0.0
                        for lap in laps:
                            dur_s = (lap.get('duration_min') or 0) * 60
                            ts_end = ts_off + dur_s
                            ls = [s for s in samp if ts_off <= float(s[0]) < ts_end]
                            if ls:
                                pws = [float(s[1]) for s in ls if s[1] and float(s[1]) > 0]
                                cds = [float(s[2]) for s in ls if s[2] and float(s[2]) > 0]
                                sps = [float(s[3]) for s in ls if s[3] and float(s[3]) > 0]
                                if pws and lap.get('avg_power') is None:
                                    lap['avg_power'] = round(sum(pws)/len(pws), 1)
                                    lap['watts'] = lap['avg_power']
                                if pws:
                                    lap['max_power'] = round(max(pws), 1)
                                    if len(pws) >= 30:
                                        import numpy as _np
                                        p_arr = _np.array(pws)
                                        rolling = _np.convolve(p_arr, _np.ones(30)/30, mode='valid')
                                        np_val = round(float((rolling**4).mean()**0.25), 1)
                                        lap['norm_power'] = np_val
                                        if ftp_v and ftp_v > 0:
                                            lap['lap_if'] = round(np_val / ftp_v, 2)
                                if cds and lap.get('cadence') is None:
                                    lap['cadence'] = round(sum(cds)/len(cds), 1)
                                    lap['cadencia'] = lap['cadence']
                                if sps:
                                    avg_spd = sum(sps)/len(sps)
                                    if avg_spd < 0.5:
                                        avg_spd *= 10
                                    lap['avg_speed'] = round(avg_spd * 3.6, 1)
                            ts_off = ts_end
                except Exception as _e:
                    pass

        # Distribución de zonas — por UMBRAL (pace/potencia/CSS); FC solo fallback
        zonas_dist = None
        thr_row = conn.execute(
            'SELECT lthr_run, lthr_bike, pace_umbral_run, css_100m, ftp_watts, '
            'hr_max, lthr_swim FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
        if thr_row and laps:
            _spz = act.get('sport')
            def _zf(v):
                try: return float(v)
                except Exception: return None
            lr, lb, pur, cssv, ftpv, hrmx, lsw = (_zf(thr_row[0]), _zf(thr_row[1]),
                _zf(thr_row[2]), _zf(thr_row[3]), _zf(thr_row[4]), _zf(thr_row[5]), _zf(thr_row[6]))
            BS=[(0.84,'Z1'),(0.92,'Z2'),(0.98,'Z3'),(1.02,'Z4'),(1.07,'Z5')]
            BP=[(0.55,'Z1'),(0.75,'Z2'),(0.90,'Z3'),(1.05,'Z4'),(1.20,'Z5')]
            BH=[(0.82,'Z1'),(0.88,'Z2'),(0.94,'Z3'),(1.00,'Z4'),(1.06,'Z5')]
            def _zb(x,b):
                for lim,z in b:
                    if x<lim: return z
                return 'Z6'
            lthr_hr = lb if _spz=='cycling' else ((lsw or (lr*0.92 if lr else None)) if _spz=='swimming' else lr)
            if lthr_hr and hrmx and lthr_hr < 0.80*hrmx: lthr_hr = round(0.88*hrmx)
            zonas = {'Z1':0.0,'Z2':0.0,'Z3':0.0,'Z4':0.0,'Z5':0.0,'Z6':0.0}
            total_min = 0.0
            for lap in laps:
                dur = _zf(lap.get('duration_min')) or 0.0
                if dur<=0: continue
                z=None
                if _spz=='cycling':
                    pw=_zf(lap.get('np')) or _zf(lap.get('norm_power')) or _zf(lap.get('watts')) or _zf(lap.get('avg_power'))
                    if pw and ftpv and ftpv>0: z=_zb(pw/ftpv,BP)
                elif _spz=='swimming':
                    pc=_zf(lap.get('pace'))
                    if pc and pc>0 and cssv and cssv>0: z=_zb(cssv/pc,BS)
                else:
                    pc=_zf(lap.get('pace'))
                    if not pc or pc<=0:
                        vk=_zf(lap.get('vel_kmh')) or _zf(lap.get('avg_speed'))
                        pc=(60.0/vk) if vk and vk>0 else None
                    if pc and pc>0 and pur and pur>0: z=_zb(pur/pc,BS)
                if z is None:
                    hr=_zf(lap.get('hr_avg'))
                    if hr and lthr_hr and lthr_hr>0: z=_zb(hr/lthr_hr,BH)
                if z is None: continue
                zonas[z]+=dur; total_min+=dur
            if total_min>0:
                zonas_dist = {z:{'min':round(t,1),'pct':round(t/total_min*100,1)} for z,t in zonas.items()}
        act['laps']  = laps
        act['zonas'] = zonas_dist
        actividades.append(act)
    conn.close()
    return ok(_limpiar_nan({'actividades': actividades, 'fecha': fecha, 'n': len(actividades)}))


@app.route('/api/atletas/<int:atleta_id>/auto_sync', methods=['POST'])
@requiere_login
def auto_sync(atleta_id):
    import subprocess, sys
    from datetime import date, timedelta
    conn = get_conn()
    try:
        hoy = date.today()
        fechas_sin_datos = []
        for i in range(7, 0, -1):
            f = str(hoy - timedelta(days=i))
            tiene_act = conn.execute(
                "SELECT id FROM sesiones WHERE atleta_id=%s AND fecha=%s AND tss_total>0 AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada'))",
                (atleta_id, f)).fetchone()
            tiene_bio = conn.execute(
                "SELECT id FROM sleep_hrv WHERE atleta_id=%s AND fecha=%s AND (sleep_h IS NOT NULL OR body_battery IS NOT NULL)",
                (atleta_id, f)).fetchone()
            if not tiene_act or not tiene_bio:
                fechas_sin_datos.append(f)
        if not fechas_sin_datos:
            conn.close()
            return ok({'sincronizado': False, 'msg': 'Todo al dia', 'fechas': []})
        sincronizadas = []
        errores = []

        # FIX: elegir el script segun el proveedor real del atleta (Garmin o
        # Wahoo) -- antes se usaba Garmin siempre, sin importar el atleta,
        # lo que hacia fallar el sync para atletas que solo usan Wahoo.
        tiene_wahoo = conn.execute(
            "SELECT 1 FROM wahoo_tokens WHERE atleta_id=%s", (atleta_id,)
        ).fetchone()

        if tiene_wahoo:
            # sincronizar_wahoo.py usa --atleta_id (no --atleta) y no tiene
            # modo por fecha puntual -- se corre UNA sola vez (no por cada
            # fecha faltante, seria redundante llamarlo 3 veces igual).
            script = BASE_DIR / 'sincronizar_wahoo.py'
            try:
                result = subprocess.run(
                    [sys.executable, str(script), '--atleta_id', str(atleta_id)],
                    capture_output=True, text=True, timeout=60, env=_subprocess_env())
                if result.returncode == 0:
                    sincronizadas = fechas_sin_datos[:3]
                else:
                    errores = fechas_sin_datos[:3]
            except Exception as e:
                errores = [str(e)[:30]]
            conn.close()
            return ok(_limpiar_nan({'sincronizado': len(sincronizadas) > 0,
                       'fechas_sync': sincronizadas, 'fechas_error': errores,
                       'msg': f'Wahoo sync ejecutado ({len(sincronizadas)} dias cubiertos)'}))

        script = BASE_DIR / 'sincronizar_garmin.py'
        for fecha in fechas_sin_datos[:3]:
            try:
                result = subprocess.run(
                    [sys.executable, str(script), '--atleta', str(atleta_id), '--modo', 'todo', '--fecha', fecha],
                    capture_output=True, text=True, timeout=60, env=_subprocess_env())
                if result.returncode == 0:
                    sincronizadas.append(fecha)
                else:
                    errores.append(fecha)
            except Exception as e:
                errores.append(str(e)[:30])
        conn.close()
        return ok(_limpiar_nan({'sincronizado': len(sincronizadas) > 0, 'fechas_sync': sincronizadas, 'fechas_error': errores, 'msg': f'{len(sincronizadas)} dias sincronizados'}))
    except Exception as e:
        conn.close()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/actividades_rango', methods=['GET'])
@requiere_login
def get_actividades_rango(atleta_id):
    desde = request.args.get('desde', str(date.today().replace(day=1)))
    hasta = request.args.get('hasta', str(date.today()))
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT id, fecha, sport, distance_km, duration_min, hr_avg, tss_total, tipo_sesion FROM sesiones WHERE atleta_id=%s AND fecha BETWEEN %s AND %s AND tss_total>0 AND (fuente IS NULL OR fuente NOT IN ('prescripcion','simulacion','generada')) ORDER BY fecha, sport",
            (atleta_id, desde, hasta)).fetchall()

        # Laps de cada actividad -- mismo patron que ya usa /actividades_dia
        # (columnas_de_tabla detecta que columnas extra existen en `laps`,
        # por si el esquema varia entre entornos).
        from db_compat import columnas_de_tabla
        lap_cols = set(columnas_de_tabla(conn, 'laps'))
        _all_lap_cols_r = [
            'avg_power', 'cadence', 'ascent_m', 'norm_power', 'max_power',
            'avg_speed', 'max_speed', 'lap_if', 'work_kj', 'temperature',
            'lap_tss', 'gct_ms', 'vert_osc_mm', 'stride_m',
        ]
        lap_extra = [c if c in lap_cols else 'NULL as '+c for c in _all_lap_cols_r]

        actividades = {}
        for r in rows:
            f = str(r[1])[:10]
            ses_id = r[0]
            laps_rows = conn.execute(
                f"SELECT lap_num, distance_km, duration_min, hr_avg, hr_max, pace, "
                f"{','.join(lap_extra)} FROM laps "
                "WHERE atleta_id=%s AND sesion_id=%s AND (es_largo IS NULL OR es_largo=0) "
                "ORDER BY lap_num",
                (atleta_id, ses_id)
            ).fetchall()
            laps = []
            for l in laps_rows:
                laps.append({
                    'lap_num':l[0], 'lap':l[0], 'distance_km':l[1], 'duration_min':l[2],
                    'hr_avg':l[3], 'hr_max':l[4], 'pace':l[5],
                    'avg_power':l[6], 'watts':l[6], 'cadence':l[7], 'cadencia':l[7],
                    'ascenso_m':l[8], 'norm_power':l[9], 'max_power':l[10],
                    'avg_speed':l[11], 'max_speed':l[12], 'lap_if':l[13],
                    'work_kj':l[14], 'temperature':l[15], 'lap_tss':l[16],
                    'gct_ms':l[17], 'vert_osc_mm':l[18], 'stride_m':l[19],
                })
            if f not in actividades: actividades[f] = []
            actividades[f].append({'sesion_id':ses_id,'fecha':f,'sport':r[2],'distance_km':r[3],'duration_min':r[4],'hr_avg':r[5],'tss':r[6],'tipo':r[7],'laps':laps})
        presc_rows = conn.execute(
            "SELECT pb.sesion_fecha, pb.sesion_sport, pb.sesion_tss, pb.sesion_nombre, pb.sesion_duracion, NULL as completada FROM prescripcion_bloques pb JOIN prescripciones p ON p.id=pb.prescripcion_id WHERE p.atleta_id=%s AND p.estado IN ('pendiente','aprobada') AND pb.sesion_fecha BETWEEN %s AND %s AND pb.bloque_num=1 ORDER BY pb.sesion_fecha",
            (atleta_id, desde, hasta)).fetchall()
        prescripciones = {}
        for r in presc_rows:
            f = str(r[0])[:10] if r[0] else None
            if not f: continue
            if f not in prescripciones: prescripciones[f] = []
            prescripciones[f].append({'fecha':f,'sport':r[1],'tss':r[2],'nombre':r[3],'duracion':r[4],'estado':r[5] or 'planificada'})
        conn.close()
        return ok(_limpiar_nan({'actividades':actividades,'prescripciones':prescripciones,'desde':desde,'hasta':hasta}))
    except Exception as e:
        conn.close()
        return error(str(e))


@app.route('/api/atletas/<int:atleta_id>/activity_streams', methods=['GET'])
@requiere_login
def get_activity_streams(atleta_id):
    """
    Streams punto a punto de una actividad.
    Cache-first: si ya están en DB los sirve rápido.
    Si no, los baja de Garmin API (una sola vez, luego queda en cache).
    Params: sesion_id (int, requerido), force (bool)
    """
    sesion_id = request.args.get('sesion_id', type=int)
    force     = request.args.get('force', 'false').lower() == 'true'
    if not sesion_id:
        return error('sesion_id requerido')
    conn = get_conn()

    if not force:
        try:
            fila_sesion = conn.execute(
                "SELECT sport FROM sesiones WHERE id=%s AND atleta_id=%s",
                (sesion_id, atleta_id)
            ).fetchone()
            if fila_sesion:
                muestras_todas = conn.execute("""
                    SELECT ts_s, hr, speed_ms, cadence, power_w, altitude_m,
                           distance_m, temperature, left_right_pct, lat, lon
                    FROM activity_samples WHERE sesion_id=%s ORDER BY ts_s
                """, (sesion_id,)).fetchall()

                MAX_PUNTOS = 1500
                if muestras_todas and len(muestras_todas) > MAX_PUNTOS:
                    paso = max(1, len(muestras_todas) // MAX_PUNTOS)
                    muestras = muestras_todas[::paso]
                else:
                    muestras = muestras_todas

                if muestras and len(muestras) > 5:
                    sport_local = fila_sesion[0]
                    lthr_row = conn.execute(
                        "SELECT lthr_run, lthr_bike FROM atletas WHERE id=%s", (atleta_id,)
                    ).fetchone()
                    lthr_local = 162
                    if lthr_row:
                        lthr_local = (lthr_row[1] if sport_local == 'cycling' else lthr_row[0]) or 162

                    is_swim = sport_local == 'swimming'
                    def _calc_pace(spd):
                        if spd and spd > 0.3:
                            return round(100/(spd*60) if is_swim else 1000/(spd*60), 3)
                        return None

                    series_raw = [{
                        't': m[0], 'ts_s': m[0], 'hr': m[1],
                        'pace': _calc_pace(m[2]),
                        'power': m[4], 'power_w': m[4], 'cadence': m[3],
                        'speed_ms': m[2], 'altitude_m': m[5], 'distance_m': m[6],
                        'temperature': m[7], 'left_right_pct': m[8],
                        'lat': m[9], 'lon': m[10],
                    } for m in muestras]

                    # Fallback: calcular pace desde distancia si speed_ms es null
                    for i in range(1, len(series_raw)):
                        if series_raw[i]['pace'] is None:
                            d0 = series_raw[i-1].get('distance_m')
                            d1 = series_raw[i].get('distance_m')
                            t0 = series_raw[i-1].get('t')
                            t1 = series_raw[i].get('t')
                            if d0 is not None and d1 is not None and t0 is not None and t1 is not None:
                                dd = d1 - d0
                                dt = (t1 - t0) or 1
                                if dd > 0.1:
                                    spd = dd / dt
                                    if spd > 0.3:
                                        series_raw[i]['pace'] = round(100/(spd*60) if is_swim else 1000/(spd*60), 3)
                    series = series_raw

                    hrs   = [m[1] for m in muestras if m[1]]
                    pows  = [m[4] for m in muestras if m[4]]
                    stats = {
                        'hr_avg': round(sum(hrs)/len(hrs), 1) if hrs else None,
                        'hr_max': max(hrs) if hrs else None,
                        'power_avg': round(sum(pows)/len(pows), 1) if pows else None,
                        'power_np': None,
                    }

                    # Zonas por UMBRAL (pace/potencia/CSS); FC solo fallback
                    zonas = {}
                    _thr = conn.execute('SELECT pace_umbral_run, css_100m, ftp_watts, hr_max FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
                    def _zf2(v):
                        try: return float(v)
                        except Exception: return None
                    _pur=_zf2(_thr[0]) if _thr else None; _css=_zf2(_thr[1]) if _thr else None
                    _ftp=_zf2(_thr[2]) if _thr else None; _hrmx=_zf2(_thr[3]) if _thr else None
                    _lthr_eff=_zf2(lthr_local)
                    if _lthr_eff and _hrmx and _lthr_eff < 0.80*_hrmx: _lthr_eff=round(0.88*_hrmx)
                    _usp_run=(1000.0/(_pur*60)) if _pur and _pur>0 else None
                    _usp_swim=(100.0/(_css*60)) if _css and _css>0 else None
                    BS=[(0.84,'Z1'),(0.92,'Z2'),(0.98,'Z3'),(1.02,'Z4'),(1.07,'Z5')]
                    BP=[(0.55,'Z1'),(0.75,'Z2'),(0.90,'Z3'),(1.05,'Z4'),(1.20,'Z5')]
                    BH=[(0.82,'Z1'),(0.88,'Z2'),(0.94,'Z3'),(1.00,'Z4'),(1.06,'Z5')]
                    def _zb2(x,bb):
                        for lim,z in bb:
                            if x<lim: return z
                        return 'Z6'
                    cuentas={n:0 for n in ['Z1','Z2','Z3','Z4','Z5','Z6']}; _tot=0
                    for _m in muestras:
                        _hr=_m[1]; _spd=_zf2(_m[2]); _pw=_zf2(_m[4]); _z=None
                        if sport_local=='cycling':
                            if _pw and _ftp and _ftp>0: _z=_zb2(_pw/_ftp,BP)
                        elif is_swim:
                            if _spd and _spd>0.3 and _usp_swim: _z=_zb2(_spd/_usp_swim,BS)
                        else:
                            if _spd and _spd>0.3 and _usp_run: _z=_zb2(_spd/_usp_run,BS)
                        if _z is None and _hr and _lthr_eff and _lthr_eff>0: _z=_zb2(float(_hr)/_lthr_eff,BH)
                        if _z is None: continue
                        cuentas[_z]+=1; _tot+=1
                    if _tot>0:
                        zonas = {n:{'pct':round(c/_tot*100,1)} for n,c in cuentas.items()}

                    conn.close()
                    return ok(_limpiar_nan({
                        'disponible': True, 'sport': sport_local, 'lthr': lthr_local,
                        'fuente': 'activity_samples', 'series': series,
                        'stats': stats, 'zonas': zonas,
                    }))
        except Exception as e_directo:
            print(f'[activity_streams] fallback a Garmin, error leyendo activity_samples: {e_directo}')

    try:
        from noah_streams import obtener_streams, migrate_db
        migrate_db(conn)
        # pragma_table_info() (SQLite) no existe en Postgres — el equivalente
        # es una subconsulta a information_schema.columns. Mismo resultado:
        # devuelve garmin_activity_id si la columna existe en la tabla, o
        # NULL si la tabla todavía no la tiene (esquemas viejos sin migrar).
        row = conn.execute(
            "SELECT sport, duration_min, "
            "CASE WHEN EXISTS(SELECT 1 FROM information_schema.columns "
            "WHERE table_schema='public' AND table_name='sesiones' AND column_name='garmin_activity_id') "
            "THEN garmin_activity_id ELSE NULL END "
            "FROM sesiones WHERE id=%s AND atleta_id=%s",
            (sesion_id, atleta_id)
        ).fetchone()
        if not row:
            conn.close()
            return ok({'disponible': False, 'n': 0, 'msg': 'Sesión no encontrada'})
        sport, dur_min, garmin_id = row[0], row[1], row[2]
        lthr_row = conn.execute(
            "SELECT lthr_run, lthr_bike FROM atletas WHERE id=%s", (atleta_id,)
        ).fetchone()
        lthr = 162
        if lthr_row:
            lthr = lthr_row[1] if sport == 'cycling' else lthr_row[0] or 162
        resultado = obtener_streams(conn, atleta_id, sesion_id, garmin_id,
                                    sport, dur_min, lthr, force)
        conn.close()
        if not resultado:
            return ok({'disponible': False, 'n': 0,
                       'msg': 'Sin streams — sincronizá primero o verificá garmin_activity_id'})
        return ok(_limpiar_nan({'disponible': True, 'sport': sport,
                                'lthr': lthr, **resultado}))
    except ImportError:
        conn.close()
        return ok({'disponible': False, 'n': 0,
                   'msg': 'noah_streams.py no encontrado en el pipeline'})
    except Exception as e:
        conn.close()
        return error(str(e))



# ─── CARRERAS ─────────────────────────────────────────────────────────────────

def _init_carreras_table(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS carreras (
            id                  SERIAL PRIMARY KEY,
            atleta_id           INTEGER NOT NULL,
            nombre              TEXT NOT NULL,
            fecha               TEXT NOT NULL,
            deporte             TEXT DEFAULT 'running',
            distancia           TEXT,
            modalidad           TEXT,
            ciudad              TEXT,
            prioridad           TEXT DEFAULT 'B',
            ctl_objetivo        REAL,
            resultado_tiempo    TEXT,
            resultado_posicion  INTEGER,
            resultado_categoria TEXT,
            notas_coach         TEXT,
            estado              TEXT DEFAULT 'pendiente',
            created_at          TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (atleta_id) REFERENCES atletas(id)
        )
    """)
    # Migración: agregar columnas faltantes
    from db_compat import asegurar_columnas
    asegurar_columnas(conn, 'carreras', [
        ('deporte',             "TEXT DEFAULT 'running'"),
        ('distancia',           'TEXT'),
        ('modalidad',           'TEXT'),
        ('ciudad',              'TEXT'),
        ('ctl_objetivo',        'REAL'),
        ('resultado_tiempo',    'TEXT'),
        ('resultado_posicion',  'INTEGER'),
        ('resultado_categoria', 'TEXT'),
        ('notas_coach',         'TEXT'),
        ('estado',              "TEXT DEFAULT 'pendiente'"),
    ])
    conn.commit()


@app.route('/api/atletas/<int:atleta_id>/carreras', methods=['GET'])
@requiere_login
def get_carreras(atleta_id):
    conn = get_conn()
    try:
        _init_carreras_table(conn)
        rows = conn.execute("""
            SELECT id, atleta_id, nombre, fecha, deporte, distancia, modalidad,
                   ciudad, prioridad, ctl_objetivo, resultado_tiempo,
                   resultado_posicion, resultado_categoria, notas_coach, estado
            FROM carreras
            WHERE atleta_id = %s
            ORDER BY fecha ASC
        """, (atleta_id,)).fetchall()
        cols = ['id','atleta_id','nombre','fecha','deporte','distancia','modalidad',
                'ciudad','prioridad','ctl_objetivo','resultado_tiempo',
                'resultado_posicion','resultado_categoria','notas_coach','estado']
        carreras = [dict(zip(cols, r)) for r in rows]
        return ok({'carreras': carreras, 'n': len(carreras)})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/carreras', methods=['POST'])
@requiere_login
def crear_carrera(atleta_id):
    conn = get_conn()
    try:
        _init_carreras_table(conn)
        d = request.json or {}
        nombre   = d.get('nombre', '').strip()
        fecha    = d.get('fecha', '')
        if not nombre or not fecha:
            return error('nombre y fecha son requeridos')
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO carreras
                (atleta_id, nombre, fecha, deporte, distancia, modalidad,
                 ciudad, prioridad, ctl_objetivo, notas_coach, estado)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            RETURNING id
        """, (
            atleta_id, nombre, fecha,
            d.get('deporte', 'running'),
            d.get('distancia', ''),
            d.get('modalidad', ''),
            d.get('ciudad', ''),
            d.get('prioridad', 'B'),
            d.get('ctl_objetivo'),
            d.get('notas_coach', ''),
            d.get('estado', 'pendiente'),
        ))
        # last_insert_rowid() (SQLite) no existe en Postgres — RETURNING id
        # en el propio INSERT es el equivalente correcto y más directo.
        carrera_id = cur.fetchone()[0]
        conn.commit()
        return ok({'id': carrera_id, 'msg': 'Carrera creada'})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/carreras/<int:carrera_id>', methods=['PATCH'])
@requiere_login
def actualizar_carrera(atleta_id, carrera_id):
    conn = get_conn()
    try:
        _init_carreras_table(conn)
        d = request.json or {}
        campos = ['nombre','fecha','deporte','distancia','modalidad','ciudad',
                  'prioridad','ctl_objetivo','resultado_tiempo','resultado_posicion',
                  'resultado_categoria','notas_coach','estado']
        sets, vals = [], []
        for c in campos:
            if c in d:
                sets.append(f'{c}=%s')
                vals.append(d[c])
        if not sets:
            return error('Nada que actualizar')
        vals += [carrera_id, atleta_id]
        conn.execute(
            f"UPDATE carreras SET {', '.join(sets)} WHERE id=%s AND atleta_id=%s",
            vals
        )
        conn.commit()
        return ok({'msg': 'Carrera actualizada'})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/carreras/<int:carrera_id>', methods=['DELETE'])
@requiere_login
def borrar_carrera(atleta_id, carrera_id):
    conn = get_conn()
    try:
        conn.execute(
            'DELETE FROM carreras WHERE id=%s AND atleta_id=%s',
            (carrera_id, atleta_id)
        )
        conn.commit()
        return ok({'msg': 'Carrera eliminada'})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/carreras', methods=['GET'])
def get_todas_carreras():
    """Todas las carreras de todos los atletas — para vista global del coach"""
    conn = get_conn()
    try:
        _init_carreras_table(conn)
        rows = conn.execute("""
            SELECT c.id, c.atleta_id, a.nombre as atleta_nombre,
                   c.nombre, c.fecha, c.deporte, c.distancia, c.modalidad,
                   c.ciudad, c.prioridad, c.ctl_objetivo, c.resultado_tiempo,
                   c.resultado_posicion, c.resultado_categoria, c.notas_coach, c.estado
            FROM carreras c
            JOIN atletas a ON a.id = c.atleta_id
            ORDER BY c.fecha ASC
        """).fetchall()
        cols = ['id','atleta_id','atleta_nombre','nombre','fecha','deporte','distancia',
                'modalidad','ciudad','prioridad','ctl_objetivo','resultado_tiempo',
                'resultado_posicion','resultado_categoria','notas_coach','estado']
        carreras = [dict(zip(cols, r)) for r in rows]
        return ok({'carreras': carreras, 'n': len(carreras)})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


# ─── TESTS DE UMBRAL ──────────────────────────────────────────────────────────

def _init_tests_table(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS tests_umbral (
            id                SERIAL PRIMARY KEY,
            atleta_id         INTEGER NOT NULL,
            tipo              TEXT NOT NULL,
            fecha             TEXT NOT NULL,
            protocolo         TEXT,
            datos             TEXT DEFAULT '{}',
            actualizar_perfil INTEGER DEFAULT 1,
            created_at        TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (atleta_id) REFERENCES atletas(id)
        )
    """)
    conn.commit()


@app.route('/api/atletas/<int:atleta_id>/tests', methods=['GET'])
@requiere_login
def get_tests(atleta_id):
    import json
    conn = get_conn()
    try:
        _init_tests_table(conn)
        rows = conn.execute("""
            SELECT id, atleta_id, tipo, fecha, protocolo, datos, actualizar_perfil
            FROM tests_umbral WHERE atleta_id = %s ORDER BY fecha DESC
        """, (atleta_id,)).fetchall()
        cols = ['id','atleta_id','tipo','fecha','protocolo','datos','actualizar_perfil']
        tests = []
        for r in rows:
            t = dict(zip(cols, r))
            try: t['datos'] = json.loads(t['datos'] or '{}')
            except: t['datos'] = {}
            tests.append(t)
        return ok({'tests': tests, 'n': len(tests)})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/tests', methods=['POST'])
@requiere_login
def crear_test(atleta_id):
    import json
    conn = get_conn()
    try:
        _init_tests_table(conn)
        d = request.json or {}
        if not d.get('fecha') or not d.get('tipo'):
            return error('fecha y tipo son requeridos')
        datos = json.dumps(d.get('datos', {}))
        act = 1 if d.get('actualizar_perfil', True) else 0
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO tests_umbral (atleta_id, tipo, fecha, protocolo, datos, actualizar_perfil)
            VALUES (%s,%s,%s,%s,%s,%s)
            RETURNING id
        """, (atleta_id, d['tipo'], d['fecha'], d.get('protocolo',''), datos, act))
        test_id = cur.fetchone()[0]
        conn.commit()

        # Actualizar perfil del atleta si corresponde
        if act:
            datos_dict = d.get('datos', {})
            updates = {}
            if d['tipo'] == 'umbral_run':
                if datos_dict.get('hr_umbral'): updates['lthr_run'] = datos_dict['hr_umbral']
            elif d['tipo'] == 'umbral_bike':
                if datos_dict.get('hr_umbral'): updates['lthr_bike'] = datos_dict['hr_umbral']
                if datos_dict.get('potencia_ftp'): updates['ftp'] = datos_dict['potencia_ftp']
            elif d['tipo'] == 'umbral_swim':
                if datos_dict.get('css_calculado'): updates['css'] = datos_dict['css_calculado']
            if updates:
                sets = ', '.join([f'{k}=%s' for k in updates])
                vals = list(updates.values()) + [atleta_id]
                try:
                    conn.execute(f'UPDATE atletas SET {sets} WHERE id=%s', vals)
                    conn.commit()
                except Exception:
                    conn.rollback()  # defensivo — columna puede no existir todavía

        return ok({'id': test_id, 'msg': 'Test registrado'})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/tests/<int:test_id>', methods=['PATCH'])
@requiere_login
def actualizar_test(atleta_id, test_id):
    import json
    conn = get_conn()
    try:
        _init_tests_table(conn)
        d = request.json or {}
        sets, vals = [], []
        for c in ['tipo','fecha','protocolo','actualizar_perfil']:
            if c in d:
                sets.append(f'{c}=%s')
                vals.append(d[c])
        if 'datos' in d:
            sets.append('datos=%s')
            vals.append(json.dumps(d['datos']))
        if not sets:
            return error('Nada que actualizar')
        vals += [test_id, atleta_id]
        conn.execute(f"UPDATE tests_umbral SET {', '.join(sets)} WHERE id=%s AND atleta_id=%s", vals)
        conn.commit()
        return ok({'msg': 'Test actualizado'})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


@app.route('/api/atletas/<int:atleta_id>/tests/<int:test_id>', methods=['DELETE'])
@requiere_login
def borrar_test(atleta_id, test_id):
    conn = get_conn()
    try:
        conn.execute('DELETE FROM tests_umbral WHERE id=%s AND atleta_id=%s', (test_id, atleta_id))
        conn.commit()
        return ok({'msg': 'Test eliminado'})
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()


# ─── CLUSTERING ───────────────────────────────────────────────────────────────

@app.route('/api/atletas/<int:atleta_id>/clustering', methods=['GET'])
@requiere_login
def get_clustering(atleta_id):
    """Clustering de estados del atleta para el dashboard coach."""
    conn = get_conn()
    try:
        from noah_clustering import calcular_clustering, guardar_clustering
        dias      = int(request.args.get('dias', 180))
        clusters  = int(request.args.get('clusters', 5))
        resultado = calcular_clustering(conn, atleta_id, clusters, dias)
        if 'error' not in resultado:
            guardar_clustering(conn, atleta_id, resultado)
        return ok(_limpiar_nan(resultado))
    except Exception as e:
        return error(str(e))
    finally:
        conn.close()

# ─── NOAH OPTIMIZER ──────────────────────────────────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/optimizer', methods=['GET'])
@requiere_login
def get_optimizer(atleta_id):
    """
    Análisis de optimización del atleta.
    Clustering de bloques de 4 semanas + predicción de respuesta + receta.
    Params:
      forzar=true  → recalcula aunque haya cache
    """
    conn = get_conn()
    try:
        from noah_optimizer import analizar_atleta, cargar_optimizador
        forzar = request.args.get('forzar', 'false').lower() == 'true'

        # Intentar desde cache primero
        # Si el cache no tiene escenarios_coach, forzar recalculo
        if not forzar:
            cached = cargar_optimizador(conn, atleta_id)
            if cached and not cached.get('necesita_recalculo') and cached.get('escenarios_coach'):
                conn.close()
                return ok(_limpiar_nan(cached))

        # Recalcular
        resultado = analizar_atleta(conn, atleta_id, forzar=True)

        # Agregar escenarios PMC + ML (generados desde modelo entrenado)
        try:
            from noah_ml import NOAHMind
            mind = _get_mind(conn, atleta_id)
            if mind:
                mind.conn = conn  # refrescar conexion
                from noa_db import NOADatabase
                db2    = NOADatabase()
                estado = db2.get_estado_actual(atleta_id)
                # Fase desde perfil macro
                try:
                    prow = conn.execute(
                        'SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
                        (atleta_id,)).fetchone()
                    pd2 = json.loads(prow[0]) if (prow and prow[0]) else {}
                    fase_actual = pd2.get('fase_actual', 'A')
                    sem_carrera = pd2.get('semanas_hasta_carrera_a')
                except Exception:
                    fase_actual, sem_carrera = 'A', None
                resultado['escenarios_coach'] = mind.generar_escenarios_coach(
                    estado, fase_actual, sem_carrera)
            else:
                # Sin ML: generar escenarios basicos desde PMC
                ctl = float(resultado.get('estado_actual',{}).get('ctl') or 40)
                atl = float(resultado.get('estado_actual',{}).get('atl') or 40)
                tsb = ctl - atl
                tss_base = round(ctl * 7)
                nombres = ['Recuperacion activa','Consolidacion','Mantenimiento','Construccion','Carga maxima']
                factores = [0.70, 0.85, 1.00, 1.10, 1.20]
                escenarios = []
                for ni, fi in zip(nombres, factores):
                    tss_s = round(tss_base * fi)
                    delta = round((tss_s/7 - ctl) / 42 * 28, 1)
                    riesgo = round(max(0, (tss_s/7/max(ctl,1) - 1.0) * 0.3), 3)
                    sem = 'verde' if riesgo < 0.05 else ('amarillo' if riesgo < 0.1 else 'rojo')
                    escenarios.append({
                        'nombre':ni, 'tss_semana':tss_s, 'delta_ctl':delta,
                        'ctl_actual':round(ctl,1), 'ctl_4sem':round(ctl+delta,1),
                        'atl_max':round(atl+delta*1.5,1), 'tsb_final':round(tsb-delta,1),
                        'prob_riesgo':riesgo, 'prob_absorcion':None,
                        'semaforo':sem, 'recomendado_base':fi==1.0, 'recomendado_ml':False,
                        'interpretacion':'Calculado desde PMC (sin modelo ML)',
                    })
                resultado['escenarios_coach'] = {
                    'escenarios': escenarios,
                    'rango': {'tss_base':tss_base, 'macro_12sem':tss_base,
                              'micro_4sem':round(tss_base*0.85), 'contexto':'normal', 'fase':'A'},
                }
                print(f'  [PMC] 5 escenarios generados sin ML (CTL={ctl:.1f})')
        except Exception as e:
            resultado['escenarios_coach'] = {'rango': {}, 'escenarios': [], 'error': str(e)}

        conn.close()
        return ok(_limpiar_nan(resultado))

    except ImportError as e:
        conn.close()
        return ok({
            'error': f'Módulo no disponible: {e}. Instalar scikit-learn.',
            'disponible': False,
        })
    except Exception as e:
        conn.close()
        import traceback
        return error(str(e) + ' | ' + traceback.format_exc()[-300:])


@app.route('/api/atletas/<int:atleta_id>/optimizer/aplicar', methods=['POST'])
@requiere_login
def aplicar_receta_optimizer(atleta_id):
    """
    Aplica la receta recomendada por el optimizer.
    Guarda el tipo de receta en el perfil macro para que
    generar_semana_completa la use en la próxima prescripción.
    Body: { receta: 'volumen' | 'calidad' | 'mixta' | 'recuperacion' }
    """
    conn = get_conn()
    try:
        d = request.json or {}
        receta          = d.get('receta', 'mixta')
        tss_override    = d.get('tss_override')       # TSS semanal elegido por el coach
        escenario_nombre= d.get('escenario_nombre')   # Nombre del escenario elegido

        recetas_validas = ['volumen', 'calidad', 'mixta', 'recuperacion',
                           'recuperacion_activa', 'aumentar_carga', 'reducir_carga', 'mantener',
                           'coach_escenario']
        if receta not in recetas_validas:
            receta = 'mixta'

        # Guardar en perfil macro como override de receta + TSS elegido
        row = conn.execute(
            'SELECT datos_json FROM perfiles_macro WHERE atleta_id=%s AND activo=1',
            (atleta_id,)
        ).fetchone()

        perfil = json.loads(row[0]) if row else {}
        perfil['receta_optimizer']  = receta
        perfil['receta_fecha']      = str(date.today())
        if tss_override:
            perfil['tss_override']      = int(tss_override)
            perfil['tss_override_fecha']= str(date.today())
        if escenario_nombre:
            perfil['escenario_elegido'] = escenario_nombre

        if row:
            conn.execute(
                'UPDATE perfiles_macro SET datos_json=%s WHERE atleta_id=%s AND activo=1',
                (json.dumps(perfil), atleta_id))
        else:
            conn.execute(
                'INSERT INTO perfiles_macro (atleta_id, fecha_generado, datos_json, activo) VALUES (%s,%s,%s,1)',
                (atleta_id, str(date.today()), json.dumps(perfil)))
        conn.commit()
        conn.close()
        msg = f'Escenario "{escenario_nombre or receta}" aplicado'
        if tss_override:
            msg += f' — TSS semanal objetivo: {tss_override}'
        msg += '. Se usará en la próxima prescripción semanal.'
        return ok({'aplicado': True, 'receta': receta, 'tss_override': tss_override, 'msg': msg})

    except Exception as e:
        conn.close()
        return error(str(e))



# ── ESTRATEGIA DE CARRERA ────────────────────────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/estrategia_carrera', methods=['GET'])
@requiere_login
def get_estrategia_carrera(atleta_id):
    """Genera estrategia de carrera basada en el perfil del atleta."""
    try:
        from noah_estrategia_carrera import generar_estrategia
        conn = get_conn()
        cur = conn.cursor()
        cur.execute("""
            SELECT nombre, peso_kg, altura_cm, edad, sexo,
                   pace_umbral_run, ftp_watts, css_100m,
                   lthr_run, lthr_bike, lthr_swim
            FROM atletas WHERE id=%s
        """, (atleta_id,))
        row = cur.fetchone()
        if not row:
            return ok({'error': 'Atleta no encontrado'})

        atleta = {
            'nombre': row[0], 'peso_kg': row[1] or 70, 'altura_cm': row[2] or 170,
            'edad': row[3] or 30, 'sexo': row[4] or 'M',
            'pace_umbral_run': row[5] or 5.5, 'ftp_watts': row[6] or 200,
            'css_100m': row[7] or 1.85,
            'lthr_run': row[8] or 160, 'lthr_bike': row[9] or 155,
            'lthr_swim': row[10] or 145,
        }

        carrera_tipo = request.args.get('tipo', 'olimpico')
        dist_custom = float(request.args.get('dist', 0))
        temp = float(request.args.get('temp', 20))
        humedad = float(request.args.get('humedad', 50))
        altitud = float(request.args.get('altitud', 0))
        desnivel = float(request.args.get('desnivel', 0))

        condiciones = {
            'temperatura': temp, 'humedad': humedad,
            'altitud': altitud, 'desnivel': desnivel, 'dist_km': dist_custom,
        }

        # Si es custom, usar distancia real directamente
        if carrera_tipo == 'custom' and dist_custom > 0:
            carrera_tipo = 'custom'  # mantener custom, el backend lo maneja
        resultado = generar_estrategia(atleta, carrera_tipo, condiciones)
        conn.close()
        return ok(resultado)
    except Exception as e:
        return ok({'error': str(e)})


# ── ANÁLISIS DE TÉCNICA ──────────────────────────────────────────────────
@app.route('/api/atletas/<int:atleta_id>/tecnica', methods=['GET'])
@requiere_login
def get_tecnica(atleta_id):
    """Análisis biomecánico por deporte."""
    try:
        from noah_tecnica import analizar_running, analizar_cycling, analizar_swimming
        conn = get_conn()
        sport = request.args.get('sport', 'running')
        sesion_id = request.args.get('sesion_id')
        semanas = int(request.args.get('semanas', 8))

        if sport == 'running':
            resultado = analizar_running(conn, atleta_id, sesion_id=int(sesion_id) if sesion_id else None, semanas=semanas)
        elif sport == 'cycling':
            resultado = analizar_cycling(conn, atleta_id, sesion_id=int(sesion_id) if sesion_id else None, semanas=semanas)
        else:
            resultado = analizar_swimming(conn, atleta_id, sesion_id=int(sesion_id) if sesion_id else None, semanas=semanas)

        conn.close()
        return ok(resultado)
    except Exception as e:
        return ok({'error': str(e)})


# ─────────────────────────────────────────────────────────────────────────────
# LABORATORIO BIOMECÁNICO — datos muestra-a-muestra de UNA sesión.
# Pegar en app.py junto a los otros @app.route (antes de `if __name__`).
# NO recalcula ni inventa nada: devuelve las series REALES de activity_samples.
# - "Sesión con streams" = sesión que tiene filas en activity_samples (EXISTS).
# - Filtra SIEMPRE por atleta_id.
# - Decodifica el balance L/R (left_right_pct) con el estándar ANT+/FIT de Garmin,
#   igual que noah_tecnica._decode_lr_balance -> devuelve % de la pierna IZQUIERDA.
# - Si falta un sensor, esa serie viene en null y se informa en `disponibles`.
# - Robusto a los dos esquemas de nombres que puede tener activity_samples.
# ─────────────────────────────────────────────────────────────────────────────
def _lab_decode_lr(raw):
    """left_right_pct ANT+/FIT -> % pierna izquierda (0-100). None si inválido."""
    try:
        r = int(round(float(raw)))
    except (TypeError, ValueError):
        return None
    if r & 0x80:
        right_pct = r & 0x7F
        return round(100 - right_pct, 1) if 0 <= right_pct <= 100 else None
    if 0 <= r <= 100:
        return float(r)
    return None


@app.route('/api/atletas/<int:atleta_id>/tecnica_lab', methods=['GET'])
@requiere_login
def get_tecnica_lab(atleta_id):
    import traceback
    try:
        sesion_id = request.args.get('sesion_id', type=int)
        sport     = request.args.get('sport')
        conn = get_conn()
        try:
            # 1) Resolver sesión: la pedida, o la última CON samples del deporte.
            if not sesion_id:
                q = ("SELECT s.id, s.sport FROM sesiones s "
                     "WHERE s.atleta_id=%s "
                     "AND EXISTS (SELECT 1 FROM activity_samples sa "
                     "            WHERE sa.sesion_id=s.id)")
                p = [atleta_id]
                if sport:
                    q += " AND s.sport=%s"; p.append(sport)
                q += " ORDER BY s.fecha DESC LIMIT 1"
                row = conn.execute(q, tuple(p)).fetchone()
                if not row:
                    return ok({'error': 'sin_sesiones', 'sport': sport, 'sesiones': []})
                sesion_id, sport = row[0], row[1]
            else:
                row = conn.execute(
                    "SELECT sport FROM sesiones WHERE id=%s AND atleta_id=%s",
                    (sesion_id, atleta_id)).fetchone()
                if row:
                    sport = row[0]

            # 2) Lista de sesiones recientes con samples (para el selector del front).
            ses_rows = conn.execute(
                "SELECT s.id, s.fecha, s.sport FROM sesiones s "
                "WHERE s.atleta_id=%s "
                "AND (%s::text IS NULL OR s.sport=%s) "
                "AND EXISTS (SELECT 1 FROM activity_samples sa "
                "            WHERE sa.sesion_id=s.id) "
                "ORDER BY s.fecha DESC LIMIT 25",
                (atleta_id, sport, sport)).fetchall()
            sesiones = [{'id': r[0], 'fecha': str(r[1]), 'sport': r[2]} for r in ses_rows]

            # 3) Qué columnas de dinámica existen realmente (los dos nombres posibles).
            cols_db = {r[0] for r in conn.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name='activity_samples'").fetchall()}

            # clave canónica -> candidatos de columna (primer existente gana)
            MAP = {
                'ts':          ['ts_s'],
                'hr':          ['hr'],
                'speed_ms':    ['speed_ms'],
                'cadence':     ['cadence'],
                'power':       ['power_w'],
                'gct':         ['ground_contact_ms', 'gct_ms'],
                'vo':          ['vertical_osc_mm', 'vert_osc_mm'],
                'stride':      ['stride_length_m', 'stride_cm'],
                'vratio':      ['vertical_ratio', 'vert_ratio'],
                'gct_balance': ['ground_balance', 'gct_balance'],
                'lr':          ['left_right_pct'],
                'torque':      ['torque_effectiveness'],
                'pedal':       ['pedal_smoothness'],
                'cadence_swim':['cadence_swim'],
            }
            # clave canónica -> expresión SQL. COALESCE de TODOS los nombres que
            # existan, para funcionar con los dos esquemas de sync a la vez
            # (sincronizar_garmin.py: ground_contact_ms...  /  noah_streams.py: gct_ms...).
            sel = {}
            for k, cands in MAP.items():
                existentes = [c for c in cands if c in cols_db]
                if not existentes:
                    continue
                sel[k] = existentes[0] if len(existentes) == 1 else 'COALESCE(%s)' % ', '.join(existentes)

            if 'ts' not in sel:
                return ok({'error': 'sin_timestamps', 'sesion_id': sesion_id,
                           'sport': sport, 'sesiones': sesiones})

            claves   = list(sel.keys())
            cols_sql = ', '.join('%s AS %s' % (sel[k], k) for k in claves)
            # el muestreo pertenece a la sesión (que ya es del atleta); no exigimos
            # atleta_id en la muestra por si algún sync lo dejó nulo.
            rows = conn.execute(
                "SELECT %s FROM activity_samples WHERE sesion_id=%%s "
                "ORDER BY %s" % (cols_sql, sel['ts']),
                (sesion_id,)).fetchall()

            # 4) Downsample a ~1200 puntos (fluido y liviano en el front).
            MAX = 1200
            if len(rows) > MAX:
                paso = len(rows) // MAX
                rows = rows[::paso]

            series = {k: [] for k in claves}
            for r in rows:
                for i, k in enumerate(claves):
                    v = r[i]
                    series[k].append(round(v, 2) if isinstance(v, float) else v)

            # 4b) Decodificar el balance L/R (viene como byte ANT+/FIT, no como %).
            if 'lr' in series:
                series['lr'] = [_lab_decode_lr(v) for v in series['lr']]

            # 5) Qué variable tiene datos reales (no todo null) -> el front decide.
            disponibles = {k: any(v is not None for v in series[k]) for k in claves}

            return ok({
                'sesion_id': sesion_id,
                'sport': sport,
                'n_muestras': len(rows),
                'series': series,          # {ts:[...], hr:[...], vo:[...], gct:[...], lr:[...], ...}
                'disponibles': disponibles,
                'sesiones': sesiones,
            })
        finally:
            conn.close()
    except Exception as e:
        traceback.print_exc()
        return ok({'error': 'tecnica_lab: ' + str(e)})


# ── Reloj Garmin (NOAH) ──
try:
    from noah_watch import register_watch
    register_watch(app, dict(
        get_conn=get_conn, ok=ok, error=error,
        calcular_cs_dprime=_calcular_cs_dprime,
        sesion_de_token=_sesion_de_token, token_de_request=_token_de_request,
        limpiar_nan=_limpiar_nan,
    ))
except Exception as _e:
    print('Reloj Garmin no activado:', _e)




# ===== NOAH Share Studio — endpoint de lectura (auto-insertado) =====
# ─────────────────────────────────────────────────────────────────────────────
# NOAH Share Studio — endpoint de LECTURA exclusivo. Pegar en app.py junto a los
# demás endpoints de sesiones. Read-only: NO escribe, NO crea/altera tablas, NO
# toca cálculos existentes. Usa helpers que ya existen en app.py:
#   get_conn, _token_de_request, _sesion_de_token, ok, error, columnas_de_tabla
#
# Seguridad (pedido explícito): la URL NO lleva atleta_id. Se resuelve el dueño
# de la sesión EN EL BACKEND y se compara con el atleta del token. No se confía
# en ningún id del cliente. Coach ve cualquiera; atleta, solo lo suyo.
# ─────────────────────────────────────────────────────────────────────────────

@app.route('/api/sesiones/<int:sesion_id>/share_data', methods=['GET'])
@requiere_login
def get_share_data(sesion_id):
    sesion_auth = _sesion_de_token(_token_de_request())  # {rol, atleta_id}
    conn = get_conn()
    try:
        from db_compat import columnas_de_tabla
        # 1) Traer la sesión eligiendo SOLO columnas que existan (robusto).
        cols_disp = set(columnas_de_tabla(conn, 'sesiones'))
        quiero = ['id', 'atleta_id', 'fecha', 'sport', 'tipo_sesion',
                  'distance_km', 'duration_min', 'hr_avg', 'hr_max', 'pace',
                  'speed_kmh', 'ascenso_m', 'tss_total', 'np_watts',
                  'potencia_media', 'potencia_max', 'wkg', 'intensity_factor',
                  'calorias', 'te_aerobico', 'swolf', 'paladas', 'n_laps']
        pick = [c for c in quiero if c in cols_disp]
        row = conn.execute(
            f"SELECT {', '.join(pick)} FROM sesiones WHERE id=%s",
            (sesion_id,)
        ).fetchone()
        if not row:
            return error('Sesión no encontrada', 404)
        ses = dict(zip(pick, row))

        # 2) PROPIEDAD en el backend. No se confía en ids del cliente.
        dueno = ses.get('atleta_id')
        if sesion_auth['rol'] != 'coach' and dueno != sesion_auth['atleta_id']:
            return error('No autorizado para esta sesión', 403)
        atleta_id = dueno

        # 3) Agregados desde activity_samples. OJO: esta tabla NO guarda
        #    dinámica de carrera (stride/gct/oscilación). Eso vive en `laps`
        #    y se completa más abajo. Acá solo columnas que existen.
        muestras = conn.execute(
            "SELECT hr, power_w, cadence, altitude_m, lat, lon "
            "FROM activity_samples WHERE sesion_id=%s AND atleta_id=%s",
            (sesion_id, atleta_id)
        ).fetchall()

        def _prom(idx, cond=lambda v: v is not None and v > 0):
            vals = [float(m[idx]) for m in muestras if m[idx] is not None and cond(float(m[idx]))]
            return round(sum(vals) / len(vals), 2) if vals else None

        hrs  = [float(m[0]) for m in muestras if m[0] and float(m[0]) > 0]
        pws  = [float(m[1]) for m in muestras if m[1] and float(m[1]) > 0]
        stats = {
            'hr_avg':          round(sum(hrs) / len(hrs), 1) if hrs else None,
            'hr_max':          max(hrs) if hrs else None,
            'power_avg':       round(sum(pws) / len(pws), 1) if pws else None,
            'cadence_avg':     _prom(2),
            'stride_avg_m':    None,  # se completa desde laps
            'vert_osc_avg_cm': None,  # se completa desde laps
            'gct_avg_ms':      None,  # se completa desde laps
        }

        # 4) Banderas de disponibilidad.
        hay_gps = any((m[4] is not None and m[5] is not None and not (m[4] == 0 and m[5] == 0)) for m in muestras)
        flags = {
            'hasGps':       hay_gps,
            'hasElevation': any(m[3] is not None for m in muestras),
            'hasHR':        bool(hrs),
            'hasPower':     bool(pws),
            'hasCadence':   stats['cadence_avg'] is not None,
            'hasDynamics':  False,  # se recalcula con laps
        }

        # 5) Parciales (laps) — mismas columnas que ya usa el dashboard, read-only.
        lap_cols = set(columnas_de_tabla(conn, 'laps'))
        base = ['lap_num', 'distance_km', 'duration_min', 'hr_avg', 'hr_max', 'pace']
        extra = ['avg_power', 'cadence', 'ascent_m', 'norm_power', 'max_power',
                 'avg_speed', 'lap_if', 'lap_tss', 'gct_ms', 'vert_osc_mm', 'stride_m']
        sel = [c for c in base if c in lap_cols] + \
              [(c if c in lap_cols else f'NULL AS {c}') for c in extra]
        laps = []
        try:
            lr = conn.execute(
                f"SELECT {', '.join(sel)} FROM laps "
                "WHERE atleta_id=%s AND sesion_id=%s AND (es_largo IS NULL OR es_largo=0) "
                "ORDER BY lap_num",
                (atleta_id, sesion_id)
            ).fetchall()
            keys = [c.split(' AS ')[-1] for c in sel]
            for l in lr:
                d = dict(zip(keys, l))
                laps.append({
                    'lap_num': d.get('lap_num'), 'distance_km': d.get('distance_km'),
                    'duration_min': d.get('duration_min'), 'hr_avg': d.get('hr_avg'),
                    'hr_max': d.get('hr_max'), 'pace': d.get('pace'),
                    'avg_power': d.get('avg_power'), 'cadence': d.get('cadence'),
                    'ascenso_m': d.get('ascent_m'), 'max_power': d.get('max_power'),
                    'lap_if': d.get('lap_if'), 'lap_tss': d.get('lap_tss'),
                    'gct_ms': d.get('gct_ms'), 'vert_osc_mm': d.get('vert_osc_mm'),
                    'stride_m': d.get('stride_m'),
                })
        except Exception:
            laps = []  # si no hay tabla laps / columnas, no se rompe

        # 6) Dinámica de carrera desde laps (activity_samples no la guarda).
        def _avg_lap(key, factor=1.0):
            vals = [float(l[key]) for l in laps
                    if l.get(key) is not None and float(l[key]) > 0]
            return round(sum(vals) / len(vals) * factor, 2) if vals else None
        stats['stride_avg_m'] = _avg_lap('stride_m')          # ya en metros
        stats['gct_avg_ms']   = _avg_lap('gct_ms')            # ms
        _vosc = _avg_lap('vert_osc_mm')                        # mm
        stats['vert_osc_avg_cm'] = round(_vosc / 10.0, 1) if _vosc else None
        flags['hasDynamics'] = any(v is not None for v in (
            stats['stride_avg_m'], stats['vert_osc_avg_cm'], stats['gct_avg_ms']))
        flags['hasLaps'] = len(laps) > 1

        # Sexo del atleta (para elegir la foto del Share: femenina / masculina).
        try:
            _sx = conn.execute('SELECT sexo FROM atletas WHERE id=%s',
                               (atleta_id,)).fetchone()
            sexo = (_sx[0] if _sx and _sx[0] else 'M')
        except Exception:
            sexo = 'M'

        return ok({'sesion': ses, 'stats': stats, 'flags': flags,
                   'laps': laps, 'sexo': sexo})
    except Exception as e:
        return error(f'share_data: {e}')
    finally:
        conn.close()


if __name__ == '__main__':
    print('=' * 50)
    print('  NOA API — Backend Flask')
    print('=' * 50)
    print(f'  DB: {DB_PATH}')
    print(f'  URL: http://localhost:5000')
    print(f'  Docs: http://localhost:5000/api/ping')
    print('=' * 50)
    app.run(debug=True, port=5000, host='0.0.0.0', use_reloader=False)

