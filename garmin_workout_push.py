# garmin_workout_push.py
# ─────────────────────────────────────────────────────────────────────────────
# NOAH → Garmin: convierte una sesión PRESCRIPTA (bloques de NOAH) en un workout
# estructurado de Garmin y lo sube a la cuenta del atleta, reutilizando el mismo
# login que ya usa NOAH para bajar datos (sincronizar_garmin.get_client).
#
# El workout aparece en Garmin Connect y, si se agenda a una fecha, baja al reloj
# del atleta para seguirlo paso a paso.
#
# IMPORTANTE: Garmin NO tiene API pública de workouts para terceros; se usa el
# mismo endpoint interno de Garmin Connect que usa su web (workout-service). El
# esquema JSON está documentado por la comunidad y es estable, pero si Garmin
# devuelve un error, se propaga tal cual para poder iterar.
# ─────────────────────────────────────────────────────────────────────────────

# ── Catálogos de Garmin (ids internos del workout-service) ───────────────────
SPORT_MAP = {
    'running':  {'sportTypeId': 1, 'sportTypeKey': 'running'},
    'cycling':  {'sportTypeId': 2, 'sportTypeKey': 'cycling'},
    'swimming': {'sportTypeId': 4, 'sportTypeKey': 'swimming'},
}
STEP_TYPE = {
    'warmup':   {'stepTypeId': 1, 'stepTypeKey': 'warmup'},
    'cooldown': {'stepTypeId': 2, 'stepTypeKey': 'cooldown'},
    'interval': {'stepTypeId': 3, 'stepTypeKey': 'interval'},
    'recovery': {'stepTypeId': 4, 'stepTypeKey': 'recovery'},
    'rest':     {'stepTypeId': 5, 'stepTypeKey': 'rest'},
    'repeat':   {'stepTypeId': 6, 'stepTypeKey': 'repeat'},
}
END_TIME       = {'conditionTypeId': 2, 'conditionTypeKey': 'time'}
END_LAP        = {'conditionTypeId': 1, 'conditionTypeKey': 'lap.button'}
END_ITERATIONS = {'conditionTypeId': 7, 'conditionTypeKey': 'iterations'}

TGT_NONE = {'workoutTargetTypeId': 1, 'workoutTargetTypeKey': 'no.target'}
TGT_PWR  = {'workoutTargetTypeId': 2, 'workoutTargetTypeKey': 'power.zone'}
TGT_HR   = {'workoutTargetTypeId': 4, 'workoutTargetTypeKey': 'heart.rate.zone'}
TGT_PACE = {'workoutTargetTypeId': 6, 'workoutTargetTypeKey': 'pace.zone'}


# ── Helpers ──────────────────────────────────────────────────────────────────
def _num(v):
    try:
        if v is None or v == '':
            return None
        return float(v)
    except (TypeError, ValueError):
        return None


def _pace_ref_a_ms(pace_ref, dist_m):
    """Convierte un pace de referencia a m/s para el target de Garmin.
    En NOAH el pace_ref está en MINUTOS DECIMALES por `dist_m` metros
    (ej. running 6.0 = 6:00/km; swim 1.75 = 1:45/100m). También acepta 'm:ss'.
    Devuelve m/s o None."""
    if pace_ref is None or pace_ref == '':
        return None
    s = str(pace_ref).strip()
    minutos = None
    if ':' in s:
        try:
            mm, ss = s.split(':')[:2]
            minutos = int(mm) + int(ss) / 60.0
        except ValueError:
            minutos = None
    else:
        n = _num(s)
        if n is not None:
            minutos = n  # minutos decimales
    if not minutos or minutos <= 0:
        return None
    return float(dist_m) / (minutos * 60.0)  # m/s


def _step(order, tipo_key, dur_min, target=None, vlo=None, vhi=None, descr=None):
    """Un paso ejecutable de Garmin. Si no hay duración, termina con botón lap."""
    dur = _num(dur_min)
    paso = {
        'type': 'ExecutableStepDTO',
        'stepOrder': order,
        'stepType': STEP_TYPE[tipo_key],
        'endCondition': END_TIME if dur else END_LAP,
        'endConditionValue': dur * 60.0 if dur else None,
        'targetType': target or TGT_NONE,
        'targetValueOne': None,
        'targetValueTwo': None,
        'description': (str(descr)[:512] if descr else None),
    }
    if target and target is not TGT_NONE and vlo is not None:
        lo, hi = float(vlo), float(vhi if vhi is not None else vlo)
        if lo > hi:
            lo, hi = hi, lo
        paso['targetValueOne'] = lo
        paso['targetValueTwo'] = hi
    return paso


