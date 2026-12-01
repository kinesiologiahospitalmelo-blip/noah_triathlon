import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.stderr.reconfigure(encoding="utf-8", errors="replace")
import json
"""
sincronizar_garmin.py - Proyecto NOAH v2
=========================================
Sincroniza datos completos de Garmin Connect para todos los atletas.

Descarga:
  ACTIVIDADES:
    - Resumen (TSS, HR, pace, potencia, calorías, TE aeróbico/anaeróbico)
    - Laps detallados (run/bike/swim)
    - Streams segundo a segundo (HR, velocidad, potencia, cadencia, altitud, GPS)
    - Métricas del summary (hrTimeInZone 1-5, activityTrainingLoad, splits rápidos)
    - Clima durante la actividad
  BIOMARCADORES:
    - HRV nocturno + estimado Nunan 2010
    - Sueño completo (fases, scores, series nocturnas)
    - Body Battery, Stress, FC reposo
    - SPO2 + Respiración nocturna
  MÉTRICAS DE RENDIMIENTO (diarias):
    - Training Status + VO2max actual
    - Race predictions (5k/10k/21k/42k)
    - Training load balance (agudo/crónico de Garmin)
    - Personal records
    - Respiration + SPO2 intraday

Modos de uso:
  python sincronizar_garmin.py                    # Todos los atletas, hoy
  python sincronizar_garmin.py --atleta 1         # Solo atleta 1
  python sincronizar_garmin.py --modo bio         # Solo biomarcadores
  python sincronizar_garmin.py --modo actividad   # Solo actividades
  python sincronizar_garmin.py --modo perf        # Solo métricas de rendimiento
  python sincronizar_garmin.py --fecha 2026-05-20 # Fecha específica
  python sincronizar_garmin.py --dias 7           # Últimos 7 días
  python sincronizar_garmin.py --config           # Configurar credenciales

Programación sugerida (Windows Task Scheduler):
  06:00 -> python sincronizar_garmin.py --modo bio
  21:00 -> python sincronizar_garmin.py --modo todo
  Domingo 08:00 -> python sincronizar_garmin.py --modo perf --dias 1
"""

import argparse
import psycopg2
import sys
import base64
import getpass
from datetime import date, timedelta, datetime, timezone
from pathlib import Path
from db_compat import asegurar_columnas as _asegurar_columnas_helper

import os as _os
# Zona horaria del proceso: Argentina. El sync corre en GitHub Actions (UTC);
# sin esto, date.today() cambia de dia a las 21:00 de Argentina (medianoche
# UTC) y se baja/consulta el dia equivocado -> 'no bajo el sueno/HRV de hoy'.
# Fijar TZ hace que todas las llamadas naive a fecha usen hora argentina.
# Apagar con NOAH_TZ_AR=0. (CURRENT_DATE de Postgres se alinea al conectar.)
try:
    if _os.environ.get('NOAH_TZ_AR', '1') != '0':
        _os.environ['TZ'] = 'America/Argentina/Buenos_Aires'
        import time as _time
        _time.tzset()
except Exception:
    pass

BASE_DIR = Path(__file__).parent
sys.path.insert(0, str(BASE_DIR))


# ── Encriptación ──────────────────────────────────────────────────────────────
def _enc(t): return base64.b64encode(t.encode()).decode()
def _dec(c):
    try: return base64.b64decode(c.encode()).decode()
    except: return c