def _target_de_bloque(sport, bloque):
    """Elige el objetivo del bloque según el criterio de NOAH, sin inventar datos:
      - running  → PACE (ritmo/km). Fallback: FC.
      - cycling  → POTENCIA (watts). Fallback: zona de FC / umbral.
      - swimming → PACE /100m. Fallback: FC.
    Devuelve (targetType, valorBajo, valorAlto) o (TGT_NONE, None, None)."""
    watts_min = _num(bloque.get('watts_min'))
    watts_max = _num(bloque.get('watts_max'))
    hr_min    = _num(bloque.get('hr_min'))
    hr_max    = _num(bloque.get('hr_max'))

    def _hr():
        if hr_min or hr_max:
            return TGT_HR, (hr_min or hr_max), (hr_max or hr_min)
        return None

    def _pace(dist_m):
        ms = _pace_ref_a_ms(bloque.get('pace_ref'), dist_m)
        if ms:
            return TGT_PACE, ms * 0.97, ms * 1.03  # ventana ±3%
        return None

    if sport == 'running':
        return _pace(1000) or _hr() or (TGT_NONE, None, None)

    if sport == 'cycling':
        if watts_min or watts_max:
            return TGT_PWR, (watts_min or watts_max), (watts_max or watts_min)
        return _hr() or (TGT_NONE, None, None)

    if sport == 'swimming':
        return _pace(100) or _hr() or (TGT_NONE, None, None)

    return TGT_NONE, None, None


# ── Conversor principal ──────────────────────────────────────────────────────
def bloques_a_workout_garmin(sport, nombre, bloques):
    """Transforma los bloques de una sesión prescripta de NOAH en el JSON de un
    workout estructurado de Garmin. No inventa datos: si un bloque no tiene
    objetivo, el paso va sin target."""
    sport = (sport or 'running').lower()
    if sport not in SPORT_MAP:
        sport = 'running'
    sport_obj = SPORT_MAP[sport]

    pasos = []
    orden = 1
    n = len(bloques)

    for i, b in enumerate(bloques):
        reps = int(_num(b.get('repeticiones')) or 1)
        dur  = b.get('duracion_min')
        descr = b.get('nombre') or b.get('zona_nombre') or b.get('descripcion')
        target, vlo, vhi = _target_de_bloque(sport, b)

        # Tipo de paso: primero=warmup, último=cooldown, resto=interval.
        if i == 0 and n > 1:
            tipo = 'warmup'
        elif i == n - 1 and n > 1:
            tipo = 'cooldown'
        else:
            tipo = 'interval'

        if reps > 1:
            # Grupo repetido: paso de trabajo + recuperación (de la pausa).
            trabajo = _step(orden + 1, 'interval', dur, target, vlo, vhi, descr)
            sub = [trabajo]
            pausa = b.get('pausa_min')
            if _num(pausa):
                recup = _step(orden + 2, 'recovery', pausa, TGT_NONE, None, None,
                              'Recuperación')
                sub.append(recup)
            grupo = {
                'type': 'RepeatGroupDTO',
                'stepOrder': orden,
                'stepType': STEP_TYPE['repeat'],
                'numberOfIterations': reps,
                'smartRepeat': False,
                'endCondition': END_ITERATIONS,
                'endConditionValue': float(reps),
                'workoutSteps': sub,
            }
            pasos.append(grupo)
            orden += 1 + len(sub)
        else:
            pasos.append(_step(orden, tipo, dur, target, vlo, vhi, descr))
            orden += 1

    workout = {
        'sportType': sport_obj,
        'workoutName': (str(nombre or 'NOAH')[:80]),
        'description': 'Generado por NOAH',
        'workoutSegments': [{
            'segmentOrder': 1,
            'sportType': sport_obj,
            'workoutSteps': pasos,
        }],
    }
    if sport == 'swimming':
        # Garmin pide largo de pileta para workouts de natación.
        workout['poolLength'] = 25.0
        workout['poolLengthUnit'] = {'unitId': 1, 'unitKey': 'meter', 'factor': 100.0}
    return workout


# ── Push autenticado ─────────────────────────────────────────────────────────
def push_workout_a_garmin(get_conn, atleta_id, workout_json, fecha=None):
    """Sube el workout a la cuenta Garmin del atleta y, si hay fecha, lo agenda
    (así baja al reloj). Reutiliza el login de sincronizar_garmin.get_client.

    Devuelve {'workoutId', 'scheduled'} o lanza RuntimeError con el motivo."""
    conn = get_conn()
    try:
        row = conn.execute(
            'SELECT garmin_user, garmin_pass FROM atletas WHERE id=%s',
            (atleta_id,)
        ).fetchone()
    finally:
        conn.close()
    if not row or not row[0]:
        raise RuntimeError('El atleta no tiene Garmin configurado (falta usuario).')
    user, pwd_enc = row[0], row[1]

    from sincronizar_garmin import get_client
    client = get_client(user, pwd_enc)   # ya hace login y maneja errores

    # 1) Crear el workout en Garmin.
    try:
        creado = _garth_post(client, '/workout-service/workout', workout_json)
    except Exception as e:
        raise RuntimeError(f'Garmin rechazó el workout: {e}')

    wid = None
    if isinstance(creado, dict):
        wid = creado.get('workoutId') or creado.get('workoutid')
    if not wid:
        raise RuntimeError(f'Garmin no devolvió workoutId (respuesta: {creado}).')

    # 2) Agendar a la fecha (opcional) → baja al reloj ese día.
    agendado = False
    if fecha:
        try:
            _garth_post(client, f'/workout-service/schedule/{wid}',
                        {'date': str(fecha)[:10]})
            agendado = True
        except Exception as e:
            # El workout ya se creó; si falla el agendado, no es fatal.
            agendado = False
            print(f'[garmin_push] workout {wid} creado pero no se pudo agendar: {e}')

    return {'workoutId': wid, 'scheduled': agendado}


GARMIN_BASE = 'https://connectapi.garmin.com'


def _json(resp):
    """Devuelve el JSON de una respuesta (dict) o {} si no hay cuerpo."""
    if resp is None:
        return {}
    if isinstance(resp, dict):
        return resp
    if hasattr(resp, 'json'):
        try:
            return resp.json()
        except Exception:
            return {}
    return {}


def _connectapi(obj, path, payload):
    """POST a Garmin Connect vía un cliente garth. En estas versiones connectapi()
    es solo-GET (no acepta method=), así que para POST se usa request()/post()."""
    errores = []
    # a) request('POST', 'connectapi', path, api=True, json=...) → Response
    if hasattr(obj, 'request'):
        try:
            return _json(obj.request('POST', 'connectapi', path, api=True, json=payload))
        except Exception as e:
            errores.append(f'request: {e}')
    # b) post('connectapi', path, api=True, json=...) → Response
    if hasattr(obj, 'post'):
        try:
            return _json(obj.post('connectapi', path, api=True, json=payload))
        except Exception as e:
            errores.append(f'post: {e}')
    # c) connectapi con method (versiones que sí lo aceptan)
    try:
        return _json(obj.connectapi(path, method='POST', json=payload))
    except TypeError:
        pass
    except Exception as e:
        errores.append(f'connectapi+method: {e}')
    # d) connectapi sin method (último recurso; puede quedar en GET)
    try:
        return _json(obj.connectapi(path, json=payload))
    except Exception as e:
        errores.append(f'connectapi: {e}')
    raise RuntimeError('; '.join(errores) or 'sin transporte')


def _garth_post(client, path, payload):
    """POST a la API interna de Garmin Connect, tolerante a TODAS las versiones de
    garminconnect/garth. El cliente Garmin solo expone connectapi (GET), así que
    para POST hay que usar el garth.Client que SÍ tiene request()/post()."""
    candidatos = []

    # 1) garmin.client — transporte de las versiones nuevas (ApiTransportMixin):
    #    tiene post()/request() reales. ESTE es el correcto en tu producción.
    tc = getattr(client, 'client', None)
    if tc is not None and (hasattr(tc, 'post') or hasattr(tc, 'request')):
        candidatos.append(('client.client', tc))

    # 2) garth global — garminconnect viejo lo autentica en login (request/post)
    try:
        import garth as _garth
        gc = getattr(_garth, 'client', None)
        if gc is not None:
            candidatos.append(('garth.client', gc))
    except Exception:
        pass

    # 3) client.garth (versiones que lo exponen como atributo)
    g = getattr(client, 'garth', None)
    if g is not None:
        candidatos.append(('client.garth', g))

    # 4) el propio Garmin (último recurso; su connectapi es GET)
    candidatos.append(('client', client))

    errores = []
    for nombre, obj in candidatos:
        try:
            return _connectapi(obj, path, payload)
        except Exception as e:
            errores.append(f'{nombre}: {e}')

    # 4) rest client / session crudos → URL absoluta
    for attr in ('modern_rest_client', 'session'):
        o = getattr(client, attr, None)
        if o is not None and hasattr(o, 'post'):
            try:
                return _json(o.post(GARMIN_BASE + path, json=payload))
            except Exception as e:
                errores.append(f'{attr}: {e}')

    raise RuntimeError('; '.join(errores[-3:]) or 'sin transporte')