# ── Migración DB ──────────────────────────────────────────────────────────────
def asegurar_columnas(conn):
    # Columnas de atletas — PRAGMA table_info (SQLite) reemplazado por el
    # helper compartido (information_schema.columns en Postgres).
    _asegurar_columnas_helper(conn, 'atletas', [
        ('garmin_user',  'TEXT'), ('garmin_pass', 'TEXT'),
        ('garmin_token', 'TEXT'), ('ultima_sync',  'TEXT'),
    ])

    # Columnas de sesiones - para streams y métricas extra
    _asegurar_columnas_helper(conn, 'sesiones', [
        ('garmin_activity_id',    'TEXT'),
        ('activity_training_load','REAL'),
        ('aerobic_te',           'REAL'),
        ('anaerobic_te',         'REAL'),
        ('hr_zone_1_s',          'REAL'),
        ('hr_zone_2_s',          'REAL'),
        ('hr_zone_3_s',          'REAL'),
        ('hr_zone_4_s',          'REAL'),
        ('hr_zone_5_s',          'REAL'),
        ('fastest_1k',           'REAL'),   # segundos
        ('fastest_5k',           'REAL'),
        ('fastest_10k',          'REAL'),
        ('avg_stride_length',    'REAL'),   # cm
        ('water_estimated',      'REAL'),   # ml
        ('temperatura_avg',      'REAL'),
        ('has_streams',          'INTEGER DEFAULT 0'),
        ('streams_intentos',     'INTEGER DEFAULT 0'),   # cuantas veces se intento bajar streams (cooldown)
        ('streams_ultimo',       'TIMESTAMP'),           # ultimo intento de streams (para no re-martillar)
    ])

    # Tabla garmin_performance - métricas diarias de rendimiento
    conn.execute('''
        CREATE TABLE IF NOT EXISTS garmin_performance (
            id              SERIAL PRIMARY KEY,
            atleta_id       INTEGER NOT NULL,
            fecha           TEXT NOT NULL,
            vo2max          REAL,
            training_status TEXT,
            load_balance    TEXT,       -- "BALANCED", "HIGH_AEROBIC", etc
            acute_load      REAL,
            chronic_load    REAL,
            race_5k_s       REAL,       -- predicción en segundos
            race_10k_s      REAL,
            race_half_s     REAL,
            race_marathon_s REAL,
            respiration_avg REAL,
            respiration_min REAL,
            spo2_avg        REAL,
            spo2_min        REAL,
            creado          TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(atleta_id, fecha)
        )
    ''')

    # Tabla activity_samples - streams punto a punto
    conn.execute('''
        CREATE TABLE IF NOT EXISTS activity_samples (
            id           SERIAL PRIMARY KEY,
            atleta_id    INTEGER NOT NULL,
            sesion_id    INTEGER NOT NULL,
            garmin_id    TEXT,
            ts_s         REAL,
            hr           INTEGER,
            speed_ms     REAL,
            cadence      INTEGER,
            altitude_m   REAL,
            distance_m   REAL,
            lat          REAL,
            lon          REAL,
            temperature  REAL,
            power_w      INTEGER,
            UNIQUE(sesion_id, ts_s)
        )
    ''')
    conn.execute('CREATE INDEX IF NOT EXISTS idx_samp_sesion ON activity_samples(sesion_id)')

    # FIX: la tabla de arriba puede existir de antes con el esquema viejo
    # (CREATE TABLE IF NOT EXISTS no la actualiza). Estas 11 columnas se
    # agregaban en el INSERT de _guardar_streams pero nunca se crearon en
    # la tabla real -- por eso TODOS los streams se guardaban como "0
    # samples" en silencio (columna inexistente = error, tragado por el
    # except/rollback). Se agregan ahora si faltan, sin tocar datos.
    from db_compat import asegurar_columnas as _aseg_samples
    _aseg_samples(conn, 'activity_samples', [
        ('ground_contact_ms',     'REAL'),
        ('vertical_osc_mm',       'REAL'),
        ('stride_length_m',       'REAL'),
        ('vertical_ratio',        'REAL'),
        ('ground_balance',        'REAL'),
        ('performance_cond',      'REAL'),
        ('respiration_rate',      'REAL'),
        ('left_right_pct',        'REAL'),
        ('pedal_smoothness',      'REAL'),
        ('torque_effectiveness',  'REAL'),
        ('spo2_pct',              'REAL'),
        ('temperature',           'REAL'),  # FIX: la tabla real tenia 'temperature_c'
                                             # (con _c), pero el INSERT usa 'temperature'
                                             # sin _c -- por eso seguia fallando.
    ])

    # Log de sync
    conn.execute('''
        CREATE TABLE IF NOT EXISTS sync_log (
            id        SERIAL PRIMARY KEY,
            atleta_id INTEGER, fecha TEXT, modo TEXT,
            status TEXT, detalle TEXT,
            ts TEXT DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    conn.commit()


# ── Cliente Garmin ────────────────────────────────────────────────────────────
def get_client(user: str, pwd_enc: str):
    from garminconnect import Garmin
    try:
        client = Garmin(user, _dec(pwd_enc))
        client.login()
        return client
    except Exception as e:
        raise RuntimeError(f'Login Garmin ({user}): {e}')


# ── Parsear streams de get_activity_details ───────────────────────────────────
def _parsear_streams(details: dict, sport: str) -> list:
    """
    Parsea la estructura real de Garmin:
      metricDescriptors: [{metricsIndex, key, unit: {factor}}]
      activityDetailMetrics: [{metrics: [v0, v1, ..., v14]}]
    """
    if not details:
        return []

    descriptors = details.get('metricDescriptors', [])
    raw_metrics  = details.get('activityDetailMetrics', [])
    if not descriptors or not raw_metrics:
        return []

    KEY_MAP = {
        'sumDistance':                      ('distance_m',          100.0),
        'sumDuration':                      ('ts_s',                1000.0),
        'directTimestamp':                  ('ts_epoch_ms',          1.0),
        'directHeartRate':                  ('hr',                   1.0),
        'directSpeed':                      ('speed_ms',             0.1),
        'directEnhancedSpeed':              ('speed_ms',             0.1),
        'directDoubleCadence':              ('cad_double',           1.0),
        'directRunCadence':                 ('cad_run',              1.0),
        'directBikeCadence':                ('cadence',              1.0),
        'directElevation':                  ('altitude_m',          100.0),
        'directEnhancedAltitude':           ('altitude_m',          100.0),
        'directLatitude':                   ('lat',                  1.0),
        'directLongitude':                  ('lon',                  1.0),
        'directAirTemperature':             ('temperature',            1.0),
        'directPower':                      ('power_w',              1.0),
        'sumAccumulatedPower':              ('power_acc',            1.0),
        # Running — dynamics
        'directGroundContactTime':          ('gct_ms',   1.0),
        'directVerticalOscillation':        ('vert_osc_mm',     1.0),
        'directStrideLength':               ('stride_cm',  1000.0),
        'directVerticalRatio':              ('vert_ratio',      1.0),
        'directGroundContactBalance':       ('gct_balance',    100.0),
        'directPerformanceCondition':       ('stress',    1.0),
        'directRespirationRate':            ('respiration',    1.0),
        # Cycling — dynamics
        'directLeftRightBalance':           ('left_right_pct',      1.0),
        'directPedalSmoothness':            ('pedal_smoothness',    1.0),
        'directTorqueEffectiveness':        ('torque_effectiveness', 1.0),
        # General
        'directSaturatedHemoglobinPercent': ('spo2_pct',            1.0),
        'directFractionalHemoglobinSaturation': ('spo2_pct',        1.0),
    }

    idx_map = {}
    for d in descriptors:
        key  = d.get('key', '')
        idx  = d.get('metricsIndex', -1)
        if key in KEY_MAP:
            name, factor = KEY_MAP[key]
            idx_map[idx] = (name, factor)

    if not idx_map:
        return []

    samples_raw = []
    for item in raw_metrics:
        flat = item.get('metrics', [])
        if not flat:
            continue
        s = {}
        for idx, (name, factor) in idx_map.items():
            if idx < len(flat) and flat[idx] is not None:
                v = flat[idx]
                if factor < 1.0:
                    v = v * factor      # speed: raw * 0.1
                elif factor > 1.0:
                    v = v / factor      # dist: raw / 100
                s[name] = v
        if s:
            samples_raw.append(s)

    if not samples_raw:
        return []

    # Normalizar ts_s desde inicio.
    # FIX Bug 1+2: preferir el timestamp ABSOLUTO (directTimestamp, en ms) para
    # calcular el segundo de cada punto. sumDuration venia en segundos en unas
    # actividades y en ms en otras -> el ts_s colapsaba a 6-8 valores, chocaba
    # con ON CONFLICT (sesion_id, ts_s) y se perdian casi todos los puntos
    # (grafico de potencia cortado y laps sin potencia). directTimestamp siempre
    # viene bien; si no esta, cae al comportamiento viejo con sumDuration.
    _epochs = [s['ts_epoch_ms'] for s in samples_raw if s.get('ts_epoch_ms')]
    if len(_epochs) >= 2 and (max(_epochs) - min(_epochs)) > 0:
        _base = min(_epochs)
        for s in samples_raw:
            if s.get('ts_epoch_ms'):
                s['ts_s'] = (s['ts_epoch_ms'] - _base) / 1000.0
        ts_min = 0.0
    else:
        ts_min = min(s.get('ts_s', 0) for s in samples_raw)
    samples = []
    for s in samples_raw:
        hr    = s.get('hr')
        speed = s.get('speed_ms')
        power = s.get('power_w')

        if hr    and not (30 <= hr <= 250):    hr    = None
        if speed and not (0  < speed <= 20):   speed = None
        if power and not (0  < power <= 3000): power = None

        if hr is None and speed is None and power is None:
            continue

        # Cadencia: preferir double (spm), sino run*2, sino bike
        cadence = None
        if s.get('cad_double'): cadence = int(s['cad_double'])
        elif s.get('cad_run'):  cadence = int(s['cad_run'] * 2)
        elif s.get('cadence'):  cadence = int(s['cadence'])

        samples.append({
            'ts_s':                round(s.get('ts_s', 0) - ts_min, 1),
            'hr':                  int(hr)         if hr    else None,
            'speed_ms':            round(speed, 3) if speed else None,
            'cadence':             cadence,
            'altitude_m':          round(s['altitude_m'], 1)   if s.get('altitude_m')   else None,
            'distance_m':          round(s['distance_m'], 1)   if s.get('distance_m')   else None,
            'lat':                 round(s['lat'], 6)           if s.get('lat')          else None,
            'lon':                 round(s['lon'], 6)           if s.get('lon')          else None,
            'temperature':         round(s['temperature'], 1)  if s.get('temperature')  else None,
            'power_w':             int(power)      if power else None,
            # Running dynamics
            'gct_ms':   round(s['gct_ms'], 1)    if s.get('gct_ms')   else None,
            'vert_osc_mm':     round(s['vert_osc_mm'], 1)      if s.get('vert_osc_mm')     else None,
            'stride_cm':     round(s['stride_cm'], 3)      if s.get('stride_cm')     else None,
            'vert_ratio':      round(s['vert_ratio'], 2)       if s.get('vert_ratio')      else None,
            'gct_balance':      round(s['gct_balance'], 1)       if s.get('gct_balance')      else None,
            'stress':    int(s['stress'])          if s.get('stress')    else None,
            'respiration':    round(s['respiration'], 1)     if s.get('respiration')    else None,
            # Cycling dynamics
            'left_right_pct':      round(s['left_right_pct'], 1)       if s.get('left_right_pct')      else None,
            'pedal_smoothness':    round(s['pedal_smoothness'], 1)     if s.get('pedal_smoothness')    else None,
            'torque_effectiveness':round(s['torque_effectiveness'], 1) if s.get('torque_effectiveness') else None,
            # General
            'spo2_pct':            round(s['spo2_pct'], 1)             if s.get('spo2_pct')            else None,
        })

    return samples


def _guardar_streams(conn, atleta_id, sesion_id, garmin_id, samples):
    saved = 0
    for s in samples:
        try:
            conn.execute('''
                INSERT INTO activity_samples
                (atleta_id, sesion_id, garmin_id, ts_s, hr, speed_ms,
                 cadence, altitude_m, distance_m, lat, lon, temperature, power_w,
                 ground_contact_ms, vertical_osc_mm, stride_length_m, vertical_ratio,
                 ground_balance, performance_cond, respiration_rate,
                 left_right_pct, pedal_smoothness, torque_effectiveness, spo2_pct)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (sesion_id, ts_s) DO NOTHING
            ''', (atleta_id, sesion_id, str(garmin_id),
                  s['ts_s'], s['hr'], s['speed_ms'], s['cadence'],
                  s['altitude_m'], s['distance_m'], s['lat'], s['lon'],
                  s['temperature'], s['power_w'],
                  s['gct_ms'], s['vert_osc_mm'], s['stride_cm'],
                  s['vert_ratio'], s['gct_balance'], s['stress'],
                  s['respiration'], s['left_right_pct'], s['pedal_smoothness'],
                  s['torque_effectiveness'], s['spo2_pct']))
            saved += 1
        except Exception as e:
            # Rollback OBLIGATORIO: este insert corre en un loop de
            # potencialmente cientos de samples — sin rollback, un solo
            # fallo deja la transacción abortada para todos los siguientes
            # en Postgres (a diferencia de SQLite).
            conn.rollback()
            if saved == 0:
                # Solo imprime el primer error de la sesion (evita floodear
                # el log si TODOS los samples fallan por el mismo motivo).
                print(f'      [WARN] Sample insert error (se muestra 1 vez): {e}')
    # Solo marcar completo si bajo suficientes muestras
    dur = float(conn.execute('SELECT duration_min FROM sesiones WHERE id=%s', (sesion_id,)).fetchone()[0] or 0)
    min_esperado = max(5, dur * 0.3)  # al menos 0.3 samples/min
    dur_row = conn.execute('SELECT duration_min FROM sesiones WHERE id=%s', (sesion_id,)).fetchone()
    dur = float(dur_row[0] or 0) if dur_row else 0
    min_esperado = max(5, dur * 0.3)
    if saved >= min_esperado:
        conn.execute('UPDATE sesiones SET has_streams=1 WHERE id=%s', (sesion_id,))
    elif saved > 0:
        print(f'      [WARN] Streams incompletos: {saved} para {dur:.0f}min')
    elif saved > 0:
        print(f'      [WARN] Streams incompletos: {saved} muestras para {dur:.0f}min (min: {min_esperado:.0f}). No marca has_streams=1.')
    conn.commit()
    return saved


# ── Descargar biomarcadores ───────────────────────────────────────────────────
def _rmssd_desde_fc(fc: float, stress: float = None, body_battery: float = None) -> float:
    import math
    if not fc or fc <= 0: return None
    rmssd = math.exp(5.5 - 0.05 * fc)
    if stress is not None:
        f = 1.10 if stress < 15 else 1.05 if stress < 25 else 1.00 if stress < 40 else 0.90 if stress < 55 else 0.80
        rmssd *= f
    if body_battery is not None and body_battery >= 0:
        # Body Battery (0-100) ya lo deriva Garmin del HRV: segunda senal.
        # Neutro en ~50; +/-10% en los extremos.
        rmssd *= (0.90 + 0.20 * (min(100.0, float(body_battery)) / 100.0))
    return round(max(10, min(120, rmssd)), 1)


def descargar_bio(client, fecha_str: str, atleta_id: int,
                  conn, db) -> dict:
    resultado = {}

    # HRV
    try:
        hrv = client.get_hrv_data(fecha_str)
        if hrv:
            summ = hrv.get('hrvSummary') or {}
            # Campo correcto de Garmin: 'lastNightAvg' (rMSSD promedio de la
            # noche). Antes se leia 'lastNight' (clave equivocada) y caia al
            # promedio semanal o a nada -> muchos atletas quedaban SIN HRV real
            # y se iban al estimado. Probamos varias claves y, de ultimo
            # recurso, promediamos las lecturas crudas de la noche.
            v = (summ.get('lastNightAvg') or summ.get('lastNight')
                 or hrv.get('lastNightAvg') or summ.get('weeklyAvg'))
            if not v:
                _rd = [r.get('hrvValue') for r in (hrv.get('hrvReadings') or []) if r.get('hrvValue')]
                if _rd: v = round(sum(_rd) / len(_rd))
            if v: resultado['hrv_rmssd'] = v; print(f'    HRV: {v}ms')
            else: print(f'    [HRV-DEBUG] sin valor usable | summary={str(summ)[:200]} | keys={list(hrv.keys())[:10]}')
        else:
            print('    [HRV-DEBUG] get_hrv_data devolvio None/vacio para esta fecha')
    except Exception as e: print(f'    HRV: {e}')

    # Sueño
    try:
        sd = client.get_sleep_data(fecha_str)
        s  = (sd or {}).get('dailySleepDTO') or sd or {}
        if s:
            def seg2h(k): v=s.get(k,0); return round(v/3600,2) if v else None
            resultado.update({
                'sleep_h':  seg2h('sleepTimeSeconds') or seg2h('sleepDuration'),
                'deep_h':   seg2h('deepSleepSeconds') or seg2h('deepSleepDuration'),
                'rem_h':    seg2h('remSleepSeconds')  or seg2h('remSleepDuration'),
                'light_h':  seg2h('lightSleepSeconds'),
                'awake_h':  seg2h('awakeSleepSeconds') or seg2h('awakeDuration'),
            })
            scores = s.get('sleepScores') or {}
            overall = scores.get('overall') or {}
            resultado['sleep_score']    = overall.get('value') if isinstance(overall, dict) else overall
            resultado['sleep_feedback'] = (s.get('sleepScoreFeedback') or '').replace('POSITIVE_','').replace('NEGATIVE_','').lower() or None
            resultado['sleep_stress']   = s.get('avgSleepStress')
            resultado['awake_count']    = s.get('awakeCount')
            spo2s = s.get('spo2SleepSummary') or {}
            resultado['fc_nocturna'] = spo2s.get('averageHR') or s.get('averageHR')
            resultado['spo2_avg']    = spo2s.get('averageSPO2') or s.get('averageSPO2')
            resultado['spo2_min']    = spo2s.get('lowestSPO2')  or s.get('lowestSPO2')
            resultado['resp_avg']    = s.get('averageRespirationValue') or s.get('averageRespiration')
            resultado['resp_min']    = s.get('lowestRespirationValue')
            resultado['resp_max']    = s.get('highestRespirationValue')
            # Series nocturnas para HANNA_VFC
            hr_serie = [x['value'] for x in sd.get('sleepHeartRate', []) if (x.get('value') or 0) > 0]
            if hr_serie: resultado['sleep_hr_serie'] = hr_serie
            stress_serie = [x['value'] for x in sd.get('sleepStress', []) if x.get('value') is not None]
            if stress_serie:
                resultado['sleep_stress_serie'] = stress_serie
                resultado['sleep_stress_avg']   = round(sum(stress_serie)/len(stress_serie), 2)
            resp_serie = [x['respirationValue'] for x in sd.get('wellnessEpochRespirationDataDTOList', []) if x.get('respirationValue')]
            if resp_serie: resultado['resp_serie'] = resp_serie
            restless = sd.get('sleepMovement') or []
            resultado['restless_count'] = sum(1 for m in restless if (m.get('activityLevel') or 0) > 3) if restless else s.get('restlessMomentCount')
            print(f"    Sueño: {resultado.get('sleep_h')}h · REM: {resultado.get('rem_h')}h · Score: {resultado.get('sleep_score')}")
    except Exception as e: print(f'    Sueño: {e}')

    # Body Battery
    try:
        bb = client.get_body_battery(fecha_str)
        if isinstance(bb, list) and bb:
            vals = []
            for item in bb:
                for par in item.get('bodyBatteryValuesArray', []):
                    if isinstance(par, list) and len(par) >= 2 and par[1] is not None:
                        vals.append(par[1])
                if item.get('charged'): vals.append(item['charged'])
            resultado['body_battery'] = max(vals) if vals else None
            print(f"    Body Battery: {resultado['body_battery']}")
    except Exception as e: print(f'    Body Battery: {e}')

    # FC reposo
    try:
        hr_data = client.get_rhr_day(fecha_str)
        rhr = None
        if hr_data:
            try:
                rhr = hr_data.get('allMetrics',{}).get('metricsMap',{}).get('WELLNESS_RESTING_HEART_RATE',[{}])[0].get('value')
            except Exception: pass
            if not rhr: rhr = (hr_data.get('allDayHR') or {}).get('restingHeartRate')
        resultado['hr_reposo'] = int(rhr) if rhr else None
        if resultado['hr_reposo']: print(f"    FC reposo: {resultado['hr_reposo']}bpm")
    except Exception as e: print(f'    FC reposo: {e}')

    # Stress
    try:
        st = client.get_stress_data(fecha_str)
        if st: resultado['stress_avg'] = st.get('avgStressLevel'); print(f"    Stress: {resultado['stress_avg']}")
    except Exception as e: print(f'    Stress: {e}')

    # Guardar
    if resultado:
        hrv_ms = resultado.get('hrv_rmssd')
        hrv_ratio = hrv_flag = None
        if hrv_ms:
            try:
                import pandas as pd
                df = db.get_sleep_hrv(atleta_id, ultimos_dias=30)
                if len(df) >= 3:
                    baseline = df['hrv_rmssd'].dropna().tail(7).mean()
                    if baseline and not pd.isna(baseline):
                        # float() explícito: baseline es un numpy.float64 (viene de
                        # .mean() de pandas); sin castear, hrv_ratio queda numpy y
                        # rompe el INSERT (ver _coerce_params en db_compat.py).
                        hrv_ratio = round(float(hrv_ms) / float(baseline), 3)
                        hrv_flag  = 'verde' if hrv_ratio >= 1.05 else 'amarillo' if hrv_ratio >= 0.95 else 'rojo'
            except Exception: pass
        # HRV estimado — SOLO si Garmin no dio HRV real. Dos calidades segun
        # si durmio con el reloj (fc_nocturna = nocturno, buen proxy) o no
        # (hr_reposo = diurno, proxy flojo). Real y estimado en columnas
        # separadas; jamas se mezclan. El front los dibuja distinto.
        hrv_est = None
        if not hrv_ms:
            _bb = resultado.get('body_battery')
            if resultado.get('fc_nocturna'):
                hrv_est = _rmssd_desde_fc(resultado['fc_nocturna'], resultado.get('sleep_stress'), _bb)
            elif resultado.get('hr_reposo'):
                hrv_est = _rmssd_desde_fc(resultado['hr_reposo'], resultado.get('stress_avg'), _bb)
        es_estimado  = (not hrv_ms) and bool(hrv_est)
        try:
            db.agregar_sleep(atleta_id, {
                # hrv_rmssd = SOLO lectura REAL. El estimado va a su columna
                # propia (hrv_estimado_valor) para no contaminar la serie real
                # ni el baseline del riesgo viral ni la banda normal. El
                # front y HANNA leen cada columna por separado, etiquetadas.
                'fecha': fecha_str, 'hrv_rmssd': hrv_ms, 'hrv_ratio': hrv_ratio,
                'hrv_estimado_valor': hrv_est if es_estimado else None,
                'hrv_flag': hrv_flag, 'hrv_estimado': 1 if es_estimado else 0,
                'stress_avg': resultado.get('stress_avg'), 'sleep_stress': resultado.get('sleep_stress'),
                'body_battery': resultado.get('body_battery'), 'sleep_h': resultado.get('sleep_h'),
                'deep_h': resultado.get('deep_h'), 'rem_h': resultado.get('rem_h'),
                'light_h': resultado.get('light_h'), 'awake_h': resultado.get('awake_h'),
                'sleep_score': resultado.get('sleep_score'), 'recovery_score': None,
                'sleep_feedback': resultado.get('sleep_feedback'), 'hr_reposo': resultado.get('hr_reposo'),
                'fc_nocturna': resultado.get('fc_nocturna'), 'spo2_avg': resultado.get('spo2_avg'),
                'spo2_min': resultado.get('spo2_min'), 'resp_avg': resultado.get('resp_avg'),
                'resp_min': resultado.get('resp_min'), 'resp_max': resultado.get('resp_max'),
                'restless_count': resultado.get('restless_count'), 'awake_count': resultado.get('awake_count'),
                'sleep_hr_serie':     json.dumps(resultado['sleep_hr_serie'])     if resultado.get('sleep_hr_serie')     else None,
                'sleep_stress_serie': json.dumps(resultado['sleep_stress_serie']) if resultado.get('sleep_stress_serie') else None,
                'sleep_stress_avg':   resultado.get('sleep_stress_avg'),
                'resp_serie':         json.dumps(resultado['resp_serie'])         if resultado.get('resp_serie')         else None,
            })
            print('    [OK] Bio guardado')
        except Exception as e: print(f'    Error bio DB: {e}')
    return resultado


# ── Descargar actividades ─────────────────────────────────────────────────────
def descargar_actividades(client, fecha_str: str, atleta_id: int,
                           conn, db, con_streams: bool = True) -> list:
    # con_streams=False -> modo RAPIDO (boton): baja solo resumen + laps de la
    # actividad para que aparezca YA en la app. NO baja streams punto a punto ni
    # corre el backfill de 14 dias (eso lo hace el sync PESADO programado 2-3x/dia).
    from sincronizar_activities import (
        TIPO_A_SPORT, DEPORTES_VALIDOS,
        procesar_running, procesar_cycling, procesar_swimming,
        asegurar_columnas as aseg_cols
    )
    atleta = dict(conn.execute('SELECT * FROM atletas WHERE id=%s', (atleta_id,)).fetchone())
    aseg_cols(conn)

    try:
        actividades = client.get_activities_by_date(fecha_str, fecha_str)
    except Exception as e:
        print(f'    Error actividades: {e}'); return []

    if not actividades:
        print(f'    Sin actividades para {fecha_str}'); return []

    # Mapeo completo de typeKey de Garmin -> nombre NOAH
    # Cubre todos los tipos posibles para no perder ninguna actividad
    TIPO_MAP = {
        # Running — todas las variantes
        'running':              'Carrera',
        'trail_running':        'Carrera',
        'treadmill_running':    'Entrenamiento en cinta',
        'indoor_running':       'Entrenamiento en cinta',
        'track_running':        'Carrera',
        'ultra_run':            'Carrera',
        'obstacle_run':         'Carrera',
        'street_running':       'Carrera',
        'virtual_run':          'Entrenamiento en cinta',
        'snow_shoe_ws':         'Carrera',
        # Cycling — todas las variantes
        'cycling':              'Ciclismo',
        'road_biking':          'Ciclismo',
        'mountain_biking':      'Ciclismo de montaña',
        'indoor_cycling':       'Ciclismo en sala',
        'virtual_ride':         'Ciclismo en sala',
        'virtual_cycling':      'Ciclismo en sala',
        'gravel_cycling':       'Ciclismo',
        'bmx':                  'Ciclismo',
        'cyclocross':           'Ciclismo',
        'hand_cycling':         'Ciclismo',
        'recumbent_cycling':    'Ciclismo',
        'e_bike_mountain':      'Ciclismo de montaña',
        'e_bike_fitness':       'Ciclismo',
        # Swimming — todas las variantes
        'lap_swimming':         'Natación en piscina',
        'pool_swimming':        'Natación en piscina',
        'open_water_swimming':  'Natación en aguas abiertas',
        # Multisport / triathlon
        'multi_sport':          'Multideporte',
        'triathlon':            'Triatlón',
        'duathlon':             'Multideporte',
        'swimrun':              'Multideporte',
        # Otros (registrados pero no como sesion principal)
        'hiking':               'Senderismo',
        'walking':              'Caminar',
        'strength_training':    'Entreno de fuerza',
        'fitness_equipment':    'Entreno de fuerza',
        'hiit':                 'HIIT',
        'cardio':               'HIIT',
        'yoga':                 'Otros',
        'pilates':              'Otros',
        'elliptical':           'Otros',
        'rowing':               'Otros',
        'paddling':             'Otros',
        'kayaking':             'Otros',
    }

    sesiones_nuevas = []
    for act in actividades:
        tipo_raw = act.get('activityType', {})
        if isinstance(tipo_raw, dict):
            tipo_raw = tipo_raw.get('typeKey', '') or tipo_raw.get('typeName', '')
        tipo_raw = str(tipo_raw).lower().strip()

        tipo_garmin = TIPO_MAP.get(tipo_raw)
        if not tipo_garmin:
            # Busqueda parcial para tipos no mapeados
            for k, v in TIPO_MAP.items():
                if k in tipo_raw or tipo_raw in k:
                    tipo_garmin = v; break
        if not tipo_garmin:
            tipo_garmin = 'Otros'

        sport = TIPO_A_SPORT.get(tipo_garmin)
        if sport not in DEPORTES_VALIDOS:
            if tipo_raw not in ('walking', 'yoga', 'pilates'):  # no loguear los esperados
                print(f'    Ignorando: {tipo_raw}')
            continue

        row = {
            'Tipo de actividad':          tipo_garmin,
            'Tiempo':                     _seg_a_hms(act.get('duration', 0)),
            'Distancia':                  str(act.get('distance', 0) / 1000),  # FIX: Garmin API da metros, no km
            'Frecuencia cardiaca media':  str(act.get('averageHR', '')),
            'FC máxima':                  str(act.get('maxHR', '')),
            'Ritmo medio':                _pace_a_str(act.get('averageSpeed', 0), sport),
            'Training Stress Score®':     str(act.get('trainingStressScore', 0) or 0),
            'Calorías':                   str(act.get('calories', '')),
            'TE aeróbico':                str(act.get('aerobicTrainingEffect', '')),
            'Número de vueltas':          str(act.get('lapCount', '')),
            'Normalized Power® (NP®)':   str(act.get('normPower', '')),
            'Potencia media':             str(act.get('avgPower', '')),
            'Potencia máxima':            str(act.get('maxPower', '')),
            'Paladas totales':            str(act.get('totalStrokes', '')),
            'Swolf medio':                str(act.get('avgSwolf', '')),
        }
        try:
            if sport == 'running':    datos = procesar_running(row, atleta)
            elif sport == 'cycling':  datos = procesar_cycling(row, atleta)
            elif sport == 'swimming': datos = procesar_swimming(row, atleta)

            existe = conn.execute(
                'SELECT id FROM sesiones WHERE atleta_id=%s AND fecha=%s AND sport=%s',
                (atleta_id, fecha_str, sport)
            ).fetchone()

            if not existe:
                cols = ['atleta_id', 'fecha'] + list(datos.keys())
                vals = [atleta_id, fecha_str] + list(datos.values())
                cur = conn.cursor()
                cur.execute(
                    f"INSERT INTO sesiones ({','.join(cols)}) VALUES ({','.join(['%s']*len(cols))}) RETURNING id",
                    vals
                )
                sesion_id = cur.fetchone()[0]
                sesiones_nuevas.append(sport)
                print(f'    [OK] {sport.upper()} - TSS {datos.get("tss_total","?")}')

                act_id = act.get('activityId')
                if act_id:
                    # Guardar garmin_activity_id
                    conn.execute('UPDATE sesiones SET garmin_activity_id=%s WHERE id=%s',
                                 (str(act_id), sesion_id))

                    # Guardar métricas extra del summary
                    _guardar_metricas_summary(conn, sesion_id, act)

                    # Bajar laps
                    _bajar_laps(client, act_id, atleta_id, fecha_str, sport,
                                sesion_id, conn, db)

                    # Bajar streams (punto a punto) — solo en modo PESADO
                    if con_streams:
                        _bajar_streams(client, act_id, atleta_id, sesion_id, sport, conn)
                        # Completar laps desde samples (después de que los streams estén en DB)
                        _completar_laps_desde_samples(conn, atleta_id, sesion_id)
            else:
                # Si ya existe: re-bajar laps si --relaps, o streams si no los tiene
                ses_row = conn.execute(
                    'SELECT id, garmin_activity_id, has_streams FROM sesiones '
                    'WHERE atleta_id=%s AND fecha=%s AND sport=%s',
                    (atleta_id, fecha_str, sport)
                ).fetchone()
                if ses_row:
                    gid = ses_row[1] or str(act.get('activityId', ''))
                    sesion_id_exist = ses_row[0]
                    if gid and False:  # --relaps no se usa en este flujo (bug: 'args' no existia aca)
                        # Borrar laps existentes y re-bajar
                        conn.execute('DELETE FROM laps WHERE atleta_id=%s AND sesion_id=%s',
                                     (atleta_id, sesion_id_exist))
                        conn.commit()
                        _bajar_laps(client, int(gid), atleta_id, fecha_str, sport,
                                    sesion_id_exist, conn, db)
                        print(f'    [OK] Laps re-descargados para sesión {sesion_id_exist}')
                if con_streams and ses_row and not ses_row[2]:
                    gid = ses_row[1] or str(act.get('activityId', ''))
                    if gid:
                        if not ses_row[1]:
                            conn.execute('UPDATE sesiones SET garmin_activity_id=%s WHERE id=%s',
                                         (gid, ses_row[0]))
                        _bajar_streams(client, gid, atleta_id, ses_row[0], sport, conn)
                        # FIX: rellenar los laps con los samples recien bajados.
                        # Sin esto, el grafico de potencia aparece pero los laps
                        # quedan sin NP/IF/promedios (caso sesion que YA existia,
                        # como las de Rodrigo). Jimena bajaba de cero y si se llamaba.
                        _completar_laps_desde_samples(conn, atleta_id, ses_row[0])
                print(f'    {sport.upper()} ya existía para {fecha_str}')

        except Exception as e:
            print(f'    Error {sport}: {e}')

    if sesiones_nuevas:
        conn.commit()
        db.actualizar_ctl_atl_tsb(atleta_id)
        db.actualizar_umbrales(atleta_id)
        # Detectar carreras y tests
        pass

    # ── Dia de carrera? ──────────────────────────────────────
    try:
        carrera_hoy = conn.execute(
            "SELECT id, nombre, distancia FROM carreras "
            "WHERE atleta_id=%s AND fecha::date=CURRENT_DATE AND estado='pendiente'",
            (atleta_id,)).fetchone()
        if carrera_hoy:
            from noah_deteccion_carrera import detectar_y_vincular
            # Buscar la sesion de hoy
            ses_hoy = conn.execute(
                "SELECT id FROM sesiones WHERE atleta_id=%s AND fecha::date=CURRENT_DATE ORDER BY id DESC LIMIT 1",
                (atleta_id,)).fetchone()
            if ses_hoy:
                detectar_y_vincular(conn, atleta_id, ses_hoy[0])
                print(f'  [CARRERA] Dia de carrera: {carrera_hoy[1]}')
    except Exception as _ec:
        print(f'  [CARRERA] {_ec}')

    # ── Retry: sesiones sin streams completos (solo modo PESADO) ──
    # Clave para que NO se ponga cada vez mas lento:
    #  - NO re-martilla: salta sesiones intentadas hace < 3h (cooldown).
    #  - Se rinde con una sesion tras 8 intentos (no la intenta mas).
    #  - Tope de 6 por corrida -> la corrida siempre termina rapido.
    #  - Si Garmin devuelve 429 (rate-limit), CORTA el backfill y lo retoma
    #    en la proxima corrida programada, en vez de seguir gatillando baneos.
    if con_streams:
        try:
            retry_rows = conn.execute(
                "SELECT id, garmin_activity_id, sport FROM sesiones "
                "WHERE atleta_id=%s AND has_streams=0 AND garmin_activity_id IS NOT NULL "
                "AND fecha::date >= CURRENT_DATE - INTERVAL '14 days' "
                "AND (streams_ultimo IS NULL OR streams_ultimo < NOW() - INTERVAL '3 hours') "
                "AND COALESCE(streams_intentos, 0) < 8 "
                "ORDER BY fecha DESC LIMIT 6",
                (atleta_id,)).fetchall()
            for rs in retry_rows:
                sid, gid, sp = rs[0], rs[1], rs[2]
                # marcar el intento ANTES de bajar, asi aunque falle no se re-martilla
                conn.execute("UPDATE sesiones SET streams_intentos=COALESCE(streams_intentos,0)+1, "
                             "streams_ultimo=NOW() WHERE id=%s", (sid,))
                conn.commit()
                try:
                    _bajar_streams(client, int(gid), atleta_id, sid, sp, conn)
                    _completar_laps_desde_samples(conn, atleta_id, sid)
                except Exception as _er:
                    msg = str(_er)
                    print(f'  [RETRY] Sesion {sid} fallo: {msg[:80]}')
                    if '429' in msg or 'too many' in msg.lower() or 'rate' in msg.lower():
                        print('  [RETRY] Garmin rate-limit: corto el backfill, sigo en la proxima corrida.')
                        break
        except Exception:
            pass

    # ── AUTO-REPARAR laps sin potencia ────────────────────────────────────────
    # Recupera sesiones que YA tienen streams de potencia (el grafico se ve) pero
    # cuyos laps quedaron sin NP/IF/promedios porque el streams bajo por un camino
    # que no completo los laps. _completar usa COALESCE -> no pisa lo ya cargado
    # (idempotente). Una vez rellenos, no se vuelven a seleccionar.
    try:
        reparar = conn.execute(
            "SELECT DISTINCT s.id FROM sesiones s "
            "JOIN activity_samples sa ON sa.sesion_id = s.id AND sa.power_w IS NOT NULL "
            "JOIN laps l ON l.sesion_id = s.id "
            "WHERE s.atleta_id = %s "
            "AND s.fecha::date >= CURRENT_DATE - INTERVAL '14 days' "
            "AND l.norm_power IS NULL",
            (atleta_id,)).fetchall()
        for rp in reparar:
            _completar_laps_desde_samples(conn, atleta_id, rp[0])
        if reparar:
            print(f'  [REPARAR laps] {len(set(r[0] for r in reparar))} sesion(es) con potencia completadas')
    except Exception as _erp:
        print(f'  [REPARAR laps] {_erp}')

    return sesiones_nuevas


def _guardar_metricas_summary(conn, sesion_id: int, act: dict):
    """Guarda métricas adicionales del summary de la actividad."""
    try:
        updates = {}
        # Zonas HR en segundos
        for i in range(1, 6):
            v = act.get(f'hrTimeInZone_{i}')
            if v: updates[f'hr_zone_{i}_s'] = round(v, 1)
        # Training load y TE
        if act.get('activityTrainingLoad'):
            updates['activity_training_load'] = act['activityTrainingLoad']
        if act.get('aerobicTrainingEffect'):
            updates['aerobic_te'] = act['aerobicTrainingEffect']
        if act.get('anaerobicTrainingEffect'):
            updates['anaerobic_te'] = act['anaerobicTrainingEffect']
        # Splits rápidos (running)
        for garmin_key, col in [
            ('fastestSplit_1000', 'fastest_1k'),
            ('fastestSplit_5000', 'fastest_5k'),
        ]:
            if act.get(garmin_key): updates[col] = act[garmin_key]
        # Otros
        if act.get('avgStrideLength'): updates['avg_stride_length'] = act['avgStrideLength']
        if act.get('waterEstimated'):  updates['water_estimated']    = act['waterEstimated']
        avg_temp = act.get('avgTemperature') or (
            (act.get('minTemperature', 0) + act.get('maxTemperature', 0)) / 2
            if act.get('minTemperature') else None
        )
        if avg_temp: updates['temperatura_avg'] = avg_temp

        if updates:
            set_clause = ', '.join(f'{k}=%s' for k in updates)
            conn.execute(
                f'UPDATE sesiones SET {set_clause} WHERE id=%s',
                list(updates.values()) + [sesion_id]
            )
            conn.commit()
    except Exception as e:
        print(f'    Métricas summary: {e}')


def _bajar_streams(client, activity_id, atleta_id, sesion_id, sport, conn):
    """Baja y guarda streams punto a punto."""
    try:
        # maxchart=2000: Garmin distribuye ~2000 puntos en toda la actividad CON power.
        # Valores mas altos devuelven samples sin power — no sirven.
        max_chart = 2000
        import time
        # REINTENTO CON BACKOFF: Garmin corta por rate-limit (429) o timeout en
        # entrenos largos o cuando hay backlog de varios dias. Antes fallaba al
        # primer intento y la sesion quedaba SIN streams (sin grafico de potencia,
        # sin NP/IF). Ahora reintenta hasta 3 veces (espera 6s, 12s) antes de rendirse;
        # si igual falla, queda has_streams=0 y lo agarra el retry del final.
        details = None
        for _intento in range(2):
            try:
                time.sleep(0.5)  # pausa base anti rate-limit
                details = client.get_activity_details(activity_id, maxchart=max_chart)
                break
            except Exception as _e:
                _m = str(_e)
                # Si es rate-limit (429), NO insistir aca: esperar no lo arregla y
                # solo alarga el baneo. Propaga para que el caller corte el backfill.
                if '429' in _m or 'too many' in _m.lower() or 'rate' in _m.lower():
                    raise
                if _intento < 1:
                    print(f'    [RETRY streams] fallo ({_m[:70]}); un reintento en 4s')
                    time.sleep(4)
                else:
                    raise
        samples = _parsear_streams(details, sport)
        if samples:
            # BLINDAJE anti-colapso de tiempo: si los ts_s tienen pocos valores
            # DISTINTOS (Garmin mando el tiempo mal/ausente), ON CONFLICT
            # (sesion_id, ts_s) descartaria casi todos los puntos y quedarian
            # 5-8 (grafico cortado + laps sin potencia). En ese caso repartimos
            # los puntos uniformemente sobre la duracion REAL de la sesion, asi
            # cada punto tiene un ts_s unico y el eje de tiempo queda correcto.
            _n = len(samples)
            _distintos = len(set(round(s.get('ts_s', 0), 1) for s in samples))
            if _distintos < max(10, _n * 0.5):
                _dur_row = conn.execute(
                    'SELECT duration_min FROM sesiones WHERE id=%s', (sesion_id,)).fetchone()
                _dur_s = float(_dur_row[0] or 0) * 60 if _dur_row else 0.0
                if _dur_s <= 0:
                    _dur_s = float(_n)   # ultimo recurso: usar el indice como segundos
                for _i, _s in enumerate(samples):
                    _s['ts_s'] = round(_dur_s * _i / max(1, _n - 1), 1)
                print(f'    [FIX] ts_s colapsado ({_distintos} distintos en {_n} pts) '
                      f'-> repartido en {_dur_s/60:.0f} min')

            # BLINDAJE distancia: Garmin manda sumDistance a veces en metros y a
            # veces en centimetros, y el parser divide por 100 fijo -> en algunas
            # actividades la distancia queda 100x mas chica (26.9km -> 0.27km).
            # Si no cuadra con la distancia REAL de la sesion, se reescala
            # proporcionalmente (la forma del recorrido es correcta, solo la escala).
            try:
                _dmax = max((s.get('distance_m') or 0) for s in samples)
                _drow = conn.execute('SELECT distance_km FROM sesiones WHERE id=%s', (sesion_id,)).fetchone()
                _dkm_real = float(_drow[0]) if _drow and _drow[0] else 0.0
                if _dmax > 0 and _dkm_real > 0.3:
                    _ratio = (_dkm_real * 1000.0) / _dmax
                    if _ratio > 3 or _ratio < 0.33:   # desfasaje grande -> corregir escala
                        for _s in samples:
                            if _s.get('distance_m') is not None:
                                _s['distance_m'] = round(_s['distance_m'] * _ratio, 1)
                        print(f'    [FIX] distancia reescalada x{round(_ratio,1)} '
                              f'(venia {round(_dmax/1000,2)}km, real {_dkm_real}km)')
            except Exception:
                pass

            n = _guardar_streams(conn, atleta_id, sesion_id, activity_id, samples)
            print(f'    [OK] Streams: {n} samples ({sport})')

            # FIX: calcular biomarcadores (decoupling, efficiency factor,
            # W' consumido, etc) ahora que los streams estan disponibles --
            # antes de que se borren a los 1.5 meses.
            try:
                from guardar_biomarcadores import calcular_y_guardar_biomarcadores
                ftp_watts = None
                if sport == 'cycling':
                    row_ftp = conn.execute(
                        'SELECT ftp_watts FROM atletas WHERE id=%s', (atleta_id,)
                    ).fetchone()
                    ftp_watts = row_ftp[0] if row_ftp else None
                calcular_y_guardar_biomarcadores(conn, sesion_id, sport, samples, ftp_watts=ftp_watts)
            except Exception as e_bio:
                print(f'    [AVISO] No se pudieron calcular biomarcadores: {e_bio}')
        else:
            print(f'    Streams: sin datos válidos ({sport})')
    except Exception as e:
        print(f'    Streams error: {e}')


def _bajar_laps(client, activity_id, atleta_id, fecha, sport, sesion_id, conn, db):
    try:
        splits = client.get_activity_splits(activity_id)
        if not splits: return

        if sport == 'swimming':
            try:
                from swim_processor import parsear_splits_garmin, guardar_laps_swim, analizar_sesion_swim
                atleta_row = conn.execute('SELECT lthr_run FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
                lthr_swim  = round((atleta_row[0] or 162) * 0.92)
                laps, largos = parsear_splits_garmin(splits)
                if laps:
                    n_laps, n_largos = guardar_laps_swim(conn, atleta_id, sesion_id, fecha, laps, largos)
                    print(f'    [OK] Swim: {n_laps} series, {n_largos} largos')
                    analisis = analizar_sesion_swim(splits, lthr_swim)
                    css = analisis.get('css', {}).get('css_min_100')
                    if css:
                        conn.execute('UPDATE atletas SET css_100m=%s WHERE id=%s', (round(css, 3), atleta_id))
                        conn.commit()
            except ImportError:
                _bajar_laps_basico(splits, atleta_id, fecha, sesion_id, db)
        else:
            _bajar_laps_basico(splits, atleta_id, fecha, sesion_id, db)
            _completar_laps_desde_samples(conn, atleta_id, sesion_id)
    except Exception as e:
        print(f'    Laps error: {e}')


def _completar_laps_desde_samples(conn, atleta_id, sesion_id):
    """
    Para cada lap, calcula avg/norm/max power, speed, IF desde activity_samples.
    Mapea proporcionalmente: Garmin distribuye N puntos en toda la actividad
    pero ts_s puede ser secuencial (0..N) en vez de tiempo real.
    """
    try:
        import numpy as np
    except ImportError:
        return

    laps = conn.execute(
        "SELECT id, lap_num, duration_min FROM laps "
        "WHERE atleta_id=%s AND sesion_id=%s ORDER BY lap_num",
        (atleta_id, sesion_id)
    ).fetchall()
    if not laps:
        return

    samples = conn.execute(
        "SELECT ts_s, power_w, cadence, speed_ms FROM activity_samples "
        "WHERE sesion_id=%s AND atleta_id=%s ORDER BY ts_s",
        (sesion_id, atleta_id)
    ).fetchall()
    if not samples or len(samples) < 5:
        return

    ftp_row = conn.execute(
        "SELECT ftp_watts FROM atletas WHERE id=%s", (atleta_id,)
    ).fetchone()
    ftp = float(ftp_row[0]) if ftp_row and ftp_row[0] else None

    # Duracion total de todos los laps
    total_dur_s = sum((l[2] or 0) * 60 for l in laps)
    if total_dur_s <= 0:
        return
    n_samples = len(samples)

    # Mapeo proporcional: cada lap ocupa una fraccion de los samples
    idx_offset = 0
    actualizados = 0

    for lap_id, lap_num, dur_min in laps:
        dur_s = (dur_min or 0) * 60
        # Cuantos samples corresponden a este lap
        n_lap = max(1, round(n_samples * dur_s / total_dur_s))
        idx_end = min(idx_offset + n_lap, n_samples)
        lap_samp = samples[idx_offset:idx_end]

        if lap_samp:
            powers = [float(s[1]) for s in lap_samp if s[1] and float(s[1]) > 0]
            cads   = [float(s[2]) for s in lap_samp if s[2] and float(s[2]) > 0]
            speeds = [float(s[3]) for s in lap_samp if s[3] and float(s[3]) > 0]

            sets = []
            vals = []

            if powers:
                sets.append("avg_power = COALESCE(avg_power, %s)")
                vals.append(round(sum(powers)/len(powers), 1))
                sets.append("max_power = COALESCE(max_power, %s)")
                vals.append(round(max(powers), 1))
                # kJ: potencia * tiempo real del lap (no cantidad de samples)
                sets.append("work_kj = COALESCE(work_kj, %s)")
                vals.append(round(sum(powers)/len(powers) * dur_s / 1000, 2))
                if len(powers) >= 6:
                    p_arr = np.array(powers)
                    # Rolling window adaptado a resolucion (min 6 puntos)
                    win = min(30, max(6, len(powers) // 4))
                    rolling = np.convolve(p_arr, np.ones(win)/win, mode='valid')
                    np_val = round(float((rolling**4).mean()**0.25), 1)
                    sets.append("norm_power = COALESCE(norm_power, %s)")
                    vals.append(np_val)
                    if ftp and ftp > 0:
                        sets.append("lap_if = COALESCE(lap_if, %s)")
                        vals.append(round(np_val / ftp, 3))

            if cads:
                sets.append("cadence = COALESCE(cadence, %s)")
                vals.append(round(sum(cads)/len(cads), 1))

            if speeds:
                sets.append("avg_speed = COALESCE(avg_speed, %s)")
                vals.append(round(sum(speeds)/len(speeds) * 3.6, 1))
                sets.append("max_speed = COALESCE(max_speed, %s)")
                vals.append(round(max(speeds) * 3.6, 1))

            if sets:
                vals.append(lap_id)
                conn.execute(f"UPDATE laps SET {', '.join(sets)} WHERE id=%s", vals)
                actualizados += 1

        idx_offset = idx_end

    if actualizados > 0:
        conn.commit()
        print(f'    [OK] {actualizados} laps completados desde samples')

    # Calcular IF y VEL para laps que tienen NP/distancia pero no IF/VEL
    try:
        conn.execute("""
            UPDATE laps l SET lap_if = ROUND((l.norm_power / a.ftp_watts)::numeric, 3)
            FROM atletas a
            WHERE l.atleta_id = a.id AND l.sesion_id = %s
            AND l.norm_power IS NOT NULL AND l.norm_power > 0
            AND a.ftp_watts IS NOT NULL AND a.ftp_watts > 0
            AND l.lap_if IS NULL
        """, (sesion_id,))
        conn.execute("""
            UPDATE laps SET avg_speed = ROUND((distance_km / (duration_min / 60))::numeric, 1)
            WHERE sesion_id = %s
            AND distance_km IS NOT NULL AND distance_km > 0
            AND duration_min IS NOT NULL AND duration_min > 0
            AND avg_speed IS NULL
        """, (sesion_id,))
        conn.commit()
    except Exception:
        pass


def _bajar_laps_basico(splits, atleta_id, fecha, sesion_id, db):
    laps_raw = []
    for i, lap in enumerate(splits.get('lapDTOs', []), 1):
        dur  = lap.get('duration', 0) / 60
        dist = lap.get('distance', 0) / 1000
        hr   = lap.get('averageHR')
        pace = (dur / dist) if dist > 0.01 else None

        # Potencia
        avg_power = lap.get('avgPower') or lap.get('averagePower')
        max_power = lap.get('maxPower')
        norm_power = lap.get('normalizedPower') or lap.get('normPower')

        # Velocidad (cycling)
        avg_speed = None
        if dist > 0.01 and dur > 0:
            avg_speed = round((dist / (dur / 60)), 2)  # km/h
        max_speed_ms = lap.get('maxSpeed')
        max_speed = round(max_speed_ms * 3.6, 2) if max_speed_ms else None

        # Cadencia — bike vs run
        cadence = (lap.get('avgBikeCadence') or lap.get('averageBikeCadence') or
                   lap.get('averageRunCadence') or lap.get('avgCadence'))

        # Trabajo kJ
        total_work = lap.get('totalWork')  # en J → convertir a kJ
        work_kj = round(total_work / 1000, 2) if total_work else None

        # Temperatura
        temperature = lap.get('avgTemperature') or lap.get('averageTemperature')

        # TSS y IF del lap (si vienen de Garmin)
        lap_tss = lap.get('trainingStressScore') or lap.get('tss')
        lap_if  = lap.get('intensityFactor') or lap.get('if')

        # Running dynamics del lap
        gct = lap.get('avgGroundContactTime') or lap.get('groundContactTime')
        vo = lap.get('avgVerticalOscillation') or lap.get('verticalOscillation')
        stride = lap.get('avgStrideLength') or lap.get('strideLength')
        vert_ratio = lap.get('avgVerticalRatio') or lap.get('verticalRatio')
        gct_balance = lap.get('avgGroundContactBalance') or lap.get('groundContactBalance')

        # W/kg se calcula en el front si tiene FTP
        # w_balance si está disponible
        w_prime_balance = lap.get('wBalanceFinal') or lap.get('wPrimeBalance')

        laps_raw.append({
            'lap_num':      i,
            'duration_min': round(dur, 2),
            'distance_km':  round(dist, 3),
            'hr_avg':       hr,
            'hr_max':       lap.get('maxHR'),
            'pace':         round(pace, 3) if pace else None,
            'avg_power':    avg_power,
            'max_power':    max_power,
            'norm_power':   norm_power,
            'avg_speed':    avg_speed,
            'max_speed':    max_speed,
            'cadence':      cadence,
            'work_kj':      work_kj,
            'temperature':  temperature,
            'lap_tss':      lap_tss,
            'lap_if':       round(lap_if, 3) if lap_if else None,
            'w_balance':    round(w_prime_balance, 0) if w_prime_balance else None,
            # Running dynamics
            'gct_ms':       round(gct, 1) if gct else None,
            'vert_osc_mm':  round(vo, 1) if vo else None,
            'stride_m':     round(stride / 100, 3) if stride and stride > 10 else (round(stride, 3) if stride else None),
            'vert_ratio':   round(vert_ratio, 2) if vert_ratio else None,
            'gct_balance':  round(gct_balance, 1) if gct_balance else None,
        })
    if laps_raw:
        n = db.agregar_laps(atleta_id, sesion_id, fecha, laps_raw)
        print(f'    [OK] {n} laps')


# ── Descargar métricas de rendimiento (diarias) ───────────────────────────────
def _init_fc_intradiaria(conn):
    conn.execute('''
        CREATE TABLE IF NOT EXISTS fc_intradiaria (
            id        SERIAL PRIMARY KEY,
            atleta_id INTEGER NOT NULL,
            fecha     TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            ts_epoch  INTEGER,
            hr_bpm    INTEGER,
            UNIQUE(atleta_id, timestamp),
            FOREIGN KEY (atleta_id) REFERENCES atletas(id)
        )
    ''')
    conn.commit()


def descargar_fc_intradiaria(client, fecha_str, atleta_id, conn):
    """Descarga FC intradiaria (cada ~2 min) y guarda en fc_intradiaria.
    
    Lógica de re-descarga:
    - Día de hoy: siempre re-descarga (el día no terminó, hay datos nuevos)
    - Días pasados: si ya tiene 50+ puntos, no re-descarga (está completo)
    """
    _init_fc_intradiaria(conn)
    from datetime import date as _date
    es_hoy = fecha_str == str(_date.today())
    
    n_ex = conn.execute('SELECT COUNT(*) FROM fc_intradiaria WHERE atleta_id=%s AND fecha=%s',
                        (atleta_id, fecha_str)).fetchone()[0]
    if n_ex > 50 and not es_hoy:
        print(f'    FC intradiaria ya ok ({n_ex} pts)'); return n_ex
    try:
        hr_data = client.get_heart_rates(fecha_str)
        if not hr_data: return 0
        values = hr_data.get('heartRateValues') or []
        if not values: return 0
        ins = 0
        from datetime import datetime, timezone
        for item in values:
            if not item or len(item) < 2: continue
            ts_ms, bpm = item[0], item[1]
            if bpm is None or bpm <= 0: continue
            ts_str = datetime.fromtimestamp(ts_ms/1000, tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%S')
            try:
                conn.execute(
                    'INSERT INTO fc_intradiaria (atleta_id,fecha,timestamp,ts_epoch,hr_bpm) VALUES (%s,%s,%s,%s,%s) '
                    'ON CONFLICT (atleta_id, timestamp) DO NOTHING',
                    (atleta_id, fecha_str, ts_str, int(ts_ms/1000), int(bpm))); ins += 1
            except Exception:
                # Rollback OBLIGATORIO: este insert corre en un loop de
                # potencialmente cientos de puntos de FC — sin rollback, un
                # solo fallo deja la transacción abortada para los siguientes.
                conn.rollback()
        conn.commit()
        print(f'    [OK] FC intradiaria: {ins} puntos'); return ins
    except Exception as e:
        print(f'    FC intradiaria error: {e}'); return 0


def calcular_stress_intradiario(conn, atleta_id, fecha_str):
    """Calcula stress score intradiario desde FC y lo guarda en sleep_hrv."""
    at = conn.execute('SELECT hr_max FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
    hr_max = (at[0] if at else None) or 185
    rows = conn.execute('SELECT hr_bpm FROM fc_intradiaria WHERE atleta_id=%s AND fecha=%s AND hr_bpm>0',
                        (atleta_id, fecha_str)).fetchall()
    if not rows: return
    bpms = [r[0] for r in rows]
    umbral = hr_max * 0.55
    pct_alto = sum(1 for b in bpms if b > umbral) / len(bpms) * 100
    stress_intra = min(100, round(pct_alto * 1.6))
    fc_media_dia = round(sum(bpms)/len(bpms), 1)
    # PRAGMA table_info (SQLite) reemplazado por el helper compartido.
    _asegurar_columnas_helper(conn, 'sleep_hrv', [('stress_intra','REAL'),('fc_media_dia','REAL')])
    conn.execute('UPDATE sleep_hrv SET stress_intra=%s, fc_media_dia=%s WHERE atleta_id=%s AND fecha=%s',
                 (stress_intra, fc_media_dia, atleta_id, fecha_str))
    conn.commit()


def descargar_performance(client, fecha_str: str, atleta_id: int,
                           conn) -> dict:
    """
    Descarga métricas de rendimiento diarias:
    - VO2max + training status
    - Race predictions
    - Training load balance
    - Respiration + SPO2 intraday
    """
    resultado = {}
    print(f'  -> Performance {fecha_str}:')

    # Training status + VO2max + load balance
    try:
        ts = client.get_training_status(fecha_str)
        if ts:
            # VO2max de Garmin viene como DICT {'generic':{'vo2MaxValue':..}}.
            # Hay que sacar el numero, si no psycopg2 revienta ('can't adapt dict').
            _v2 = ts.get('mostRecentVO2Max')
            if isinstance(_v2, dict):
                _g = _v2.get('generic') or {}; _c = _v2.get('cycling') or {}
                _v2 = (_g.get('vo2MaxPreciseValue') or _g.get('vo2MaxValue')
                       or _c.get('vo2MaxPreciseValue') or _c.get('vo2MaxValue'))
            resultado['vo2max'] = _v2
            _tsv = ts.get('mostRecentTrainingStatus')
            if isinstance(_tsv, dict):
                _k = _tsv.get('trainingStatusKey')
                if _k is None:
                    _lt = _tsv.get('latestTrainingStatusData') or {}
                    _fi = next(iter(_lt.values()), {}) if isinstance(_lt, dict) else {}
                    _k = _fi.get('trainingStatusFeedbackPhrase') or _fi.get('trainingStatus')
                _tsv = _k
            resultado['training_status'] = _tsv if not isinstance(_tsv, (dict, list)) else None
            lb = ts.get('mostRecentTrainingLoadBalance') or {}
            resultado['load_balance']    = lb.get('loadBalanceMetricKey') or lb.get('balanceKey')
            resultado['acute_load']      = lb.get('acuteLoad')
            resultado['chronic_load']    = lb.get('chronicLoad')
            print(f"    VO2max: {resultado['vo2max']} | Status: {resultado['training_status']} | Balance: {resultado['load_balance']}")
    except Exception as e: print(f'    Training status: {e}')

    # Race predictions
    try:
        rp = client.get_race_predictions()
        if rp and isinstance(rp, dict):
            resultado['race_5k_s']       = rp.get('time5K')
            resultado['race_10k_s']      = rp.get('time10K')
            resultado['race_half_s']     = rp.get('timeHalfMarathon')
            resultado['race_marathon_s'] = rp.get('timeMarathon')
            def fmt(s):
                if not s: return '--'
                return f"{int(s//3600)}:{int((s%3600)//60):02d}:{int(s%60):02d}"
            print(f"    Predicciones: 5k={fmt(resultado['race_5k_s'])} 10k={fmt(resultado['race_10k_s'])} 21k={fmt(resultado['race_half_s'])}")
    except Exception as e: print(f'    Race predictions: {e}')

    # Respiración intraday
    try:
        resp = client.get_respiration_data(fecha_str)
        if resp:
            resultado['respiration_avg'] = resp.get('avgWakingRespirationValue') or resp.get('averageRespirationValue')
            resultado['respiration_min'] = resp.get('lowestRespirationValue')
    except Exception as e: print(f'    Respiración: {e}')

    # SPO2 intraday
    try:
        spo2 = client.get_spo2_data(fecha_str)
        if spo2:
            resultado['spo2_avg'] = spo2.get('averageSpO2') or spo2.get('avgSpo2')
            resultado['spo2_min'] = spo2.get('lowestSpO2') or spo2.get('minSpo2')
    except Exception as e: print(f'    SPO2: {e}')

    # Red de seguridad: ningun dict/list debe llegar a la base (revienta la
    # transaccion con 'can't adapt type dict' y tumba todo lo que sigue).
    for _k in list(resultado.keys()):
        if isinstance(resultado[_k], (dict, list)):
            resultado[_k] = None
    # Guardar en DB
    if any(v is not None for v in resultado.values()):
        try:
            conn.execute('''
                INSERT INTO garmin_performance
                (atleta_id, fecha, vo2max, training_status, load_balance,
                 acute_load, chronic_load, race_5k_s, race_10k_s,
                 race_half_s, race_marathon_s, respiration_avg,
                 respiration_min, spo2_avg, spo2_min)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (atleta_id, fecha) DO UPDATE SET
                    vo2max=excluded.vo2max, training_status=excluded.training_status,
                    load_balance=excluded.load_balance, acute_load=excluded.acute_load,
                    chronic_load=excluded.chronic_load, race_5k_s=excluded.race_5k_s,
                    race_10k_s=excluded.race_10k_s, race_half_s=excluded.race_half_s,
                    race_marathon_s=excluded.race_marathon_s,
                    respiration_avg=excluded.respiration_avg,
                    respiration_min=excluded.respiration_min,
                    spo2_avg=excluded.spo2_avg, spo2_min=excluded.spo2_min
            ''', (
                atleta_id, fecha_str,
                resultado.get('vo2max'), resultado.get('training_status'),
                resultado.get('load_balance'), resultado.get('acute_load'),
                resultado.get('chronic_load'), resultado.get('race_5k_s'),
                resultado.get('race_10k_s'), resultado.get('race_half_s'),
                resultado.get('race_marathon_s'), resultado.get('respiration_avg'),
                resultado.get('respiration_min'), resultado.get('spo2_avg'),
                resultado.get('spo2_min'),
            ))
            conn.commit()
            print('    [OK] Performance guardado')
        except Exception as e:
            print(f'    Error performance DB: {e}')
            try: conn.rollback()   # limpia la transaccion para lo que sigue
            except Exception: pass


def descargar_umbrales(client, atleta_id: int, conn):
    """
    Trae el LTHR/pace de running y FTP de cycling directo de Garmin
    (cuando el reloj los tiene calculados) y los guarda en columnas
    separadas (*_garmin) -- nunca pisa directamente lthr_run/ftp_watts,
    porque esos son el valor final que decide actualizar_umbral_final()
    combinando esta fuente con el calculo propio de NOAH.

    Garmin no siempre tiene un valor reciente (el reloj solo lo detecta
    en ciertas sesiones y el usuario debe aceptarlo) -- por eso esto es
    "best effort": si no hay dato, simplemente no se actualiza nada.
    """
    print('  -> Umbrales (Garmin):')
    lthr_garmin  = None
    pace_garmin  = None
    ftp_garmin   = None

    try:
        lt = client.get_lactate_threshold(latest=True)
        shr = (lt or {}).get('speed_and_heart_rate') or {}
        hr    = shr.get('heartRate')
        speed = shr.get('speed')  # metros/segundo
        if hr:
            lthr_garmin = float(hr)
        if speed and speed > 0:
            # El campo 'speed' que devuelve este endpoint de Garmin NO esta
            # en m/s puros -- viene escalado x10 (confirmado empiricamente:
            # speed=0.336 correspondia a un pace real de 4:58/km, que solo
            # cuadra multiplicando por 10 antes de convertir). Sin este
            # factor, el calculo daba paces absurdos (~49 min/km).
            speed_ms = speed * 10
            pace_garmin = round(1000 / (speed_ms * 60), 3)
        if lthr_garmin or pace_garmin:
            print(f"    LTHR run: {lthr_garmin} bpm | Pace umbral: {pace_garmin} min/km")
    except Exception as e:
        print(f'    Lactate threshold: {e}')

    try:
        ftp_data = client.get_cycling_ftp()
        if isinstance(ftp_data, list) and ftp_data:
            ftp_data = ftp_data[0]
        if isinstance(ftp_data, dict):
            ftp_garmin = (
                ftp_data.get('functionalThresholdPower')
                or ftp_data.get('ftp')
                or ftp_data.get('value')
            )
            if ftp_garmin:
                ftp_garmin = float(ftp_garmin)
                print(f"    FTP bike: {ftp_garmin} W")
    except Exception as e:
        print(f'    Cycling FTP: {e}')

    if lthr_garmin or pace_garmin or ftp_garmin:
        try:
            from db_compat import asegurar_columnas as _aseg
            _aseg(conn, 'atletas', [
                ('lthr_run_garmin',        'REAL'),
                ('pace_umbral_run_garmin', 'REAL'),
                ('ftp_bike_garmin',        'REAL'),
                ('fecha_umbral_garmin',    'TEXT'),
            ])
            sets, params = [], []
            if lthr_garmin is not None:
                sets.append('lthr_run_garmin=%s'); params.append(lthr_garmin)
            if pace_garmin is not None:
                sets.append('pace_umbral_run_garmin=%s'); params.append(pace_garmin)
            if ftp_garmin is not None:
                sets.append('ftp_bike_garmin=%s'); params.append(ftp_garmin)
            sets.append('fecha_umbral_garmin=%s')
            params.append(datetime.now().date().isoformat())
            params.append(atleta_id)
            conn.execute(f"UPDATE atletas SET {', '.join(sets)} WHERE id=%s", params)
            conn.commit()
            print('    [OK] Umbrales Garmin guardados')
        except Exception as e:
            print(f'    Error guardando umbrales: {e}')
    else:
        print('    Sin umbrales nuevos de Garmin (normal si el reloj no detecto cambios)')


# ── Helpers ───────────────────────────────────────────────────────────────────
def _seg_a_hms(seg):
    if not seg: return '00:00:00'
    return f'{int(seg//3600):02d}:{int((seg%3600)//60):02d}:{int(seg%60):02d}'

def _pace_a_str(speed_ms, sport):
    if not speed_ms or speed_ms <= 0: return ''
    pace = (100 / speed_ms / 60) if sport == 'swimming' else (1000 / speed_ms / 60)
    return f'{int(pace)}:{int((pace % 1) * 60):02d}'


# ── Configurar credenciales ───────────────────────────────────────────────────
def configurar_credenciales(conn, atleta_id):
    atleta = conn.execute('SELECT nombre, garmin_user FROM atletas WHERE id=%s', (atleta_id,)).fetchone()
    if not atleta: print(f'Atleta {atleta_id} no encontrado'); return
    print(f'\n  Configurar Garmin: {atleta[0]} (actual: {atleta[1] or "no configurado"})')
    user = input('  Email Garmin: ').strip()
    pwd  = getpass.getpass('  Contraseña: ')
    if not user or not pwd: print('  Cancelado.'); return
    conn.execute('UPDATE atletas SET garmin_user=%s, garmin_pass=%s WHERE id=%s', (user, _enc(pwd), atleta_id))
    conn.commit()
    print(f'  [OK] Guardado para {atleta[0]}')


# ── Main ──────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description='NOAH - Sync Garmin')
    ap.add_argument('--atleta',   type=int, default=None)
    ap.add_argument('--modo',     default='todo',
                     choices=['todo','bio','actividad','perf','intradiario','rapido','streams'])
    # rapido  = BOTON del atleta: solo resumen + laps de la actividad (veloz, sin streams/bio/perf)
    # streams = backfill de streams punto a punto (potencia/IF/NP) sin bio/perf; util suelto
    # todo    = PESADO completo (programar 2-3 veces al dia)
    ap.add_argument('--fecha',    default=None)
    ap.add_argument('--dias',     type=int, default=1)
    ap.add_argument('--rellenar', action='store_true')
    ap.add_argument('--relaps',   action='store_true', help='Forzar re-descarga de laps de sesiones existentes')
    ap.add_argument('--config',   action='store_true')
    ap.add_argument('--db',       default=None,
                     help='Cadena de conexión a Postgres/Supabase (default: variable de entorno DATABASE_URL)')
    args = ap.parse_args()

    import os
    db_url = args.db or os.environ.get('DATABASE_URL')
    if not db_url:
        print('Falta --db o la variable de entorno DATABASE_URL (cadena de conexión a Postgres/Supabase)')
        sys.exit(1)

    # Fechas
    if args.fecha:
        fechas = [args.fecha]
    elif args.rellenar:
        import psycopg2.extras
        from db_compat import ConexionCompat
        conn_tmp = ConexionCompat(psycopg2.connect(db_url, cursor_factory=psycopg2.extras.DictCursor))
        fechas = []
        for i in range(7, 0, -1):
            f = str(date.today() - timedelta(days=i))
            if not conn_tmp.execute(
                "SELECT id FROM sleep_hrv WHERE atleta_id=%s AND fecha=%s AND (sleep_h IS NOT NULL OR body_battery IS NOT NULL)",
                (args.atleta or 0, f)).fetchone():
                fechas.append(f)
        conn_tmp.close()
        if not fechas: fechas = [str(date.today())]
        print(f'  Rellenando {len(fechas)} días: {fechas}')
    else:
        fechas = [str(date.today() - timedelta(days=i)) for i in range(args.dias-1, -1, -1)]

    from noa_db import NOADatabase
    import psycopg2.extras
    from db_compat import ConexionCompat
    db   = NOADatabase(db_url)
    conn = ConexionCompat(psycopg2.connect(db_url, cursor_factory=psycopg2.extras.DictCursor))
    # Alinear CURRENT_DATE/NOW() de Postgres con hora argentina (ver bloque TZ arriba).
    try:
        if _os.environ.get('NOAH_TZ_AR', '1') != '0':
            conn.execute("SET TIME ZONE 'America/Argentina/Buenos_Aires'")
    except Exception as _etz:
        print(f'  [TZ] no se pudo fijar zona en la base: {_etz}')
    asegurar_columnas(conn)

    if args.config:
        atleta_id = args.atleta or int(input('ID atleta: '))
        configurar_credenciales(conn, atleta_id)
        conn.close(); return

    rows = conn.execute(
        'SELECT id, nombre, garmin_user, garmin_pass FROM atletas '
        'WHERE activo=1 AND garmin_user IS NOT NULL' +
        (f' AND id={args.atleta}' if args.atleta else '')
    ).fetchall()

    if not rows:
        print('Sin atletas con credenciales. Correr: python sincronizar_garmin.py --config --atleta 1')
        conn.close(); return

    fecha = fechas[0]
    print('=' * 60)
    print(f'  NOAH Sync | Fechas: {fechas} | Modo: {args.modo}')
    print('=' * 60)

    for row in rows:
        atleta_id, nombre, g_user, g_pass = row[0], row[1], row[2], row[3]
        if not g_user or not g_pass:
            print(f'\n  {nombre}: sin credenciales'); continue

        print(f'\n  Atleta: {nombre}')
        try:
            client = get_client(g_user, g_pass)
            print('  [OK] Conectado')
        except Exception as e:
            print(f'  [FAIL] {e}')
            conn.execute('INSERT INTO sync_log (atleta_id, fecha, modo, status, detalle) VALUES (%s,%s,%s,%s,%s)',
                         (atleta_id, fecha, args.modo, 'error', str(e)))
            conn.commit(); continue

        exito = True
        for fecha_iter in fechas:
            if args.modo in ('todo', 'bio'):
                try: descargar_bio(client, fecha_iter, atleta_id, conn, db)
                except Exception as e: print(f'  Bio error: {e}'); exito = False

            if args.modo in ('todo', 'actividad', 'rapido', 'streams'):
                try:
                    con_s = args.modo != 'rapido'   # rapido = solo resumen+laps, SIN streams (boton veloz)
                    nuevas = descargar_actividades(client, fecha_iter, atleta_id, conn, db, con_streams=con_s)
                    if nuevas: print(f'  [OK] Nuevas: {", ".join(nuevas)}')
                except Exception as e: print(f'  Act error: {e}'); exito = False

            if args.modo in ('todo', 'perf'):
                try: descargar_performance(client, fecha_iter, atleta_id, conn)
                except Exception as e: print(f'  Perf error: {e}')

            if args.modo in ('todo', 'intradiario', 'bio'):
                try:
                    descargar_fc_intradiaria(client, fecha_iter, atleta_id, conn)
                    # Siempre recalcular stress — el día puede haber avanzado
                    calcular_stress_intradiario(conn, atleta_id, fecha_iter)
                except Exception as e: print(f'  FC intradiaria error: {e}')

        # -- Retry de BIOMARCADORES incompletos (sueno/HRV) --------------------
        # El atleta sincroniza el reloj a cualquier hora, asi que un dia puede
        # quedar sin sueno/HRV cuando corre el sync. Reintentamos los ultimos
        # dias que sigan incompletos hasta bajarlos. Solo para atletas que SI
        # usan el reloj (tienen sueno/HRV real en el ultimo mes): si nunca tuvo,
        # no se espera ese dato. COALESCE en agregar_sleep hace que esto solo
        # RELLENE, nunca pise lo bueno. Si Garmin tira 429, corta y sigue en la
        # proxima corrida.
        if args.modo in ('todo', 'bio'):
            try:
                # fecha es TEXTO 'YYYY-MM-DD' -> comparar como texto (ISO = cronologico),
                # NO contra CURRENT_DATE (daba 'operator does not exist: text >= timestamp'
                # y abortaba la transaccion, matando el recalculo de HANNA).
                _cut30 = (date.today() - timedelta(days=30)).isoformat()
                usa_reloj = conn.execute(
                    "SELECT 1 FROM sleep_hrv WHERE atleta_id=%s "
                    "AND (sleep_h IS NOT NULL OR hrv_rmssd IS NOT NULL) "
                    "AND fecha >= %s LIMIT 1",
                    (atleta_id, _cut30)).fetchone()
                if usa_reloj:
                    _ventana = [(date.today() - timedelta(days=k)).isoformat() for k in range(5)]
                    for fi in _ventana:
                        if fi in fechas:
                            continue   # ya lo bajamos recien en este run
                        _tiene = conn.execute(
                            "SELECT 1 FROM sleep_hrv WHERE atleta_id=%s AND fecha=%s "
                            "AND sleep_h IS NOT NULL LIMIT 1",
                            (atleta_id, fi)).fetchone()
                        if _tiene:
                            continue   # ese dia ya tiene sueno
                        try:
                            descargar_bio(client, fi, atleta_id, conn, db)
                            print(f'  [BIO-RETRY] re-descargado {fi}')
                        except Exception as _eb:
                            _m = str(_eb)
                            print(f'  [BIO-RETRY] {fi}: {_m[:80]}')
                            try: conn.rollback()
                            except Exception: pass
                            if '429' in _m or 'too many' in _m.lower() or 'rate' in _m.lower():
                                print('  [BIO-RETRY] rate-limit: corto, sigo en la proxima corrida.')
                                break
            except Exception as _ebr:
                print(f'  [BIO-RETRY] {_ebr}')
                try: conn.rollback()
                except Exception: pass

        # Umbrales (LTHR run, pace umbral, FTP bike) -- una sola vez por
        # atleta, no por fecha (Garmin siempre da "el ultimo" valor).
        if args.modo in ('todo', 'perf'):
            try: descargar_umbrales(client, atleta_id, conn)
            except Exception as e:
                print(f'  Umbrales error: {e}')
                try: conn.rollback()
                except Exception: pass

            # Calculo propio desde el historial (solo corre si pasaron
            # 21+ dias desde el ultimo calculo, ver dentro de la funcion)
            # y resolucion del valor final que usan las zonas.
            try:
                db.calcular_umbral_desde_historial(atleta_id)
                db.actualizar_umbral_final(atleta_id)
            except Exception as e:
                print(f'  Umbral historial error: {e}')
                try: conn.rollback()
                except Exception: pass

        # Post-proceso
        for modulo, fn in [
            ('hanna_vfc',        ('calcular_y_guardar_hanna_vfc',  [conn, atleta_id])),
            ('noah_hrv_estimado',('calcular_y_guardar_hrv_estimado',[conn, atleta_id])),
            ('noah_hanna_life',  ('calcular_y_guardar_hanna_life', [conn, atleta_id])),
        ]:
            try:
                import importlib
                mod = importlib.import_module(modulo)
                n = getattr(mod, fn[0])(*fn[1])
                if n > 0: print(f'  [{modulo}] {n} días calculados')
            except Exception as e:
                print(f'  [{modulo}] {e}')
                try: conn.rollback()
                except Exception: pass

        try:
            conn.execute('UPDATE atletas SET ultima_sync=%s WHERE id=%s', (datetime.now().isoformat(), atleta_id))
            conn.execute('INSERT INTO sync_log (atleta_id, fecha, modo, status, detalle) VALUES (%s,%s,%s,%s,%s)',
                         (atleta_id, fecha, args.modo, 'ok' if exito else 'parcial', ''))
            conn.commit()
        except Exception as _efin:
            print(f'  [cierre atleta] {_efin}')
            try: conn.rollback()
            except Exception: pass

    conn.close()
    print('\n' + '=' * 60)
    print('  Sync completado')
    print('=' * 60)


if __name__ == '__main__':
    main()
